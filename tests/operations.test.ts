import { overview } from "../lib/overview.ts";
import { listOrders } from "../lib/orders.ts";
import { listShipments } from "../lib/shipping.ts";
import { changeUpdates, publicTimeline, shipmentUpdates, simulateUpdates } from "../lib/updates.ts";
import {enrollExternalTracking,replayExternalTracking} from "../lib/external-tracking.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "../lib/db.ts";
import {
  saveCustomer,
  saveWarehouse,
  saveOrder,
  getOrder,
  transaction,
} from "../lib/orders.ts";
import {
  quoteShipment,
  bookShipment,
  replayTracking,
} from "../lib/shipping.ts";
import {
  caseFile,
  listExceptionCases,
  openException,
  exceptionCases,
  exceptionAction,
  saveRule,
  rules,
  applyRule,
  saveChannel,
  channelTemplates,
  syncChannel,
  saveFreight,
  saveFeedback,
} from "../lib/operations.ts";
import {
  reportRows,
  reportCsv,
  analytics,
  saveReport,
  runReport,
  reportDownload,
  runScheduledReports,
  reportDefinitions,
} from "../lib/reports.ts";
import type { User } from "../lib/auth-core.ts";
import {
  reportWorkbook,
  savedWorkbook,
  reportFilters,
} from "../lib/reports.ts";
import { performance } from "../lib/performance.ts";
import { excel } from "../lib/excel.ts";
import { readSheet } from "read-excel-file/node";
import { reconcileFile, resolveFreight } from "../lib/reconciliation.ts";
import { workspace, saveWorkspace } from "../lib/workspace.ts";
import { importOrders, importFields } from "../lib/imports.ts";
import { bulkQuotes, bulkBook, trackingImport } from "../lib/dispatch.ts";
function setup() {
  const db = openDatabase(":memory:"),
    staff: User = {
      id: "staff",
      email: "staff@example.test",
      name: "Staff",
      role: "admin",
    };
  for (const id of ["staff", "a", "b"])
    db.prepare(
      "INSERT INTO users(id,email,name,role,password_hash,created_at) VALUES (?,?,?,?,?,0)",
    ).run(
      id,
      id + "@example.test",
      id === "staff" ? "Staff" : "Customer",
      id === "staff" ? "admin" : "operator",
      "unused",
    );
  const address = {
    name: "Test Customer",
    phone: "9999999999",
    address: "1 Test Road",
    city: "Chennai",
    state: "Tamil Nadu",
    pincode: "600001",
  };
  const customer = saveCustomer(db, staff, {
      ...address,
      email: "a@example.test",
    }),
    other = saveCustomer(db, staff, { ...address, email: "b@example.test" });
  db.prepare("UPDATE users SET customer_id=? WHERE id='a'").run(customer);
  db.prepare("UPDATE users SET customer_id=? WHERE id='b'").run(other);
  const user: User = {
      ...staff,
      id: "a",
      role: "operator",
      customer_id: customer,
      email: "a@example.test",
    },
    stranger: User = { ...user, id: "b", customer_id: other },
    viewer: User = { ...staff, role: "viewer" };
  const warehouse = saveWarehouse(db, staff, {
    ...address,
    customer_id: customer,
    code: "TEST",
  });
  const data = {
    reference: "OP-1",
    customer_id: customer,
    warehouse_id: warehouse,
    recipient: address,
    items: [{ name: "Product", sku: "", hsn: "", quantity: 1, price: "100" }],
    packages: [{ weight: "1", length: "10", width: "10", height: "10" }],
    payment_mode: "prepaid",
    invoice_number: "INV-1",
    invoice_date: "2026-11-20",
    carrier: "Blue Dart",
    notes: "",
  };
  const order = saveOrder(db, user, data),
    now = Date.now() - 10_000;
  const book = () => {
    const q = quoteShipment(db, user, { order_id: order }, now).quotes.find(
      (q) => q.available,
    )!;
    return bookShipment(
      db,
      user,
      { quote_id: q.id, request_key: "test-book-0001", scenario: "success" },
      now,
    ).id!;
  };
  return {
    db,
    staff,
    user,
    stranger,
    viewer,
    customer,
    other,
    warehouse,
    data,
    order,
    now,
    book,
  };
}

test("automatic order references are unique, opt-in and create-only", () => {
  const { db, user, data, order } = setup();
  try {
    const blank = { ...data, reference: "  ", auto_reference: true };
    const references = ["A", "B"].map((suffix) => {
      const id = saveOrder(db, user, { ...blank, invoice_number: "INV-" + suffix });
      return db.prepare("SELECT reference FROM orders WHERE id=?").get(id)!.reference;
    });
    for (const ref of references) assert.match(String(ref), /^AVN-/);
    assert.notEqual(references[0], references[1]);
    assert.throws(() => saveOrder(db, user, { ...blank, auto_reference: false }), /Order reference/i);
    const row = db.prepare("SELECT revision FROM orders WHERE id=?").get(order)!;
    assert.throws(() => saveOrder(db, user, { ...blank, revision: row.revision }, order), /Order reference/i);
  } finally {
    db.close();
  }
});

test("hiding historical samples retains simulator bookings and customer isolation", async () => {
  const { overview } = await import("../lib/overview.ts");
  const { listOrders } = await import("../lib/orders.ts");
  const { listShipments } = await import("../lib/shipping.ts");
  const { seed } = await import("../lib/seed.ts");
  const x = setup();
  try {
    x.book();
    const fixtures = openDatabase(":memory:");
    try {
      await seed(fixtures);
      const hidden = { ...x.staff, hideSamples: true };
      const all = new URLSearchParams();
      fixtures.prepare(
        "INSERT INTO exception_cases(id,shipment_id,kind,reason,created_at) SELECT 'sample-case',id,'ndr','Test',? FROM shipments WHERE mode='fixture' LIMIT 1",
      ).run(Date.now());
      assert.equal(overview(fixtures, 30).ndrOpen, 1);
      assert.equal(overview(fixtures, 30, "", new Date(), null, true).ndrOpen, 0);
      assert.equal(overview(fixtures, 30).orders, 48);
      assert.equal(overview(fixtures, 30, "", new Date(), null, true).orders, 0);
      assert.equal(listOrders(fixtures, hidden, all).total, 0);
      assert.equal(listShipments(fixtures, hidden, all).total, 0);
      assert.equal(listOrders(x.db, hidden, all).total, 1);
      assert.equal(listShipments(x.db, hidden, all).total, 1);
      assert.equal(listShipments(x.db, { ...x.stranger, hideSamples: true }, all).total, 0);
    } finally {
      fixtures.close();
    }
  } finally {
    x.db.close();
  }
});

