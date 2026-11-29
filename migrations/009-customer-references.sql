CREATE TABLE orders_new (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL,
  customer TEXT NOT NULL,
  destination TEXT NOT NULL,
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  status TEXT NOT NULL CHECK(status IN ('new','unprocessed','shipped','cancelled')),
  payment_mode TEXT NOT NULL CHECK(payment_mode IN ('prepaid','cod')),
  amount_paise INTEGER NOT NULL CHECK(amount_paise >= 0),
  created_date TEXT NOT NULL,
  synthetic INTEGER NOT NULL DEFAULT 1 CHECK(synthetic IN (0,1)),
  customer_id TEXT REFERENCES customers(id),
  details TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(details)),
  revision INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL DEFAULT 0,
  creation_seq INTEGER NOT NULL DEFAULT 0
);
INSERT INTO orders_new SELECT * FROM orders;
DROP TABLE orders;
ALTER TABLE orders_new RENAME TO orders;
CREATE INDEX order_date ON orders(created_date);
CREATE INDEX order_customer ON orders(customer_id,created_date);
CREATE INDEX order_creation_sequence ON orders(creation_seq);
CREATE UNIQUE INDEX order_customer_reference ON orders(customer_id,reference COLLATE NOCASE) WHERE customer_id IS NOT NULL;
CREATE UNIQUE INDEX order_legacy_reference ON orders(reference COLLATE NOCASE) WHERE customer_id IS NULL;
ALTER TABLE shipments ADD COLUMN last_scan_at INTEGER NOT NULL DEFAULT 0;
UPDATE shipments SET last_scan_at=MAX(last_event_at,COALESCE((
  SELECT MAX(occurred_at) FROM tracking_events
  WHERE shipment_id=shipments.id AND status=shipments.status
    AND disposition IN ('applied','no_progress')
),0));
