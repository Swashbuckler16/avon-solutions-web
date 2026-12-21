-- Operational Phase 3: Warehouse handover, shipment documents, manifests,
-- simulated pickup scheduling, external tracking enrollment, and extended milestones.

-- 1. Extend shipments with effective booked warehouse & detailed tracking substatus.
ALTER TABLE shipments ADD COLUMN substatus TEXT NOT NULL DEFAULT '';
ALTER TABLE shipments ADD COLUMN effective_warehouse_id TEXT REFERENCES warehouses(id);

UPDATE shipments
SET effective_warehouse_id = COALESCE(
  NULLIF(json_extract(snapshot, '$.order.warehouse_id'), ''),
  (SELECT o.warehouse_id FROM orders o WHERE o.id = shipments.order_id)
)
WHERE effective_warehouse_id IS NULL;

UPDATE shipments
SET substatus = status
WHERE substatus = '';

CREATE INDEX idx_shipments_effective_wh ON shipments(effective_warehouse_id, status);
CREATE INDEX idx_shipments_substatus ON shipments(substatus);

-- 2. Extend tracking_events with detailed substatus, original source status, reason, and source type.
ALTER TABLE tracking_events ADD COLUMN substatus TEXT NOT NULL DEFAULT '';
ALTER TABLE tracking_events ADD COLUMN source_status TEXT NOT NULL DEFAULT '';
ALTER TABLE tracking_events ADD COLUMN reason TEXT NOT NULL DEFAULT '';
ALTER TABLE tracking_events ADD COLUMN source_type TEXT NOT NULL DEFAULT 'manual';

UPDATE tracking_events
SET substatus = status
WHERE substatus = '';

-- 3. Post-booking e-waybill amendments (immutable booking snapshots preserved).
CREATE TABLE ewaybill_amendments (
  id TEXT PRIMARY KEY,
  shipment_id TEXT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  invoice_number TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version >= 1),
  previous_ewaybill_no TEXT NOT NULL DEFAULT '',
  previous_ewaybill_date TEXT NOT NULL DEFAULT '',
  ewaybill_no TEXT NOT NULL,
  ewaybill_date TEXT NOT NULL,
  expiry_date TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'local_recorded' CHECK(status IN ('local_recorded','superseded')),
  amended_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  UNIQUE(shipment_id, invoice_number, version)
);
CREATE INDEX idx_ewb_amend_shipment ON ewaybill_amendments(shipment_id, invoice_number, version DESC);

-- 4. Shipment document generation, download, and reprint history (labels, invoices, declarations, pick lists, manifests).
CREATE TABLE shipment_documents (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  doc_type TEXT NOT NULL CHECK(doc_type IN ('label','batch_label','invoice_summary','batch_invoice','declaration','pick_list','manifest')),
  shipment_id TEXT REFERENCES shipments(id) ON DELETE CASCADE,
  ref_code TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
  action TEXT NOT NULL CHECK(action IN ('generated','download_initiated','reprint_requested')),
  payload_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(payload_json)),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_ship_docs_shipment ON shipment_documents(shipment_id, doc_type, created_at DESC);
CREATE INDEX idx_ship_docs_customer ON shipment_documents(customer_id, doc_type, created_at DESC);

