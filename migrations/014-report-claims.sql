-- next_run identifies one scheduled occurrence. Until available_at the worker
-- owns it (or it is backing off). A higher attempt fences a stalled worker.
ALTER TABLE report_definitions ADD COLUMN attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 3);
ALTER TABLE report_definitions ADD COLUMN available_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE report_runs ADD COLUMN scheduled_for INTEGER;
ALTER TABLE report_runs ADD COLUMN attempt INTEGER;

CREATE INDEX report_due ON report_definitions(next_run,id) WHERE interval_hours>0;
CREATE INDEX report_owner ON report_definitions(user_id,scope_customer_id,name,id);
CREATE UNIQUE INDEX report_output ON report_runs(definition_id,scheduled_for)
  WHERE scheduled_for IS NOT NULL AND status='ready';
CREATE INDEX report_history ON report_runs(user_id,created_at DESC,id DESC);

-- Edits, access revocation, restore and completion invalidate any old lease.
CREATE TRIGGER clear_report_claim AFTER UPDATE OF next_run,interval_hours ON report_definitions
WHEN NEW.attempts<>0 OR NEW.available_at<>0
BEGIN
  UPDATE report_definitions SET attempts=0,available_at=0 WHERE id=NEW.id;
END;
