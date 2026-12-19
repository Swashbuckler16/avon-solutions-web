import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { spawn, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { openDatabase } from "../lib/db.ts";

const args = (name: string) => ["--experimental-strip-types", "scripts/" + name + ".ts"];
function environment(path: string) {
  return {
    ...process.env, AVON_DB_PATH: path, AVON_MODE: "demo",
    AVON_ORIGIN: "http://127.0.0.1:3000", AVON_PORT: "3000", AVON_HOST: "127.0.0.1",
    AVON_CREDENTIAL_KEY: "", AVON_DEV_PASSWORD: "",
  };
}

function run(service: string, path: string, options: Record<string, string> = {}, code = 1) {
  const result = spawnSync(process.execPath, args(service), {
    env: { ...environment(path), ...options }, encoding: "utf8", windowsHide: true, timeout: 10000,
  });
  assert.equal(result.status, code, result.stdout + result.stderr);
  assert.equal(result.stderr.includes("PRIVATE-P5"), false);
  assert.equal(result.stdout.includes("PRIVATE-P5"), false);
  return JSON.parse(result.stdout.trim());
}

test("P5 service startup rejects invalid settings and missing storage without creating data", () => {
  const root = mkdtempSync(join(tmpdir(), "avon-config-"));
  const path = join(root, "PRIVATE-P5.sqlite");
  try {
    for (const service of ["web", "scheduler"]) {
      assert.equal(run(service, path).event, "database_missing");
      assert.equal(run(service, path, { AVON_MODE: "" }).event, "invalid_mode_or_origin");
      assert.equal(run(service, path, { AVON_HOST: "0.0.0.0" }).event, "invalid_binding");
      assert.equal(run(service, path, { AVON_PORT: "70000" }).event, "invalid_binding");
      assert.equal(run(service, path, { AVON_ORIGIN: "http://127.0.0.1:3001" }).event, "origin_mismatch");
      assert.equal(run(service, path, { AVON_MODE: "release" }).event, "invalid_mode_or_origin");
      assert.equal(run(service, path, {
        AVON_MODE: "release", AVON_ORIGIN: "https://example.test", AVON_CREDENTIAL_KEY: "PRIVATE-P5",
      }).event, "invalid_key_config");
    }
    assert.equal(run("migrate", ".next/PRIVATE-P5.sqlite").event, "invalid_storage");
    assert.equal(run("migrate", "public/PRIVATE-P5.sqlite").event, "invalid_storage");
    assert.equal(existsSync(path), false);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("P5 migration is repeatable, leaves accounts empty and rejects schema drift", () => {
  const root = mkdtempSync(join(tmpdir(), "avon-migrate-"));
  const path = join(root, "candidate.sqlite");
  try {
    const unrelated = join(root, "unrelated.sqlite");
    const other = new DatabaseSync(unrelated);
    try {
      other.exec("CREATE TABLE records(id TEXT)");
      assert.equal(run("migrate", unrelated).event, "startup_failed");
      assert.equal(other.prepare("SELECT count(*) n FROM sqlite_schema WHERE type='table'").get()?.n, 1);
    } finally { other.close(); }
    const first = run("migrate", path, {}, 0);
    assert.equal(first.version, 14);
    assert.equal(run("migrate", path, {}, 0).version, first.version);
    const db = new DatabaseSync(path);
    try {
      assert.equal(db.prepare("SELECT count(*) n FROM users").get()?.n, 0);
      db.exec("INSERT INTO schema_migrations VALUES(999,0)");
      assert.equal(run("scheduler", path).event, "startup_failed");
      assert.equal(run("migrate", path).event, "startup_failed");
      db.exec("DELETE FROM schema_migrations WHERE version=999; DROP INDEX report_due");
      assert.equal(run("scheduler", path).event, "startup_failed");
    } finally { db.close(); }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("P5 scheduler watch emits one correlated tick and drains between jobs", async () => {
  const root = mkdtempSync(join(tmpdir(), "avon-watch-"));
  const path = join(root, "scheduler.sqlite");
  openDatabase(path).close();
  const worker = spawn(process.execPath, [...args("scheduler"), "--watch"], {
    env: environment(path), windowsHide: true, stdio: ["ignore", "pipe", "pipe", "ipc"],
  });
  let logs = "";
  const signal = AbortSignal.timeout(12000);
  try {
    worker.stdout!.on("data", chunk => { logs += chunk; });
    const stopped = once(worker, "close", { signal });
    await once(worker.stdout!, "data", { signal });
    worker.send("shutdown");
    assert.equal((await stopped)[0], 0);
    const lines = logs.trim().split("\n").map(line => JSON.parse(line));
    assert.deepEqual(lines.map(l => l.event), ["tick", "stopped"]);
    assert.match(lines[0].id, /^[0-9a-f-]{36}$/);
    assert.equal(lines[0].failed, 0);
  } finally {
    if (worker.exitCode === null) worker.kill();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  }
});