test("Stage 7 delivery estimates, regional metrics, immutable Excel snapshots and rolling schedules", async () => {
  const x = setup();
  try {
    const id = x.book();
    const row = x.db
      .prepare("SELECT expected_delivery_at FROM shipments WHERE id=?")
      .get(id)!;
    assert.ok(Number(row.expected_delivery_at) > x.now);
    replayTracking(x.db, x.staff, {
      id,
      event_key: "stage7-delivered",
      status: "delivered",
      occurred_at: new Date().toISOString(),
    });
    const p = performance(reportRows(x.db, x.user, {}));
    assert.equal(p.early, 1);
    assert.deepEqual(p.regions, [["IN / tamil nadu", 1]]);
    assert.equal(
      performance(reportRows(x.db, x.stranger, {})).regions.length,
      0,
    );
    assert.throws(
      () => reportFilters({ last_days: 7, from: "2026-01-01" }),
      /fixed dates/,
    );
    const definition = saveReport(x.db, x.user, {
      name: "Weekly Excel",
      filters: { last_days: 7 },
      interval_hours: 24,
      format: "xlsx",
    });
    const run = runReport(x.db, x.user, definition.id);
    const snapshot = savedWorkbook(x.db, x.user, run.id);
    assert.equal(snapshot[0].rows[1][1], 1);
    assert.throws(() => savedWorkbook(x.db, x.stranger, run.id), /not found/);
    const bytes = await excel(snapshot);
    assert.equal(bytes.subarray(0, 2).toString(), "PK");
    const sheet = await readSheet(bytes);
    assert.deepEqual(sheet[1], ["Shipments", 1]);
    const injection = await readSheet(
      await excel([{ name: "Strings", rows: [["=1+1", "00123", 12.34]] }]),
    );
    assert.deepEqual(injection, [["=1+1", "00123", 12.34]]);
    x.db.prepare("UPDATE shipments SET status='cancelled' WHERE id=?").run(id);
    assert.deepEqual(savedWorkbook(x.db, x.user, run.id), snapshot);
    assert.equal(
      reportWorkbook(x.db, x.user, {})[0].rows.find(
        (r) => r[0] === "Delivered",
      )?.[1],
      0,
    );
    x.db
      .prepare("UPDATE report_definitions SET next_run=0 WHERE id=?")
      .run(definition.id);
    assert.equal(runScheduledReports(x.db, Date.now(), x.user).length, 1);
    assert.equal(runScheduledReports(x.db, Date.now(), x.user).length, 0);
  } finally {
    x.db.close();
  }
});
test("Stage 7 freight previews, partial imports, duplicate protection and discrepancy revisions", () => {
  const x = setup();
  try {
    const id = x.book(),
      awb = String(
        x.db.prepare("SELECT awb FROM shipments WHERE id=?").get(id)!.awb,
      );
    const row = {
      event_key: "invoice-line-1",
      awb,
      invoice_ref: "INV7",
      quoted: "100",
      invoiced: "110",
      revision: 0,
    };
    const input = {
      kind: "freight",
      rows: [row, row, { ...row, invoiced: "120" }, null],
    };
    assert.throws(() => reconcileFile(x.db, x.user, input), /staff/);
    assert.deepEqual(
      reconcileFile(x.db, x.staff, input).results.map((r) => r.status),
      ["valid", "duplicate", "error", "error"],
    );
    assert.equal(
      x.db.prepare("SELECT count(*) n FROM freight_entries").get()!.n,
      0,
    );
    assert.equal(
      x.db.prepare("SELECT count(*) n FROM freight_imports").get()!.n,
      0,
    );
    assert.equal(
      reconcileFile(x.db, x.staff, input, true).results[0].status,
      "saved",
    );
    resolveFreight(x.db, x.staff, {
      shipment_id: id,
      revision: 1,
      resolution: "disputed",
      note: "Compare charged weight",
    });
    assert.throws(
      () =>
        resolveFreight(x.db, x.staff, {
          shipment_id: id,
          revision: 1,
          resolution: "resolved",
          note: "Stale",
        }),
      /changed/,
    );
    assert.equal(reportRows(x.db, x.user, {})[0].resolution, "disputed");
    saveFreight(x.db, x.staff, {
      shipment_id: id,
      quoted: "100",
      invoiced: "110",
      invoice_ref: "INV7",
      revision: 2,
    });
    assert.equal(reportRows(x.db, x.user, {})[0].resolution, "disputed");
    assert.equal(
      reportRows(x.db, x.user, {})[0].resolution_note,
      "Compare charged weight",
    );
    assert.equal(
      reconcileFile(x.db, x.staff, { kind: "freight", rows: [row] }, true)
        .results[0].status,
      "duplicate",
    );
    saveFreight(x.db, x.staff, {
      shipment_id: id,
      quoted: "100",
      invoiced: "100",
      invoice_ref: "INV7",
      revision: 3,
    });
    assert.equal(reportRows(x.db, x.user, {})[0].resolution, "open");
  } finally {
    x.db.close();
  }
});
test("Stage 7 feedback imports enforce ownership, eligibility and optimistic revisions", () => {
  const x = setup();
  try {
    const id = x.book(),
      awb = String(
        x.db.prepare("SELECT awb FROM shipments WHERE id=?").get(id)!.awb,
      );
    const input = {
      kind: "feedback",
      rows: [{ awb, score: "9", note: "Good delivery\r\nThank you", revision: 0 }],
    };
    assert.equal(reconcileFile(x.db, x.user, input).results[0].status, "error");
    replayTracking(x.db, x.staff, {
      id,
      event_key: "feedback-delivered",
      status: "delivered",
      occurred_at: new Date().toISOString(),
    });
    assert.equal(
      reconcileFile(x.db, x.stranger, input).results[0].status,
      "error",
    );
    assert.equal(reconcileFile(x.db, x.user, input).results[0].status, "valid");
    assert.equal(
      x.db.prepare("SELECT count(*) n FROM shipment_feedback").get()!.n,
      0,
    );
    assert.equal(
      reconcileFile(x.db, x.user, input, true).results[0].status,
      "saved",
    );
    assert.equal(
      reconcileFile(x.db, x.user, input, true).results[0].status,
      "duplicate",
    );
    const feedback = x.db.prepare("SELECT note,revision FROM shipment_feedback WHERE shipment_id=?").get(id)!;
    assert.equal(feedback.note, "Good delivery\nThank you");
    assert.equal(feedback.revision, 1);
    assert.equal(
      reconcileFile(
        x.db,
        x.user,
        { kind: "feedback", rows: [{ ...input.rows[0], score: 8 }] },
        true,
      ).results[0].status,
      "error",
    );
  } finally {
    x.db.close();
  }
});
test("Stage 7 branding is admin-only and display preferences are per-user including viewers", () => {
  const x = setup();
  try {
    const brand = {
      kind: "brand",
      name: "Independent Avon",
      initials: "AV",
      accent: "blue",
      revision: 1,
    };
    assert.throws(() => saveWorkspace(x.db, x.user, brand), /administrator/);
    saveWorkspace(x.db, x.staff, brand);
    assert.equal(workspace(x.db, x.user).brand.name, "Independent Avon");
    assert.throws(() => saveWorkspace(x.db, x.staff, brand), /changed/);
    saveWorkspace(x.db, x.user, {
      kind: "preferences",
      theme: "dark",
      density: "compact",
      revision: 0,
    });
    assert.equal(workspace(x.db, x.stranger).preferences.theme, "light");
    assert.equal(workspace(x.db, x.user).preferences.theme, "dark");
    saveWorkspace(x.db, x.viewer, {
      kind: "preferences",
      theme: "system",
      density: "comfortable",
      revision: 0,
    });
    assert.throws(
      () =>
        saveWorkspace(x.db, x.user, {
          kind: "preferences",
          theme: "bad",
          density: "compact",
          revision: 1,
        }),
      /Invalid/,
    );
  } finally {
    x.db.close();
  }
});
test("nested transactions roll back channel/order work together", () => {
  const x = setup();
  try {
    assert.throws(
      () =>
        transaction(x.db, () => {
          saveOrder(x.db, x.user, { ...x.data, reference: "ROLLBACK" });
          throw new Error("stop");
        }),
      /stop/,
    );
    assert.equal(
      x.db.prepare("SELECT id FROM orders WHERE reference='ROLLBACK'").get(),
      undefined,
    );
  } finally {
    x.db.close();
  }
});
test("exception queues scope records, retain partial bulk failures and do not change tracking", () => {
  const x = setup();
  try {
    const id = x.book();
    const opened = openException(x.db, x.staff, {
      shipment_id: id,
      kind: "npr",
      reason: "Pickup not attempted",
    });
    assert.equal(exceptionCases(x.db, x.stranger).length, 0);
    assert.equal(
      Object.getPrototypeOf(exceptionCases(x.db, x.user)[0].history[0]),
      Object.prototype,
    );
    assert.throws(
      () =>
        openException(x.db, x.user, {
          shipment_id: id,
          kind: "npr",
          reason: "No",
        }),
      /staff/,
    );
    const result = exceptionAction(x.db, x.user, {
      cases: [
        { id: opened.id, revision: 1 },
        { id: "missing", revision: 1 },
        { id: "", revision: 1 },
        null,
      ],
      action: "reattempt",
      note: "Please retry tomorrow",
      follow_up_date: "2026-11-21",
    });
    assert.equal(result.results[0].status, "saved");
    assert.equal(exceptionCases(x.db, x.user)[0].follow_up_date, "2026-11-21");
    assert.match(
      String(exceptionCases(x.db, x.user)[0].history[0].note),
      /2026-11-21/,
    );
    assert.throws(
      () =>
        exceptionAction(x.db, x.user, {
          cases: [{ id: opened.id, revision: 2 }],
          action: "contact",
          note: "Invalid date",
          follow_up_date: "2026-02-30",
        }),
      /real YYYY/,
    );
    assert.equal(result.results[1].status, "error");
    assert.equal(result.results[2].status, "error");
    assert.equal(result.results[3].status, "error");
    assert.match(result.message, /1 of 4/);
    assert.equal(
      x.db.prepare("SELECT status FROM shipments WHERE id=?").get(id)!.status,
      "info_received",
    );
    assert.throws(
      () =>
        exceptionAction(x.db, x.user, {
          cases: [{ id: opened.id, revision: 2 }],
          action: "resolve",
          note: "Close",
        }),
      /staff/,
    );
    assert.equal(
      exceptionAction(x.db, x.staff, {
        cases: [{ id: opened.id, revision: 1 }],
        action: "resolve",
        note: "Stale",
      }).results[0].status,
      "error",
    );
    assert.equal(
      exceptionAction(x.db, x.staff, {
        cases: [{ id: opened.id, revision: 2 }],
        action: "resolve",
        note: "Pickup arranged locally",
      }).results[0].status,
      "saved",
    );
    assert.equal(exceptionCases(x.db, x.user)[0].history.length, 3);
  } finally {
    x.db.close();
  }
});
test("applied tracking exceptions create one case and duplicate replay does not duplicate", () => {
  const x = setup();
  try {
    const id = x.book(),
      event = {
        id,
        event_key: "pickup-failed",
        status: "exception",
        occurred_at: new Date(x.now + 1000).toISOString(),
        note: "Vehicle unavailable",
      };
    replayTracking(x.db, x.staff, event, x.now + 2000);
    replayTracking(x.db, x.staff, event, x.now + 2000);
    assert.equal(exceptionCases(x.db, x.user).length, 1);
    assert.equal(exceptionCases(x.db, x.user)[0].kind, "npr");
  } finally {
    x.db.close();
  }
});
test("rules are prioritized, scoped, preview-only until applied and reject stale orders", () => {
  const x = setup();
  try {
    const base = {
      customer_id: x.customer,
      name: "Default",
      priority: 100,
      active: 1,
      pin: "",
      payment: "any",
      max_kg: 100,
      carrier: "DTDC",
    };
    saveRule(x.db, x.staff, base);
    saveRule(x.db, x.staff, {
      ...base,
      name: "Chennai",
      priority: 10,
      pin: "600",
      carrier: "Blue Dart",
      warehouse_id: x.warehouse,
      length: "20",
      width: "15",
      height: "10",
    });
    const revision = getOrder(x.db, x.user, x.order).revision;
    const result = applyRule(x.db, x.user, { order_id: x.order, revision });
    assert.match(result.message, /Chennai/);
    assert.ok(result.token);
    assert.equal(getOrder(x.db, x.user, x.order).revision, revision);
    // Applying without preview token is rejected (M02)
    assert.throws(
      () => applyRule(x.db, x.user, { order_id: x.order, revision }, true),
      /Preview the matching rule/i,
    );
    // Changing the winning rule after preview invalidates the stale token (M02)
    const chennaiRule = rules(x.db, x.staff).find((r) => r.name === "Chennai")!;
    saveRule(x.db, x.staff, {
      ...base,
      id: chennaiRule.id,
      revision: chennaiRule.revision,
      name: "Chennai",
      priority: 10,
      pin: "600",
      carrier: "Delhivery",
      warehouse_id: x.warehouse,
      length: "20",
      width: "15",
      height: "10",
    });
    assert.throws(
      () =>
        applyRule(
          x.db,
          x.user,
          { order_id: x.order, revision, token: result.token },
          true,
        ),
      /changed since preview/i,
    );
    assert.equal(getOrder(x.db, x.user, x.order).revision, revision);
    // Inserting a higher-priority rule invalidates a preview too (M02)
    const freshPreview = applyRule(x.db, x.user, {
      order_id: x.order,
      revision,
    });
    saveRule(x.db, x.staff, {
      ...base,
      name: "Top Priority",
      priority: 1,
      pin: "600",
      carrier: "DTDC",
      warehouse_id: x.warehouse,
      length: "20",
      width: "15",
      height: "10",
    });
    assert.throws(
      () =>
        applyRule(
          x.db,
          x.user,
          { order_id: x.order, revision, token: freshPreview.token },
          true,
        ),
      /changed since preview/i,
    );
    // Disabling the pickup warehouse invalidates the preview (M02)
    const topPreview = applyRule(x.db, x.user, {
      order_id: x.order,
      revision,
    });
    assert.equal(topPreview.carrier, "DTDC");
    x.db
      .prepare("UPDATE warehouses SET active=0,revision=revision+1 WHERE id=?")
      .run(x.warehouse);
    assert.throws(
      () =>
        applyRule(
          x.db,
          x.user,
          { order_id: x.order, revision, token: topPreview.token },
          true,
        ),
      /warehouse|pickup|changed/i,
    );
    x.db
      .prepare("UPDATE warehouses SET active=1,revision=revision+1 WHERE id=?")
      .run(x.warehouse);
    // Re-preview after warehouse change and apply once
    const finalPreview = applyRule(x.db, x.user, {
      order_id: x.order,
      revision,
    });
    applyRule(
      x.db,
      x.user,
      { order_id: x.order, revision, token: finalPreview.token },
      true,
    );
    assert.equal(
      getOrder(x.db, x.user, x.order).details.packages![0].length,
      "20",
    );
    assert.equal(
      getOrder(x.db, x.user, x.order).details.carrier,
      "DTDC",
    );
    assert.throws(
      () =>
        applyRule(
          x.db,
          x.user,
          { order_id: x.order, revision, token: finalPreview.token },
          true,
        ),
      /changed/,
    );
    assert.throws(
      () => applyRule(x.db, x.stranger, { order_id: x.order, revision }),
      /not found/,
    );
    assert.throws(() => saveRule(x.db, x.user, base), /staff/);
    assert.throws(
      () => applyRule(x.db, x.viewer, { order_id: x.order, revision }),
      /read-only/,
    );
  } finally {
    x.db.close();
  }
});
test("channel templates are capped per customer and preserve ownership", () => {
  const x = setup();
  try {
    const insert = x.db
      .prepare(`INSERT INTO orders(id,reference,customer,destination,warehouse_id,status,payment_mode,amount_paise,created_date,customer_id,details,creation_seq)
      SELECT ?,?,'Other','Chennai',warehouse_id,status,payment_mode,amount_paise,created_date,?,details,? FROM orders WHERE id=?`);
    for (let i = 0; i < 105; i++)
      insert.run(`template-${i}`, `TEMPLATE-${i}`, x.other, 1000 + i, x.order);
    assert.equal(channelTemplates(x.db, x.staff, x.customer).length, 1);
    assert.equal(channelTemplates(x.db, x.staff, x.other).length, 100);
    assert.equal(channelTemplates(x.db, x.user, x.other).length, 0);
    assert.equal(
      channelTemplates(x.db, x.stranger, x.other)[0].reference,
      "TEMPLATE-104",
    );
  } finally {
    x.db.close();
  }
});

