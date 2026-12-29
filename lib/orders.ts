import { contactError, countries, storedPhone } from "./locations.ts";
import { randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { can, type User } from "./auth-core.ts";
import { businessDate, carriers, declaredCurrencies, shipmentModes } from "./order-format.ts";
import { parseIdentifierList } from "./trips.ts";

export class InputError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}
export type Address = {
  name: string;
  phone: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  company?: string;
  email?: string;
  tax_id?: string;
};
export type Customer = Address & {
  id: string;
  email: string;
  active: number;
  revision: number;
};
export type Warehouse = {
  id: string;
  name: string;
  code: string;
  city: string;
  customer_id: string | null;
  details: Address;
  active: number;
  revision: number;
};
export type Item = {
  name: string;
  sku: string;
  hsn: string;
  quantity: number;
  price: string;
  product_id?: string;
  tax?: string;
  discount?: string;
  weight?: string;
  length?: string;
  width?: string;
  height?: string;
  description?: string;
};
export type Parcel = {
  volumetric_kg?: string;
  weight: string;
  length: string;
  width: string;
  height: string;
  box_no?: string;
  box_type?: string;
  package_id?: string;
  tare_kg?: string;
  weight_basis?: "gross" | "calculated";
};
export type OrderInvoice = {
  id?: string;
  invoice_number: string;
  invoice_date: string;
  amount: string;
  amount_paise?: number;
  currency: string;
  ewaybill_no?: string;
  ewaybill_date?: string;
  reference_note?: string;
};
export type OrderData = {
  shipping?: ShippingDetails;
  order_source?: "manual" | "import" | "channel" | "transform";
  reference: string;
  parcel_reference?: string;
  store_name?: string;
  shipment_type?: "parcel" | "document";
  shipment_mode?: (typeof shipmentModes)[number];
  ewaybill_no?: string;
  ewaybill_date?: string;
  external_awb?: string;
  customer_id: string;
  warehouse_id: string;
  payment_mode: string;
  cod_amount?: string;
  seller_override?: Address;
  delivery_address_id?: string;
  rto_address_id?: string;
  rto_address?: Address;
  recipient: Address;
  items: Item[];
  packages: Parcel[];
  invoices?: OrderInvoice[];
  invoice_number: string;
  invoice_date: string;
  carrier: string;
  notes: string;
  tags?: string[];
};
export type ShippingDetails = {
  country: string;
  currency: string;
  declared_value: string;
  purpose: string;
  incoterm: string;
  description: string;
  appointment_date: string;
  appointment_time: string;
  timezone: string;
};
export function shippingDetails(input: unknown): ShippingDetails {
  const v = record(input ?? {});
  const country = text(
    v.country ?? "IN",
    "Destination country",
    2,
  ).toUpperCase();
  if (!countries.includes(country))
    throw new InputError(
      "Use a recognized two-letter destination country code.",
    );
  const currency = text(
    v.currency ?? "INR",
    "Declared currency",
    3,
  ).toUpperCase();
  if (!declaredCurrencies.includes(currency))
    throw new InputError("Choose a supported declared currency.");
  const purpose = text(v.purpose ?? "sale", "Purpose", 20),
    incoterm = text(v.incoterm ?? "DAP", "Incoterm", 3);
  if (
    !["sale", "gift", "sample", "return"].includes(purpose) ||
    !["DAP", "DDP", "EXW"].includes(incoterm)
  )
    throw new InputError("Invalid shipment purpose or incoterm.");
  const declared_value = text(v.declared_value ?? "0", "Declared value", 12),
    description = text(v.description ?? "", "Customs description", 250, false);
  if (money(declared_value) === 0 && country !== "IN")
    throw new InputError(
      "International shipments need a positive declared value.",
    );
  if (country !== "IN" && !description)
    throw new InputError("Describe the international shipment contents.");
  const appointment_date = v.appointment_date
    ? date(v.appointment_date, "Appointment")
    : "";
  const appointment_time = text(
    v.appointment_time ?? "",
    "Appointment time",
    5,
    false,
  );
  if (
    Boolean(appointment_date) !== Boolean(appointment_time) ||
    (appointment_time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(appointment_time))
  )
    throw new InputError("Supply an appointment date and HH:mm time together.");
  const timezone = text(
    !appointment_date && !v.timezone
      ? "Asia/Kolkata"
      : (v.timezone ?? "Asia/Kolkata"),
    "Time zone",
    80,
  );
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
  } catch {
    throw new InputError("Enter an IANA time zone, such as Asia/Kolkata.");
  }
  return {
    country,
    currency,
    declared_value,
    purpose,
    incoterm,
    description,
    appointment_date,
    appointment_time,
    timezone,
  };
}
export type Order = {
  id: string;
  reference: string;
  parcel_reference: string;
  customer_id: string | null;
  warehouse_id: string;
  customer: string;
  destination: string;
  status: string;
  payment_mode: string;
  amount_paise: number;
  created_date: string;
  synthetic: number;
  revision: number;
  details: OrderData | Record<string, never>;
};
export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new InputError("Expected an object.");
  return value as Record<string, unknown>;
}
export function text(
  value: unknown,
  label: string,
  max = 160,
  required = true,
) {
  if (typeof value !== "string") throw new InputError(`${label} must be text.`);
  const result = value.trim();
  if (
    (required && !result) ||
    result.length > max ||
    /[\x00-\x1f\x7f]/.test(result)
  )
    throw new InputError(
      `${label} is required and must be at most ${max} characters without control characters.`,
    );
  return result;
}
// Narrative fields allow line breaks; identifiers still use strict text().
export function multilineText(value: unknown, label: string, max = 500, required = true) {
  if (typeof value !== "string") return text(value, label, max, required);
  const result = value.replace(/\r\n?/g, "\n").trim();
  text(result.replace(/\n/g, " "), label, max, required);
  return result;
}
export function address(value: unknown, country = "IN"): Address {
  const v = record(value);
  const company = text(v.company ?? "", "Company", 120, false);
  const email = text(v.email ?? "", "Email", 160, false).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new InputError("Enter a valid email address.");
  const tax_id = text(v.tax_id ?? "", "Tax ID / GSTIN", 40, false).toUpperCase();
  if (tax_id && !/^[A-Z0-9-]{4,40}$/.test(tax_id))
    throw new InputError("Tax ID accepts 4–40 letters, digits, and hyphens.");
  const result: Address = {
    name: text(v.name, "Contact name", 80),
    phone: text(v.phone, "Phone", 16),
    address: text(v.address, "Street address", 250),
    city: text(v.city, "City", 80),
    state: text(v.state, "State", 80),
    pincode: text(v.pincode, "Postal code", country === "IN" ? 6 : 16),
    ...(company ? { company } : {}),
    ...(email ? { email } : {}),
    ...(tax_id ? { tax_id } : {}),
  };
  const error = contactError(country, result.phone, result.state, result.city, result.pincode);
  if (error) throw new InputError(error);
  return result;
}
export function itemQuantity(value: unknown) {
  if (typeof value !== "number" && !(typeof value === "string" && /^\d+(?:\.0+)?$/.test(value)))
    throw new InputError("Item quantity must be a whole number.");
  const quantity = Number(value);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10000)
    throw new InputError("Item quantity must be 1–10,000.");
  return quantity;
}
export function money(value: unknown, label = "Unit price") {
  const s = text(value, label, 12);
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(s))
    throw new InputError(
      `${label} must be non-negative with at most two decimals.`,
    );
  const [whole, fraction = ""] = s.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}