-- 5. Handover manifests, active-membership concurrency guard, and append-only history.
CREATE TABLE manifests (
  id TEXT PRIMARY KEY,
  manifest_no TEXT NOT NULL UNIQUE,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  carrier TEXT NOT NULL,
  pickup_date TEXT NOT NULL,
  direction TEXT NOT NULL DEFAULT 'forward' CHECK(direction IN ('forward','reverse')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','finalized','voided','superseded')),
  replaces_id TEXT REFERENCES manifests(id),
  replaced_by_id TEXT REFERENCES manifests(id),
  shipment_count INTEGER NOT NULL DEFAULT 0 CHECK(shipment_count >= 0),
  parcel_count INTEGER NOT NULL DEFAULT 0 CHECK(parcel_count >= 0),
  total_weight_kg REAL NOT NULL DEFAULT 0 CHECK(total_weight_kg >= 0),
  cod_paise INTEGER NOT NULL DEFAULT 0 CHECK(cod_paise >= 0),
  notes TEXT NOT NULL DEFAULT '',
  snapshot_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(snapshot_json)),
  revision INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL REFERENCES users(id),
  finalized_at INTEGER,
  voided_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX idx_manifests_scope ON manifests(customer_id, status, pickup_date DESC);
CREATE INDEX idx_manifests_warehouse ON manifests(warehouse_id, carrier, pickup_date DESC);

CREATE TABLE manifest_shipments (
  id TEXT PRIMARY KEY,
  manifest_id TEXT NOT NULL REFERENCES manifests(id) ON DELETE CASCADE,
  shipment_id TEXT NOT NULL REFERENCES shipments(id),
  active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
  added_at INTEGER NOT NULL,
  removed_at INTEGER
);
-- Database-level concurrency guard: a shipment can belong to at most ONE active manifest.
CREATE UNIQUE INDEX idx_manifest_active_shipment ON manifest_shipments(shipment_id) WHERE active = 1;
CREATE INDEX idx_manifest_members ON manifest_shipments(manifest_id, active, added_at);

CREATE TABLE manifest_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  manifest_id TEXT NOT NULL REFERENCES manifests(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_manifest_history_id ON manifest_history(manifest_id, created_at DESC, id DESC);

-- 6. Local simulated pickup scheduling lifecycle & idempotency.
CREATE TABLE pickup_requests (
  id TEXT PRIMARY KEY,
  pickup_ref TEXT NOT NULL UNIQUE,
  request_key TEXT NOT NULL,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  warehouse_id TEXT NOT NULL REFERENCES warehouses(id),
  manifest_id TEXT REFERENCES manifests(id),
  carrier TEXT NOT NULL,
  pickup_date TEXT NOT NULL,
  window_start TEXT NOT NULL,
  window_end TEXT NOT NULL,
  contact_name TEXT NOT NULL,
  contact_phone TEXT NOT NULL,
  parcel_count INTEGER NOT NULL CHECK(parcel_count >= 1),
  total_weight_kg REAL NOT NULL CHECK(total_weight_kg >= 0),
  notes TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','requested','simulated_accepted','simulated_rejected','rescheduled','cancelled','missed','collected')),
  shipment_ids_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(shipment_ids_json)),
  npr_case_ids_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(npr_case_ids_json)),
  revision INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_pickup_request_key ON pickup_requests(created_by, request_key);
CREATE UNIQUE INDEX idx_pickup_active_manifest ON pickup_requests(manifest_id)
  WHERE manifest_id IS NOT NULL AND status IN ('draft','requested','simulated_accepted','rescheduled');
CREATE INDEX idx_pickup_scope ON pickup_requests(customer_id, status, pickup_date DESC);

CREATE TABLE pickup_request_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  pickup_request_id TEXT NOT NULL REFERENCES pickup_requests(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  status TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_pickup_history_id ON pickup_request_history(pickup_request_id, created_at DESC, id DESC);

-- 7. External tracking-only shipments (separate from Avon bookings; carrier+account+customer scoped).
CREATE TABLE external_shipments (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  order_id TEXT REFERENCES orders(id),
  awb TEXT NOT NULL,
  carrier TEXT NOT NULL,
  account_ref TEXT NOT NULL DEFAULT '',
  service TEXT NOT NULL DEFAULT '',
  vendor_description TEXT NOT NULL DEFAULT '',
  order_reference TEXT NOT NULL DEFAULT '',
  shipment_date TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'info_received' CHECK(status IN ('info_received','in_transit','out_for_delivery','delivered','exception','rto','cancelled')),
  substatus TEXT NOT NULL DEFAULT 'info_received',
  recipient_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(recipient_json)),
  pickup_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(pickup_json)),
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(metadata_json)),
  expected_delivery_at INTEGER NOT NULL DEFAULT 0,
  last_event_at INTEGER NOT NULL DEFAULT 0,
  last_scan_at INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX idx_external_awb_scope
  ON external_shipments(customer_id, lower(carrier), lower(account_ref), lower(awb));
CREATE INDEX idx_external_awb_lookup ON external_shipments(lower(awb), lower(carrier));
CREATE INDEX idx_external_customer_date ON external_shipments(customer_id, shipment_date DESC, created_at DESC);

CREATE TABLE external_tracking_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  external_shipment_id TEXT NOT NULL REFERENCES external_shipments(id) ON DELETE CASCADE,
  event_key TEXT NOT NULL,
  status TEXT NOT NULL,
  substatus TEXT NOT NULL DEFAULT '',
  source_status TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  source_type TEXT NOT NULL DEFAULT 'manual',
  occurred_at INTEGER NOT NULL,
  received_at INTEGER NOT NULL,
  applied INTEGER NOT NULL CHECK(applied IN (0,1)),
  disposition TEXT NOT NULL,
  raw TEXT NOT NULL CHECK(json_valid(raw)),
  UNIQUE(external_shipment_id, event_key)
);
CREATE INDEX idx_ext_tracking_timeline ON external_tracking_events(external_shipment_id, occurred_at DESC, id DESC);