test("channel event keys prevent duplicates, reject changed payloads and preserve failed rows", () => {
  const x = setup();
  try {
    assert.throws(
      () => saveChannel(x.db, { ...x.staff, role: "operator" }, {}),
      /administrators/,
    );
    assert.throws(() => saveChannel(x.db, x.user, {}), /staff/);
    const channel = saveChannel(x.db, x.staff, {
        customer_id: x.customer,
        name: "Test shop",
        active: 1,
        callbacks: 1,
      }),
      order = { ...x.data, reference: "CHANNEL-1" };
    const payload = {
      channel_id: channel.id,
      events: [
        { event_key: "evt1", order },
        {
          event_key: "bad",
          order: { ...order, reference: "BAD", customer_id: x.other },
        },
      ],
    };
    const first = syncChannel(x.db, x.user, payload);
    assert.equal(first.results[0].status, "imported");
    assert.equal(first.results[1].status, "failed");
    assert.equal(
      syncChannel(x.db, x.user, payload).results[0].status,
      "duplicate",
    );
    assert.equal(
      syncChannel(x.db, x.user, {
        channel_id: channel.id,
        events: [
          { event_key: "evt1", order: { ...order, reference: "CHANGED" } },
        ],
      }).results[0].status,
      "error",
    );
    assert.throws(() => syncChannel(x.db, x.stranger, payload), /not found/);
    assert.equal(x.db.prepare("SELECT count(*) n FROM orders").get()!.n, 2);
    assert.equal(
      x.db.prepare("SELECT count(*) n FROM channel_events").get()!.n,
      2,
    );
  } finally {
    x.db.close();
  }
});
test("reports reconcile freight and NPS without cross-customer leakage", () => {
  const x = setup();
  try {
    const id = x.book();
    replayTracking(
      x.db,
      x.staff,
      {
        id,
        event_key: "done",
        status: "delivered",
        occurred_at: new Date(x.now + 1000).toISOString(),
      },
      x.now + 2000,
    );
    saveFreight(x.db, x.staff, {
      shipment_id: id,
      quoted: "100.10",
      invoiced: "120.15",
      invoice_ref: "INV-A",
      revision: 0,
    });
    saveFeedback(x.db, x.user, {
      shipment_id: id,
      score: 9,
      note: "Good",
      revision: 0,
    });
    const result = analytics(x.db, x.user, {});
    assert.equal(result.total, 1);
    assert.equal(reportRows(x.db, x.staff, { customer_id: x.other }).length, 0);
    assert.equal(
      reportRows(x.db, x.staff, { customer_id: x.customer }).length,
      1,
    );
    assert.equal(
      reportRows(x.db, x.stranger, { customer_id: x.customer }).length,
      0,
    );
    assert.equal(result.orders, 1);
    assert.equal(result.variancePaise, 2005);
    assert.equal(result.nps, 100);
    assert.equal(reportRows(x.db, x.stranger, {}).length, 0);
    assert.throws(
      () =>
        saveFreight(x.db, x.user, {
          shipment_id: id,
          quoted: "1",
          invoiced: "1",
          invoice_ref: "X",
          revision: 1,
        }),
      /staff/,
    );
    assert.throws(
      () =>
        saveFeedback(x.db, x.stranger, {
          shipment_id: id,
          score: 0,
          revision: 0,
        }),
      /not found/,
    );
    assert.throws(
      () =>
        saveFeedback(x.db, x.user, { shipment_id: id, score: 0, revision: 0 }),
      /changed/,
    );
  } finally {
    x.db.close();
  }
});
test("saved reports, downloads and schedules are owner-isolated and replay-safe", () => {
  const x = setup();
  try {
    x.book();
    const report = saveReport(x.db, x.user, {
        name: "Daily",
        filters: {},
        interval_hours: 1,
      }),
      run = runReport(x.db, x.user, report.id);
    assert.match(reportDownload(x.db, x.user, run.id), /OP-1/);
    assert.throws(() => reportDownload(x.db, x.stranger, run.id), /not found/);
    assert.throws(() => runReport(x.db, x.stranger, report.id), /not found/);
    const due = Date.now() + 3600001;
    assert.equal(runScheduledReports(x.db, due, x.stranger).length, 0);
    assert.equal(runScheduledReports(x.db, due).length, 1);
    assert.equal(runScheduledReports(x.db, due).length, 0);
    x.db.prepare("UPDATE customers SET active=0 WHERE id=?").run(x.customer);
    const result = runScheduledReports(x.db, due + 3600001);
    assert.equal(result[0].status, "failed");
    assert.equal(reportDefinitions(x.db, x.user)[0].interval_hours, 0);
  } finally {
    x.db.close();
  }
});