export function moneyTotal(value: unknown, label = "Amount") {
  const s = text(value, label, 15);
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(s))
    throw new InputError(
      `${label} must be non-negative with at most two decimals.`,
    );
  const [whole, fraction = ""] = s.split(".");
  const paise = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  if (!Number.isSafeInteger(paise) || paise > 100_000_000_000)
    throw new InputError(`${label} exceeds the supported order-total limit.`);
  return paise;
}
export function date(value: unknown, label: string) {
  const s = text(value, label, 10);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(s) ||
    !Number.isFinite(Date.parse(s)) ||
    new Date(s).toISOString().slice(0, 10) !== s
  )
    throw new InputError(`${label} must be a real YYYY-MM-DD date.`);
  return s;
}
export function writable(user: User) {
  if (!can(user.role, "operate"))
    throw new InputError("This account has read-only access.", 403);
}
export function transaction<T>(db: DatabaseSync, action: () => T): T {
  const savepoint = db.isTransaction
    ? "nested_" + randomUUID().replaceAll("-", "")
    : null;
  db.exec(savepoint ? `SAVEPOINT ${savepoint}` : "BEGIN IMMEDIATE");
  try {
    const result = action();
    db.exec(savepoint ? `RELEASE ${savepoint}` : "COMMIT");
    return result;
  } catch (error) {
    if (savepoint) {
      db.exec(`ROLLBACK TO ${savepoint}`);
      db.exec(`RELEASE ${savepoint}`);
    } else db.exec("ROLLBACK");
    throw error;
  }
}
export function customers(db: DatabaseSync, user: User) {
  return db
    .prepare(
      `SELECT * FROM customers ${user.customer_id ? "WHERE id=?" : ""} ORDER BY name`,
    )
    .all(...(user.customer_id ? [user.customer_id] : []))
    .map((r) => ({ ...r, phone: storedPhone(String(r.phone)) })) as Customer[];
}
export function warehouseAddress(raw: string): Address {
  const data = JSON.parse(raw);
  return { ...data, phone: storedPhone(data.phone) };
}

export function warehouses(db: DatabaseSync, user: User) {
  return db
    .prepare(
      `SELECT * FROM warehouses ${user.customer_id ? "WHERE customer_id=?" : ""} ORDER BY name`,
    )
    .all(...(user.customer_id ? [user.customer_id] : []))
    .map((r) => ({
      ...r,
      details: warehouseAddress(String(r.details)),
    })) as Warehouse[];
}
function customerAccess(db: DatabaseSync, user: User, id: string) {
  if (user.customer_id && user.customer_id !== id)
    throw new InputError("Customer not found.", 404);
  if (!db.prepare("SELECT id FROM customers WHERE id=? AND active=1").get(id))
    throw new InputError("Choose an active customer.");
}
export function saveCustomer(db: DatabaseSync, user: User, input: unknown) {
  writable(user);
  if (user.customer_id)
    throw new InputError("Cloudhandz staff manage customer accounts.", 403);
  const v = record(input),
    a = address(v),
    email = text(v.email, "Email", 160).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new InputError("Enter a valid email.");
  const id = v.id ? text(v.id, "Customer ID") : randomUUID();
  const active = v.active === 0 ? 0 : 1;
  return transaction(db, () => {
    if (v.id) {
      const result = db
        .prepare(
          "UPDATE customers SET name=?,email=?,phone=?,address=?,city=?,state=?,pincode=?,active=?,revision=revision+1 WHERE id=? AND revision=?",
        )
        .run(
          a.name,
          email,
          a.phone,
          a.address,
          a.city,
          a.state,
          a.pincode,
          active,
          id,
          Number(v.revision),
        );
      if (!result.changes)
        throw new InputError("Customer changed. Reload before saving.", 409);
      // The archive trigger revokes customer and switched staff sessions together.
    } else
      db.prepare(
        "INSERT INTO customers(id,name,email,phone,address,city,state,pincode,active) VALUES (?,?,?,?,?,?,?,?,?)",
      ).run(
        id,
        a.name,
        email,
        a.phone,
        a.address,
        a.city,
        a.state,
        a.pincode,
        active,
      );
    db.prepare(
      "INSERT INTO audit_events(user_id,action,created_at) VALUES (?,?,?)",
    ).run(user.id, `customer_saved:${id}`, Date.now());
    return id;
  });
}
export function saveWarehouse(db: DatabaseSync, user: User, input: unknown) {
  writable(user);
  const v = record(input),
    a = address(v),
    customerId = text(v.customer_id, "Customer"),
    code = text(v.code, "Warehouse code", 30).toUpperCase();
  if (!/^[A-Z0-9_-]+$/.test(code))
    throw new InputError("Warehouse code accepts letters, digits, _ and -.");
  const id = v.id ? text(v.id, "Warehouse ID") : randomUUID();
  return transaction(db, () => {
    customerAccess(db, user, customerId);
    if (v.id) {
      const old = db
        .prepare("SELECT customer_id FROM warehouses WHERE id=?")
        .get(id);
      if (!old || (user.customer_id && old.customer_id !== user.customer_id))
        throw new InputError("Warehouse not found.", 404);
      if (
        old.customer_id !== customerId &&
        db.prepare("SELECT id FROM orders WHERE warehouse_id=? LIMIT 1").get(id)
      )
        throw new InputError(
          "A warehouse used by orders cannot be reassigned.",
          409,
        );
      const result = db
        .prepare(
          "UPDATE warehouses SET name=?,code=?,city=?,customer_id=?,details=?,active=?,revision=revision+1 WHERE id=? AND revision=?",
        )
        .run(
          a.name,
          code,
          a.city,
          customerId,
          JSON.stringify(a),
          v.active === 0 ? 0 : 1,
          id,
          Number(v.revision),
        );
      if (!result.changes)
        throw new InputError("Warehouse changed. Reload before saving.", 409);
    } else
      db.prepare(
        "INSERT INTO warehouses(id,name,code,city,customer_id,details,active) VALUES (?,?,?,?,?,?,?)",
      ).run(
        id,
        a.name,
        code,
        a.city,
        customerId,
        JSON.stringify(a),
        v.active === 0 ? 0 : 1,
      );
    db.prepare(
      "INSERT INTO audit_events(user_id,action,created_at) VALUES (?,?,?)",
    ).run(user.id, `warehouse_saved:${id}`, Date.now());
    return id;
  });
}
export function validateMeasurements(p: Record<string, unknown>) {
  const result = {} as Parcel;
  if (p.volumetric_kg !== undefined) {
    const kg = text(p.volumetric_kg, "Volumetric weight", 10);
    if (!/^\d+(\.\d{1,3})?$/.test(kg) || Number(kg) <= 0 || Number(kg) > 25000)
      throw new InputError("Volumetric weight must be 0.001–25,000 kg with up to three decimal places.");
    result.volumetric_kg = kg;
  }
  for (const key of ["weight", "length", "width", "height"] as const) {
    const val = text(p[key], `Package ${key}`, 10);
    if (
      !/^\d+(\.\d{1,3})?$/.test(val) ||
      Number(val) <= 0 ||
      Number(val) > (key === "weight" ? 1000 : 500)
    )
      throw new InputError(
        `Package ${key} must be positive and at most ${key === "weight" ? "1000 kg" : "500 cm"}.`,
      );
    result[key] = val;
  }
  return result;
}

export function parseShipmentMode(value: unknown) {
  const mode = text(value ?? "", "Shipment mode", 20, false);
  const match = shipmentModes.find((m) => m.toLowerCase() === mode.toLowerCase());
  if (mode && !match)
    throw new InputError("Shipment mode must be DP, Train, Surface or Cargo.");
  return match;
}

