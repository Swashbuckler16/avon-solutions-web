import { existsSync, statSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { checkLedger, checkSchema, closeDb, getDb } from "../lib/db.ts";
import { configure, log, startupFailure } from "./service.ts";

try {
  const { path } = configure();
  // Never initialize tables in an unrelated or newer SQLite file.
  if (existsSync(path) && statSync(path).size > 0) {
    const current = new DatabaseSync(path, { readOnly: true });
    try { checkLedger(current, true); } finally { current.close(); }
  }
  const db = getDb();
  checkSchema(db);
  if (db.prepare("PRAGMA foreign_key_check").get() ||
      db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok")
    throw new Error("database_unready");
  log("migration", "complete", { version: checkLedger(db) });
} catch (error) {
  startupFailure("migration", error);
  process.exitCode = 1;
} finally { closeDb(); }