test("Stage 7 larger local batches import 5000 orders and book 500 with safe retries", () => {
  const x = setup();
  try {
    const mapping = Object.fromEntries(importFields.map((f) => [f, f]));
    const base = {
      recipient_name: "Batch Recipient",
      phone: "9999999999",
      address: "1 Test Road",
      city: "Chennai",
      state: "Tamil Nadu",
      pincode: "600001",
      product: "Test item",
      sku: "BULK",
      hsn: "6109",
      quantity: "1",
      price: "10",
      weight: "1",
      length: "10",
      width: "10",
      height: "10",
      invoice_number: "BATCH",
      invoice_date: "2026-11-20",
      payment_mode: "prepaid",
      carrier: "Blue Dart",
    };
    const ids: string[] = [];
    for (let offset = 0; offset < 5000; offset += 250) {
      const rows = Array.from({ length: 250 }, (_, i) => ({
        ...base,
        reference: `LARGE-${offset + i}`,
      }));
      const result = importOrders(
        x.db,
        x.user,
        { rows, mapping, customer_id: x.customer, warehouse_id: x.warehouse },
        true,
      );
      assert.ok(result.every((r) => r.status === "imported"));
      ids.push(...result.map((r) => r.id!));
    }
    const quotes = bulkQuotes(x.db, x.user, {
      orders: ids.slice(0, 500),
      strategy: "cheapest",
    });
    assert.ok(quotes.every((q) => q.status === "ready"));
    const rows = quotes.map((q, i) => ({
      quote_id: q.quote!.id,
      request_key: `large-batch-${i}`,
    }));
    const booked = bulkBook(x.db, x.user, { rows });
    assert.ok(booked.results.every((r) => r.status === "booked"));
    assert.deepEqual(
      bulkBook(x.db, x.user, { rows }).results.map((r) => r.id),
      booked.results.map((r) => r.id),
    );
    assert.throws(
      () => bulkQuotes(x.db, x.user, { orders: ids.slice(0, 501) }),
      /1–500/,
    );
    assert.equal(
      trackingImport(x.db, x.staff, {
        rows: Array.from({ length: 1000 }, () => ({
          awb: "MISSING",
          event_key: "none",
          occurred_at: new Date().toISOString(),
          status: "in_transit",
        })),
      }).results.length,
      1000,
    );
    assert.throws(
      () => trackingImport(x.db, x.staff, { rows: Array(1001).fill(null) }),
      /1–1,000/,
    );
  } finally {
    x.db.close();
  }
});