export function validateOrder(
  db: DatabaseSync,
  user: User,
  input: unknown,
  options?: { allowInactiveRefs?: boolean },
): { data: OrderData; total: number } {
  const allowInactiveRefs = options?.allowInactiveRefs === true;
  const v = record(input);
  const customerId = text(v.customer_id, "Customer");
  customerAccess(db, user, customerId);
  const warehouseId = text(v.warehouse_id, "Pickup warehouse");
  const warehouse = db
    .prepare(
      "SELECT * FROM warehouses WHERE id=? AND customer_id=? AND active=1",
    )
    .get(warehouseId, customerId);
  if (!warehouse)
    throw new InputError(
      "Choose an active pickup warehouse belonging to this customer.",
    );
  address(warehouseAddress(String(warehouse.details)));
  const reference = text(v.reference, "Order reference", 60);
  if (!/^[\w.-]+$/.test(reference))
    throw new InputError("Reference accepts letters, digits, _, . and -.");
  if (!["prepaid", "cod"].includes(String(v.payment_mode)))
    throw new InputError("Choose prepaid or COD.");
  if (!Array.isArray(v.items) || !v.items.length || v.items.length > 100)
    throw new InputError("Include 1–100 items.");
  let total = 0;
  const items = v.items.map((raw) => {
    const item = record(raw);
    const quantity = itemQuantity(item.quantity);
    const price = text(item.price, "Unit price", 12),
      unit = money(price);
    total += quantity * unit;
    const hsn = text(item.hsn ?? "", "HSN", 8, false);
    if (hsn && !/^\d{4}(\d{2}){0,2}$/.test(hsn))
      throw new InputError("HSN must contain 4, 6 or 8 digits.");
    const product_id = text(item.product_id ?? "", "Product ID", 60, false);
    const tax = text(item.tax ?? "", "Product tax", 12, false);
    if (tax) money(tax, "Product tax");
    const discount = text(item.discount ?? "", "Product discount", 12, false);
    if (discount) money(discount, "Product discount");
    const itemWeight = text(item.weight ?? "", "Item weight", 10, false);
    if (
      itemWeight &&
      (!/^\d+(\.\d{1,3})?$/.test(itemWeight) ||
        Number(itemWeight) <= 0 ||
        Number(itemWeight) > 1000)
    )
      throw new InputError("Item weight must be positive and at most 1000 kg.");
    const itemLength = text(item.length ?? "", "Item length", 10, false);
    const itemWidth = text(item.width ?? "", "Item width", 10, false);
    const itemHeight = text(item.height ?? "", "Item height", 10, false);
    const itemDims = [itemLength, itemWidth, itemHeight];
    if (itemDims.some(Boolean)) {
      if (
        !itemDims.every(
          (d) =>
            /^\d+(\.\d{1,3})?$/.test(d) && Number(d) > 0 && Number(d) <= 500,
        )
      )
        throw new InputError(
          "Item dimensions must supply length, width and height together (positive, up to 500 cm).",
        );
    }
    const description = text(
      item.description ?? "",
      "Product description",
      250,
      false,
    );
    return {
      name: text(item.name, "Product name", 120),
      sku: text(item.sku ?? "", "SKU", 60, false),
      hsn,
      quantity,
      price,
      ...(product_id ? { product_id } : {}),
      ...(tax ? { tax } : {}),
      ...(discount ? { discount } : {}),
      ...(itemWeight ? { weight: itemWeight } : {}),
      ...(itemLength ? { length: itemLength, width: itemWidth, height: itemHeight } : {}),
      ...(description ? { description } : {}),
    };
  });
  if (total > 100000000000 || !Number.isSafeInteger(total))
    throw new InputError("Order total exceeds the supported limit.");
  if (
    !Array.isArray(v.packages) ||
    !v.packages.length ||
    v.packages.length > 20
  )
    throw new InputError("Include 1–20 packages.");
  const packages = v.packages.map((raw) => {
    const p = record(raw);
    const result = validateMeasurements(p);
    const box_no = text(p.box_no ?? "", "Box number", 40, false);
    const box_type = text(p.box_type ?? "", "Box type", 40, false);
    const package_id = text(p.package_id ?? "", "Package profile", 80, false);
    if (package_id) {
      const cat = db
        .prepare(
          "SELECT id, active FROM package_catalog WHERE id=? AND customer_id=?",
        )
        .get(package_id, customerId) as { id: string; active: number } | undefined;
      if (!cat)
        throw new InputError("Selected package profile was not found for this customer.");
      if (!cat.active && !allowInactiveRefs)
        throw new InputError("Selected package profile is inactive. Choose an active package.");
      result.package_id = package_id;
    }
    const tare_kg = text(p.tare_kg ?? "", "Package tare weight", 10, false);
    if (tare_kg) {
      if (
        !/^\d+(\.\d{1,3})?$/.test(tare_kg) ||
        Number(tare_kg) < 0 ||
        Number(tare_kg) >= Number(result.weight)
      )
        throw new InputError(
          "Package tare weight must be non-negative and less than measured gross weight.",
        );
      result.tare_kg = tare_kg;
    }
    const weightBasisRaw = text(p.weight_basis ?? "", "Weight basis", 20, false);
    if (weightBasisRaw) {
      if (weightBasisRaw !== "gross" && weightBasisRaw !== "calculated")
        throw new InputError("Weight basis must be gross or calculated.");
      result.weight_basis = weightBasisRaw;
    }
    if (box_no) result.box_no = box_no;
    if (box_type) result.box_type = box_type;
    return result;
  });
  const carrier = text(v.carrier ?? "No preference", "Preferred carrier", 40);
  if (!(carriers as readonly string[]).includes(carrier))
    throw new InputError("Choose a supported carrier preference.");
  const shipping = v.shipping ? shippingDetails(v.shipping) : undefined;
  if (
    shipping?.country !== undefined &&
    shipping.country !== "IN" &&
    items.some((i) => !i.hsn)
  )
    throw new InputError("International shipment items need an HS/HSN code.");
  const store_name = text(v.store_name ?? "", "Store name", 80, false);
  const shipmentTypeRaw = (
    text(v.shipment_type ?? "", "Shipment type", 20, false) || "parcel"
  ).toLowerCase();
  if (!["parcel", "document"].includes(shipmentTypeRaw))
    throw new InputError("Shipment type must be parcel or document.");
  const shipment_mode = parseShipmentMode(v.shipment_mode);

  // Optional COD collection amount (distinct from order total / invoice total / declared value).
  const codAmountRaw = text(v.cod_amount ?? "", "COD collection amount", 15, false);
  const codAmountPaise = codAmountRaw
    ? moneyTotal(codAmountRaw, "COD collection amount")
    : 0;
  if (codAmountRaw) {
    if (String(v.payment_mode) !== "cod")
      throw new InputError("COD collection amount applies only to COD orders.");
    if (codAmountPaise <= 0)
      throw new InputError("COD collection amount must be greater than zero.");
  }

  // Optional seller override, saved delivery address, and separate RTO address.
  const seller_override =
    v.seller_override && typeof v.seller_override === "object"
      ? address(v.seller_override, "IN")
      : undefined;
  const delivery_address_id = text(
    v.delivery_address_id ?? "",
    "Saved delivery address",
    80,
    false,
  );
  if (delivery_address_id) {
    const savedDelivery = db
      .prepare(
        "SELECT id, active FROM address_book WHERE id=? AND customer_id=?",
      )
      .get(delivery_address_id, customerId) as
      | { id: string; active: number }
      | undefined;
    if (!savedDelivery)
      throw new InputError("Saved delivery address was not found for this customer.");
    if (!savedDelivery.active && !allowInactiveRefs)
      throw new InputError("Deactivated delivery address cannot be used for new orders.");
  }
  const rto_address_id = text(
    v.rto_address_id ?? "",
    "Saved RTO address",
    80,
    false,
  );
  let rto_address: Address | undefined =
    v.rto_address && typeof v.rto_address === "object"
      ? address(v.rto_address, "IN")
      : undefined;
  if (rto_address_id) {
    const savedRto = db
      .prepare(
        `SELECT id, active, role, contact_name, company_name, line1, line2, line3,
                city, state, pincode, phone, email, tax_id
         FROM address_book WHERE id=? AND customer_id=?`,
      )
      .get(rto_address_id, customerId) as
      | {
          id: string;
          active: number;
          role: string;
          contact_name: string;
          company_name: string;
          line1: string;
          line2: string;
          line3: string;
          city: string;
          state: string;
          pincode: string;
          phone: string;
          email: string;
          tax_id: string;
        }
      | undefined;
    if (!savedRto || !["rto", "return", "pickup"].includes(savedRto.role))
      throw new InputError("Choose a valid RTO, return or pickup address for this customer.");
    if (!savedRto.active && !allowInactiveRefs)
      throw new InputError("Deactivated RTO address cannot be used for new bookings.");
    if (!rto_address) {
      const street = [savedRto.line1, savedRto.line2, savedRto.line3]
        .filter(Boolean)
        .join(", ");
      rto_address = address({
        name: savedRto.contact_name,
        phone: storedPhone(savedRto.phone),
        address: street,
        city: savedRto.city,
        state: savedRto.state,
        pincode: savedRto.pincode,
        ...(savedRto.company_name ? { company: savedRto.company_name } : {}),
        ...(savedRto.email ? { email: savedRto.email } : {}),
        ...(savedRto.tax_id ? { tax_id: savedRto.tax_id } : {}),
      });
    }
  }

  // Normalize single or multiple invoices using integer paise and single currency.
  const orderCurrency = shipping?.currency || "INR";
  const isDomestic = !shipping || shipping.country === "IN";
  let invoices: OrderInvoice[];
  if (Array.isArray(v.invoices) && v.invoices.length > 0) {
    if (v.invoices.length > 20)
      throw new InputError("Include 1–20 invoices per order.");
    const seenInv = new Set<string>();
    let batchCurrency = "";
    invoices = v.invoices.map((rawInv, idx) => {
      const inv = record(rawInv);
      const invNo = text(inv.invoice_number, `Invoice ${idx + 1} number`, 60);
      const invKey = invNo.toLowerCase();
      if (seenInv.has(invKey))
        throw new InputError(`Duplicate invoice number "${invNo}" within this order.`);
      seenInv.add(invKey);
      const invDate = date(inv.invoice_date, `Invoice ${idx + 1} date`);
      const amountStr = text(inv.amount, `Invoice ${idx + 1} value`, 15);
      const amountPaise = moneyTotal(amountStr, `Invoice ${idx + 1} value`);
      const currency = text(
        inv.currency ?? orderCurrency,
        `Invoice ${idx + 1} currency`,
        3,
      ).toUpperCase();
      if (!declaredCurrencies.includes(currency))
        throw new InputError(`Invoice ${idx + 1} uses an unsupported currency.`);
      if (isDomestic && currency !== "INR")
        throw new InputError("Domestic order invoices must use INR.");
      if (batchCurrency && batchCurrency !== currency)
        throw new InputError("Do not combine incompatible currencies across invoices on one order.");
      batchCurrency = currency;
      const ewbNo = text(inv.ewaybill_no ?? "", `Invoice ${idx + 1} e-waybill`, 40, false);
      if (ewbNo && !/^[A-Za-z0-9_-]+$/.test(ewbNo))
        throw new InputError("E-waybill number accepts letters, digits, _ and -.");
      const ewbDate = inv.ewaybill_date
        ? date(inv.ewaybill_date, `Invoice ${idx + 1} e-waybill date`)
        : "";
      const refNote = text(
        inv.reference_note ?? "",
        `Invoice ${idx + 1} reference`,
        120,
        false,
      );
      return {
        invoice_number: invNo,
        invoice_date: invDate,
        amount: (amountPaise / 100).toFixed(2),
        amount_paise: amountPaise,
        currency,
        ...(ewbNo ? { ewaybill_no: ewbNo } : {}),
        ...(ewbDate ? { ewaybill_date: ewbDate } : {}),
        ...(refNote ? { reference_note: refNote } : {}),
      };
    });
  } else {
    const ewaybill_no = text(v.ewaybill_no ?? "", "E-waybill number", 40, false);
    if (ewaybill_no && !/^[A-Za-z0-9_-]+$/.test(ewaybill_no))
      throw new InputError("E-waybill number accepts letters, digits, _ and -.");
    const ewaybill_date = v.ewaybill_date
      ? date(v.ewaybill_date, "E-waybill date")
      : "";
    const invNo = text(v.invoice_number, "Invoice number", 60);
    const invDate = date(v.invoice_date, "Invoice date");
    if (isDomestic && orderCurrency !== "INR")
      throw new InputError("Domestic order invoices must use INR.");
    invoices = [
      {
        invoice_number: invNo,
        invoice_date: invDate,
        amount: (total / 100).toFixed(2),
        amount_paise: total,
        currency: "INR", // The implicit amount is the INR product total.
        ...(ewaybill_no ? { ewaybill_no } : {}),
        ...(ewaybill_date ? { ewaybill_date } : {}),
      },
    ];
  }

  const primaryInv = invoices[0];
  const ewaybill_no = primaryInv.ewaybill_no || "";
  const ewaybill_date = primaryInv.ewaybill_date || "";
  const external_awb = text(
    v.external_awb ?? "",
    "Pre-assigned tracking number",
    60,
    false,
  );
  if (external_awb && !/^[A-Za-z0-9_-]+$/.test(external_awb))
    throw new InputError("Tracking number accepts letters, digits, _ and -.");
  const parcelRefInput = text(
    v.parcel_reference ?? "",
    "Parcel reference",
    60,
    false,
  );
  if (parcelRefInput && !/^[\w.-]+$/.test(parcelRefInput))
    throw new InputError(
      "Parcel reference accepts letters, digits, _, . and -.",
    );
  const sourceRaw = text(v.order_source ?? "", "Order source", 20, false);
  const order_source =
    sourceRaw === "manual" ||
    sourceRaw === "import" ||
    sourceRaw === "channel" ||
    sourceRaw === "transform"
      ? sourceRaw
      : undefined;
  const tagsInput = Array.isArray(v.tags)
    ? [...new Set(v.tags.map((t) => text(t, "Tag", 32, false)).filter(Boolean))]
    : undefined;
  if (tagsInput && tagsInput.length > 10)
    throw new InputError("At most 10 tags per order are supported.");
  if (tagsInput?.some((t) => !/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,31}$/.test(t)))
    throw new InputError("Tags must start with a letter or digit and use at most 32 safe characters.");

  const data: OrderData = {
    ...(shipping ? { shipping } : {}),
    ...(order_source ? { order_source } : {}),
    ...(store_name ? { store_name } : {}),
    ...(shipmentTypeRaw === "document" ? { shipment_type: "document" } : {}),
    ...(shipment_mode ? { shipment_mode } : {}),
    ...(ewaybill_no ? { ewaybill_no } : {}),
    ...(ewaybill_date ? { ewaybill_date } : {}),
    ...(external_awb ? { external_awb } : {}),
    ...(codAmountRaw ? { cod_amount: (codAmountPaise / 100).toFixed(2) } : {}),
    ...(seller_override ? { seller_override } : {}),
    ...(delivery_address_id ? { delivery_address_id } : {}),
    ...(rto_address_id ? { rto_address_id } : {}),
    ...(rto_address ? { rto_address } : {}),
    ...(tagsInput && tagsInput.length ? { tags: tagsInput } : {}),
    reference,
    customer_id: customerId,
    warehouse_id: warehouseId,
    payment_mode: String(v.payment_mode),
    recipient: address(v.recipient, shipping?.country),
    items,
    packages,
    invoices,
    invoice_number: primaryInv.invoice_number,
    invoice_date: primaryInv.invoice_date,
    carrier,
    notes: multilineText(v.notes ?? "", "Notes", 500, false),
  };
  return { data, total };
}
export function storedOrder(data: OrderData) {
  if (data.recipient) data.recipient.phone = storedPhone(data.recipient.phone, data.shipping?.country);
  if (data.seller_override) data.seller_override.phone = storedPhone(data.seller_override.phone);
  if (data.rto_address) data.rto_address.phone = storedPhone(data.rto_address.phone);
  return data;
}

