import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { DatabaseSync } from "node:sqlite";
import type { User } from "./auth-core.ts";
import {
  InputError,
  record,
  text,
  money,
  moneyTotal,
  itemQuantity,
  transaction,
  writable,
  validateOrder,
  validateMeasurements,
  parseShipmentMode,
  saveOrder,
  type Item,
  type OrderData,
  type OrderInvoice,
  type Parcel,
} from "./orders.ts";
import { findSkuMapping } from "./catalogs.ts";
import { businessDate } from "./order-format.ts";

export { importFields, csv } from "./order-format.ts";
export type Mapping = Record<string, string>;

const countryAliases: Record<string, string> = {
  INDIA: "IN",
  "UNITED STATES": "US",
  USA: "US",
  "UNITED KINGDOM": "GB",
  UK: "GB",
  "UNITED ARAB EMIRATES": "AE",
  UAE: "AE",
  SINGAPORE: "SG",
  AUSTRALIA: "AU",
  CANADA: "CA",
  GERMANY: "DE",
  FRANCE: "FR",
};

function normalizeCountry(raw: string) {
  const clean = raw.trim().toUpperCase();
  if (!clean) return "IN";
  if (/^[A-Z]{2}$/.test(clean)) return clean;
  return countryAliases[clean] || clean;
}

function normalizePhone(raw: string) {
  return raw.replace(/[\s()-]+/g, "").trim();
}

function normalizeDate(raw: string) {
  const s = raw.trim();
  if (!s) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = /^(\d{2})[/-](\d{2})[/-](\d{4})$/.exec(s);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  return s;
}

function normalizePayment(raw: string) {
  const s = raw.trim().toLowerCase();
  if (!s || ["false", "no", "0", "prepaid"].includes(s)) return "prepaid";
  if (["true", "yes", "1", "cod", "cash on delivery"].includes(s)) return "cod";
  return s;
}

function convertWeight(raw: string, uomRaw: string) {
  const clean = raw.trim();
  if (!clean) return "";
  const uom = uomRaw.trim().toLowerCase();
  if (!uom || uom === "kg" || uom === "kgs" || uom === "kilogram" || uom === "kilograms")
    return clean;
  const n = Number(clean);
  if (!/^(?:\d+|\d*\.\d+)$/.test(clean) || !Number.isFinite(n) || n <= 0)
    throw new InputError("Package measurements must be positive decimals.");
  if (["g", "gm", "gms", "gram", "grams"].includes(uom))
    return String(Math.round(n) / 1000);
  if (["lb", "lbs", "pound", "pounds"].includes(uom))
    return String(Math.round(n * 453.592) / 1000);
  throw new InputError(`Unsupported weight unit "${uomRaw}". Use kg, g or lb.`);
}

function convertDimension(raw: string, uomRaw: string) {
  const clean = raw.trim();
  if (!clean) return "";
  const uom = uomRaw.trim().toLowerCase();
  if (!uom || uom === "cm" || uom === "cms" || uom === "centimeter" || uom === "centimeters")
    return clean;
  const n = Number(clean);
  if (!/^(?:\d+|\d*\.\d+)$/.test(clean) || !Number.isFinite(n) || n <= 0)
    throw new InputError("Package measurements must be positive decimals.");
  if (["mm", "millimeter", "millimeters"].includes(uom))
    return String(Math.round(n * 100) / 1000);
  if (["in", "inch", "inches"].includes(uom))
    return String(Math.round(n * 2540) / 1000);
  if (["m", "meter", "meters"].includes(uom))
    return String(Math.round(n * 100000) / 1000);
  throw new InputError(
    `Unsupported dimension unit "${uomRaw}". Use cm, mm, in or m.`,
  );
}

function mapped(row: Record<string, unknown>, mapping: Record<string, unknown>, field: string) {
  const key = mapping[field];
  return typeof key === "string" && key && Object.hasOwn(row, key)
    ? String(row[key] ?? "").trim()
    : "";
}

