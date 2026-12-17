import type { DatabaseSync } from "node:sqlite";
import type { User } from "./auth-core.ts";
import {
  InputError,
  record,
  text,
  money,
  validateOrder,
  saveOrder,
  type Item,
  type OrderData,
  type Parcel,
} from "./orders.ts";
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
  if (!Number.isFinite(n) || n <= 0) return clean;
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
  if (!Number.isFinite(n) || n <= 0) return clean;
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

function parseMappedRow(
  raw: unknown,
  mapping: Record<string, unknown>,
  customerId: string,
  warehouseId: string,
) {
  const row = record(raw);
  const get = (field: string) => {
    const key = mapping[field];
    return typeof key === "string" && Object.hasOwn(row, key)
      ? String(row[key] ?? "").trim()
      : "";
  };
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
  const weight = convertWeight(
    get("parcel_weight") || get("weight"),
    weightUom,
  );
  const length = convertDimension(
    get("parcel_length") || get("length"),
    dimsUom,
  );
  const width = convertDimension(get("parcel_width") || get("width"), dimsUom);
  const height = convertDimension(
    get("parcel_height") || get("height"),
    dimsUom,
  );
  const item: Item = {
    name: get("product"),
    sku: get("sku"),
    hsn: get("hsn"),
    quantity: Number(get("quantity")),
    price: get("price"),
    ...(get("product_id") ? { product_id: get("product_id") } : {}),
    ...(get("tax") && get("tax") !== "0" ? { tax: get("tax") } : {}),
    ...(get("discount") && get("discount") !== "0"
      ? { discount: get("discount") }
      : {}),
  };
  const parcel: Parcel = {
    weight,
    length,
    width,
    height,
    ...(get("box_no") ? { box_no: get("box_no") } : {}),
    ...(get("box_type") ? { box_type: get("box_type") } : {}),
  };
  const rawShipmentType = get("shipment_type").toLowerCase();
  const shipmentType =
    rawShipmentType === "document"
      ? ("document" as const)
      : ("parcel" as const);
  const invoiceDate = normalizeDate(get("invoice_date")) || businessDate();
  const ewaybillNo = get("ewaybill_no");
  const ewaybillDate = normalizeDate(get("ewaybill_date"));
  const currency = get("currency").toUpperCase() || "INR";
  const declaredValue = get("declared_value");
  const purpose = get("courier_purpose").toLowerCase();
  const contents = get("parcel_contents") || item.name;
  const lineTotalFallback =
    Number.isInteger(item.quantity) &&
    item.quantity > 0 &&
    /^\d{1,8}(\.\d{1,2})?$/.test(item.price)
      ? ((money(item.price) * item.quantity) / 100).toFixed(2)
      : "0";
  const shipping =
    country !== "IN"
      ? {
          country,
          currency,
          declared_value: declaredValue || lineTotalFallback,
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
    ...(shipping ? { shipping } : {}),
    ...(get("store_name") ? { store_name: get("store_name") } : {}),
    ...(shipmentType === "document" ? { shipment_type: "document" } : {}),
    ...(ewaybillNo ? { ewaybill_no: ewaybillNo } : {}),
    ...(ewaybillDate ? { ewaybill_date: ewaybillDate } : {}),
    ...(get("awb") ? { external_awb: get("awb") } : {}),
    reference,
    customer_id: customerId,
    warehouse_id: warehouseId,
    recipient: {
      name: recipientName,
      phone: normalizePhone(get("phone")),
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
    payment_mode: normalizePayment(get("payment_mode")),
    carrier: get("carrier") || "No preference",
    notes: "",
  };
  return {
    reference,
    parcelReference,
    hasExplicitDeclared: Boolean(declaredValue),
    data,
  };
}

export function importOrders(
  db: DatabaseSync,
  user: User,
  input: unknown,
  commit = false,
) {
  const v = record(input);
  if (!Array.isArray(v.rows) || !v.rows.length || v.rows.length > 500)
    throw new InputError("Import between 1 and 500 rows.");
  const customerId = text(v.customer_id, "Customer"),
    warehouseId = text(v.warehouse_id, "Warehouse");
  const mapping = record(v.mapping);
  const groupByOrder = v.group_by_order === true;

  if (!groupByOrder) {
    const seen = new Set<string>();
    const seenParcels = new Set<string>();
    return v.rows.map((raw, index) => {
      let reference = "";
      try {
        const parsed = parseMappedRow(raw, mapping, customerId, warehouseId);
        reference = parsed.reference;
        if (reference && seen.has(reference.toLowerCase()))
          throw new InputError(
            "Duplicate reference within this file. One row represents one order.",
          );
        if (reference) seen.add(reference.toLowerCase());
        if (
          parsed.parcelReference &&
          seenParcels.has(parsed.parcelReference.toLowerCase())
        )
          throw new InputError(
            "Duplicate parcel reference within this file.",
          );
        if (parsed.parcelReference)
          seenParcels.add(parsed.parcelReference.toLowerCase());
        validateOrder(db, user, {
          ...parsed.data,
          parcel_reference: parsed.parcelReference,
        });
        if (
          db
            .prepare(
              "SELECT id FROM orders WHERE lower(reference)=lower(?) AND customer_id IS ?",
            )
            .get(reference, customerId)
        )
          throw new InputError(
            "Reference already exists; skipped without overwriting.",
          );
        if (
          parsed.parcelReference &&
          db
            .prepare(
              "SELECT id FROM orders WHERE lower(parcel_reference)=lower(?) AND customer_id IS ?",
            )
            .get(parsed.parcelReference, customerId)
        )
          throw new InputError(
            "Parcel reference already exists; skipped without overwriting.",
          );
        const id = commit
          ? saveOrder(db, user, {
              ...parsed.data,
              parcel_reference: parsed.parcelReference,
            })
          : undefined;
        return {
          row: index + 2,
          reference,
          status: commit ? "imported" : "ready",
          message: commit ? "Saved" : "Valid",
          id,
        };
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        return {
          row: index + 2,
          reference,
          status: "error",
          message: error.message,
        };
      }
    });
  }

  // Grouped multi-row mode (eShipz 71-column bulk Excel): rows with the same
  // Order ID combine into one multi-item/multi-box order.
  type Group = {
    reference: string;
    parcelReference: string;
    hasExplicitDeclared: boolean;
    data: OrderData;
    boxKeys: Set<string>;
    rowIndices: number[];
    error?: string;
  };
  const results: {
    row: number;
    reference: string;
    status: string;
    message: string;
    id?: string;
  }[] = new Array(v.rows.length);
  const groups = new Map<string, Group>();
  const seenParcels = new Set<string>();

  for (let index = 0; index < v.rows.length; index++) {
    let reference = "";
    try {
      const parsed = parseMappedRow(
        v.rows[index],
        mapping,
        customerId,
        warehouseId,
      );
      reference = parsed.reference;
      if (!reference)
        throw new InputError(
          "Order reference is required and must be at most 60 characters without control characters.",
        );
      const key = reference.toLowerCase();
      const existing = groups.get(key);
      if (!existing) {
        const boxKeys = new Set<string>();
        const firstBox = parsed.data.packages[0];
        if (firstBox.box_no) boxKeys.add(firstBox.box_no.toLowerCase());
        groups.set(key, {
          reference,
          parcelReference: parsed.parcelReference,
          hasExplicitDeclared: parsed.hasExplicitDeclared,
          data: parsed.data,
          boxKeys,
          rowIndices: [index],
        });
      } else {
        existing.rowIndices.push(index);
        if (parsed.hasExplicitDeclared) existing.hasExplicitDeclared = true;
        if (
          parsed.parcelReference &&
          existing.parcelReference &&
          parsed.parcelReference.toLowerCase() !==
            existing.parcelReference.toLowerCase()
        ) {
          existing.error =
            "Conflicting parcel reference across rows for the same Order ID.";
        } else if (parsed.parcelReference && !existing.parcelReference) {
          existing.parcelReference = parsed.parcelReference;
        }
        existing.data.items.push(parsed.data.items[0]);
        const nextBox = parsed.data.packages[0];
        const boxKey = nextBox.box_no ? nextBox.box_no.toLowerCase() : "";
        if (!boxKey || !existing.boxKeys.has(boxKey)) {
          if (boxKey) existing.boxKeys.add(boxKey);
          existing.data.packages.push(nextBox);
        }
      }
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      results[index] = {
        row: index + 2,
        reference,
        status: "error",
        message: error.message,
      };
    }
  }

  for (const group of groups.values()) {
    try {
      if (group.error) throw new InputError(group.error);
      if (group.parcelReference) {
        const pKey = group.parcelReference.toLowerCase();
        if (seenParcels.has(pKey))
          throw new InputError("Duplicate parcel reference within this file.");
        seenParcels.add(pKey);
      }
      if (
        !group.hasExplicitDeclared &&
        group.data.shipping &&
        group.data.shipping.country !== "IN"
      ) {
        const sumPaise = group.data.items.reduce(
          (sum, it) =>
            Number.isInteger(it.quantity) &&
            it.quantity > 0 &&
            /^\d{1,8}(\.\d{1,2})?$/.test(it.price)
              ? sum + money(it.price) * it.quantity
              : sum,
          0,
        );
        group.data.shipping = {
          ...group.data.shipping,
          declared_value: (sumPaise / 100).toFixed(2),
        };
      }
      validateOrder(db, user, {
        ...group.data,
        parcel_reference: group.parcelReference,
      });
      if (
        db
          .prepare(
            "SELECT id FROM orders WHERE lower(reference)=lower(?) AND customer_id IS ?",
          )
          .get(group.reference, customerId)
      )
        throw new InputError(
          "Reference already exists; skipped without overwriting.",
        );
      if (
        group.parcelReference &&
        db
          .prepare(
            "SELECT id FROM orders WHERE lower(parcel_reference)=lower(?) AND customer_id IS ?",
          )
          .get(group.parcelReference, customerId)
      )
        throw new InputError(
          "Parcel reference already exists; skipped without overwriting.",
        );
      const id = commit
        ? saveOrder(db, user, {
            ...group.data,
            parcel_reference: group.parcelReference,
          })
        : undefined;
      const summary =
        group.rowIndices.length > 1
          ? `${commit ? "Saved" : "Valid"} (${group.data.items.length} items, ${group.data.packages.length} boxes combined)`
          : commit
            ? "Saved"
            : "Valid";
      for (const idx of group.rowIndices) {
        results[idx] = {
          row: idx + 2,
          reference: group.reference,
          status: commit ? "imported" : "ready",
          message: summary,
          id,
        };
      }
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      for (const idx of group.rowIndices) {
        results[idx] = {
          row: idx + 2,
          reference: group.reference,
          status: "error",
          message: error.message,
        };
      }
    }
  }
  return results;
}
