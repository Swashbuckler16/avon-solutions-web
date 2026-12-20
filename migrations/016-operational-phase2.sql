-- Operational Phase 2: customer-scoped address book roles, package dimension
-- catalogue, SKU-to-HSN classification master, multiple order invoices, and
-- prioritized package/warehouse/carrier allocation rules with history.

CREATE TABLE address_book (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  label TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('pickup','seller','delivery','return','rto')),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
  contact_name TEXT NOT NULL,
  company_name TEXT NOT NULL DEFAULT '',
  line1 TEXT NOT NULL,
  line2 TEXT NOT NULL DEFAULT '',
  line3 TEXT NOT NULL DEFAULT '',
  address_type TEXT NOT NULL DEFAULT 'business' CHECK(address_type IN ('business','residential')),
  country TEXT NOT NULL DEFAULT 'IN',
  state TEXT NOT NULL,
  city TEXT NOT NULL,
  pincode TEXT NOT NULL,
  phone TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  tax_id TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX address_book_customer_role ON address_book(customer_id, role, active, label);
CREATE UNIQUE INDEX address_book_default_role ON address_book(customer_id, role) WHERE is_default=1 AND active=1;

CREATE TABLE package_catalog (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  name TEXT NOT NULL,
  code TEXT NOT NULL DEFAULT '',
  package_type TEXT NOT NULL DEFAULT 'box' CHECK(package_type IN ('box','mailer','pallet','tube','crate','custom')),
  length_cm REAL NOT NULL CHECK(length_cm > 0 AND length_cm <= 500),
  width_cm REAL NOT NULL CHECK(width_cm > 0 AND width_cm <= 500),
  height_cm REAL NOT NULL CHECK(height_cm > 0 AND height_cm <= 500),
  tare_kg REAL NOT NULL DEFAULT 0 CHECK(tare_kg >= 0 AND tare_kg <= 1000),
  max_kg REAL NOT NULL CHECK(max_kg > 0 AND max_kg <= 1000),
  unit_system TEXT NOT NULL DEFAULT 'metric' CHECK(unit_system IN ('metric','imperial')),
  is_default INTEGER NOT NULL DEFAULT 0 CHECK(is_default IN (0,1)),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX package_catalog_customer_name ON package_catalog(customer_id, lower(name));
CREATE INDEX package_catalog_customer_active ON package_catalog(customer_id, active, name);
CREATE UNIQUE INDEX package_catalog_default ON package_catalog(customer_id) WHERE is_default=1 AND active=1;

CREATE TABLE sku_catalog (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  sku TEXT NOT NULL,
  product_name TEXT NOT NULL,
  hsn TEXT NOT NULL DEFAULT '',
  default_weight_kg REAL CHECK(default_weight_kg IS NULL OR (default_weight_kg > 0 AND default_weight_kg <= 1000)),
  length_cm REAL CHECK(length_cm IS NULL OR (length_cm > 0 AND length_cm <= 500)),
  width_cm REAL CHECK(width_cm IS NULL OR (width_cm > 0 AND width_cm <= 500)),
  height_cm REAL CHECK(height_cm IS NULL OR (height_cm > 0 AND height_cm <= 500)),
  description TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX sku_catalog_customer_sku ON sku_catalog(customer_id, lower(sku));
CREATE INDEX sku_catalog_customer_active ON sku_catalog(customer_id, active, sku);

CREATE TABLE order_invoices (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  invoice_number TEXT NOT NULL,
  invoice_date TEXT NOT NULL,
  amount_paise INTEGER NOT NULL CHECK(amount_paise >= 0),
  currency TEXT NOT NULL DEFAULT 'INR',
  ewaybill_no TEXT NOT NULL DEFAULT '',
  ewaybill_date TEXT NOT NULL DEFAULT '',
  reference_note TEXT NOT NULL DEFAULT '',
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX order_invoices_order ON order_invoices(order_id, position);
CREATE UNIQUE INDEX order_invoices_order_number ON order_invoices(order_id, lower(invoice_number));

-- Backfill existing single-invoice orders into order_invoices without altering historical JSON.
INSERT INTO order_invoices(
  id, order_id, invoice_number, invoice_date, amount_paise, currency,
  ewaybill_no, ewaybill_date, reference_note, position, created_at
)
SELECT
  'inv-mig-' || o.id,
  o.id,
  trim(CAST(json_extract(o.details, '$.invoice_number') AS TEXT)),
  COALESCE(NULLIF(trim(CAST(json_extract(o.details, '$.invoice_date') AS TEXT)), ''), o.created_date),
  o.amount_paise,
  COALESCE(NULLIF(upper(trim(CAST(json_extract(o.details, '$.shipping.currency') AS TEXT))), ''), 'INR'),
  COALESCE(trim(CAST(json_extract(o.details, '$.ewaybill_no') AS TEXT)), ''),
  COALESCE(trim(CAST(json_extract(o.details, '$.ewaybill_date') AS TEXT)), ''),
  '',
  0,
  CASE WHEN o.updated_at > 0 THEN o.updated_at ELSE CAST(strftime('%s', o.created_date || 'T00:00:00Z') AS INTEGER) * 1000 END
FROM orders o
WHERE COALESCE(trim(CAST(json_extract(o.details, '$.invoice_number') AS TEXT)), '') <> '';

CREATE TABLE allocation_rules (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  rule_type TEXT NOT NULL CHECK(rule_type IN ('package','warehouse','carrier')),
  name TEXT NOT NULL,
  priority INTEGER NOT NULL CHECK(priority BETWEEN 1 AND 1000),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  conditions_json TEXT NOT NULL CHECK(json_valid(conditions_json)),
  action_json TEXT NOT NULL CHECK(json_valid(action_json)),
  revision INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL REFERENCES users(id),
  updated_at INTEGER NOT NULL
);
CREATE INDEX allocation_rules_lookup ON allocation_rules(customer_id, rule_type, active, priority, id);

CREATE TABLE allocation_rule_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rule_id TEXT NOT NULL REFERENCES allocation_rules(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  revision INTEGER NOT NULL,
  action TEXT NOT NULL,
  snapshot_json TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX allocation_rule_history_rule ON allocation_rule_history(rule_id, id DESC);
