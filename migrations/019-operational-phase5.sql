CREATE TABLE shipment_updates (
 shipment_id TEXT PRIMARY KEY REFERENCES shipments(id),
 token_hash TEXT UNIQUE,
 expires_at INTEGER NOT NULL DEFAULT 0,
 events TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(events)),
 template TEXT NOT NULL DEFAULT 'Shipment {waybill} is now {status}.',
 revision INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE shipment_outbox (
 event_id INTEGER PRIMARY KEY REFERENCES tracking_events(id),
 shipment_id TEXT NOT NULL REFERENCES shipments(id),
 message TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','simulated','cancelled')),
 created_at INTEGER NOT NULL,
 processed_at INTEGER
);
CREATE INDEX shipment_outbox_history ON shipment_outbox(shipment_id,event_id DESC);
CREATE INDEX shipment_outbox_pending ON shipment_outbox(event_id) WHERE state='queued';

-- A replay that does not advance tracking must never enqueue a message.
CREATE TRIGGER queue_shipment_update AFTER INSERT ON tracking_events
WHEN NEW.applied=1
BEGIN
 INSERT INTO shipment_outbox(event_id,shipment_id,message,created_at)
 SELECT NEW.id,s.id,replace(replace(p.template,'{waybill}',s.awb),'{status}',replace(NEW.status,'_',' ')),NEW.received_at
 FROM shipment_updates p JOIN shipments s ON s.id=p.shipment_id
 WHERE p.shipment_id=NEW.shipment_id AND s.mode='simulator'
 AND NEW.status IN (SELECT value FROM json_each(p.events));
END;
