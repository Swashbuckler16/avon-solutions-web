import { execFile } from "node:child_process";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openDatabase } from "../lib/db.ts";
import { reportDefinitions, reportRuns, runScheduledReports, saveReport } from "../lib/reports.ts";

const actor = { id: "u", name: "Test", email: "u@example.test", role: "admin" } as const;
function setup(path = ":memory:") {
  const db = openDatabase(path);
  db.prepare("INSERT INTO users(id,name,email,role,password_hash,created_at) VALUES (?,?,?,?,'unused',0)")
    .run(actor.id, actor.name, actor.email, actor.role);
  return db;
}
const definition = { name: "Daily", filters: {}, interval_hours: 1 };

test("P4 restart after committed claim fences retries and publishes one scheduled output", () => {
  const dir = mkdtempSync(join(tmpdir(), "avon-lease-"));
  const path = join(dir, "test.sqlite");
  let db = setup(path);
  try {
    saveReport(db, actor, definition);
    const due = Date.now() + 3600001;
    // Interrupt finalization after the lease commits. Output and advancement roll back together.
    db.exec("CREATE TEMP TRIGGER interrupt BEFORE UPDATE OF scheduled_for ON report_runs BEGIN SELECT RAISE(ABORT,'stop'); END");
    assert.throws(() => runScheduledReports(db, due), /stop/);
    db.close();
    db = openDatabase(path);
    assert.equal(reportRuns(db, actor).length, 0);
    assert.equal(reportDefinitions(db, actor)[0].attempts, 1);
    assert.equal(runScheduledReports(db, due + 299999).length, 0);
    const [recovered] = runScheduledReports(db, due + 300000);
    assert.equal(recovered.attempt, 2);
    assert.equal(recovered.status, "ready");
    assert.equal(runScheduledReports(db, due + 300000).length, 0);
    assert.equal(reportRuns(db, actor).length, 1);
    assert.throws(() => db.exec(`INSERT INTO report_runs(id,definition_id,user_id,created_at,status,message,recipient,scheduled_for)
      SELECT 'duplicate',definition_id,user_id,created_at,status,message,recipient,scheduled_for FROM report_runs`), /UNIQUE/);
  } finally {
    if (db.isOpen) db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("P4 bad jobs back off, stop after three attempts and leave healthy jobs available", () => {
  const db = setup();
  try {
    const bad = saveReport(db, actor, definition);
    saveReport(db, actor, { ...definition, name: "Healthy" });
    db.prepare("UPDATE report_definitions SET filters=? WHERE id=?").run('{"mode":"invalid"}', bad.id);
    const due = Date.now() + 3600001;
    assert.deepEqual(runScheduledReports(db, due).map(r => r.status).sort(), ["failed","ready"]);
    assert.equal(runScheduledReports(db, due + 59999).length, 0);
    assert.equal(runScheduledReports(db, due + 60000)[0].attempt, 2);
    assert.equal(runScheduledReports(db, due + 179999).length, 0);
    assert.match(runScheduledReports(db, due + 180000)[0].message, /Retry limit/);
    assert.equal(runScheduledReports(db, due + 240000).length, 0);
    const paused = reportDefinitions(db, actor).find(d => d.id === bad.id)!;
    assert.equal(paused.interval_hours, 0);
    assert.equal(paused.attempts, 0);
    assert.deepEqual(reportRuns(db, actor).filter(r => r.name === definition.name).map(r => r.attempt), [3,2,1]);
    saveReport(db, actor, { ...definition, id: bad.id, revision: paused.revision });
    assert.equal(reportDefinitions(db, actor)[0].interval_hours, 1);
  } finally { db.close(); }
});

test("P4 exhausted leases pause without a fourth execution and saved report pages are bounded", () => {
  const db = setup();
  try {
    for (let i = 0; i < 28; i++) saveReport(db, actor, { ...definition, name: "Report " + i });
    const page = reportDefinitions(db, actor);
    assert.equal(page.length, 26);
    assert.equal(reportDefinitions(db, actor, 2).length, 3);
    assert.equal(reportDefinitions(db, actor, 2)[0].id, page[25].id);
    db.prepare("UPDATE report_definitions SET next_run=1 WHERE id=?").run(page[0].id);
    db.prepare("UPDATE report_definitions SET attempts=3,available_at=2 WHERE id=?").run(page[0].id);
    assert.match(runScheduledReports(db, 2)[0].message, /Retry limit/);
    assert.equal(reportDefinitions(db, actor)[0].interval_hours, 0);
    assert.equal(reportRuns(db, actor)[0].status, "failed");
  } finally { db.close(); }
});

test("P4 two scheduler processes drain 60 due jobs once across bounded passes", async () => {
  const dir = mkdtempSync(join(tmpdir(), "avon-workers-"));
  const path = join(dir, "test.sqlite");
  const db = setup(path);
  try {
    for (let i = 0; i < 60; i++) saveReport(db, actor, { ...definition, name: "Report " + i });
    db.exec("UPDATE report_definitions SET next_run=1");
    const tick = () => promisify(execFile)(process.execPath, [
      "--experimental-strip-types", "scripts/scheduler.ts",
    ], { env: { ...process.env, AVON_MODE: "demo", AVON_DB_PATH: path,
      AVON_HOST: "127.0.0.1", AVON_PORT: "3000", AVON_ORIGIN: "http://127.0.0.1:3000" }, windowsHide: true });
    const passes = await Promise.all([tick(), tick()]);
    for (const pass of passes) assert.ok(JSON.parse(pass.stdout).ready <= 50);
    runScheduledReports(db);
    assert.equal(runScheduledReports(db).length, 0);
    const counts = db.prepare("SELECT count(*) n, count(DISTINCT definition_id) jobs FROM report_runs WHERE status='ready'").get()!;
    assert.equal(counts.n, 60);
    assert.equal(counts.jobs, 60);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
