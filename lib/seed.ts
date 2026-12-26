import { businessDate } from "./order-format.ts";
import { demoMode } from "./runtime.ts";
import type { DatabaseSync } from "node:sqlite";
import { randomBytes } from "node:crypto";
import { digest, hashPassword, type Role } from "./auth-core.ts";

export async function seed(
  db: DatabaseSync,
  options?: { devPassword?: string; updateExistingPasswords?: boolean },
) {
  const devPassword = (
    options?.devPassword ?? process.env.AVON_DEV_PASSWORD ?? ""
  ).trim();
  if (devPassword) {
    if (process.env.NODE_ENV === "production")
      throw new Error("AVON_DEV_PASSWORD cannot be used in production.");
    if (devPassword.length < 8)
      throw new Error("AVON_DEV_PASSWORD must be at least 8 characters.");
  }
  if (!demoMode()) throw new Error("Demo seeding disabled in release mode.");
  const accounts: { email: string; password: string; role: Role }[] = [];
  const prepared = await Promise.all(
    (["admin", "operator", "viewer"] as Role[]).map(async (role) => {
      const password = devPassword || randomBytes(18).toString("base64url");
      return { role, password, hash: await hashPassword(password) };
    }),
  );
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const { role, password, hash } of prepared) {
      const email = `${role}@avon.local`;
      const existing = db
        .prepare("SELECT id FROM users WHERE email=?")
        .get(email) as { id: string } | undefined;
      if (!existing) {
        db.prepare(
          "INSERT INTO users(id,email,name,role,password_hash,created_at) VALUES (?,?,?,?,?,?)",
        ).run(
          role,
          email,
          role === "admin"
            ? "Cloudhandz Admin"
            : role === "operator"
              ? "Cloudhandz Operator"
              : "Cloudhandz Viewer",
          role,
          hash,
          Date.now(),
        );
        accounts.push({ email, password, role });
      } else if (devPassword && options?.updateExistingPasswords) {
        db.prepare("UPDATE users SET password_hash=? WHERE id=?").run(
          hash,
          existing.id,
        );
        db.prepare("DELETE FROM sessions WHERE user_id=?").run(existing.id);
        db.prepare("DELETE FROM login_attempts WHERE key=?").run(digest(email));
        accounts.push({ email, password, role });
      }
    }
    const insertWarehouse = db.prepare(
      "INSERT OR IGNORE INTO warehouses(id,name,city,code) VALUES (?,?,?,?)",
    );
    insertWarehouse.run("mum", "Mumbai Central", "Mumbai", "MUM-01");
    insertWarehouse.run("blr", "Bengaluru South", "Bengaluru", "BLR-01");
    insertWarehouse.run("del", "Delhi North", "Delhi", "DEL-01");
    if (
      !(
        db.prepare("SELECT count(*) AS count FROM orders").get() as {
          count: number;
        }
      ).count
    ) {
      const cities = [
        "Bengaluru",
        "New Delhi",
        "Pune",
        "Chennai",
        "Hyderabad",
        "Jaipur",
        "Kolkata",
        "Ahmedabad",
      ];
      const names = [
        "Sample Studio",
        "Demo Supply Co.",
        "Example Works",
        "Test Collective",
        "Sample Retail",
        "Demo Systems",
      ];
      const states = [
        "delivered",
        "delivered",
        "in_transit",
        "delivered",
        "out_for_delivery",
        "exception",
        "info_received",
        "rto",
      ];
      const now = Date.now();
      for (let i = 0; i < 48; i++) {
        const date = businessDate(new Date(now - Math.floor(i / 7) * 86400000));
        const id = `sample-${i + 1}`;
        const status =
          i % 9 === 0 ? "new" : i % 13 === 0 ? "unprocessed" : "shipped";
        db.prepare(
          "INSERT INTO orders(id,reference,customer,destination,warehouse_id,status,payment_mode,amount_paise,created_date,synthetic) VALUES (?,?,?,?,?,?,?,?,?,1)",
        ).run(
          id,
          `AV-${1048 - i}`,
          names[i % 6],
          cities[i % 8],
          ["mum", "blr", "del"][i % 3],
          status,
          i % 5 === 0 ? "cod" : "prepaid",
          125000 + i * 3500,
          date,
        );
        if (status === "shipped")
          db.prepare("INSERT INTO shipments(id,order_id,status,carrier,created_date,synthetic) VALUES (?,?,?,?,?,1)").run(
            `demo-${i + 1}`,
            id,
            states[i % 8],
            "Local simulator",
            date,
          );
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return accounts;
}