export function getOrder(db: DatabaseSync, user: User, id: string): Order {
  const row = db
    .prepare(
      `SELECT * FROM orders WHERE id=? ${user.customer_id ? "AND customer_id=?" : ""}`,
    )
    .get(id, ...(user.customer_id ? [user.customer_id] : []));
  if (!row) throw new InputError("Order not found.", 404);
  const parsed = storedOrder(JSON.parse(String(row.details)));
  // Keep details.tags synchronized with the authoritative order_tags table.
  const liveTags = db
    .prepare("SELECT tag FROM order_tags WHERE order_id=? ORDER BY created_at ASC, tag ASC")
    .all(String(row.id))
    .map((r) => String(r.tag));
  if (liveTags.length > 0) {
    parsed.tags = liveTags;
  } else {
    delete parsed.tags;
  }
  return { ...row, details: parsed } as Order;
}
function event(
  db: DatabaseSync,
  user: User,
  id: string,
  action: string,
  note = "",
  at = Date.now(),
) {
  db.prepare(
    "INSERT INTO order_events(order_id,user_id,action,note,created_at) VALUES (?,?,?,?,?)",
  ).run(id, user.id, action, note, at);
}
export function requireNoPendingBooking(db: DatabaseSync, orderId: string) {
  if (db.prepare("SELECT 1 FROM booking_attempts WHERE order_id=? AND outcome='pending'").get(orderId))
    throw new InputError("Booking pending. Reconcile this order before making changes.", 409);
}

