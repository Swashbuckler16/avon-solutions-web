-- Preserve the original case and history IDs while allowing tracking-only consignments.
ALTER TABLE exception_history RENAME TO history_017;
ALTER TABLE exception_cases RENAME TO cases_017;
CREATE TABLE exception_cases (
 id TEXT PRIMARY KEY,
 shipment_id TEXT REFERENCES shipments(id),
 external_id TEXT REFERENCES external_shipments(id),
 kind TEXT NOT NULL CHECK(kind IN ('ndr','npr')),
 reason TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','requested','resolved')),
 revision INTEGER NOT NULL DEFAULT 1,
 created_at INTEGER NOT NULL,
 follow_up_date TEXT NOT NULL DEFAULT '',
 request_kind TEXT NOT NULL DEFAULT '',
 response TEXT NOT NULL DEFAULT '' CHECK(response IN ('','pending','accepted','refused')),
 CHECK((shipment_id IS NULL) <> (external_id IS NULL))
);
INSERT INTO exception_cases(id,shipment_id,kind,reason,status,revision,created_at,follow_up_date)
 SELECT id,shipment_id,kind,reason,status,revision,created_at,follow_up_date FROM cases_017;
CREATE TABLE exception_history (
 id INTEGER PRIMARY KEY, case_id TEXT NOT NULL REFERENCES exception_cases(id),
 user_id TEXT NOT NULL REFERENCES users(id), action TEXT NOT NULL,
 note TEXT NOT NULL, created_at INTEGER NOT NULL,
 proposal TEXT CHECK(proposal IS NULL OR json_valid(proposal))
);
INSERT INTO exception_history(id,case_id,user_id,action,note,created_at)
 SELECT id,case_id,user_id,action,note,created_at FROM history_017;
UPDATE exception_cases SET response='pending',
 request_kind=COALESCE((SELECT action FROM history_017 WHERE case_id=exception_cases.id
   AND action IN ('reattempt','rto') ORDER BY id DESC LIMIT 1),'legacy_request')
 WHERE status='requested';
DROP TABLE history_017;
DROP TABLE cases_017;
CREATE UNIQUE INDEX open_exception ON exception_cases(shipment_id,kind) WHERE status<>'resolved';
CREATE UNIQUE INDEX open_external_exception ON exception_cases(external_id,kind) WHERE status<>'resolved';
CREATE INDEX case_history_lookup ON exception_history(case_id,id);
CREATE INDEX cases_queue ON exception_cases(kind,created_at DESC,id DESC);
CREATE VIEW case_details AS
 SELECT e.*,coalesce(s.awb,x.awb) awb,coalesce(s.status,x.status) shipment_status,
 coalesce(o.reference,x.order_reference) reference,coalesce(o.customer,c.name) customer,
 coalesce(o.customer_id,x.customer_id) customer_id,coalesce(s.carrier,x.carrier) carrier,
 coalesce(s.substatus,x.substatus) substatus
 FROM exception_cases e LEFT JOIN shipments s ON s.id=e.shipment_id
 LEFT JOIN orders o ON o.id=s.order_id LEFT JOIN external_shipments x ON x.id=e.external_id
 LEFT JOIN customers c ON c.id=x.customer_id;
