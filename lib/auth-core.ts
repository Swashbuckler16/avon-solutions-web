import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import type { DatabaseSync } from "node:sqlite";

const derive = promisify(scrypt);
export const SESSION_SECONDS = 8 * 60 * 60;
export type Role = "admin" | "operator" | "viewer";
export type User = {
  id: string;
  email: string;
  name: string;
  role: Role;
  customer_id?: string | null;
};
export const permissions = {
  admin: ["view", "manage_users", "manage_settings", "operate"],
  operator: ["view", "operate"],
  viewer: ["view"],
} as const;
export function can(role: Role, permission: string) {
  return (permissions[role] as readonly string[]).includes(permission);
}
export const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  const key = (await derive(password, salt, 64)) as Buffer;
  return `${salt}:${key.toString("hex")}`;
}
export async function verifyPassword(password: string, stored: string) {
  const [salt, key] = stored.split(":");
  if (!/^[a-f0-9]{32}:[a-f0-9]{128}$/.test(stored)) return false;
  const actual = (await derive(password, salt, 64)) as Buffer;
  return timingSafeEqual(actual, Buffer.from(key, "hex"));
}

export function createSession(
  db: DatabaseSync,
  userId: string,
  now = Date.now(),
) {
  const token = randomBytes(32).toString("hex");
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(now);
  const created = db.prepare(
    "INSERT INTO sessions SELECT ?, id, ? FROM users WHERE id=? AND enabled=1 AND password_hash<>'pending' AND (customer_id IS NULL OR (role<>'admin' AND EXISTS(SELECT 1 FROM customers WHERE id=users.customer_id AND active=1)))",
  ).run(
    digest(token),
    now + SESSION_SECONDS * 1000,
    userId,
  );
  if (!created.changes) throw new Error("Account unavailable.");
  return token;
}
export function sessionUser(
  db: DatabaseSync,
  token?: string,
  now = Date.now(),
): (User & {switched: boolean}) | null {
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
  const row = db
    .prepare(
      `SELECT u.id,u.email,u.name,
      CASE WHEN sc.customer_id IS NOT NULL THEN 'operator' ELSE u.role END role,
      COALESCE(u.customer_id,sc.customer_id) customer_id,
      sc.customer_id IS NOT NULL switched
    FROM sessions s JOIN users u ON u.id=s.user_id
    LEFT JOIN session_scopes sc ON sc.token_hash=s.token_hash
    WHERE s.token_hash=? AND s.expires_at>? AND u.enabled=1 AND u.password_hash<>'pending'
      AND (u.customer_id IS NULL OR u.role<>'admin')
      AND (sc.customer_id IS NULL OR (u.customer_id IS NULL AND u.role IN ('admin','operator')))
      AND (COALESCE(u.customer_id,sc.customer_id) IS NULL OR EXISTS(
        SELECT 1 FROM customers c WHERE c.id=COALESCE(u.customer_id,sc.customer_id) AND c.active=1))`,
    )
    .get(digest(token), now) as (User & {switched: number}) | undefined;
  // SQLite returns null-prototype rows; React server/client boundaries require plain objects.
  return row ? { ...row, switched: Boolean(row.switched) } : null;
}
export function revokeSession(db: DatabaseSync, token: string) {
  db.prepare("DELETE FROM sessions WHERE token_hash=?").run(digest(token));
}

export function consumeLoginAttempt(
  db: DatabaseSync,
  email: string,
  now = Date.now(),
) {
  const key = digest(email);
  db.prepare("DELETE FROM login_attempts WHERE reset_at <= ?").run(now);
  const row = db
    .prepare(
      `INSERT INTO login_attempts VALUES (?,1,?)
    ON CONFLICT(key) DO UPDATE SET attempts=attempts+1 RETURNING attempts`,
    )
    .get(key, now + 15 * 60 * 1000) as { attempts: number };
  return row.attempts <= 10;
}

export async function authenticate(
  db: DatabaseSync,
  email: string,
  password: string,
): Promise<User | null> {
  const lookup = db.prepare(
    "SELECT id,email,name,role,customer_id,password_hash,access_revision FROM users WHERE email=? AND enabled=1 AND (customer_id IS NULL OR (role<>'admin' AND EXISTS(SELECT 1 FROM customers WHERE id=users.customer_id AND active=1)))",
  );
  const row = lookup.get(email) as (User & { password_hash: string; access_revision: number }) | undefined;
  // Equal-cost password derivation for nonexistent users avoids a quick account-existence signal.
  const fallback = "0".repeat(32) + ":" + "0".repeat(128);
  const valid = await verifyPassword(password, row?.password_hash || fallback);
  if (!row || !valid) return null;
  // Access can change while scrypt runs.
  const current = lookup.get(email);
  if (!current || current.id !== row.id || current.access_revision !== row.access_revision) return null;
  db.prepare("DELETE FROM login_attempts WHERE key=?").run(digest(email));
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    customer_id: row.customer_id,
  };
}

export const appOrigin = () =>
  process.env.AVON_ORIGIN || "http://127.0.0.1:3000";

export function allowedOrigins(): string[] {
  const configured = appOrigin();
  try {
    const url = new URL(configured);
    if (url.hostname === "127.0.0.1" || url.hostname === "localhost") {
      const alt = new URL(configured);
      alt.hostname = url.hostname === "127.0.0.1" ? "localhost" : "127.0.0.1";
      return [url.origin, alt.origin];
    }
    return [url.origin];
  } catch {
    return [configured];
  }
}

export function validOrigin(origin: string | null) {
  return Boolean(origin && allowedOrigins().includes(origin));
}

export function redirectOrigin(origin: string | null) {
  const allowed = allowedOrigins();
  return origin && allowed.includes(origin) ? origin : allowed[0];
}
