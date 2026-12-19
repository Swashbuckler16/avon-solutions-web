import { demoMode } from "./runtime.ts";
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync, openSync, closeSync, statSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";

let connection: DatabaseSync | undefined;

export function openDatabase(path: string) {
  if (path !== ":memory:") {
    const directory = dirname(resolve(path));
    mkdirSync(directory, { recursive: true, mode: 0o700 });
    if (process.platform !== "win32") {
      for (const entry of [directory, path, path + "-wal", path + "-shm"]) {
        if (existsSync(entry) && (statSync(entry).mode & 0o077))
          throw new Error(`Database storage must be private. Restrict ${entry} to its owner (chmod 700 for directories, 600 for files).`);
      }
    }
    try { closeSync(openSync(path, "wx", 0o600)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
  }
  const db = new DatabaseSync(path);
  db.exec(
    "PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;",
  );
  db.exec(
    "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)",
  );
  for (const [index, file] of [
    "001-foundation.sql",
    "002-orders.sql",
    "003-order-sequence.sql",
    "004-shipping.sql",
    "005-operations.sql",
    "006-exception-followup.sql",
    "007-dispatch.sql",
    "008-final-workspace.sql",
    "009-customer-references.sql",
    "010-waybill-and-bulk-fields.sql",
    "011-carrier-integrations.sql",
    "012-account-access.sql",
    "013-booking-intent.sql",
    "014-report-claims.sql",
  ].entries()) {
    const version = index + 1;
    if (
      db
        .prepare("SELECT version FROM schema_migrations WHERE version=?")
        .get(version)
    )
      continue;
    // Rebuild orders without cascading deletes; validate all links before commit.
    if (version === 9) db.exec("PRAGMA foreign_keys=OFF");
    db.exec("BEGIN IMMEDIATE");
    try {
      // Recheck under the write lock: development workers can start together.
      if (
        !db
          .prepare("SELECT version FROM schema_migrations WHERE version=?")
          .get(version)
      ) {
        db.exec(readFileSync(resolve("migrations", file), "utf8"));
        db.prepare("INSERT INTO schema_migrations VALUES (?, ?)").run(
          version,
          Date.now(),
        );
      }
      if (version === 9 && db.prepare("PRAGMA foreign_key_check").all().length)
        throw new Error("Migration failed: invalid foreign keys.");
      db.exec("COMMIT");
      if (version === 9) db.exec("PRAGMA foreign_keys=ON");
    } catch (error) {
      db.exec("ROLLBACK");
      db.close();
      throw error;
    }
  }
  return db;
}

export function getDb() {
  // ponytail: one SQLite writer suits a local team; migrate to PostgreSQL if concurrent writes become a bottleneck.
  if (!connection) {
    const demo = demoMode();
    const db = openDatabase(process.env.AVON_DB_PATH || ".local/avon.sqlite");
    if (!demo && db.prepare("SELECT 1 FROM users WHERE email LIKE '%@avon.local' UNION ALL SELECT 1 FROM orders WHERE synthetic=1 LIMIT 1").get()) {
      db.close();
      throw new Error("Release cannot use the seeded demo database.");
    }
    connection = db;
  }
  return connection;
}
