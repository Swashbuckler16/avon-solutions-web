import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { User } from "./auth-core.ts";
import {
  InputError,
  record,
  text,
  multilineText,
  transaction,
  writable,
  type Address,
} from "./orders.ts";

import {
  ADDRESS_ROLES,
  PACKAGE_TYPES,
  type AddressRole,
  type PackageType,
} from "./order-format.ts";
export { ADDRESS_ROLES, PACKAGE_TYPES, type AddressRole, type PackageType };

export type SavedAddress = {
  id: string;
  customer_id: string;
  customer_name?: string;
  label: string;
  role: AddressRole;
  is_default: number;
  contact_name: string;
  company_name: string;
  line1: string;
  line2: string;
  line3: string;
  address_type: "business" | "residential";
  country: string;
  state: string;
  city: string;
  pincode: string;
  phone: string;
  email: string;
  tax_id: string;
  active: number;
  revision: number;
  created_at: number;
  updated_at: number;
};

export type PackageProfile = {
  id: string;
  customer_id: string;
  customer_name?: string;
  name: string;
  code: string;
  package_type: PackageType;
  length_cm: number;
  width_cm: number;
  height_cm: number;
  tare_kg: number;
  max_kg: number;
  unit_system: "metric" | "imperial";
  is_default: number;
  active: number;
  revision: number;
  created_at: number;
  updated_at: number;
};

export type SkuMapping = {
  id: string;
  customer_id: string;
  customer_name?: string;
  sku: string;
  product_name: string;
  hsn: string;
  default_weight_kg: number | null;
  length_cm: number | null;
  width_cm: number | null;
  height_cm: number | null;
  description: string;
  active: number;
  revision: number;
  created_at: number;
  updated_at: number;
};

function requireActiveCustomer(db: DatabaseSync, user: User, customerId: string) {
  if (user.customer_id && user.customer_id !== customerId)
    throw new InputError("Customer not found.", 404);
  if (
    !db
      .prepare("SELECT id FROM customers WHERE id=? AND active=1")
      .get(customerId)
  )
    throw new InputError("Choose an active customer.");
}

function validateCountryCode(raw: unknown): string {
  const country = text(raw ?? "IN", "Country", 2).toUpperCase();
  if (
    !/^[A-Z]{2}$/.test(country) ||
    !new Intl.DisplayNames(["en"], { type: "region", fallback: "none" }).of(
      country,
    )
  )
    throw new InputError("Use a recognized two-letter ISO country code.");
  return country;
}

function positiveDecimal(
  raw: unknown,
  label: string,
  min: number,
  max: number,
  allowZero = false,
): number {
  const s =
    typeof raw === "number" ? String(raw) : text(raw, label, 12);
  if (!/^\d+(\.\d{1,3})?$/.test(s))
    throw new InputError(`${label} must be a non-negative number with at most three decimals.`);
  const n = Number(s);
  if (!Number.isFinite(n) || (allowZero ? n < 0 : n <= 0) || n < min || n > max)
    throw new InputError(`${label} must be between ${min} and ${max}.`);
  return n;
}

function optionalPositiveDecimal(
  raw: unknown,
  label: string,
  max: number,
): number | null {
  if (raw === undefined || raw === null || String(raw).trim() === "")
    return null;
  return positiveDecimal(raw, label, 0.001, max, false);
}

export function addressToSnapshot(
  entry: SavedAddress,
): Address & { tax_id?: string; country?: string } {
  const street = [entry.line1, entry.line2, entry.line3]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(", ");
  return {
    name: entry.contact_name,
    phone: entry.phone,
    address: street,
    city: entry.city,
    state: entry.state,
    pincode: entry.pincode,
    ...(entry.company_name ? { company: entry.company_name } : {}),
    ...(entry.email ? { email: entry.email } : {}),
    ...(entry.tax_id ? { tax_id: entry.tax_id } : {}),
    ...(entry.country && entry.country !== "IN" ? { country: entry.country } : {}),
  };
}

// ---------- ADDRESS BOOK ----------