test("channel replay rechecks both enablement flags for each event and retains earlier commits", () => {
  for (const flag of ["active", "callbacks"]) {
    const x=setup();
    try {
      const channel=saveChannel(x.db,x.staff,{customer_id:x.customer,name:"Disable during replay",active:1,callbacks:1});
      // Deterministically change enablement after the first event, before the
      // next transaction; no timing-dependent second process is needed.
      x.db.exec(`CREATE TRIGGER disable_after_import AFTER INSERT ON channel_events
        WHEN NEW.status='imported' BEGIN UPDATE channels SET ${flag}=0 WHERE id=NEW.channel_id; END`);
      const result=syncChannel(x.db,x.user,{channel_id:channel.id,events:[
        {event_key:"first",order:{...x.data,reference:"DISABLE-1"}},
        {event_key:"second",order:{...x.data,reference:"DISABLE-2"}},
      ]});
      assert.deepEqual(result.results.map(r=>r.status),["imported","failed"]);
      assert.match(result.results[1].message,/Enable this local channel/);
      assert.equal(x.db.prepare("SELECT count(*) n FROM orders WHERE reference LIKE 'DISABLE-%'").get()?.n,1);
      x.db.exec("DROP TRIGGER disable_after_import");
      x.db.prepare(`UPDATE channels SET ${flag}=1 WHERE id=?`).run(channel.id);
      const retried=syncChannel(x.db,x.user,{channel_id:channel.id,events:[
        {event_key:"first",order:{...x.data,reference:"DISABLE-1"}},
        {event_key:"second",order:{...x.data,reference:"DISABLE-2"}},
      ]});
      assert.deepEqual(retried.results.map(r=>r.status),["duplicate","imported"]);
    } finally { x.db.close(); }
  }
});

