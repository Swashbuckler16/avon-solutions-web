import { randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { digest, hashPassword, sessionUser, type User } from "./auth-core.ts";
import { InputError, record, text, transaction } from "./orders.ts";
import type { AccessCustomerOption, AccessHistoryEntry, AdminUserRecord } from "./access-client.ts";
import { demoMode } from "./runtime.ts";

function actor(db: DatabaseSync, token: string) {
  const user = sessionUser(db, token);
  if (!user) throw new InputError("Sign in required.", 401);
  return user;
}

function history(db: DatabaseSync, user: User, target: string, customer: string | null,
  action: string, reason: string) {
  db.prepare("INSERT INTO access_history(actor_id,target_id,customer_id,action,reason,created_at) VALUES (?,?,?,?,?,?)")
    .run(user.id, target, customer, action, reason, Date.now());
}

// Resolve the effective session once per request. Never send SQLite row prototypes to React.
export function workspaceAccess(db: DatabaseSync, user: User & { switched: boolean }) {
  const canSwitch = user.switched || (!user.customer_id && user.role !== "viewer");
  const rows = user.customer_id
    ? db.prepare("SELECT id,name FROM customers WHERE id=?").all(user.customer_id)
    : canSwitch ? db.prepare("SELECT id,name FROM customers WHERE active=1 ORDER BY name,id").all() : [];
  const customers = (rows as AccessCustomerOption[]).map(row => ({ ...row }));
  return { user, canSwitch, local: demoMode(), customers };
}

export function accountDirectory(db: DatabaseSync, user: User) {
  if (user.customer_id || user.role !== "admin") return null;
  const rows = db.prepare("SELECT id,name,email,role,customer_id,enabled,access_revision,password_hash='pending' AS pending FROM users ORDER BY name").all();
  return (rows as AdminUserRecord[]).map(row => ({ ...row }));
}

export function accessHistory(db: DatabaseSync, user: User) {
  if (user.customer_id || user.role !== "admin") return [];
  const rows = db.prepare("SELECT id,actor_id,target_id,customer_id,action,reason,created_at FROM access_history ORDER BY id DESC LIMIT 100").all();
  return (rows as AccessHistoryEntry[]).map(row => ({ ...row }));
}

export function accessContext(db: DatabaseSync, token: string) {
  const user = actor(db, token);
  return { ...workspaceAccess(db, user), history: accessHistory(db, user) };
}

function activeCustomer(db: DatabaseSync, id: string) {
  if (!db.prepare("SELECT id FROM customers WHERE id=? AND active=1").get(id))
    throw new InputError("Active customer not found.", 404);
}

function roleFor(value: unknown, customer: string | null) {
  const role = text(value, "Role", 12);
  if (!["operator", "viewer"].includes(role) && !(role === "admin" && !customer))
    throw new InputError("Invalid role for this account.");
  return role;
}

// Only the initiating administrator sees the local handoff code, once.
function issue(db: DatabaseSync, id: string, purpose: string) {
  const code = randomBytes(32).toString("hex");
  const expires_at = Date.now() + 30 * 60_000;
  db.prepare("INSERT OR REPLACE INTO access_links(user_id,token_hash,purpose,expires_at) VALUES (?,?,?,?)")
    .run(id, digest(code), purpose, expires_at);
  return { id, code, expires_at, delivery: "local_only", sent: false };
}

export function manageAccess(db: DatabaseSync, token: string, input: unknown) {
  const v = record(input);
  return transaction(db, () => {
    const user = actor(db, token);
    const action = text(v.action, "Action", 16);
    const reason = text(v.reason, "Reason", 200);
    if (action === "switch") {
      if (user.role === "viewer" || (user.customer_id && !user.switched))
        throw new InputError("Workspace staff only.", 403);
      if (v.from !== (user.customer_id ?? null))
        throw new InputError("Workspace changed. Reload before switching.", 409);
      const customer = v.customer_id === null ? null : text(v.customer_id, "Customer");
      if (customer && user.switched)
        throw new InputError("Return to the workspace before selecting a different customer.", 409);
      if (customer) activeCustomer(db, customer);
      db.prepare("DELETE FROM session_scopes WHERE token_hash=?").run(digest(token));
      if (customer) db.prepare("INSERT INTO session_scopes VALUES (?,?)").run(digest(token), customer);
      history(db, user, user.id, customer ?? user.customer_id ?? null, customer ? "enter" : "leave", reason);
      return { user: actor(db, token) };
    }
    if (user.customer_id || user.role !== "admin")
      throw new InputError("Administrator access required.", 403);
    if ((action === "invite" || action === "reset") && !demoMode())
      throw new InputError("No delivery service configured. Nothing was sent.", 503);
    if (action === "invite") {
      // Explicit null is required to grant an account workspace-wide access.
      const customer = v.customer_id === null ? null : text(v.customer_id, "Customer");
      if (customer) activeCustomer(db, customer);
      const role = roleFor(v.role, customer);
      const name = text(v.name, "Name", 80);
      const email = text(v.email, "Email", 160).toLowerCase();
      if (name.length < 2 || !/^\S+@\S+\.\S+$/.test(email))
        throw new InputError("Enter a valid name and email.");
      if (db.prepare("SELECT id FROM users WHERE email=?").get(email))
        throw new InputError("An account already exists for this email.", 409);
      const id = randomUUID();
      db.prepare("INSERT INTO users(id,name,email,customer_id,role,password_hash,created_at) VALUES (?,?,?,?,?,'pending',?)")
        .run(id, name, email, customer, role, Date.now());
      history(db,user,id,customer,"invite:" + role,reason);
      return issue(db,id,"invite");
    }
    const id = text(v.id, "Account");
    if (user.id === id) throw new InputError("Another administrator must manage your account.", 403);
    const target = db.prepare("SELECT role,customer_id,enabled,access_revision FROM users WHERE id=?").get(id);
    if (!target) throw new InputError("Account not found.", 404);
    if (target.access_revision !== v.revision) throw new InputError("Account changed. Reload.", 409);
    const customer = target.customer_id === null ? null : String(target.customer_id);
    if (action === "reset") {
      if (!target.enabled) throw new InputError("Enable this account first.", 409);
      if (customer) activeCustomer(db, customer);
      db.prepare("UPDATE users SET password_hash='pending',access_revision=access_revision+1 WHERE id=?").run(id);
      history(db,user,id,customer,action,reason);
      return issue(db,id,action);
    }
    if (action === "role") {
      const role = roleFor(v.role, customer);
      if (role === target.role) throw new InputError("Choose a different role.");
      db.prepare("UPDATE users SET role=? WHERE id=?").run(role,id);
      history(db,user,id,customer,target.role + "->" + role,reason);
    } else if (action === "disable" || action === "enable") {
      const enabled = Number(action === "enable");
      if (enabled === target.enabled) throw new InputError("Account already in this state.", 409);
      db.prepare("UPDATE users SET enabled=? WHERE id=?").run(enabled,id);
      history(db,user,id,customer,action,reason);
    } else throw new InputError("Unknown account action.");
    return { id, updated: true };
  });
}

export async function redeemAccess(db: DatabaseSync, input: unknown) {
  if (!demoMode()) throw new InputError("Local setup is disabled.", 403);
  const v = record(input);
  const code = text(v.code, "Setup code", 64);
  if (typeof v.password !== "string" || v.password.trim().length < 12 || v.password.length > 256)
    throw new InputError("Choose a password of 12–256 characters.");
  const lookup = db.prepare(`SELECT u.id,u.customer_id,l.purpose FROM access_links l JOIN users u ON u.id=l.user_id
    WHERE l.token_hash=? AND l.expires_at>? AND u.enabled=1 AND u.password_hash='pending'
    AND (u.customer_id IS NULL OR EXISTS(SELECT 1 FROM customers WHERE id=u.customer_id AND active=1))`);
  const key = digest(code);
  const invalid = () => new InputError("Invalid or expired setup code.");
  if (!lookup.get(key, Date.now())) throw invalid();
  const hash = await hashPassword(v.password);
  return transaction(db, () => {
    const link = lookup.get(key, Date.now());
    if (!link) throw invalid();
    db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(hash,link.id);
    db.prepare("INSERT INTO access_history(actor_id,target_id,customer_id,action,reason,created_at) VALUES (?,?,?,?,?,?)")
      .run(link.id,link.id,link.customer_id,link.purpose + "_accepted","Local setup completed",Date.now());
    return { updated: true };
  });
}