function editable(db: DatabaseSync, order: Order) {
  requireNoPendingBooking(db, order.id);
  if (
    !["new", "unprocessed"].includes(order.status) ||
    db
      .prepare(
        "SELECT id FROM shipments WHERE order_id=? AND status<>'cancelled' LIMIT 1",
      )
      .get(order.id)
  )
    throw new InputError(
      "Only unbooked new or unprocessed orders can be changed.",
      409,
    );
}
export function generateUniqueOrderCode(
  db: DatabaseSync,
  customerId: string,
  column: "reference" | "parcel_reference",
  prefix: string,
) {
  const stamp = businessDate().replaceAll("-", "");
  const query = db.prepare(
    `SELECT id FROM orders WHERE lower(${column})=lower(?) AND customer_id IS ?`,
  );
  for (let attempt = 0; attempt < 16; attempt++) {
    const candidate = `${prefix}-${stamp}-${randomBytes(3).toString("hex").toUpperCase()}`;
    if (!query.get(candidate, customerId)) return candidate;
  }
  throw new InputError("Unable to allocate a unique reference right now.", 500);
}
export function generateOrderNumbers(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  const customerId = text(v.customer_id, "Customer");
  customerAccess(db, user, customerId);
  return {
    reference: generateUniqueOrderCode(db, customerId, "reference", "AVN"),
    parcel_reference: generateUniqueOrderCode(
      db,
      customerId,
      "parcel_reference",
      "PRC",
    ),
  };
}
export function saveOrder(
  db: DatabaseSync,
  user: User,
  input: unknown,
  id?: string,
) {
  writable(user);
  return transaction(db, () => {
    const v = record(input),
      old = id ? getOrder(db, user, id) : null;
    if (old) {
      editable(db, old);
      if (old.revision !== Number(v.revision))
        throw new InputError("Order changed. Reload before editing.", 409);
    }
    const customerIdForGen =
      typeof v.customer_id === "string" ? v.customer_id.trim() : "";
    const autoRef =
      !old &&
      v.auto_reference === true &&
      !String(v.reference ?? "").trim() &&
      customerIdForGen
        ? generateUniqueOrderCode(db, customerIdForGen, "reference", "AVN")
        : v.reference;
    let preservedSource: OrderData["order_source"] | undefined;
    if (old) {
      const explicit = (old.details as OrderData)?.order_source;
      if (
        explicit === "manual" ||
        explicit === "import" ||
        explicit === "channel" ||
        explicit === "transform"
      ) {
        preservedSource = explicit;
      } else if (
        db
          .prepare("SELECT 1 FROM channel_events WHERE order_id=? LIMIT 1")
          .get(old.id)
      ) {
        preservedSource = "channel";
      } else if (
        db
          .prepare("SELECT 1 FROM order_links WHERE target_id=? LIMIT 1")
          .get(old.id)
      ) {
        preservedSource = "transform";
      }
    }
    const { data, total } = validateOrder(db, user, {
      ...v,
      reference: autoRef,
      order_source: old ? preservedSource ?? "manual" : v.order_source ?? "manual",
    });
    if (
      db
        .prepare(
          "SELECT id FROM orders WHERE lower(reference)=lower(?) AND customer_id IS ? AND id<>?",
        )
        .get(data.reference, data.customer_id, id || "")
    )
      throw new InputError(
        "That order reference already exists. Use a unique reference.",
        409,
      );
    const suppliedParcelRef = text(
      v.parcel_reference ?? "",
      "Parcel reference",
      60,
      false,
    );
    const parcelReference =
      suppliedParcelRef ||
      (old?.parcel_reference
        ? old.parcel_reference
        : generateUniqueOrderCode(
            db,
            data.customer_id,
            "parcel_reference",
            "PRC",
          ));
    if (
      parcelReference &&
      db
        .prepare(
          "SELECT id FROM orders WHERE lower(parcel_reference)=lower(?) AND customer_id IS ? AND id<>?",
        )
        .get(parcelReference, data.customer_id, id || "")
    )
      throw new InputError(
        "That parcel reference already exists. Use a unique parcel reference.",
        409,
      );
    const orderId = id || randomUUID();
    const merchant = db
      .prepare("SELECT name FROM customers WHERE id=?")
      .get(data.customer_id)!;
    if (old && old.customer_id && old.customer_id !== data.customer_id)
      throw new InputError(
        "An existing order cannot move between customers.",
        409,
      );
    const now = Date.now();
    if (old)
      db.prepare(
        "UPDATE orders SET reference=?,parcel_reference=?,customer=?,destination=?,warehouse_id=?,customer_id=?,payment_mode=?,amount_paise=?,details=?,revision=revision+1,updated_at=? WHERE id=?",
      ).run(
        data.reference,
        parcelReference,
        String(merchant.name),
        data.recipient.city,
        data.warehouse_id,
        data.customer_id,
        data.payment_mode,
        total,
        JSON.stringify(data),
        now,
        orderId,
      );
    else
      db.prepare(
        "INSERT INTO orders(id,reference,parcel_reference,customer,destination,warehouse_id,customer_id,status,payment_mode,amount_paise,created_date,synthetic,details,updated_at,creation_seq) VALUES (?,?,?,?,?,?,?,'new',?,?,?,0,?,?,(SELECT COALESCE(MAX(creation_seq),0)+1 FROM orders))",
      ).run(
        orderId,
        data.reference,
        parcelReference,
        String(merchant.name),
        data.recipient.city,
        data.warehouse_id,
        data.customer_id,
        data.payment_mode,
        total,
        businessDate(new Date(now)),
        JSON.stringify(data),
        now,
      );
    // Sync normalized order_invoices atomically inside the order transaction.
    db.prepare("DELETE FROM order_invoices WHERE order_id=?").run(orderId);
    const invStmt = db.prepare(
      `INSERT INTO order_invoices(
         id,order_id,invoice_number,invoice_date,amount_paise,currency,
         ewaybill_no,ewaybill_date,reference_note,position,created_at
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    );
    for (const [position, inv] of (data.invoices || []).entries()) {
      invStmt.run(
        randomUUID(),
        orderId,
        inv.invoice_number,
        inv.invoice_date,
        inv.amount_paise ?? moneyTotal(inv.amount),
        inv.currency || "INR",
        inv.ewaybill_no || "",
        inv.ewaybill_date || "",
        inv.reference_note || "",
        position,
        now,
      );
    }
    if (Array.isArray(v.tags)) {
      db.prepare("DELETE FROM order_tags WHERE order_id=?").run(orderId);
      const tagStmt = db.prepare(
        "INSERT OR IGNORE INTO order_tags(order_id,tag,created_by,created_at) VALUES (?,?,?,?)",
      );
      for (const tag of data.tags || []) {
        tagStmt.run(orderId, tag, user.id, now);
      }
    }
    event(
      db,
      user,
      orderId,
      old ? "updated" : "created",
      (data.invoices?.length || 1) > 1
        ? `${data.invoices!.length} invoices recorded`
        : "",
      now,
    );
    return orderId;
  });
}
export function changeOrder(
  db: DatabaseSync,
  user: User,
  id: string,
  action: string,
  revision: number,
  note: string,
) {
  writable(user);
  return transaction(db, () => {
    const order = getOrder(db, user, id);
    editable(db, order);
    if (order.revision !== revision)
      throw new InputError("Order changed. Reload before taking action.", 409);
    const status =
      action === "cancel"
        ? "cancelled"
        : action === "hold"
          ? "unprocessed"
          : action === "ready"
            ? "new"
            : null;
    if (!status) throw new InputError("Unknown order action.");
    const reason = text(note, "Reason", 250);
    db.prepare(
      "UPDATE orders SET status=?,revision=revision+1,updated_at=? WHERE id=?",
    ).run(status, Date.now(), id);
    event(db, user, id, action, reason);
    return id;
  });
}
export function orderInvoices(db: DatabaseSync, user: User, id: string) {
  getOrder(db, user, id);
  return db
    .prepare(
      `SELECT id,invoice_number,invoice_date,amount_paise,currency,ewaybill_no,ewaybill_date,reference_note,position
       FROM order_invoices WHERE order_id=? ORDER BY position ASC, id ASC`,
    )
    .all(id)
    .map((r) => ({
      id: String(r.id),
      invoice_number: String(r.invoice_number),
      invoice_date: String(r.invoice_date),
      amount_paise: Number(r.amount_paise),
      amount: (Number(r.amount_paise) / 100).toFixed(2),
      currency: String(r.currency),
      ewaybill_no: String(r.ewaybill_no || ""),
      ewaybill_date: String(r.ewaybill_date || ""),
      reference_note: String(r.reference_note || ""),
      position: Number(r.position || 0),
    }));
}
export function orderEvents(db: DatabaseSync, user: User, id: string) {
  getOrder(db, user, id);
  return db
    .prepare(
      "SELECT action,note,created_at FROM order_events WHERE order_id=? ORDER BY id DESC",
    )
    .all(id);
}
export type BulkSearchSummary = {
  mode: "order_ids" | "trip_ids";
  requested: number;
  unique_count: number;
  matched_tokens: string[];
  unmatched: string[];
  duplicates: string[];
  invalid: string[];
  ambiguous: { token: string; customers: string[]; count: number }[];
  truncated: boolean;
};

export type OrderTabCounts = {
  all: number;
  new: number;
  unprocessed: number;
  shipped: number;
  cancelled: number;
  cod: number;
};

export const ORDER_SOURCE_SQL = `CASE
  WHEN o.synthetic=1 THEN 'sample'
  WHEN COALESCE(json_extract(o.details,'$.order_source'),'')<>'' THEN json_extract(o.details,'$.order_source')
  WHEN EXISTS(SELECT 1 FROM channel_events ce WHERE ce.order_id=o.id) THEN 'channel'
  WHEN EXISTS(SELECT 1 FROM order_links ol WHERE ol.target_id=o.id) THEN 'transform'
  ELSE 'manual'
END`;

function likePattern(raw: string) {
  return "%" + raw.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
}

function parseClockTime(raw: string, label: string) {
  const clean = text(raw, label, 5);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(clean))
    throw new InputError(`${label} must use HH:mm (24-hour IST).`);
  return clean;
}

// Shared by order and shipment views. The shipment alias must be s.
export const SHIPMENT_PICKUP_STATUS_SQL = `COALESCE(
  (SELECT p.status FROM pickup_requests p WHERE EXISTS(SELECT 1 FROM json_each(p.shipment_ids_json) WHERE value=s.id) ORDER BY p.created_at DESC,p.rowid DESC LIMIT 1),
  'none'
)`;

export function listOrders(
  db: DatabaseSync,
  user: User & { hideSamples?: boolean },
  params: URLSearchParams,
  exportAll = false,
) {
  const baseClauses = [user.hideSamples ? "o.synthetic=0" : "1=1"];
  const baseValues: SQLInputValue[] = [];
  if (user.customer_id) {
    baseClauses.push("o.customer_id=?");
    baseValues.push(user.customer_id);
  }
  const q = (params.get("q") || "").trim().slice(0, 100);
  if (q) {
    baseClauses.push(
      "(o.reference LIKE ? ESCAPE '\\' OR o.parcel_reference LIKE ? ESCAPE '\\' OR o.customer LIKE ? ESCAPE '\\' OR o.destination LIKE ? ESCAPE '\\' OR COALESCE(json_extract(o.details,'$.external_awb'),'') LIKE ? ESCAPE '\\' OR EXISTS(SELECT 1 FROM shipments sh WHERE sh.order_id=o.id AND sh.awb LIKE ? ESCAPE '\\'))",
    );
    const match = likePattern(q);
    baseValues.push(match, match, match, match, match, match);
  }
  const customerFilter = (params.get("customer") || "").trim();
  if (customerFilter && !user.customer_id) {
    baseClauses.push("o.customer_id=?");
    baseValues.push(customerFilter);
  }
  const warehouseFilter = (params.get("warehouse") || "").trim();
  if (warehouseFilter) {
    baseClauses.push("o.warehouse_id=?");
    baseValues.push(warehouseFilter);
  }
  const sourceFilter = (params.get("source") || "").trim().toLowerCase();
  if (sourceFilter === "non_sample") {
    baseClauses.push("o.synthetic=0");
  } else if (sourceFilter) {
    if (!["manual", "import", "channel", "transform", "sample"].includes(sourceFilter))
      throw new InputError("Invalid order source filter.");
    baseClauses.push(`(${ORDER_SOURCE_SQL})=?`);
    baseValues.push(sourceFilter);
  }
  const countryFilter = (params.get("country") || "").trim().toUpperCase();
  if (countryFilter) {
    if (!/^[A-Z]{2}$/.test(countryFilter))
      throw new InputError("Country filter must be a 2-letter ISO code (e.g. IN).");
    baseClauses.push("UPPER(COALESCE(json_extract(o.details,'$.shipping.country'),'IN'))=?");
    baseValues.push(countryFilter);
  }
  const destinationFilter = (params.get("destination") || "").trim().slice(0, 80);
  if (destinationFilter) {
    baseClauses.push("o.destination LIKE ? ESCAPE '\\'");
    baseValues.push(likePattern(destinationFilter));
  }
  const stateFilter = (params.get("state") || "").trim().slice(0, 80);
  if (stateFilter) {
    baseClauses.push("COALESCE(json_extract(o.details,'$.recipient.state'),'') LIKE ? ESCAPE '\\'");
    baseValues.push(likePattern(stateFilter));
  }
  const senderFilter = (params.get("sender") || "").trim().slice(0, 80);
  if (senderFilter) {
    baseClauses.push(
      "(w.name LIKE ? ESCAPE '\\' OR w.code LIKE ? ESCAPE '\\' OR w.city LIKE ? ESCAPE '\\')",
    );
    const match = likePattern(senderFilter);
    baseValues.push(match, match, match);
  }
  const receiverFilter = (params.get("receiver") || "").trim().slice(0, 80);
  if (receiverFilter) {
    baseClauses.push(
      "(COALESCE(json_extract(o.details,'$.recipient.name'),'') LIKE ? ESCAPE '\\' OR COALESCE(json_extract(o.details,'$.recipient.phone'),'') LIKE ? ESCAPE '\\' OR COALESCE(json_extract(o.details,'$.recipient.email'),'') LIKE ? ESCAPE '\\')",
    );
    const match = likePattern(receiverFilter);
    baseValues.push(match, match, match);
  }
  const skuFilter = (params.get("sku") || "").trim().slice(0, 60);
  if (skuFilter) {
    baseClauses.push(
      "EXISTS(SELECT 1 FROM json_each(COALESCE(json_extract(o.details,'$.items'),'[]')) ji WHERE lower(COALESCE(json_extract(ji.value,'$.sku'),'')) LIKE lower(?) ESCAPE '\\')",
    );
    baseValues.push(likePattern(skuFilter));
  }
  const storeFilter = (params.get("store") || "").trim().slice(0, 80);
  if (storeFilter) {
    baseClauses.push("COALESCE(json_extract(o.details,'$.store_name'),'') LIKE ? ESCAPE '\\'");
    baseValues.push(likePattern(storeFilter));
  }
  const tagFilter = (params.get("tag") || "").trim().slice(0, 32);
  if (tagFilter) {
    baseClauses.push(
      "EXISTS(SELECT 1 FROM order_tags ot WHERE ot.order_id=o.id AND lower(ot.tag)=lower(?))",
    );
    baseValues.push(tagFilter);
  }
  const tripFilter = (params.get("trip") || "").trim();
  if (tripFilter) {
    baseClauses.push(
      `EXISTS(SELECT 1 FROM trip_orders tm JOIN trips tr ON tr.id=tm.trip_id WHERE tm.order_id=o.id AND tr.id=? ${user.customer_id ? "AND tr.customer_id=?" : ""})`,
    );
    baseValues.push(tripFilter);
    if (user.customer_id) baseValues.push(user.customer_id);
  }

  const fromDate = params.get("from") ? date(params.get("from"), "from") : "";
  const toDate = params.get("to") ? date(params.get("to"), "to") : "";
  const fromTime = params.get("from_time")
    ? parseClockTime(params.get("from_time")!, "Start time")
    : "";
  const toTime = params.get("to_time")
    ? parseClockTime(params.get("to_time")!, "End time")
    : "";
  if (fromTime && !fromDate)
    throw new InputError("Choose a start date before filtering by start time.");
  if (toTime && !toDate)
    throw new InputError("Choose an end date before filtering by end time.");
  if (fromDate && toDate && fromDate > toDate)
    throw new InputError("Start date must be before end date.");
  if (fromDate && toDate && fromDate === toDate && fromTime && toTime && fromTime > toTime)
    throw new InputError("Start time must not follow end time on the same day.");

  const createdMsSql =
    "COALESCE((SELECT MIN(oe.created_at) FROM order_events oe WHERE oe.order_id=o.id AND oe.action='created'), CAST(strftime('%s', o.created_date || 'T00:00:00+05:30') AS INTEGER) * 1000)";
  if (fromDate) {
    baseClauses.push("o.created_date>=?");
    baseValues.push(fromDate);
    if (fromTime) {
      baseClauses.push(`${createdMsSql}>=?`);
      baseValues.push(Date.parse(`${fromDate}T${fromTime}:00+05:30`));
    }
  }
  if (toDate) {
    baseClauses.push("o.created_date<=?");
    baseValues.push(toDate);
    if (toTime) {
      baseClauses.push(`${createdMsSql}<=?`);
      baseValues.push(Date.parse(`${toDate}T${toTime}:59.999+05:30`));
    }
  }

  let bulkSummary: BulkSearchSummary | null = null;
  const rawBulk = (params.get("ids") || "").trim();
  const bulkModeRaw = (params.get("bulk_mode") || "order_ids").trim();
  if (bulkModeRaw !== "order_ids" && bulkModeRaw !== "trip_ids")
    throw new InputError("Bulk search mode must be order_ids or trip_ids.");
  if (rawBulk) {
    const parsed = parseIdentifierList(rawBulk, 500);
    const scopeWhere = user.customer_id
      ? "AND o.customer_id=?"
      : customerFilter
        ? "AND o.customer_id=?"
        : "";
    const scopeVal: SQLInputValue[] = user.customer_id
      ? [user.customer_id]
      : customerFilter
        ? [customerFilter]
        : [];
    const matchedTokens = new Set<string>();
    const ambiguousMap = new Map<
      string,
      { ids: Set<string>; customers: Set<string> }
    >();

    if (bulkModeRaw === "order_ids") {
      if (parsed.unique.length > 0) {
        const lowerTokens = parsed.unique.map((t) => t.toLowerCase());
        const placeholders = lowerTokens.map(() => "?").join(",");
        const found = db
          .prepare(
            `SELECT o.id, o.reference, o.parcel_reference, o.customer
             FROM orders o
             WHERE (lower(o.reference) IN (${placeholders}) OR lower(o.parcel_reference) IN (${placeholders}))
             ${scopeWhere}`,
          )
          .all(...lowerTokens, ...lowerTokens, ...scopeVal) as {
          id: string;
          reference: string;
          parcel_reference: string;
          customer: string;
        }[];
        const matchedIds: string[] = [];
        for (const row of found) {
          matchedIds.push(row.id);
          const refLow = row.reference.toLowerCase();
          const prcLow = (row.parcel_reference || "").toLowerCase();
          for (const tok of parsed.unique) {
            const tLow = tok.toLowerCase();
            if (tLow === refLow || (prcLow && tLow === prcLow)) {
              matchedTokens.add(tok);
              const entry = ambiguousMap.get(tok) || {
                ids: new Set<string>(),
                customers: new Set<string>(),
              };
              entry.ids.add(row.id);
              entry.customers.add(row.customer);
              ambiguousMap.set(tok, entry);
            }
          }
        }
        if (matchedIds.length > 0) {
          const idPlaceholders = matchedIds.map(() => "?").join(",");
          baseClauses.push(`o.id IN (${idPlaceholders})`);
          baseValues.push(...matchedIds);
        } else {
          baseClauses.push("1=0");
        }
      } else {
        baseClauses.push("1=0");
      }
    } else {
      // trip_ids mode
      const tripScopeWhere = user.customer_id
        ? "AND t.customer_id=?"
        : customerFilter
          ? "AND t.customer_id=?"
          : "";
      if (parsed.unique.length > 0) {
        const lowerTokens = parsed.unique.map((t) => t.toLowerCase());
        const placeholders = lowerTokens.map(() => "?").join(",");
        const foundTrips = db
          .prepare(
            `SELECT t.id, t.code, c.name AS customer
             FROM trips t JOIN customers c ON c.id=t.customer_id
             WHERE lower(t.code) IN (${placeholders}) ${tripScopeWhere}`,
          )
          .all(...lowerTokens, ...scopeVal) as {
          id: string;
          code: string;
          customer: string;
        }[];
        const matchedTripIds: string[] = [];
        for (const row of foundTrips) {
          matchedTripIds.push(row.id);
          const codeLow = row.code.toLowerCase();
          for (const tok of parsed.unique) {
            if (tok.toLowerCase() === codeLow) {
              matchedTokens.add(tok);
              const entry = ambiguousMap.get(tok) || {
                ids: new Set<string>(),
                customers: new Set<string>(),
              };
              entry.ids.add(row.id);
              entry.customers.add(row.customer);
              ambiguousMap.set(tok, entry);
            }
          }
        }
        if (matchedTripIds.length > 0) {
          const idPlaceholders = matchedTripIds.map(() => "?").join(",");
          baseClauses.push(
            `EXISTS(SELECT 1 FROM trip_orders tm WHERE tm.order_id=o.id AND tm.trip_id IN (${idPlaceholders}))`,
          );
          baseValues.push(...matchedTripIds);
        } else {
          baseClauses.push("1=0");
        }
      } else {
        baseClauses.push("1=0");
      }
    }

    const ambiguous = [...ambiguousMap.entries()]
      .filter(([, entry]) => entry.ids.size > 1)
      .map(([token, entry]) => ({
        token,
        customers: [...entry.customers].sort(),
        count: entry.ids.size,
      }));

    bulkSummary = {
      mode: bulkModeRaw,
      requested: parsed.tokens.length,
      unique_count: parsed.unique.length,
      matched_tokens: parsed.unique.filter((t) => matchedTokens.has(t)),
      unmatched: parsed.unique.filter((t) => !matchedTokens.has(t)),
      duplicates: parsed.duplicates,
      invalid: parsed.invalid,
      ambiguous,
      truncated: parsed.truncated,
    };
  }

  const fromJoin =
    "FROM orders o LEFT JOIN customers c ON c.id=o.customer_id JOIN warehouses w ON w.id=o.warehouse_id";
  const baseWhere = baseClauses.join(" AND ");
  const tabRow = db
    .prepare(
      `SELECT count(*) AS all_count,
              sum(CASE WHEN o.status='new' THEN 1 ELSE 0 END) AS new_count,
              sum(CASE WHEN o.status='unprocessed' THEN 1 ELSE 0 END) AS unprocessed_count,
              sum(CASE WHEN o.status='shipped' THEN 1 ELSE 0 END) AS shipped_count,
              sum(CASE WHEN o.status='cancelled' THEN 1 ELSE 0 END) AS cancelled_count,
              sum(CASE WHEN o.payment_mode='cod' THEN 1 ELSE 0 END) AS cod_count
       ${fromJoin} WHERE ${baseWhere}`,
    )
    .get(...baseValues) as Record<string, number | null>;
  const tabCounts: OrderTabCounts = {
    all: Number(tabRow?.all_count || 0),
    new: Number(tabRow?.new_count || 0),
    unprocessed: Number(tabRow?.unprocessed_count || 0),
    shipped: Number(tabRow?.shipped_count || 0),
    cancelled: Number(tabRow?.cancelled_count || 0),
    cod: Number(tabRow?.cod_count || 0),
  };

  const clauses = [...baseClauses];
  const values = [...baseValues];
  const statusFilter = (params.get("status") || "").trim();
  if (statusFilter) {
    if (!["new", "unprocessed", "shipped", "cancelled"].includes(statusFilter))
      throw new InputError("Invalid order status filter.");
    clauses.push("o.status=?");
    values.push(statusFilter);
  }
  const paymentFilter = (params.get("payment") || "").trim();
  if (paymentFilter) {
    if (!["prepaid", "cod"].includes(paymentFilter))
      throw new InputError("Invalid payment mode filter.");
    clauses.push("o.payment_mode=?");
    values.push(paymentFilter);
  }

  const where = clauses.join(" AND ");
  const total = Number(
    db.prepare(`SELECT count(*) n ${fromJoin} WHERE ${where}`).get(...values)!
      .n,
  );
  const pageSize = 20;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(
    pages,
    Math.max(1, Math.floor(Number(params.get("page")) || 1)),
  );
  const sorts: Record<string, string> = {
    newest: "o.created_date DESC,o.creation_seq DESC,o.id DESC",
    oldest: "o.created_date,o.creation_seq,o.id",
    reference: "o.reference,o.id",
    value: "o.amount_paise DESC,o.id",
  };
  const sortKey = params.get("sort") || "newest";
  const sort = Object.hasOwn(sorts, sortKey) ? sorts[sortKey] : sorts.newest;
  if (exportAll && total > 10000)
    throw new InputError(
      "Narrow your filters to export at most 10,000 orders.",
    );

  const tagStmt = db.prepare(
    "SELECT tag FROM order_tags WHERE order_id=? ORDER BY lower(tag)",
  );
  const tripStmt = db.prepare(
    `SELECT t.id, t.code, t.name, t.status
     FROM trip_orders m JOIN trips t ON t.id=m.trip_id
     WHERE m.order_id=? ${user.customer_id ? "AND t.customer_id=?" : ""}
     ORDER BY t.updated_at DESC, t.code ASC`,
  );

  const rows = db
    .prepare(
      `SELECT o.*,c.name merchant,w.name warehouse,s.id shipment_id,COALESCE(s.awb,json_extract(o.details,'$.external_awb')) awb,s.status shipment_status,s.carrier shipment_carrier,
        s.substatus shipment_substatus,s.mode shipment_mode,
        CASE WHEN s.status='info_received' AND s.mode='simulator' THEN ${SHIPMENT_PICKUP_STATUS_SQL} END pickup_status,
        (${ORDER_SOURCE_SQL}) AS order_source
      ${fromJoin}
      LEFT JOIN shipments s ON s.id=(SELECT id FROM shipments WHERE order_id=o.id AND direction='forward' AND status<>'cancelled' ORDER BY created_at DESC,id DESC LIMIT 1)
      WHERE ${where} ORDER BY ${sort} LIMIT ? OFFSET ?`,
    )
    .all(
      ...values,
      exportAll ? 10000 : pageSize,
      exportAll ? 0 : (page - 1) * pageSize,
    )
    .map((r) => {
      const id = String(r.id);
      const tags = tagStmt.all(id).map((t) => String(t.tag));
      const trips = (
        user.customer_id ? tripStmt.all(id, user.customer_id) : tripStmt.all(id)
      ).map((t) => ({
        id: String(t.id),
        code: String(t.code),
        name: String(t.name),
        status: String(t.status),
      }));
      return {
        ...r,
        details: storedOrder(JSON.parse(String(r.details))),
        tags,
        trips,
      };
    });
  return {
    rows: rows as unknown as (Order & {
      warehouse: string;
      merchant: string | null;
      shipment_id: string | null;
      awb: string | null;
      shipment_status: string | null;
      shipment_substatus: string | null;
      shipment_mode: string | null;
      pickup_status: string | null;
      shipment_carrier: string | null;
      order_source: string;
      tags: string[];
      trips: { id: string; code: string; name: string; status: string }[];
    })[],
    total,
    page,
    pages,
    tabCounts,
    bulkSummary,
  };
}