export function listAddresses(
  db: DatabaseSync,
  user: User,
  options?: {
    customer_id?: string;
    role?: string;
    q?: string;
    activeOnly?: boolean;
  },
): SavedAddress[] {
  const clauses = ["1=1"];
  const values: SQLInputValue[] = [];
  if (user.customer_id) {
    clauses.push("a.customer_id=?");
    values.push(user.customer_id);
  } else if (options?.customer_id) {
    clauses.push("a.customer_id=?");
    values.push(options.customer_id);
  }
  if (options?.role) {
    if (!(ADDRESS_ROLES as readonly string[]).includes(options.role))
      throw new InputError("Invalid address role filter.");
    clauses.push("a.role=?");
    values.push(options.role);
  }
  if (options?.activeOnly) {
    clauses.push("a.active=1");
  }
  if (options?.q?.trim()) {
    const match =
      "%" +
      options.q
        .trim()
        .slice(0, 80)
        .replace(/[\\%_]/g, (c) => "\\" + c) +
      "%";
    clauses.push(
      "(a.label LIKE ? ESCAPE '\\' OR a.contact_name LIKE ? ESCAPE '\\' OR a.company_name LIKE ? ESCAPE '\\' OR a.city LIKE ? ESCAPE '\\' OR a.pincode LIKE ? ESCAPE '\\')",
    );
    values.push(match, match, match, match, match);
  }
  return db
    .prepare(
      `SELECT a.*, c.name AS customer_name
       FROM address_book a JOIN customers c ON c.id=a.customer_id
       WHERE ${clauses.join(" AND ")}
       ORDER BY a.active DESC, a.is_default DESC, a.role ASC, a.label ASC, a.id ASC
       LIMIT 300`,
    )
    .all(...values)
    .map((r) => ({ ...r })) as unknown as SavedAddress[];
}

export function getAddress(
  db: DatabaseSync,
  user: User,
  id: string,
): SavedAddress {
  const row = db
    .prepare(
      `SELECT a.*, c.name AS customer_name
       FROM address_book a JOIN customers c ON c.id=a.customer_id
       WHERE a.id=? ${user.customer_id ? "AND a.customer_id=?" : ""}`,
    )
    .get(id, ...(user.customer_id ? [user.customer_id] : []));
  if (!row) throw new InputError("Saved address not found.", 404);
  return { ...row } as unknown as SavedAddress;
}

