import { backup, DatabaseSync } from "node:sqlite";
import {
  linkSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  chmodSync,
  statSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { checkSchema } from "./db.ts";

// A SQLite snapshot includes POD images and report files, which are stored as blobs.
// Publish only a checked snapshot; a hard link publishes atomically and never replaces existing data.
export async function copyDatabase(
  source: string,
  destination: string,
  restore = false,
) {
  const target = resolve(destination);
  if (resolve(source).toLowerCase() === target.toLowerCase())
    throw new Error("Source and destination must be different files.");
  const db = new DatabaseSync(resolve(source), { readOnly: true });
  let temporary: string | undefined;
  try {
    mkdirSync(dirname(target), { recursive: true, mode: 0o700 });
    temporary = mkdtempSync(join(dirname(target), ".avon-snapshot-"));
    const snapshot = join(temporary, "snapshot.sqlite");
    await backup(db, snapshot);
    const check = new DatabaseSync(snapshot);
    try {
      const integrity = check.prepare("PRAGMA integrity_check").all();
      if (
        integrity.length !== 1 ||
        integrity[0].integrity_check !== "ok" ||
        check.prepare("PRAGMA foreign_key_check").all().length
      )
        throw new Error("Database integrity check failed.");
      checkSchema(check);
      if (restore) {
        check.exec(
          "BEGIN IMMEDIATE; DELETE FROM sessions; DELETE FROM access_links; UPDATE shipment_updates SET token_hash=NULL,expires_at=0,revision=revision+1 WHERE token_hash IS NOT NULL; UPDATE report_definitions SET interval_hours=0,next_run=0; COMMIT;",
        );
      }
      check.exec(
        "PRAGMA wal_checkpoint(TRUNCATE); PRAGMA journal_mode=DELETE;",
      );
    } finally {
      check.close();
    }
    // The staging directory is private. Set the file mode before publishing;
    // The hard link preserves it. Windows access remains governed by folder ACLs.
    if (process.platform !== "win32")
      chmodSync(snapshot, statSync(source).mode & 0o600);
    linkSync(snapshot, target);
    return target;
  } finally {
    db.close();
    if (temporary) rmSync(temporary, { recursive: true, force: true });
  }
}
