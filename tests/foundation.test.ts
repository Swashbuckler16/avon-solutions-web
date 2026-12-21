import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync, readdirSync, chmodSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openDatabase } from "../lib/db.ts";
import { seed } from "../lib/seed.ts";
import {
  authenticate,
  can,
  consumeLoginAttempt,
  createSession,
  digest,
  hashPassword,
  revokeSession,
  SESSION_SECONDS,
  sessionUser,
  validOrigin,
  verifyPassword,
} from "../lib/auth-core.ts";
import { overview } from "../lib/overview.ts";

test("passwords are salted; invalid passwords and corrupt hashes fail", async () => {
  const hash = await hashPassword("test-only-password");
  assert.notEqual(hash, await hashPassword("test-only-password"));
  assert.equal(await verifyPassword("test-only-password", hash), true);
  assert.equal(await verifyPassword("wrong", hash), false);
  assert.equal(await verifyPassword("wrong", "invalid"), false);
});
test("migrations and seeding are repeatable; records and profile survive reopening", async () => {
  const directory = mkdtempSync(join(tmpdir(), "avon-test-"));
  const path = join(directory, "test.sqlite");
  let db = openDatabase(path);
  try {
    assert.equal((await seed(db)).length, 3);
    assert.equal((await seed(db)).length, 0);
    assert.equal(
      (db.prepare("SELECT count(*) n FROM orders").get() as { n: number }).n,
      48,
    );
    db.prepare("UPDATE users SET name=? WHERE id=?").run(
      "Persisted Admin",
      "admin",
    );
    db.close();
    db = openDatabase(path);
    assert.equal(
      db.prepare("SELECT name FROM users WHERE id=?").get("admin")?.name,
      "Persisted Admin",
    );
    assert.equal(
      (
        db.prepare("SELECT count(*) n FROM schema_migrations").get() as {
          n: number;
        }
      ).n,
      17,
    );
    assert.throws(() =>
      db.prepare("UPDATE users SET role='superuser' WHERE id='admin'").run(),
    );
    assert.throws(() => db.prepare("UPDATE orders SET amount_paise=-1").run());
  } finally {
    db.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
test("authentication, hashed sessions, expiration and logout", async () => {
  const db = openDatabase(":memory:");
  try {
    const accounts = await seed(db);
    const admin = accounts.find((a) => a.role === "admin")!;
    assert.equal(
      (await authenticate(db, admin.email, admin.password))?.role,
      "admin",
    );
    assert.equal(await authenticate(db, admin.email, "wrong"), null);
    assert.equal(
      await authenticate(db, "nobody@avon.local", admin.password),
      null,
    );
    const token = createSession(db, "admin", 1000);
    assert.equal(
      db.prepare("SELECT token_hash FROM sessions").get()?.token_hash,
      digest(token),
    );
    assert.equal(sessionUser(db, token, 1001)?.id, "admin");
    assert.equal(
      Object.getPrototypeOf(sessionUser(db, token, 1001)),
      Object.prototype,
    );
    assert.equal(sessionUser(db, token, 1000 + SESSION_SECONDS * 1000), null);
    assert.equal(sessionUser(db, "invalid", 1001), null);
    revokeSession(db, token);
    assert.equal(sessionUser(db, token, 1001), null);
  } finally {
    db.close();
  }
});
test("role permissions and same-origin mutations are explicit", () => {
  assert.equal(can("admin", "manage_users"), true);
  assert.equal(can("operator", "operate"), true);
  assert.equal(can("operator", "manage_users"), false);
  assert.equal(can("viewer", "operate"), false);
  assert.equal(can("viewer", "view"), true);
  assert.equal(can("admin", "unknown"), false);
  assert.equal(
    validOrigin(process.env.AVON_ORIGIN || "http://127.0.0.1:3000"),
    true,
  );
  assert.equal(validOrigin("http://localhost:3000"), true);
  assert.equal(validOrigin("http://localhost:9999"), false);
  assert.equal(validOrigin("https://other.example"), false);
  assert.equal(validOrigin(null), false);
});
test("sign-in attempts are limited and reset after the window", () => {
  const db = openDatabase(":memory:");
  try {
    for (let i = 0; i < 10; i++)
      assert.equal(consumeLoginAttempt(db, "viewer@avon.local", 1000), true);
    assert.equal(consumeLoginAttempt(db, "viewer@avon.local", 1000), false);
    assert.equal(consumeLoginAttempt(db, "viewer@avon.local", 901001), true);
  } finally {
    db.close();
  }
});
test("dashboard metrics reconcile with records; literal search cannot broaden the query", async () => {
  const db = openDatabase(":memory:");
  try {
    await seed(db);
    const data = overview(db, 7);
    assert.equal(data.orders, 48);
    assert.equal(
      data.groups.reduce((n, g) => n + g.count, 0),
      data.shipments,
    );
    assert.equal(
      data.trend.reduce((n, d) => n + d.count, 0),
      data.shipments,
    );
    assert.equal(
      data.trend.reduce((n, d) => n + d.delivered, 0),
      data.delivered,
    );
    assert.equal(data.activity.length, 8);
    assert.equal(overview(db, 7, "AV-1048").matches, 1);
    assert.equal(overview(db, 7, "%").matches, 0);
    assert.equal(overview(db, 7, "' OR 1=1 --").matches, 0);
    assert.equal(
      overview(db, 7, "", new Date("2000-01-01T00:00:00Z")).orders,
      0,
    );
  } finally {
    db.close();
  }
});


test("version 9 and 10 preserve existing orders, child records and foreign keys", async () => {
  const directory=mkdtempSync(join(tmpdir(),"avon-migrate-"));
  const path=join(directory,"old.sqlite");
  let db=new DatabaseSync(path);
  try {
    db.exec("PRAGMA foreign_keys=ON; CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)");
    for (const [index,file] of readdirSync("migrations").sort().slice(0,8).entries()) {
      db.exec(readFileSync(join("migrations",file),"utf8"));
      db.prepare("INSERT INTO schema_migrations VALUES (?,0)").run(index+1);
    }
    await seed(db);
    if (process.platform !== "win32") chmodSync(path,0o600);
    const before=db.prepare("SELECT id,reference,customer,destination,warehouse_id,status,payment_mode,amount_paise,created_date,synthetic,customer_id,details,revision,updated_at,creation_seq FROM orders ORDER BY id").all();
    const shipments=db.prepare("SELECT id,order_id FROM shipments ORDER BY id").all();
    db.close();
    db=openDatabase(path);
    assert.deepEqual(db.prepare("SELECT id,reference,customer,destination,warehouse_id,status,payment_mode,amount_paise,created_date,synthetic,customer_id,details,revision,updated_at,creation_seq FROM orders ORDER BY id").all(),before);
    assert.deepEqual(db.prepare("SELECT id,order_id FROM shipments ORDER BY id").all(),shipments);
    assert.equal(db.prepare("PRAGMA foreign_keys").get()?.foreign_keys,1);
    assert.equal(db.prepare("PRAGMA foreign_key_check").all().length,0);
    assert.throws(()=>db.prepare("DELETE FROM orders WHERE id=?").run(shipments[0].order_id));
  } finally { db.close(); rmSync(directory,{recursive:true,force:true}); }
});

test("POSIX database creation is private and unsafe existing permissions are rejected", {skip:process.platform === "win32"}, () => {
  const directory=mkdtempSync(join(tmpdir(),"avon-permissions-"));
  const path=join(directory,"private","data.sqlite");
  try {
    openDatabase(path).close();
    assert.equal(statSync(join(directory,"private")).mode & 0o777,0o700);
    assert.equal(statSync(path).mode & 0o777,0o600);
    chmodSync(path,0o644);
    assert.throws(()=>openDatabase(path),/must be private/);
    assert.equal(statSync(path).mode & 0o777,0o644);
    chmodSync(path,0o600);
    chmodSync(join(directory,"private"),0o755);
    assert.throws(()=>openDatabase(path),/must be private/);
  } finally { rmSync(directory,{recursive:true,force:true}); }
});

test("optional local AVON_DEV_PASSWORD sets and updates seeded test accounts outside production", async () => {
  const db = openDatabase(":memory:");
  const prevNodeEnv = process.env.NODE_ENV;
  try {
    const initial = await seed(db);
    assert.equal(initial.length, 3);
    const updated = await seed(db, {
      devPassword: "local-dev-pass",
      updateExistingPasswords: true,
    });
    assert.equal(updated.length, 3);
    for (const role of ["admin", "operator", "viewer"]) {
      const user = await authenticate(db, `${role}@avon.local`, "local-dev-pass");
      assert.equal(user?.role, role);
    }
    await assert.rejects(
      () => seed(db, { devPassword: "short", updateExistingPasswords: true }),
      /at least 8 characters/,
    );
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    await assert.rejects(
      () =>
        seed(db, {
          devPassword: "local-dev-pass",
          updateExistingPasswords: true,
        }),
      /production/,
    );
  } finally {
    const env: Record<string, string | undefined> = process.env;
    if (prevNodeEnv === undefined) delete env.NODE_ENV;
    else env.NODE_ENV = prevNodeEnv;
    db.close();
  }
});

test("M04 & L01 dashboard overview preserves exact paise and unique order IDs for shared references across shops", async () => {
  const { formatINR } = await import("../lib/shipping-format.ts");
  const { saveCustomer, saveWarehouse, saveOrder } = await import("../lib/orders.ts");
  const db = openDatabase(":memory:");
  try {
    await seed(db);
    const admin = { id: "admin", email: "admin@avon.local", name: "Admin", role: "admin" as const };
    const addr = {
      name: "Contact", phone: "9999999999", address: "1 Road",
      city: "Chennai", state: "Tamil Nadu", pincode: "600001",
    };
    const shopA = saveCustomer(db, admin, { ...addr, name: "Shop A", email: "a@example.test" });
    const shopB = saveCustomer(db, admin, { ...addr, name: "Shop B", email: "b@example.test" });
    const whA = saveWarehouse(db, admin, { ...addr, code: "WHA", customer_id: shopA });
    const whB = saveWarehouse(db, admin, { ...addr, code: "WHB", customer_id: shopB });

    const idA = saveOrder(db, admin, {
      reference: "ZZZ-SHARED", customer_id: shopA, warehouse_id: whA, recipient: addr,
      payment_mode: "prepaid", invoice_number: "INV-A", invoice_date: "2026-12-20",
      carrier: "Blue Dart", items: [{ name: "Item", sku: "S", hsn: "6109", quantity: 2, price: "100.25" }],
      packages: [{ weight: "0.5", length: "20", width: "15", height: "10" }], notes: "",
    });
    const idB = saveOrder(db, admin, {
      reference: "ZZZ-SHARED", customer_id: shopB, warehouse_id: whB, recipient: addr,
      payment_mode: "cod", invoice_number: "INV-B", invoice_date: "2026-12-20",
      carrier: "Blue Dart", items: [{ name: "Item", sku: "S", hsn: "6109", quantity: 1, price: "200.99" }],
      packages: [{ weight: "0.5", length: "20", width: "15", height: "10" }], notes: "",
    });

    const all = overview(db, 30, "ZZZ-SHARED", new Date(), null);
    assert.equal(all.matches, 2);
    assert.equal(all.activity.length, 2);
    assert.equal(new Set(all.activity.map((r) => r.id)).size, 2);
    assert.ok(all.activity.some((r) => r.id === idA && r.amount_paise === 20050));
    assert.ok(all.activity.some((r) => r.id === idB && r.amount_paise === 20099));

    // Customer-scoped views still isolate cleanly
    assert.deepEqual(overview(db, 30, "ZZZ-SHARED", new Date(), shopA).activity.map((r) => r.id), [idA]);
    assert.deepEqual(overview(db, 30, "ZZZ-SHARED", new Date(), shopB).activity.map((r) => r.id), [idB]);

    // M04 exact paise formatting check (1, 100, 20049, 20050, 20099 paise)
    const norm = (s: string) => s.replace(/\s+/g, "");
    assert.equal(norm(formatINR(1)), "₹0.01");
    assert.equal(norm(formatINR(100)), "₹1.00");
    assert.equal(norm(formatINR(20049)), "₹200.49");
    assert.equal(norm(formatINR(20050)), "₹200.50");
    assert.equal(norm(formatINR(20099)), "₹200.99");
  } finally {
    db.close();
  }
});