function parseMappedRow(
  db: DatabaseSync,
  raw: unknown,
  mapping: Record<string, unknown>,
  customerId: string,
  warehouseId: string,
) {
  const row = record(raw);
  const get = (field: string) => mapped(row, mapping, field);
  const warnings: string[] = [];
  const reference = get("reference");
  const parcelReference = get("parcel_reference");
  const recipientFirst = get("recipient_name");
  const recipientLast = get("recipient_last_name");
  const recipientName = [recipientFirst, recipientLast].filter(Boolean).join(" ");
  const recipientAddress = [get("address"), get("address2"), get("address3")]
    .filter(Boolean)
    .join(", ");
  const country = normalizeCountry(get("country"));
  const weightUom = get("weight_uom");
  const dimsUom = get("dimensions_uom");

  // Resolve optional customer package profile by code or name.
  const packageLookup = get("package_code") || get("box_type");
  let matchedPkg: {
    id: string;
    name: string;
    length_cm: number;
    width_cm: number;
    height_cm: number;
    tare_kg: number;
  } | null = null;
  if (packageLookup) {
    const foundPkg = db
      .prepare(
        `SELECT id, name, length_cm, width_cm, height_cm, tare_kg
         FROM package_catalog
         WHERE customer_id=? AND active=1 AND (lower(code)=lower(?) OR lower(name)=lower(?))
         LIMIT 1`,
      )
      .get(customerId, packageLookup, packageLookup) as
      | {
          id: string;
          name: string;
          length_cm: number;
          width_cm: number;
          height_cm: number;
          tare_kg: number;
        }
      | undefined;
    if (foundPkg) matchedPkg = foundPkg;
    else if (get("package_code"))
      throw new InputError(
        `Package code "${packageLookup}" was not found or is inactive for this customer.`,
      );
  }

  const rawParcelWeight = convertWeight(
    get("parcel_weight") || get("weight"),
    weightUom,
  );
  const rawParcelLength = convertDimension(
    get("parcel_length") || get("length"),
    dimsUom,
  );
  const rawParcelWidth = convertDimension(
    get("parcel_width") || get("width"),
    dimsUom,
  );
  const rawParcelHeight = convertDimension(
    get("parcel_height") || get("height"),
    dimsUom,
  );

  const length = rawParcelLength || (matchedPkg ? String(matchedPkg.length_cm) : "");
  const width = rawParcelWidth || (matchedPkg ? String(matchedPkg.width_cm) : "");
  const height = rawParcelHeight || (matchedPkg ? String(matchedPkg.height_cm) : "");
  if (
    matchedPkg &&
    rawParcelLength &&
    rawParcelWidth &&
    rawParcelHeight &&
    (Number(rawParcelLength) !== matchedPkg.length_cm ||
      Number(rawParcelWidth) !== matchedPkg.width_cm ||
      Number(rawParcelHeight) !== matchedPkg.height_cm)
  ) {
    warnings.push(
      `Box "${matchedPkg.name}": imported dimensions override saved catalogue (${matchedPkg.length_cm}x${matchedPkg.width_cm}x${matchedPkg.height_cm} cm).`,
    );
  }

  // SKU-to-HSN catalogue lookup (populate blanks; preserve explicit values with warning on conflict).
  const skuRaw = get("sku");
  const skuCatalog = skuRaw ? findSkuMapping(db, customerId, skuRaw) : null;
  const importedHsn = get("hsn");
  let resolvedHsn = importedHsn;
  if (skuCatalog) {
    if (!importedHsn && skuCatalog.hsn) {
      resolvedHsn = skuCatalog.hsn;
    } else if (importedHsn && skuCatalog.hsn && importedHsn !== skuCatalog.hsn) {
      warnings.push(
        `SKU "${skuRaw}": imported HSN ${importedHsn} differs from saved mapping ${skuCatalog.hsn} (kept imported value).`,
      );
    }
  }

  const itemWeight =
    convertWeight(get("item_weight"), weightUom) ||
    (skuCatalog?.default_weight_kg ? String(skuCatalog.default_weight_kg) : "");
  const itemLength =
    convertDimension(get("item_length"), dimsUom) ||
    (skuCatalog?.length_cm ? String(skuCatalog.length_cm) : "");
  const itemWidth =
    convertDimension(get("item_width"), dimsUom) ||
    (skuCatalog?.width_cm ? String(skuCatalog.width_cm) : "");
  const itemHeight =
    convertDimension(get("item_height"), dimsUom) ||
    (skuCatalog?.height_cm ? String(skuCatalog.height_cm) : "");

  const item: Item = {
    name: get("product") || skuCatalog?.product_name || "",
    sku: skuRaw,
    hsn: resolvedHsn,
    quantity: itemQuantity(get("quantity")),
    price: get("price"),
    ...(get("product_id") ? { product_id: get("product_id") } : {}),
    ...(get("tax") && get("tax") !== "0" ? { tax: get("tax") } : {}),
    ...(get("discount") && get("discount") !== "0"
      ? { discount: get("discount") }
      : {}),
    ...(itemWeight ? { weight: itemWeight } : {}),
    ...(itemLength ? { length: itemLength } : {}),
    ...(itemWidth ? { width: itemWidth } : {}),
    ...(itemHeight ? { height: itemHeight } : {}),
    ...(get("item_description")
      ? { description: get("item_description") }
      : skuCatalog?.description
        ? { description: skuCatalog.description }
        : {}),
  };

  const parcel: Parcel = {
    ...(get("volumetric_kg") ? { volumetric_kg: get("volumetric_kg") } : {}),
    weight: rawParcelWeight,
    length,
    width,
    height,
    ...(get("box_no") ? { box_no: get("box_no") } : {}),
    ...(get("box_type")
      ? { box_type: get("box_type") }
      : matchedPkg
        ? { box_type: matchedPkg.name }
        : {}),
    ...(matchedPkg
      ? {
          package_id: matchedPkg.id,
          ...(matchedPkg.tare_kg > 0 && Number(rawParcelWeight) > matchedPkg.tare_kg
            ? { tare_kg: String(matchedPkg.tare_kg) }
            : {}),
          weight_basis: "gross" as const,
        }
      : {}),
  };

  const rawShipmentType = get("shipment_type").toLowerCase();
  if (rawShipmentType && !["document", "parcel"].includes(rawShipmentType))
    throw new InputError("Choose parcel or document.");
  const shipmentType =
    rawShipmentType === "document"
      ? ("document" as const)
      : ("parcel" as const);
  const invoiceDate = normalizeDate(get("invoice_date")) || businessDate();
  const ewaybillNo = get("ewaybill_no");
  const ewaybillDate = normalizeDate(get("ewaybill_date"));
  const currency = get("currency").toUpperCase() || "INR";
  const productCurrency = get("product_currency").toUpperCase();
  if (country === "IN" && currency !== "INR")
    throw new InputError("Domestic order currency must be INR.");
  if (productCurrency && productCurrency !== currency)
    throw new InputError("Product currency must match order currency.");
  const declaredValue = get("declared_value");
  if (declaredValue) money(declaredValue, "Declared value");

  const invoiceCurrency = (get("invoice_currency") || currency).toUpperCase();
  const invoiceValueRaw = get("invoice_value");
  if (invoiceValueRaw) moneyTotal(invoiceValueRaw, "Invoice value");

  const paymentMode = normalizePayment(get("payment_mode"));
  const codAmountRaw = get("cod_amount");
  const codPaise = codAmountRaw ? moneyTotal(codAmountRaw, "COD amount") : 0;
  if (paymentMode === "cod" && codAmountRaw && !codPaise)
    throw new InputError("COD amount must be positive or left blank.");
  const codAmount = codPaise ? (codPaise / 100).toFixed(2) : undefined;

  // Optional saved RTO address lookup by label
  let rtoAddressId: string | undefined;
  const rtoLabel = get("rto_address_label");
  if (rtoLabel) {
    const rtoRow = db
      .prepare(
        `SELECT id FROM address_book
         WHERE customer_id=? AND active=1 AND role IN ('rto','return','pickup') AND lower(label)=lower(?)
         LIMIT 1`,
      )
      .get(customerId, rtoLabel) as { id: string } | undefined;
    if (!rtoRow)
      throw new InputError(
        `Saved RTO address "${rtoLabel}" was not found or is inactive for this customer.`,
      );
    rtoAddressId = rtoRow.id;
  }

  const rowTags = get("tags")
    .split(/[;,]/)
    .map((t) => t.trim())
    .filter(Boolean);

  const purpose = get("courier_purpose").toLowerCase();
  const contents = get("parcel_contents") || item.name;
  const shipping =
    country !== "IN"
      ? {
          country,
          currency,
          declared_value: declaredValue,
          purpose: ["sale", "gift", "sample", "return"].includes(purpose)
            ? purpose
            : "sale",
          incoterm: "DAP",
          description: contents,
          appointment_date: "",
          appointment_time: "",
          timezone: "Asia/Kolkata",
        }
      : undefined;
  const data: OrderData = {
    shipment_mode: parseShipmentMode(get("shipment_mode")),
    ...(shipping ? { shipping } : {}),
    ...(get("store_name") ? { store_name: get("store_name") } : {}),
    ...(shipmentType === "document" ? { shipment_type: "document" } : {}),
    ...(ewaybillNo ? { ewaybill_no: ewaybillNo } : {}),
    ...(ewaybillDate ? { ewaybill_date: ewaybillDate } : {}),
    ...(get("awb") ? { external_awb: get("awb") } : {}),
    ...(codAmount ? { cod_amount: codAmount } : {}),
    ...(rtoAddressId ? { rto_address_id: rtoAddressId } : {}),
    ...(rowTags.length ? { tags: rowTags } : {}),
    reference,
    customer_id: customerId,
    warehouse_id: warehouseId,
    recipient: {
      name: recipientName,
      phone: country === "IN" ? get("phone") : normalizePhone(get("phone")),
      address: recipientAddress,
      city: get("city"),
      state: get("state"),
      pincode: get("pincode"),
      ...(get("recipient_company") ? { company: get("recipient_company") } : {}),
      ...(get("recipient_email") ? { email: get("recipient_email") } : {}),
    },
    items: [item],
    packages: [parcel],
    invoice_number: get("invoice_number"),
    invoice_date: invoiceDate,
    payment_mode: paymentMode,
    carrier: get("carrier") || "No preference",
    notes: "",
  };
  return {
    data,
    parcelReference,
    declaredValue,
    contents: get("parcel_contents"),
    invoiceRow: {
      invoice_number: get("invoice_number"),
      invoice_date: invoiceDate,
      amount: invoiceValueRaw,
      currency: invoiceCurrency,
      ewaybill_no: ewaybillNo,
      ewaybill_date: ewaybillDate,
    },
    warnings,
  };
}