test("OP4 separate pickup and delivery failures, scoped corrections and simulated decisions", () => {
  const x = setup();
  try {
    const id = x.book();
    const event = (key: string, status: string, n: number) =>
      replayTracking(
        x.db,
        x.staff,
        {
          id,
          event_key: key,
          status,
          occurred_at: new Date(x.now + n * 1000).toISOString(),
        },
        x.now + 10000,
      );
    event("first-miss", "pickup_exception", 1);
    event("collected", "picked_up", 2);
    event("delivery", "out_for_delivery", 3);
    event("second-miss", "delivery_exception", 4);
    event("second-miss", "delivery_exception", 4);
    const queue = (q: string) =>
      listExceptionCases(x.db, x.user, new URLSearchParams(q));
    assert.equal(queue("").total, 2);
    assert.equal(queue("queue=npr").total, 1);
    const ndr = queue("queue=ndr").rows[0];
    assert.equal(ndr.attempts, 1);
    const request = {
      cases: [{ id: ndr.id, revision: 1 }],
      action: "correction",
      field: "phone",
      value: "9876543210",
      note: "Alternate number supplied",
    };
    assert.equal(
      exceptionAction(x.db, x.stranger, request).results[0].status,
      "error",
    );
    assert.equal(
      exceptionAction(x.db, x.user, request).results[0].status,
      "saved",
    );
    assert.equal(
      exceptionAction(x.db, x.user, request).results[0].status,
      "error",
    );
    assert.equal(queue("bucket=requested").total, 1);
    assert.ok(
      queue("queue=ndr").rows[0].history[0].proposal?.includes(request.value),
    );
    assert.ok(
      !JSON.stringify(exceptionCases(x.db, x.viewer)).includes(request.value),
    );
    const decide = (action: string, revision: number) => ({
      action,
      note: "Reviewed locally",
      cases: [{ id: ndr.id, revision }],
    });
    assert.throws(
      () => exceptionAction(x.db, x.user, decide("accept", 2)),
      /staff/,
    );
    assert.equal(
      exceptionAction(x.db, x.staff, decide("refuse", 2)).results[0].status,
      "saved",
    );
    assert.equal(
      queue("queue=ndr&bucket=required").rows[0].response,
      "refused",
    );
    assert.equal(
      exceptionAction(x.db, x.user, decide("return_request", 3)).results[0]
        .status,
      "saved",
    );
    assert.equal(
      exceptionAction(x.db, x.staff, decide("accept", 4)).results[0].status,
      "saved",
    );
    assert.equal(queue("queue=ndr").rows[0].shipment_status, "exception");
    event("return", "rto_initiated", 5);
    assert.equal(queue("queue=ndr&bucket=rto").total, 1);
    assert.match(
      exceptionAction(
        x.db,
        x.user,
        decide("reattempt", queue("queue=ndr").rows[0].revision),
      ).results[0].message,
      /terminal/i,
    );
  } finally {
    x.db.close();
  }
});

