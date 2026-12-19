ALTER TABLE booking_attempts ADD COLUMN provider TEXT NOT NULL DEFAULT 'local';
ALTER TABLE booking_attempts ADD COLUMN booking_ref TEXT;
ALTER TABLE booking_attempts ADD COLUMN order_id TEXT REFERENCES orders(id);
UPDATE booking_attempts SET booking_ref=lower(hex(randomblob(16))),
  order_id=(SELECT order_id FROM shipping_quotes WHERE id=quote_id);
CREATE UNIQUE INDEX booking_reference ON booking_attempts(booking_ref);
CREATE UNIQUE INDEX pending_booking ON booking_attempts(order_id) WHERE outcome='pending';

-- Simulator acceptance survives a lost response or failed shipment transaction.
CREATE TABLE simulator_receipts (
  booking_ref TEXT PRIMARY KEY REFERENCES booking_attempts(booking_ref),
  awb TEXT NOT NULL UNIQUE,
  price_paise INTEGER NOT NULL CHECK(typeof(price_paise)='integer' AND price_paise>=0)
);

CREATE TRIGGER immutable_dispatch BEFORE UPDATE ON shipping_quotes
BEGIN
  SELECT RAISE(ABORT,'Dispatch quotes are immutable');
END;