type Parsed = ReturnType<typeof parseMappedRow>;

function orderFields({ data, contents }: Parsed) {
  const {
    shipment_mode,
    items,
    packages,
    reference,
    shipping,
    invoice_number,
    invoice_date,
    ewaybill_no,
    ewaybill_date,
    tags,
    ...fields
  } = data;
  return {
    ...fields,
    shipping: shipping && { ...shipping, declared_value: "", description: contents },
  };
}

function combine(rows: Parsed[]) {
  const first = rows[0];
  const fields = orderFields(first);
  const items: Item[] = [],
    packages: Parcel[] = [];
  const boxes = new Map<string, Parcel>();
  const invoiceMap = new Map<string, OrderInvoice>();
  const warningSet = new Set<string>();
  const tagSet = new Set<string>();
  let declared = "",
    parcel = "";
  let explicitInvoiceValues = false;
  let mode: OrderData["shipment_mode"];

  for (const row of rows) {
    if (mode && row.data.shipment_mode && mode !== row.data.shipment_mode)
      throw new InputError("Conflicting shipment modes for one Order ID.");
    mode ??= row.data.shipment_mode;
    if (!isDeepStrictEqual(fields, orderFields(row)))
      throw new InputError(
        "Conflicting recipient, payment, pickup, RTO or shipping details for one Order ID.",
      );
    for (const w of row.warnings) warningSet.add(w);
    for (const t of row.data.tags || []) tagSet.add(t);
    if (row.declaredValue) {
      if (declared && money(declared) !== money(row.declaredValue))
        throw new InputError("Conflicting declared values for one Order ID.");
      declared ||= row.declaredValue;
    }
    if (row.parcelReference) {
      if (parcel && parcel.toLowerCase() !== row.parcelReference.toLowerCase())
        throw new InputError("Conflicting parcel references for one Order ID.");
      parcel ||= row.parcelReference;
    }
    items.push(row.data.items[0]);
    const box = row.data.packages[0];
    const key = box.box_no?.toLowerCase();
    const previous = key && boxes.get(key);
    if (previous) {
      validateMeasurements(box);
      if (previous.volumetric_kg && box.volumetric_kg &&
          Number(previous.volumetric_kg) !== Number(box.volumetric_kg))
        throw new InputError(`Conflicting volumetric weights for box ${box.box_no}.`);
      previous.volumetric_kg ??= box.volumetric_kg;
      if (
        previous.box_type !== box.box_type ||
        (["weight", "length", "width", "height"] as const).some(
          (k) => Number(previous[k]) !== Number(box[k]),
        )
      )
        throw new InputError(
          "Conflicting measurements or type for the same box number.",
        );
    } else {
      if (key) boxes.set(key, box);
      packages.push(box);
    }

    // Group distinct invoices by Invoice No (exact match deduplicates sibling product rows).
    const inv = row.invoiceRow;
    if (inv.invoice_number) {
      const invKey = inv.invoice_number.toLowerCase();
      if (inv.amount) explicitInvoiceValues = true;
      const existingInv = invoiceMap.get(invKey);
      if (existingInv) {
        if (
          existingInv.invoice_date !== inv.invoice_date ||
          existingInv.currency !== inv.currency ||
          (existingInv.ewaybill_no || "") !== (inv.ewaybill_no || "") ||
          (existingInv.ewaybill_date || "") !== (inv.ewaybill_date || "") ||
          (inv.amount &&
            existingInv.amount &&
            moneyTotal(existingInv.amount) !== moneyTotal(inv.amount))
        ) {
          throw new InputError(
            `Conflicting details for invoice "${inv.invoice_number}" within one Order ID.`,
          );
        }
        if (inv.amount && !existingInv.amount) {
          existingInv.amount = (moneyTotal(inv.amount) / 100).toFixed(2);
          existingInv.amount_paise = moneyTotal(inv.amount);
        }
      } else {
        invoiceMap.set(invKey, {
          invoice_number: inv.invoice_number,
          invoice_date: inv.invoice_date,
          amount: inv.amount ? (moneyTotal(inv.amount) / 100).toFixed(2) : "",
          amount_paise: inv.amount ? moneyTotal(inv.amount) : undefined,
          currency: inv.currency || "INR",
          ...(inv.ewaybill_no ? { ewaybill_no: inv.ewaybill_no } : {}),
          ...(inv.ewaybill_date ? { ewaybill_date: inv.ewaybill_date } : {}),
        });
      }
    }
  }

  const totalPaise = items.reduce(
    (sum, it) => sum + money(it.price) * it.quantity,
    0,
  );
  const invoices = [...invoiceMap.values()];
  if (invoices.length > 1) {
    if (invoices.some((inv) => !inv.amount))
      throw new InputError(
        "When an order combines multiple invoices, every distinct invoice must include an explicit Invoice Value.",
      );
  } else if (invoices.length === 1 && !invoices[0].amount) {
    if (invoices[0].currency !== (first.data.shipping?.currency || "INR"))
      throw new InputError("Enter an explicit invoice value for foreign currency.");
    invoices[0].amount = (totalPaise / 100).toFixed(2);
    invoices[0].amount_paise = totalPaise;
  }

  const data: OrderData = {
    ...first.data,
    shipment_mode: mode,
    items,
    packages,
    parcel_reference: parcel,
    ...(tagSet.size ? { tags: [...tagSet] } : {}),
    ...(invoices.length
      ? {
          invoices,
          invoice_number: invoices[0].invoice_number,
          invoice_date: invoices[0].invoice_date,
          ...(invoices[0].ewaybill_no
            ? { ewaybill_no: invoices[0].ewaybill_no }
            : {}),
          ...(invoices[0].ewaybill_date
            ? { ewaybill_date: invoices[0].ewaybill_date }
            : {}),
        }
      : {}),
  };
  if (data.shipping) {
    const names = [...new Set(items.map((it) => it.name))];
    const joined = names.join(", ");
    const fallback =
      joined.length <= 250
        ? joined
        : names[0] + " (+" + (names.length - 1) + " other products)";
    data.shipping = {
      ...data.shipping,
      declared_value: declared || (totalPaise / 100).toFixed(2),
      description: first.contents || fallback,
    };
  }
  return { data, warnings: [...warningSet], explicitInvoiceValues };
}

