import assert from "node:assert/strict";
import { cpus, totalmem, platform, release } from "node:os";
import type { DatabaseSync } from "node:sqlite";
import { createSession, type User } from "../lib/auth-core.ts";
import { saveWarehouse } from "../lib/orders.ts";
import { importFields, importOrders } from "../lib/imports.ts";
import { quoteShipment } from "../lib/shipping.ts";
import { saveReport } from "../lib/reports.ts";

function stats(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    count: sorted.length,
    p95Ms: sorted.length ? +sorted[Math.ceil(sorted.length * 0.95) - 1].toFixed(2) : null,
    maxMs: sorted.length ? +sorted.at(-1)!.toFixed(2) : null,
  };
}

export async function mixedWorkload(
  db: DatabaseSync, users: User[], origin: string, sessions: number,
) {
  const waves = 10, batch = 10;
  const actions = ["dashboard", "orders", "import", "booking", "export"];
  const samples = Object.fromEntries(actions.map(a => [a, [] as number[]]));
  const warehouses = users.map((user, i) => saveWarehouse(db, user, {
    name: "Test pickup", phone: "9999999999", address: "1 Test Road",
    city: "Chennai", state: "Tamil Nadu", pincode: "600001",
    code: "BATCH-" + i, customer_id: user.id,
  }));
  const clients = Array.from({ length: sessions }, (_, i) => {
    const user = users[i % users.length];
    return { user, cookie: "avon_session=" + createSession(db, user.id) };
  });
  const mapping = Object.fromEntries(importFields.map(f => [f, f]));
  const input = (user: User, prefix: string, count: number) => ({
    customer_id: user.id, warehouse_id: warehouses[users.indexOf(user)], mapping,
    rows: Array.from({ length: count }, (_, i) => ({
      reference: prefix + "-" + i, recipient_name: "Batch Recipient",
      phone: "9999999999", address: "1 Test Road", city: "Chennai", state: "Tamil Nadu",
      pincode: "600001", product: "Test item", sku: "BULK", hsn: "6109", quantity: "1",
      price: "10", weight: "1", length: "10", width: "10", height: "10",
      invoice_number: "BATCH", invoice_date: "2026-11-20", payment_mode: "prepaid",
      carrier: "Blue Dart",
    })),
  });
  const schedule = saveReport(db, users[0], {
    name: "Benchmark", filters: { status: "exception" }, interval_hours: 1,
  });
  const jobs = Array.from({ length: waves }, (_, wave) => clients.map(({user, cookie}, i) => {
    const action = actions[(i + wave) % actions.length];
    const key = `mixed-${wave}-${i}`;
    let quote_id;
    if (action === "booking") {
      const [row] = importOrders(db, user, input(user, "BOOK-" + key, 1), true);
      assert.equal(row.status, "imported", row.message);
      quote_id = quoteShipment(db, user, { order_id: row.id }).quotes[0].id;
      assert.ok(quote_id);
    }
    return { cookie, user, action, key, quote_id };
  }));
  const errors: string[] = [], waits: number[] = [], lag: number[] = [];
  const request = async (cookie: string, route: string, action?: string, data?: unknown) => {
    const response = await fetch(origin + route, {
      headers: { Cookie: cookie, Origin: origin, "Content-Type": "application/json" },
      method: action ? "POST" : "GET", redirect: "manual",
      body: action ? JSON.stringify({action, data}) : undefined,
      signal: AbortSignal.timeout(30000),
    });
    const body = await response.text();
    if (response.status !== 200 || body.includes("Something didn’t load"))
      throw new Error("HTTP " + response.status);
    return body;
  };
  const start = performance.now();
  // Independent connection probes sample acquisition cost, not per-request lock time.
  const probe = setInterval(() => {
    const t = performance.now();
    try {
      db.exec("BEGIN IMMEDIATE");
      waits.push(performance.now() - t);
      db.exec("ROLLBACK");
    } catch { errors.push("write probe"); }
  }, 25);
  try {
    for (const wave of jobs) {
      const due = Date.now();
      db.prepare("UPDATE report_definitions SET next_run=? WHERE id=?").run(due, schedule.id);
      const pending = wave.map(async ({cookie, user, action, key, quote_id}) => {
        const op = async (name: string, data: unknown) =>
          JSON.parse(await request(cookie, "/api/operations", name, data));
        const t = performance.now();
        try {
          if (action === "import") {
            const payload = input(user, "IMP-" + key, batch);
            const preview = await op("preview", payload);
            const rows = await op("import", {
              ...payload, preview_keys: preview.map((r: {preview_key: string}) => r.preview_key),
            });
            assert.equal(rows.length, batch);
            assert.ok(rows.every((r: {status: string}) => r.status === "imported"));
          } else if (action === "booking") {
            assert.equal((await op("shipping_book", {quote_id, request_key: key})).state, "booked");
          } else if (action === "export") {
            const csv = await request(cookie, "/api/orders/export?q=PERF-");
            assert.equal(csv.trim().split("\n").length, 2001);
            assert.ok(csv.includes("PERF-" + users.indexOf(user) + '"'));
          } else {
            await request(cookie, "/" + action);
          }
        } catch (e) {
          errors.push(action + ": " + (e instanceof Error ? e.message.slice(0, 80) : "failed"));
        } finally {
          samples[action].push(performance.now() - t);
        }
      });
      const tick = request(clients[0].cookie, "/api/operations", "report_tick", {})
        .catch(() => errors.push("scheduler"));
      await Promise.all([...pending, tick]);
      const run = db.prepare("SELECT created_at,status FROM report_runs WHERE definition_id=? AND created_at>=?")
        .all(schedule.id, due);
      if (run.length !== 1 || run[0].status !== "ready") errors.push("scheduled output");
      else lag.push(Number(run[0].created_at) - due);
    }
  } finally { clearInterval(probe); }
  const seconds = (performance.now() - start) / 1000;
  const expected = waves * sessions / actions.length;
  const totals = db.prepare(`SELECT count(*) orders,count(DISTINCT reference) refs,
    sum(amount_paise) paise,sum(status='shipped') booked FROM orders
    WHERE reference LIKE 'IMP-%' OR reference LIKE 'BOOK-%'`).get()!;
  const receipts = db.prepare(`SELECT count(*) n FROM booking_attempts b
    JOIN simulator_receipts r USING(booking_ref) JOIN shipments s ON s.id=b.shipment_id
    JOIN tracking_events e ON e.shipment_id=s.id AND e.event_key='booking'
    WHERE b.outcome='booked' AND s.price_paise=r.price_paise AND s.awb=r.awb`).get()!.n;
  const orders = expected * (batch + 1);
  const reconciled = totals.orders === orders && totals.refs === orders &&
    totals.paise === orders * 1000 && totals.booked === expected && receipts === expected;
  if (errors.length || !reconciled) process.exitCode = 1;
  return {
    host: { os: platform() + " " + release(), cpu: cpus()[0].model,
      logicalCpus: cpus().length, ramGiB: Math.round(totalmem() / 2 ** 30) },
    sessions, waves, batch, seconds: +seconds.toFixed(3),
    actionsPerSecond: +(waves * sessions / seconds).toFixed(2),
    actions: Object.fromEntries(actions.map(a => [a, stats(samples[a])])),
    writeProbe: stats(waits), schedulerLag: stats(lag),
    errorCount: errors.length, firstErrors: errors.slice(0, 3), totals, receipts, reconciled,
  };
}
