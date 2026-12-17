ALTER TABLE orders ADD COLUMN parcel_reference TEXT NOT NULL DEFAULT '';
CREATE UNIQUE INDEX order_customer_parcel_reference ON orders(customer_id, parcel_reference COLLATE NOCASE) WHERE customer_id IS NOT NULL AND parcel_reference <> '';
CREATE UNIQUE INDEX order_legacy_parcel_reference ON orders(parcel_reference COLLATE NOCASE) WHERE customer_id IS NULL AND parcel_reference <> '';
CREATE INDEX shipment_order ON shipments(order_id);