type Result = {
  row: number;
  reference: string;
  status: string;
  message: string;
  id?: string;
  preview_key?: string;
  existing_id?: string;
  interrupted?: boolean;
  warnings?: string[];
};

export function importOrders(db: DatabaseSync, user: User, input: unknown, commit = false) {
  writable(user);
  const v = record(input);
  if (!Array.isArray(v.rows) || !v.rows.length || v.rows.length > 500)
    throw new InputError("Import between 1 and 500 rows.");
  const customerId = text(v.customer_id, "Customer");
  const warehouseId = text(v.warehouse_id, "Warehouse");
  const mapping = record(v.mapping);
  const grouped = v.group_by_order === true;
  const keys = v.preview_keys;
  const rows = v.rows;
  if (commit && keys !== undefined && (!Array.isArray(keys) || keys.length !== rows.length))
    throw new InputError("Preview the complete batch again.");

  const results: Result[] = new Array(rows.length);
  const groups = new Map<string, number[]>();
  const references = new Set<string>();
  const parcels = new Map<string, string>();
  const conflicts = new Set<string>();
  // Index first. A conversion error must reject every sibling, even the first row.
  for (let i = 0; i < rows.length; i++) {
    let reference = "";
    try {
      const row = record(rows[i]);
      reference = mapped(row, mapping, "reference");
      const key = text(reference, "Order reference", 60).toLowerCase();
      const ownerKey = grouped ? key : String(i);
      const parcel = mapped(row, mapping, "parcel_reference").toLowerCase();
      if (parcel) {
        const owner = parcels.get(parcel);
        if (owner && owner !== ownerKey) {
          conflicts.add(owner);
          conflicts.add(ownerKey);
        }
        parcels.set(parcel, ownerKey);
      }
      if (!grouped && references.has(key))
        throw new InputError("Duplicate reference within this file. One row represents one order.");
      references.add(key);
      const indices = groups.get(ownerKey) ?? [];
      indices.push(i);
      groups.set(ownerKey, indices);
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      results[i] = { row: i + 2, reference, status: "error", message: error.message };
    }
  }

  let interrupted = false;
  for (const [key, indices] of groups) {
    const reference = mapped(record(rows[indices[0]]), mapping, "reference");
    let existingId: string | undefined;
    try {
      if (interrupted) throw new InputError("Not attempted after a batch failure. Re-validate before retrying.");
      if (conflicts.has(key)) throw new InputError("Duplicate parcel reference within this file.");
      if (indices.length > 100) throw new InputError("Include 1–100 items per order.");
      const combined = combine(
        indices.map((i) =>
          parseMappedRow(db, rows[i], mapping, customerId, warehouseId),
        ),
      );
      const data = combined.data;
      const processOrder = () => {
        // Bind the preview to the entire group and both mutable pickup records.
        const revisions = db.prepare(
          "SELECT c.revision customer, w.revision warehouse FROM customers c JOIN warehouses w ON w.customer_id=c.id WHERE c.id=? AND w.id=?",
        ).get(customerId, warehouseId);
        validateOrder(db, user, data);
        const existing = db.prepare(
          "SELECT id FROM orders WHERE lower(reference)=? AND customer_id=?",
        ).get(reference.toLowerCase(), customerId);
        if (existing) {
          existingId = String(existing.id);
          throw new InputError("Reference already exists; skipped without overwriting.");
        }
        const parcelOwner = data.parcel_reference && db.prepare(
          "SELECT id FROM orders WHERE lower(parcel_reference)=lower(?) AND customer_id=?",
        ).get(data.parcel_reference, customerId);
        if (parcelOwner) {
          existingId = String(parcelOwner.id);
          throw new InputError("Parcel reference already exists; skipped without overwriting.");
        }

        const preview_key = createHash("sha256")
          .update(JSON.stringify([user.id, grouped, data, revisions]))
          .digest("hex");
        if (commit && Array.isArray(keys) && indices.some(i => keys[i] !== preview_key))
          throw new InputError("Order or pickup details changed. Preview the complete order again.", 409);
        return commit
          ? { id: saveOrder(db, user, { ...data, order_source: "import" }) }
          : { preview_key };
      };
      const output = commit ? transaction(db, processOrder) : processOrder();
      let message = commit ? "Saved" : "Valid";
      if (indices.length > 1)
        message +=
          " (" +
          data.items.length +
          " items, " +
          data.packages.length +
          " boxes" +
          ((data.invoices?.length || 1) > 1
            ? ", " + data.invoices!.length + " invoices"
            : "") +
          " combined)";
      if (combined.warnings.length)
        message += " · Warning: " + combined.warnings.join(" | ");
      for (const i of indices)
        results[i] = {
          row: i + 2,
          reference,
          status: commit ? "imported" : "ready",
          message,
          ...(combined.warnings.length ? { warnings: combined.warnings } : {}),
          ...output,
        };
    } catch (error) {
      if (!(error instanceof InputError)) {
        if (!commit) throw error;
        // Earlier groups are durable. Stop writing and let the client reconcile this one.
        interrupted = true;
        console.error("Import interrupted", error instanceof Error ? error.name : "unknown");
      }
      const message = error instanceof InputError ? error.message
        : "Save interrupted. Re-validate this order to check its status before retrying.";
      for (const i of indices)
        results[i] = { row: i + 2, reference, status: "error", message, existing_id: existingId, interrupted };
    }
  }
  return results;
}
