import { randomUUID } from "node:crypto";
import { accessSync, constants, existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { demoMode } from "../lib/runtime.ts";
import { checkLedger, checkSchema, getDb } from "../lib/db.ts";

type Service = "web" | "scheduler" | "migration";

// Only fixed event names and operational counters belong in application logs.
export function log(service: Service, event: string, fields: Record<string, number> = {}, id = randomUUID()) {
  console.log(JSON.stringify({ time: new Date().toISOString(), service, event, id, ...fields }));
}

function inside(root: string, path: string) {
  const rel = relative(root, path);
  return !isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep);
}

export function configure() {
  if (process.versions.node !== readFileSync(".node-version", "utf8").trim())
    throw new Error("runtime_mismatch");
  if (existsSync(".env.local")) process.loadEnvFile(".env.local");
  Object.assign(process.env, { NODE_ENV: "production" });
  const host = process.env.AVON_HOST ?? "127.0.0.1";
  const rawPort = process.env.AVON_PORT ?? "3000";
  const port = Number(rawPort);
  if (!["127.0.0.1", "localhost"].includes(host) ||
      !/^[1-9]\d{0,4}$/.test(rawPort) || port > 65535)
    throw new Error("invalid_binding");

  if (!process.env.AVON_MODE) throw new Error("invalid_mode_or_origin");
  const demo = process.env.AVON_MODE === "demo";
  const origin = new URL(`http://${host}:${port}`).origin;
  if (demo) {
    process.env.AVON_ORIGIN ??= origin;
    if (process.env.AVON_ORIGIN !== origin) throw new Error("origin_mismatch");
  }
  try { demoMode(); } catch { throw new Error("invalid_mode_or_origin"); }
  const key = process.env.AVON_CREDENTIAL_KEY?.trim();
  if ((!demo || key) && (!key || key.length < (demo ? 16 : 32)))
    throw new Error("invalid_key_config");
  const storage = process.env.AVON_DB_PATH ?? ".local/avon.sqlite";
  if (!storage.trim() || storage === ":memory:" || (!demo && !isAbsolute(storage)))
    throw new Error("invalid_storage");

  // Resolve existing symlink ancestors even for a new migration destination.
  let ancestor = resolve(storage);
  while (!existsSync(ancestor) && dirname(ancestor) !== ancestor) ancestor = dirname(ancestor);
  const path = resolve(realpathSync(ancestor), relative(ancestor, resolve(storage)));
  const root = realpathSync(".");
  if ((!demo && inside(root, path)) ||
      [".next", "public", "node_modules", ".git"].some(dir => inside(resolve(root, dir), path)))
    throw new Error("invalid_storage");
  process.env.AVON_DB_PATH = path;
  return { host, port, path };
}

export function startDatabase(path: string) {
  if (!existsSync(path)) throw new Error("database_missing");
  const check = new DatabaseSync(path, { readOnly: true });
  try {
    checkSchema(check);
  } finally { check.close(); }
  const db = getDb();
  if (!ready(db, path)) throw new Error("database_unready");
  return db;
}

export function ready(db: DatabaseSync, path: string) {
  try {
    if (!db.isOpen || !statSync(path).isFile()) return false;
    accessSync(path, constants.R_OK | constants.W_OK);
    accessSync(dirname(path), constants.W_OK);
    checkLedger(db);
    db.prepare("SELECT id,customer_id FROM orders LIMIT 1").get();
    db.prepare("SELECT attempts,available_at FROM report_definitions LIMIT 1").get();
    return true;
  } catch { return false; }
}

export function onStop(stop: () => void) {
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  // A parent process can request the same drain on Windows without force-killing Node.
  process.on("message", message => { if (message === "shutdown") stop(); });
}

export function startupFailure(service: Service, error: unknown) {
  const reason = error instanceof Error ? error.message : "";
  const safe = ["invalid_mode_or_origin", "runtime_mismatch", "invalid_binding", "origin_mismatch", "invalid_key_config",
    "invalid_storage", "database_missing", "database_unready"];
  log(service, safe.includes(reason) ? reason : "startup_failed");
}
