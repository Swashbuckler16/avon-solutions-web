-- Operational Phase 1: customer-scoped dispatch trips, order tags,
-- shipment notes, and per-user table column preferences.

CREATE TABLE trips (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','closed','archived')),
  notes TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1
);
CREATE UNIQUE INDEX trips_customer_code ON trips(customer_id, lower(code));
CREATE INDEX trips_customer_updated ON trips(customer_id, updated_at DESC, id DESC);

CREATE TABLE trip_orders (
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  order_id TEXT NOT NULL REFERENCES orders(id),
  added_by TEXT NOT NULL REFERENCES users(id),
  added_at INTEGER NOT NULL,
  PRIMARY KEY (trip_id, order_id)
);
CREATE INDEX trip_orders_order ON trip_orders(order_id);

CREATE TABLE trip_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX trip_history_trip ON trip_history(trip_id, id DESC);

CREATE TABLE order_tags (
  order_id TEXT NOT NULL REFERENCES orders(id),
  tag TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (order_id, tag)
);
CREATE INDEX order_tags_lower ON order_tags(lower(tag), order_id);

CREATE TABLE shipment_notes (
  id TEXT PRIMARY KEY,
  shipment_id TEXT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id),
  note TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX shipment_notes_shipment ON shipment_notes(shipment_id, created_at DESC, id DESC);

CREATE TABLE user_table_preferences (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  screen TEXT NOT NULL CHECK(screen IN ('orders','shipments')),
  hidden_columns TEXT NOT NULL DEFAULT '[]',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, screen)
);