test("OP4 action upload previews roll back, bind to scope and reject duplicate/stale rows", () => {
  const x = setup();
  try {
    const id = openException(x.db, x.staff, {
      shipment_id: x.book(),
      kind: "npr",
      reason: "No pickup",
    }).id;
    const row = {
      id,
      action: "reattempt",
      revision: "1",
      note: "Try again",
      follow_up_date: "2025-01-01",
    };
    const rows = [row, row, { ...row, id: "not-found" }];
    const preview = caseFile(x.db, x.user, { rows });
    assert.deepEqual(
      preview.results.map((r) => r.status),
      ["valid", "error", "error"],
    );
    assert.equal(exceptionCases(x.db, x.user)[0].revision, 1);
    const future = [{ ...row, revision: "3" }];
    const skipped = caseFile(x.db, x.user, { rows: future });
    const payload = { rows, token: preview.token };
    assert.throws(() => caseFile(x.db, x.stranger, payload, true), /Preview/);
    assert.throws(() => caseFile(x.db, x.viewer, payload, true), /read-only/);
    assert.throws(
      () => caseFile(x.db, x.user, { ...payload, rows: [row] }, true),
      /Preview/,
    );
    assert.equal(
      caseFile(x.db, x.user, payload, true).results[0].status,
      "saved",
    );
    assert.equal(
      caseFile(x.db, x.user, payload, true).results[0].status,
      "error",
    );
    assert.match(
      caseFile(x.db, x.user, { rows: future, token: skipped.token }, true)
        .results[0].message,
      /failed preview/,
    );
    assert.equal(
      listExceptionCases(x.db, x.user, new URLSearchParams("bucket=overdue"))
        .total,
      1,
    );
    assert.equal(exceptionCases(x.db, x.user)[0].history.length, 2);
  } finally {
    x.db.close();
  }
});

test("OP4 external tracking feeds scoped queues without a booking", () => {
  const x = setup();
  try {
    const ext = enrollExternalTracking(x.db, x.user, {
      carrier: "Blue Dart",
      awb: "EXT-PHASE4",
      order_reference: "EXT-A",
    });
    const now = Date.now() + 5000;
    const event = {
      id: ext.id,
      status: "pickup_exception",
      event_key: "external-pickup-failed",
      occurred_at: new Date(now).toISOString(),
    };
    replayExternalTracking(x.db, x.staff, event, now);
    replayExternalTracking(x.db, x.staff, event, now);
    const rows = exceptionCases(x.db, x.user);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].external_id, ext.id);
    assert.equal(rows[0].shipment_id, null);
    assert.equal(exceptionCases(x.db, x.stranger).length, 0);
    assert.equal(
      exceptionAction(x.db, x.user, {
        cases: [{ id: rows[0].id, revision: 1 }],
        action: "reattempt",
        note: "Please retry",
      }).results[0].status,
      "saved",
    );
  } finally {
    x.db.close();
  }
});

test("OP5 private links expire, rotate, revoke and never disclose notes or recipient details", () => {
  const x = setup();
  try {
    const id = x.book(),
      settings = { id, revision: 0, hours: 1, action: "issue" };
    assert.throws(() => changeUpdates(x.db, x.stranger, settings), /not found/);
    assert.throws(() => changeUpdates(x.db, x.viewer, settings), /read-only/);
    const first = changeUpdates(x.db, x.user, settings, x.now);
    const token = first.token!;
    assert.equal(publicTimeline(x.db, token, x.now + 3600000).length, 0);
    assert.equal(publicTimeline(x.db, token, x.now).length, 1);
    assert.ok(
      !JSON.stringify(
        x.db.prepare("SELECT * FROM shipment_updates").all(),
      ).includes(token),
    );
    const next = changeUpdates(
      x.db,
      x.staff,
      { ...settings, revision: 1 },
      x.now,
    );
    assert.deepEqual(publicTimeline(x.db, token), []);
    replayTracking(x.db, x.staff, {
      id,
      status: "in_transit",
      event_key: "moving",
      note: "Private detail",
      occurred_at: new Date().toISOString(),
    });
    const rows = publicTimeline(x.db, next.token!);
    assert.equal(rows.length, 2);
    assert.deepEqual(Object.keys(rows[0]), ["step", "at"]);
    assert.throws(
      () => changeUpdates(x.db, x.user, { ...settings, action: "revoke" }),
      /changed/,
    );
    changeUpdates(x.db, x.user, { id, revision: 2, action: "revoke" });
    assert.deepEqual(publicTimeline(x.db, next.token!), []);
  } finally {
    x.db.close();
  }
});

test("OP5 preview, opt-out, duplicate events and offline delivery are distinct", () => {
  const x = setup();
  try {
    const id = x.book(),
      settings = {
        id,
        revision: 0,
        action: "preferences",
        events: ["in_transit", "delivered"],
        template: "{waybill} · {status}",
      };
    assert.throws(
      () => changeUpdates(x.db, x.user, { ...settings, template: "{name}" }),
      /status/,
    );
    changeUpdates(x.db, x.user, settings);
    assert.equal(shipmentUpdates(x.db, x.user, id).history.length, 0);
    const scan = {
      id,
      status: "picked_up",
      event_key: "pickup",
      occurred_at: new Date(x.now + 1000).toISOString(),
    };
    replayTracking(x.db, x.staff, scan);
    replayTracking(x.db, x.staff, scan);
    const p = shipmentUpdates(x.db, x.user, id);
    assert.equal(p.history.length, 1);
    assert.equal(p.history[0].state, "queued");
    assert.equal(p.history[0].message, p.awb + " · in transit");
    changeUpdates(x.db, x.user, { ...settings, revision: 1, events: [] });
    assert.equal(simulateUpdates(x.db), 0);
    assert.equal(
      shipmentUpdates(x.db, x.user, id).history[0].state,
      "cancelled",
    );
    changeUpdates(x.db, x.user, { ...settings, revision: 2 });
    replayTracking(x.db, x.staff, {
      ...scan,
      status: "delivered",
      event_key: "done",
      occurred_at: new Date(x.now + 3000).toISOString(),
    });
    assert.equal(simulateUpdates(x.db), 1);
    assert.equal(simulateUpdates(x.db), 0);
    assert.equal(
      shipmentUpdates(x.db, x.user, id).history[0].state,
      "simulated",
    );
  } finally {
    x.db.close();
  }
});