export function saveAddress(db: DatabaseSync, user: User, input: unknown) {
  writable(user);
  const v = record(input);
  const customerId = user.customer_id
    ? user.customer_id
    : text(v.customer_id, "Customer");
  if (user.customer_id && v.customer_id && String(v.customer_id) !== user.customer_id)
    throw new InputError("Customer not found.", 404);
  const role = text(v.role, "Address role", 20) as AddressRole;
  if (!(ADDRESS_ROLES as readonly string[]).includes(role))
    throw new InputError("Choose pickup, seller, delivery, return or rto.");
  const label = text(v.label, "Address label", 80);
  const contactName = text(v.contact_name, "Contact name", 80);
  const companyName = text(v.company_name ?? "", "Company name", 120, false);
  const line1 = text(v.line1, "Address line 1", 160);
  const line2 = text(v.line2 ?? "", "Address line 2", 120, false);
  const line3 = text(v.line3 ?? "", "Address line 3", 120, false);
  const addressType = text(v.address_type ?? "business", "Address type", 20);
  if (addressType !== "business" && addressType !== "residential")
    throw new InputError("Address type must be business or residential.");
  const country = validateCountryCode(v.country);
  const state = text(v.state, "State", 80);
  const city = text(v.city, "City", 80);
  const pincode = text(v.pincode, "Postal code", country === "IN" ? 6 : 16);
  if (country === "IN" && !/^[1-9][0-9]{5}$/.test(pincode))
    throw new InputError("Enter a six-digit Indian PIN code.");
  if (country !== "IN" && !/^[\w -]{1,16}$/.test(pincode))
    throw new InputError("Enter a valid international postal code.");
  const phone = text(v.phone, "Phone", 16);
  if (
    !(country === "IN" ? /^\+?[0-9]{10,15}$/ : /^\+?[0-9]{7,15}$/).test(phone)
  )
    throw new InputError(
      `Phone must contain ${country === "IN" ? "10" : "7"}–15 digits, optionally starting with +.`,
    );
  const email = text(v.email ?? "", "Email", 160, false).toLowerCase();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
    throw new InputError("Enter a valid email address.");
  const taxId = text(v.tax_id ?? "", "Tax ID / GSTIN", 40, false).toUpperCase();
  if (taxId && !/^[A-Z0-9-]{4,40}$/.test(taxId))
    throw new InputError("Tax ID accepts 4–40 letters, digits, and hyphens.");
  const active = v.active === 0 || v.active === false ? 0 : 1;
  const isDefault = active === 1 && (v.is_default === 1 || v.is_default === true) ? 1 : 0;
  const id = v.id ? text(v.id, "Address ID", 80) : randomUUID();
  const now = Date.now();

  return transaction(db, () => {
    requireActiveCustomer(db, user, customerId);
    if (v.id) {
      const old = getAddress(db, user, id);
      if (old.customer_id !== customerId)
        throw new InputError("Saved addresses cannot move between customers.", 409);
      if (Number(v.revision) !== old.revision)
        throw new InputError("Saved address changed. Reload before editing.", 409);
      if (isDefault) {
        db.prepare(
          "UPDATE address_book SET is_default=0,revision=revision+1,updated_at=? WHERE customer_id=? AND role=? AND id<>? AND is_default=1",
        ).run(now, customerId, role, id);
      }
      db.prepare(
        `UPDATE address_book
         SET label=?,role=?,is_default=?,contact_name=?,company_name=?,line1=?,line2=?,line3=?,
             address_type=?,country=?,state=?,city=?,pincode=?,phone=?,email=?,tax_id=?,
             active=?,revision=revision+1,updated_at=?
         WHERE id=?`,
      ).run(
        label,
        role,
        isDefault,
        contactName,
        companyName,
        line1,
        line2,
        line3,
        addressType,
        country,
        state,
        city,
        pincode,
        phone,
        email,
        taxId,
        active,
        now,
        id,
      );
    } else {
      if (isDefault) {
        db.prepare(
          "UPDATE address_book SET is_default=0,revision=revision+1,updated_at=? WHERE customer_id=? AND role=? AND is_default=1",
        ).run(now, customerId, role);
      }
      db.prepare(
        `INSERT INTO address_book(
           id,customer_id,label,role,is_default,contact_name,company_name,line1,line2,line3,
           address_type,country,state,city,pincode,phone,email,tax_id,active,created_at,updated_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        id,
        customerId,
        label,
        role,
        isDefault,
        contactName,
        companyName,
        line1,
        line2,
        line3,
        addressType,
        country,
        state,
        city,
        pincode,
        phone,
        email,
        taxId,
        active,
        now,
        now,
      );
    }
    db.prepare(
      "INSERT INTO audit_events(user_id,action,created_at) VALUES (?,?,?)",
    ).run(user.id, `address_saved:${id}`, now);
    return {
      id,
      address: getAddress(db, user, id),
      message: v.id ? "Saved address updated." : "Saved address added.",
    };
  });
}

// ---------- PACKAGE DIMENSION CATALOGUE ----------

export function listPackages(
  db: DatabaseSync,
  user: User,
  options?: { customer_id?: string; activeOnly?: boolean; q?: string },
): PackageProfile[] {
  const clauses = ["1=1"];
  const values: SQLInputValue[] = [];
  if (user.customer_id) {
    clauses.push("p.customer_id=?");
    values.push(user.customer_id);
  } else if (options?.customer_id) {
    clauses.push("p.customer_id=?");
    values.push(options.customer_id);
  }
  if (options?.activeOnly) clauses.push("p.active=1");
  if (options?.q?.trim()) {
    const match =
      "%" +
      options.q
        .trim()
        .slice(0, 80)
        .replace(/[\\%_]/g, (c) => "\\" + c) +
      "%";
    clauses.push("(p.name LIKE ? ESCAPE '\\' OR p.code LIKE ? ESCAPE '\\')");
    values.push(match, match);
  }
  return db
    .prepare(
      `SELECT p.*, c.name AS customer_name
       FROM package_catalog p JOIN customers c ON c.id=p.customer_id
       WHERE ${clauses.join(" AND ")}
       ORDER BY p.active DESC, p.is_default DESC, p.name ASC, p.id ASC
       LIMIT 300`,
    )
    .all(...values)
    .map((r) => ({ ...r })) as unknown as PackageProfile[];
}

export function getPackage(
  db: DatabaseSync,
  user: User,
  id: string,
): PackageProfile {
  const row = db
    .prepare(
      `SELECT p.*, c.name AS customer_name
       FROM package_catalog p JOIN customers c ON c.id=p.customer_id
       WHERE p.id=? ${user.customer_id ? "AND p.customer_id=?" : ""}`,
    )
    .get(id, ...(user.customer_id ? [user.customer_id] : []));
  if (!row) throw new InputError("Package profile not found.", 404);
  return { ...row } as unknown as PackageProfile;
}

export function savePackage(db: DatabaseSync, user: User, input: unknown) {
  writable(user);
  const v = record(input);
  const customerId = user.customer_id
    ? user.customer_id
    : text(v.customer_id, "Customer");
  if (user.customer_id && v.customer_id && String(v.customer_id) !== user.customer_id)
    throw new InputError("Customer not found.", 404);
  const name = text(v.name, "Package name", 80);
  const code = text(v.code ?? "", "Package code", 40, false).toUpperCase();
  if (code && !/^[A-Z0-9._-]{1,40}$/.test(code))
    throw new InputError("Package code accepts letters, digits, ., _ and -.");
  const packageType = text(v.package_type ?? "box", "Package type", 20) as PackageType;
  if (!(PACKAGE_TYPES as readonly string[]).includes(packageType))
    throw new InputError("Choose a supported package type.");
  const unitSystem = text(v.unit_system ?? "metric", "Units", 20);
  if (unitSystem !== "metric" && unitSystem !== "imperial")
    throw new InputError("Choose metric or imperial units.");

  const lengthCm = positiveDecimal(v.length_cm, "Length (cm)", 0.001, 500);
  const widthCm = positiveDecimal(v.width_cm, "Width (cm)", 0.001, 500);
  const heightCm = positiveDecimal(v.height_cm, "Height (cm)", 0.001, 500);
  const tareKg = positiveDecimal(v.tare_kg ?? "0", "Tare weight (kg)", 0, 1000, true);
  const maxKg = positiveDecimal(v.max_kg, "Max weight (kg)", 0.001, 1000);
  if (tareKg >= maxKg)
    throw new InputError("Empty package tare weight must be less than maximum supported weight.");

  const active = v.active === 0 || v.active === false ? 0 : 1;
  const isDefault = active === 1 && (v.is_default === 1 || v.is_default === true) ? 1 : 0;
  const id = v.id ? text(v.id, "Package ID", 80) : randomUUID();
  const now = Date.now();

  return transaction(db, () => {
    requireActiveCustomer(db, user, customerId);
    const dup = db
      .prepare(
        "SELECT id FROM package_catalog WHERE customer_id=? AND lower(name)=lower(?) AND id<>?",
      )
      .get(customerId, name, id);
    if (dup)
      throw new InputError("A package with this name already exists for this customer.", 409);

    if (v.id) {
      const old = getPackage(db, user, id);
      if (old.customer_id !== customerId)
        throw new InputError("Package profiles cannot move between customers.", 409);
      if (Number(v.revision) !== old.revision)
        throw new InputError("Package profile changed. Reload before saving.", 409);
      if (isDefault) {
        db.prepare(
          "UPDATE package_catalog SET is_default=0,revision=revision+1,updated_at=? WHERE customer_id=? AND id<>? AND is_default=1",
        ).run(now, customerId, id);
      }
      db.prepare(
        `UPDATE package_catalog
         SET name=?,code=?,package_type=?,length_cm=?,width_cm=?,height_cm=?,
             tare_kg=?,max_kg=?,unit_system=?,is_default=?,active=?,revision=revision+1,updated_at=?
         WHERE id=?`,
      ).run(
        name,
        code,
        packageType,
        lengthCm,
        widthCm,
        heightCm,
        tareKg,
        maxKg,
        unitSystem,
        isDefault,
        active,
        now,
        id,
      );
    } else {
      if (isDefault) {
        db.prepare(
          "UPDATE package_catalog SET is_default=0,revision=revision+1,updated_at=? WHERE customer_id=? AND is_default=1",
        ).run(now, customerId);
      }
      db.prepare(
        `INSERT INTO package_catalog(
           id,customer_id,name,code,package_type,length_cm,width_cm,height_cm,
           tare_kg,max_kg,unit_system,is_default,active,created_at,updated_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        id,
        customerId,
        name,
        code,
        packageType,
        lengthCm,
        widthCm,
        heightCm,
        tareKg,
        maxKg,
        unitSystem,
        isDefault,
        active,
        now,
        now,
      );
    }
    db.prepare(
      "INSERT INTO audit_events(user_id,action,created_at) VALUES (?,?,?)",
    ).run(user.id, `package_saved:${id}`, now);
    return {
      id,
      pkg: getPackage(db, user, id),
      message: v.id ? "Package profile updated." : "Package profile added.",
    };
  });
}

// ---------- SKU-TO-HSN MAPPING MASTER ----------

export function listSkus(
  db: DatabaseSync,
  user: User,
  options?: { customer_id?: string; activeOnly?: boolean; q?: string },
): SkuMapping[] {
  const clauses = ["1=1"];
  const values: SQLInputValue[] = [];
  if (user.customer_id) {
    clauses.push("s.customer_id=?");
    values.push(user.customer_id);
  } else if (options?.customer_id) {
    clauses.push("s.customer_id=?");
    values.push(options.customer_id);
  }
  if (options?.activeOnly) clauses.push("s.active=1");
  if (options?.q?.trim()) {
    const match =
      "%" +
      options.q
        .trim()
        .slice(0, 80)
        .replace(/[\\%_]/g, (c) => "\\" + c) +
      "%";
    clauses.push(
      "(s.sku LIKE ? ESCAPE '\\' OR s.product_name LIKE ? ESCAPE '\\' OR s.hsn LIKE ? ESCAPE '\\')",
    );
    values.push(match, match, match);
  }
  return db
    .prepare(
      `SELECT s.*, c.name AS customer_name
       FROM sku_catalog s JOIN customers c ON c.id=s.customer_id
       WHERE ${clauses.join(" AND ")}
       ORDER BY s.active DESC, s.sku ASC, s.id ASC
       LIMIT 500`,
    )
    .all(...values)
    .map((r) => ({ ...r })) as unknown as SkuMapping[];
}

export function findSkuMapping(
  db: DatabaseSync,
  customerId: string,
  sku: string,
): SkuMapping | null {
  const clean = sku.trim();
  if (!clean) return null;
  const row = db
    .prepare(
      "SELECT * FROM sku_catalog WHERE customer_id=? AND lower(sku)=lower(?) AND active=1",
    )
    .get(customerId, clean);
  return row ? ({ ...row } as unknown as SkuMapping) : null;
}

export function getSku(db: DatabaseSync, user: User, id: string): SkuMapping {
  const row = db
    .prepare(
      `SELECT s.*, c.name AS customer_name
       FROM sku_catalog s JOIN customers c ON c.id=s.customer_id
       WHERE s.id=? ${user.customer_id ? "AND s.customer_id=?" : ""}`,
    )
    .get(id, ...(user.customer_id ? [user.customer_id] : []));
  if (!row) throw new InputError("SKU mapping not found.", 404);
  return { ...row } as unknown as SkuMapping;
}

function validateSkuRow(v: Record<string, unknown>) {
  const sku = text(v.sku, "SKU", 60);
  const productName = text(v.product_name, "Product name", 120);
  // Preserve leading zeroes by always validating as text.
  const hsn = text(v.hsn ?? "", "HSN / HS code", 8, false);
  if (hsn && !/^\d{4}(\d{2}){0,2}$/.test(hsn))
    throw new InputError("HSN / HS code must contain 4, 6 or 8 digits (leading zeroes preserved).");
  const defaultWeight = optionalPositiveDecimal(
    v.default_weight_kg,
    "Default weight (kg)",
    1000,
  );
  const lengthCm = optionalPositiveDecimal(v.length_cm, "Item length (cm)", 500);
  const widthCm = optionalPositiveDecimal(v.width_cm, "Item width (cm)", 500);
  const heightCm = optionalPositiveDecimal(v.height_cm, "Item height (cm)", 500);
  const hasAnyDim = [lengthCm, widthCm, heightCm].some((d) => d !== null);
  const hasAllDims = [lengthCm, widthCm, heightCm].every((d) => d !== null);
  if (hasAnyDim && !hasAllDims)
    throw new InputError("Provide length, width, and height together, or leave all three blank.");
  const description = multilineText(v.description ?? "", "Description", 250, false);
  const active = v.active === 0 || v.active === false ? 0 : 1;
  return {
    sku,
    productName,
    hsn,
    defaultWeight,
    lengthCm,
    widthCm,
    heightCm,
    description,
    active,
  };
}

export function saveSku(db: DatabaseSync, user: User, input: unknown) {
  writable(user);
  const v = record(input);
  const customerId = user.customer_id
    ? user.customer_id
    : text(v.customer_id, "Customer");
  if (user.customer_id && v.customer_id && String(v.customer_id) !== user.customer_id)
    throw new InputError("Customer not found.", 404);
  const fields = validateSkuRow(v);
  const id = v.id ? text(v.id, "SKU mapping ID", 80) : randomUUID();
  const now = Date.now();

  return transaction(db, () => {
    requireActiveCustomer(db, user, customerId);
    const dup = db
      .prepare(
        "SELECT id FROM sku_catalog WHERE customer_id=? AND lower(sku)=lower(?) AND id<>?",
      )
      .get(customerId, fields.sku, id);
    if (dup)
      throw new InputError("This SKU already exists for the selected customer.", 409);

    if (v.id) {
      const old = getSku(db, user, id);
      if (old.customer_id !== customerId)
        throw new InputError("SKU mappings cannot move between customers.", 409);
      if (Number(v.revision) !== old.revision)
        throw new InputError("SKU mapping changed. Reload before editing.", 409);
      db.prepare(
        `UPDATE sku_catalog
         SET sku=?,product_name=?,hsn=?,default_weight_kg=?,length_cm=?,width_cm=?,height_cm=?,
             description=?,active=?,revision=revision+1,updated_at=?
         WHERE id=?`,
      ).run(
        fields.sku,
        fields.productName,
        fields.hsn,
        fields.defaultWeight,
        fields.lengthCm,
        fields.widthCm,
        fields.heightCm,
        fields.description,
        fields.active,
        now,
        id,
      );
    } else {
      db.prepare(
        `INSERT INTO sku_catalog(
           id,customer_id,sku,product_name,hsn,default_weight_kg,length_cm,width_cm,height_cm,
           description,active,created_at,updated_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        id,
        customerId,
        fields.sku,
        fields.productName,
        fields.hsn,
        fields.defaultWeight,
        fields.lengthCm,
        fields.widthCm,
        fields.heightCm,
        fields.description,
        fields.active,
        now,
        now,
      );
    }
    db.prepare(
      "INSERT INTO audit_events(user_id,action,created_at) VALUES (?,?,?)",
    ).run(user.id, `sku_saved:${id}`, now);
    return {
      id,
      mapping: getSku(db, user, id),
      message: v.id ? "SKU mapping updated." : "SKU mapping saved.",
    };
  });
}

export type SkuImportRowResult = {
  row: number;
  sku: string;
  status: "ready" | "conflict" | "imported" | "updated" | "error";
  message: string;
  existing_hsn?: string;
};

export function importSkus(
  db: DatabaseSync,
  user: User,
  input: unknown,
  commit = false,
) {
  writable(user);
  const v = record(input);
  const customerId = user.customer_id
    ? user.customer_id
    : text(v.customer_id, "Customer");
  if (user.customer_id && v.customer_id && String(v.customer_id) !== user.customer_id)
    throw new InputError("Customer not found.", 404);
  if (!Array.isArray(v.rows) || !v.rows.length || v.rows.length > 500)
    throw new InputError("Import between 1 and 500 SKU rows.");
  const rows = v.rows;
  const overwrite = v.overwrite === true;

  requireActiveCustomer(db, user, customerId);
  const seen = new Set<string>();
  const results: SkuImportRowResult[] = [];

  const run = () => {
    const now = Date.now();
    for (let i = 0; i < rows.length; i++) {
      const rowNum = i + 2;
      let skuLabel = "";
      try {
        const raw = record(rows[i]);
        skuLabel = typeof raw.sku === "string" ? raw.sku.trim() : "";
        const fields = validateSkuRow(raw);
        skuLabel = fields.sku;
        const lower = fields.sku.toLowerCase();
        if (seen.has(lower)) {
          results.push({
            row: rowNum,
            sku: fields.sku,
            status: "error",
            message: "Duplicate SKU within this import batch.",
          });
          continue;
        }
        seen.add(lower);

        const existing = db
          .prepare(
            "SELECT * FROM sku_catalog WHERE customer_id=? AND lower(sku)=lower(?)",
          )
          .get(customerId, fields.sku) as SkuMapping | undefined;

        if (existing) {
          const hsnChanged =
            Boolean(existing.hsn) &&
            Boolean(fields.hsn) &&
            existing.hsn !== fields.hsn;
          const detailsChanged =
            existing.product_name !== fields.productName ||
            existing.hsn !== fields.hsn ||
            existing.default_weight_kg !== fields.defaultWeight ||
            existing.length_cm !== fields.lengthCm ||
            existing.width_cm !== fields.widthCm ||
            existing.height_cm !== fields.heightCm;
          if (!overwrite) {
            results.push({
              row: rowNum,
              sku: fields.sku,
              status: "conflict",
              existing_hsn: existing.hsn,
              message: hsnChanged
                ? `Conflict: SKU already mapped to HSN ${existing.hsn} (file has ${fields.hsn}). Enable explicit overwrite to replace.`
                : detailsChanged
                  ? "Conflict: SKU already exists with different details. Enable explicit overwrite to update."
                  : "Already mapped identically; skipped.",
            });
            continue;
          }
          if (commit) {
            db.prepare(
              `UPDATE sku_catalog
               SET product_name=?,hsn=?,default_weight_kg=?,length_cm=?,width_cm=?,height_cm=?,
                   description=?,active=?,revision=revision+1,updated_at=?
               WHERE id=?`,
            ).run(
              fields.productName,
              fields.hsn,
              fields.defaultWeight,
              fields.lengthCm,
              fields.widthCm,
              fields.heightCm,
              fields.description,
              fields.active,
              now,
              existing.id,
            );
            results.push({
              row: rowNum,
              sku: fields.sku,
              status: "updated",
              existing_hsn: existing.hsn,
              message: hsnChanged
                ? `Updated (replaced HSN ${existing.hsn} -> ${fields.hsn}).`
                : "Updated existing SKU mapping.",
            });
          } else {
            results.push({
              row: rowNum,
              sku: fields.sku,
              status: "ready",
              existing_hsn: existing.hsn,
              message: hsnChanged
                ? `Will overwrite existing HSN ${existing.hsn} -> ${fields.hsn}.`
                : "Will update existing SKU mapping.",
            });
          }
          continue;
        }

        if (commit) {
          db.prepare(
            `INSERT INTO sku_catalog(
               id,customer_id,sku,product_name,hsn,default_weight_kg,length_cm,width_cm,height_cm,
               description,active,created_at,updated_at
             ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          ).run(
            randomUUID(),
            customerId,
            fields.sku,
            fields.productName,
            fields.hsn,
            fields.defaultWeight,
            fields.lengthCm,
            fields.widthCm,
            fields.heightCm,
            fields.description,
            fields.active,
            now,
            now,
          );
          results.push({
            row: rowNum,
            sku: fields.sku,
            status: "imported",
            message: "Saved.",
          });
        } else {
          results.push({
            row: rowNum,
            sku: fields.sku,
            status: "ready",
            message: "Valid new SKU mapping.",
          });
        }
      } catch (err) {
        if (!(err instanceof InputError)) throw err;
        results.push({
          row: rowNum,
          sku: skuLabel,
          status: "error",
          message: err.message,
        });
      }
    }
    if (commit) {
      db.prepare(
        "INSERT INTO audit_events(user_id,action,created_at) VALUES (?,?,?)",
      ).run(user.id, `sku_bulk_import:${customerId}`, now);
    }
  };

  if (commit) transaction(db, run);
  else run();

  return {
    results,
    summary: {
      total: results.length,
      ready: results.filter((r) => r.status === "ready").length,
      imported: results.filter((r) => r.status === "imported").length,
      updated: results.filter((r) => r.status === "updated").length,
      conflicts: results.filter((r) => r.status === "conflict").length,
      errors: results.filter((r) => r.status === "error").length,
    },
  };
}