test("OP5 IST midnight, missing feedback, disputes, filter scope and snapshot parity", () => {
  const x = setup();
  try {
    const id = x.book();
    const day = new Date(x.now + 86400000).toISOString().slice(0, 10),
      time = Date.parse(day + "T18:30:00Z");
    const ist = new Date(time + 19800000).toISOString().slice(0, 10);
    const filters = {
      basis: "delivered",
      zone: "IST",
      from: ist,
      to: ist,
      ids: "OP-1\nOP-1",
      source: "manual",
    };
    assert.equal(reportRows(x.db, x.user, filters).length, 0);
    replayTracking(
      x.db,
      x.staff,
      {
        id,
        status: "delivered",
        event_key: "midnight",
        occurred_at: new Date(time).toISOString(),
      },
      time,
    );
    assert.equal(
      reportRows(x.db, x.user, { ...filters, zone: "UTC" }).length,
      0,
    );
    assert.equal(
      reportRows(x.db, x.user, { ...filters, source: "import" }).length,
      0,
    );
    assert.equal(reportRows(x.db, x.stranger, filters).length, 0);
    assert.equal(
      reportRows(x.db, x.user, { ...filters, ids: "unknown" }).length,
      0,
    );
    assert.throws(() => reportFilters({ ...filters, basis: "other" }), /basis/);
    assert.throws(() => reportFilters({ ...filters, ids: ",;" }), /identifier/);
    const row = analytics(x.db, x.user, filters);
    assert.equal(row.total, 1);
    assert.equal(row.nps, null);
    assert.equal(row.missingFeedback, 1);
    assert.deepEqual(performance(row.rows).days, [[ist, 1]]);
    saveFreight(x.db, x.staff, {
      shipment_id: id,
      quoted: "49.99",
      invoiced: "51.00",
      invoice_ref: "BILL1",
      revision: 0,
    });
    resolveFreight(x.db, x.staff, {
      shipment_id: id,
      revision: 1,
      resolution: "disputed",
      note: "Check rounding",
    });
    const metrics = analytics(x.db, x.user, filters);
    assert.equal(metrics.variancePaise, 101);
    assert.equal(metrics.disputed, 1);
    assert.equal(metrics.differences, 1);
    const saved = saveReport(x.db, x.user, {
      name: "Midnight",
      filters,
      interval_hours: 0,
      format: "xlsx",
    });
    const run = runReport(x.db, x.user, saved.id);
    assert.equal(run.status, "ready");
    assert.equal(
      reportDownload(x.db, x.user, run.id),
      reportCsv(x.db, x.user, filters),
    );
    assert.equal(savedWorkbook(x.db, x.user, run.id)[1].rows[1].at(-1), ist);
    assert.equal(
      x.db.prepare("SELECT recipient FROM report_runs WHERE id=?").get(run.id)
        ?.recipient,
      x.user.email,
    );
    resolveFreight(x.db, x.staff, {
      shipment_id: id,
      revision: 2,
      resolution: "resolved",
      note: "Agreed",
    });
    assert.equal(analytics(x.db, x.user, filters).resolved, 1);
    assert.match(reportDownload(x.db, x.user, run.id), /disputed/);
    assert.match(reportCsv(x.db, x.user, filters), /resolved/);
  } finally {
    x.db.close();
  }
});

test("IST midnight aligns orders, bookings, ETA, cases, dashboard and reports", (t) => {
  const midnight = Date.parse("2026-12-31T18:30:00Z");
  t.mock.timers.enable({ apis: ["Date"], now: midnight + 10_000 });
  const x = setup();
  try {
    const id = x.book();
    const day = "2027-01-01";
    const range = { from: day, to: day };
    const orders = (time: string) => listOrders(x.db, x.user,
      new URLSearchParams({ ...range, from_time: time, to_time: time })).rows;
    assert.equal(orders("00:00")[0].created_date, day);
    assert.equal(orders("00:01").length, 0);
    x.db.prepare("UPDATE shipments SET expected_delivery_at=? WHERE id=?").run(midnight, id);
    const shipment = listShipments(x.db, x.user,
      new URLSearchParams({ ...range, eta_from: day, eta_to: day }));
    assert.equal(shipment.rows[0].created_date, day);
    openException(x.db, x.staff, { shipment_id: id, kind: "npr", reason: "Missed pickup" });
    assert.equal(listExceptionCases(x.db, x.user, new URLSearchParams(range)).total, 1);
    const dashboard = overview(x.db, 1);
    assert.equal(dashboard.end, day);
    assert.equal(dashboard.orders, 1);
    assert.equal(dashboard.shipments, 1);
    assert.equal(dashboard.nprOpen, 1);
    assert.equal(dashboard.trend[0].count, 1);
    assert.equal(overview(x.db, 1, "", new Date(midnight - 1)).orders, 0);
    assert.equal(reportRows(x.db, x.user, { last_days: 1 })[0].cohort_date, day);
    assert.equal(reportRows(x.db, x.user, { ...range, zone: "UTC" }).length, 0);
    assert.equal(reportRows(x.db, x.user, { zone: "UTC" })[0].created_date, "2026-12-31");
    assert.match(reportCsv(x.db, x.user, range), /Created IST/);
    const sheet = reportWorkbook(x.db, x.user, range)[1].rows;
    assert.equal(sheet[1][6], day);
    assert.equal(sheet[1][7], "2027-01-01T00:00:00.000+05:30");
    assert.equal(reportWorkbook(x.db, x.user, { zone: "UTC" })[1].rows[1][7],
      "2026-12-31T18:30:00.000Z");
  } finally {
    x.db.close();
  }
});

test("delivery performance switches days at the selected zone's midnight", () => {
  const midnight = Date.parse("2026-12-31T18:30:00Z");
  const row = { expected_delivery_at: midnight - 1, delivered_at: midnight, status: "delivered" };
  assert.equal(performance([row], midnight).late, 1);
  assert.equal(performance([row], midnight, "UTC").onTime, 1);
  row.status = "in_transit";
  assert.equal(performance([row], midnight - 1).overdue, 0);
  assert.equal(performance([row], midnight).overdue, 1);
  assert.equal(performance([row], midnight, "UTC").overdue, 0);
});
