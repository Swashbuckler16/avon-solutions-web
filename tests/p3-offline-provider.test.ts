import { Worker } from "node:worker_threads";
import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { openDatabase } from "../lib/db.ts";
import { seed } from "../lib/seed.ts";
import { createSession, sessionUser, type User } from "../lib/auth-core.ts";
import {
  getOrder,
  saveCustomer,
  saveOrder,
  saveWarehouse,
  type OrderData,
} from "../lib/orders.ts";
import {
  bookShipment,
  cancelShipment,
  generateWaybill,
  getShipment,
  pruneExpiredUnusedQuotes,
  quoteShipment,
  reconcileBooking,
  replayTracking,
  reviewReturn,
  type ShippingSnapshot,
} from "../lib/shipping.ts";
import { bulkBook, bulkQuotes } from "../lib/dispatch.ts";
import type {
  Capability,
  Decision,
  Dispatch,
  OfflineProvider,
  Rate,
  Scan,
} from "../lib/carrier-provider.ts";

/**
 * Independent offline fake provider with a unique provider ID ("offline-fake-v1",
 * never reserved "local"). Performs zero network I/O and stores at most one
 * decision per booking_ref.
 */
class IndependentFakeProvider implements OfflineProvider {
  readonly id = "offline-fake-v1";
  readonly mode = "simulator" as const;
  readonly capabilities: readonly Capability[] = [
    "serviceability",
    "rates",
    "book",
    "lookup",
    "pickup",
    "cancel",
    "track",
    "document",
    "returns",
  ];

  bookCalls = 0;
  lookupCalls = 0;
  returnCalls = 0;
  private awbSeq = 1000;
  private records = new Map<string, Decision>();
  private pickedUp = new Set<string>();
  private scansByAwb = new Map<string, Scan[]>();
  nextBehavior:
    | "accept"
    | "accept_with_confirmed_price"
    | "lost_after_accept"
    | "delayed_unknown"
    | "reject" = "accept";
  confirmedPricePaise = 18950;

  serviceability(snapshot: ShippingSnapshot) {
    if (snapshot.recipient.pincode === "999999") {
      return {
        available: false,
        reason: "Destination PIN 999999 is not serviceable by offline fake.",
      };
    }
    return { available: true, reason: "Serviceable" };
  }

  rates(snapshot: ShippingSnapshot): Rate[] {
    const check = this.serviceability(snapshot);
    const expires_at = Date.now() + 15 * 60_000;
    if (!check.available) {
      return [
        {
          carrier: "Offline Fake Express",
          service: "Priority",
          available: false,
          reason: check.reason,
          chargeable_kg: 0.5,
          eta_days: 0,
          price_paise: 0,
          expires_at,
        },
      ];
    }
    return [
      {
        carrier: "Offline Fake Express",
        service: "Priority",
        available: true,
        reason: "Offline fake estimate",
        chargeable_kg: 0.5,
        eta_days: 2,
        price_paise: 14500,
        expires_at,
      },
    ];
  }

  book(input: Dispatch): Decision {
    this.bookCalls++;
    const existing = this.records.get(input.booking_ref);
    if (existing) return existing;

    if (this.nextBehavior === "reject") {
      const dec: Decision = { state: "rejected" };
      this.records.set(input.booking_ref, dec);
      return dec;
    }
    if (this.nextBehavior === "delayed_unknown") {
      const dec: Decision = { state: "unknown" };
      this.records.set(input.booking_ref, dec);
      return dec;
    }

    const awb = `FAKE-${++this.awbSeq}`;
    const price =
      this.nextBehavior === "accept_with_confirmed_price"
        ? this.confirmedPricePaise
        : input.price_paise;
    const accepted: Decision = { state: "accepted", awb, price_paise: price };
    this.records.set(input.booking_ref, accepted);

    if (this.nextBehavior === "lost_after_accept") {
      throw new Error("Simulated transport drop after acceptance");
    }
    return accepted;
  }

  returns(input: Dispatch): Decision {
    this.returnCalls++;
    return this.book(input);
  }

  lookup(booking_ref: string): Decision {
    this.lookupCalls++;
    return this.records.get(booking_ref) ?? { state: "rejected" };
  }

  settleDelayed(booking_ref: string, price_paise: number): string {
    const awb = `FAKE-DELAY-${++this.awbSeq}`;
    this.records.set(booking_ref, { state: "accepted", awb, price_paise });
    return awb;
  }

  pickup(awb: string, date: string) {
    if (!date) return { accepted: false, reason: "Pickup date required." };
    this.pickedUp.add(awb);
    return { accepted: true, reason: `Pickup scheduled for ${date}` };
  }

  cancel(awb: string, _reason: string) {
    if (this.pickedUp.has(awb)) {
      return {
        accepted: false,
        reason: "Refused: parcel already handed over to pickup driver.",
      };
    }
    return { accepted: true, reason: "Cancelled before pickup." };
  }

  seedScans(awb: string, scans: Scan[]) {
    this.scansByAwb.set(awb, scans);
  }

  track(awb: string): Scan[] {
    return this.scansByAwb.get(awb) ?? [];
  }

  document(awb: string, format: "pdf" | "zpl"): Uint8Array | null {
    if (format === "zpl") return null;
    return new TextEncoder().encode(`%PDF-1.4\n% OFFLINE FAKE LABEL ${awb}\n`);
  }
}

async function withNoNetwork<T>(fn: () => Promise<T> | T): Promise<T> {
  const origFetch = globalThis.fetch;
  const origHttp = http.request;
  const origHttps = https.request;
  let networkCalls = 0;
  const fail = () => {
    networkCalls++;
    throw new Error("Unexpected external network call in offline test.");
  };
  globalThis.fetch = fail as unknown as typeof fetch;
  http.request = fail as unknown as typeof http.request;
  https.request = fail as unknown as typeof https.request;
  try {
    const result = await fn();
    assert.equal(networkCalls, 0);
    return result;
  } finally {
    globalThis.fetch = origFetch;
    http.request = origHttp;
    https.request = origHttps;
  }
}

async function createDbFixture(dbPath = ":memory:") {
  const db = openDatabase(dbPath);
  await seed(db);
  const adminToken = createSession(db, "admin");
  const staff = sessionUser(db, adminToken)!;
  const customerId = saveCustomer(db, staff, {
    name: "P3 Offline Shop",
    email: "p3-shop@offline.test",
    phone: "9811111111",
    address: "10 Dispatch Lane",
    city: "Chennai",
    state: "Tamil Nadu",
    pincode: "600001",
    active: 1,
  });
  const warehouseId = saveWarehouse(db, staff, {
    customer_id: customerId,
    name: "Chennai Hub",
    code: "MAA-01",
    phone: "9811111111",
    address: "10 Dispatch Lane",
    city: "Chennai",
    state: "Tamil Nadu",
    pincode: "600001",
    active: 1,
  });
  const user: User = {
    id: "p3-shop-op",
    email: "op@p3-shop.test",
    name: "P3 Shop Operator",
    role: "operator",
    customer_id: customerId,
  };
  db.prepare(
    "INSERT INTO users(id,email,name,role,password_hash,created_at,customer_id) VALUES (?,?,?,'operator','unused',0,?)",
  ).run(user.id, user.email, user.name, customerId);

  const makeOrder = (ref: string, pincode = "560001"): OrderData => ({
    reference: ref,
    customer_id: customerId,
    warehouse_id: warehouseId,
    payment_mode: "prepaid",
    recipient: {
      name: "Synthetic Buyer",
      phone: "9822222222",
      address: "22 Buyer Road",
      city: "Bengaluru",
      state: "Karnataka",
      pincode,
    },
    items: [
      { name: "Widget", sku: "W-01", hsn: "8471", quantity: 1, price: "999.00" },
    ],
    packages: [{ weight: "0.5", length: "20", width: "15", height: "10" }],
    invoice_number: `INV-${ref}`,
    invoice_date: "2026-12-19",
    carrier: "Blue Dart",
    notes: "Synthetic P3 test order",
  });

  return { db, staff, user, customerId, warehouseId, makeOrder };
}

test("P3 offline fake: rejected PIN, quote boundary expiry, lost response, delayed confirmation, duplicate/late scans, cancel refusal, full return & unsupported ZPL with zero network", async () => {
  await withNoNetwork(async () => {
    const fx = await createDbFixture();
    const fake = new IndependentFakeProvider();
    const now = Date.parse("2026-12-19T10:00:00Z");
    try {
      // 1. Live mode explicitly rejected everywhere (never falls back to simulation)
      const liveOrderId = saveOrder(fx.db, fx.user, fx.makeOrder("P3-LIVE-DENY"));
      assert.throws(
        () => quoteShipment(fx.db, fx.user, { order_id: liveOrderId, mode: "live" }, now),
        (err: unknown) => (err as { status?: number }).status === 503,
      );
      const qLiveCheck = quoteShipment(fx.db, fx.user, { order_id: liveOrderId }, now);
      assert.throws(
        () =>
          bookShipment(
            fx.db,
            fx.user,
            { quote_id: qLiveCheck.quotes[0].id, request_key: "live-deny-1", mode: "live" },
            now,
          ),
        (err: unknown) => (err as { status?: number }).status === 503,
      );
      assert.throws(
        () => generateWaybill(fx.db, fx.user, { order_id: liveOrderId, mode: "live" }, now),
        (err: unknown) => (err as { status?: number }).status === 503,
      );
      assert.throws(
        () =>
          bulkBook(fx.db, fx.user, {
            mode: "live",
            rows: [{ quote_id: qLiveCheck.quotes[0].id, request_key: "live-bulk-1" }],
          }),
        (err: unknown) => (err as { status?: number }).status === 503,
      );

      // 2. Rejected PIN 999999 (both app quote and independent fake serviceability/rates)
      const badPinOrder = saveOrder(fx.db, fx.user, fx.makeOrder("P3-BAD-PIN", "999999"));
      const badQuote = quoteShipment(fx.db, fx.user, { order_id: badPinOrder }, now);
      assert.ok(badQuote.quotes.every((q) => !q.available && q.id === null));
      assert.equal(fake.serviceability(badQuote.snapshot).available, false);
      assert.equal(fake.rates(badQuote.snapshot)[0].available, false);

      // 3. Exact quote expiry boundary (15 min = 900,000 ms)
      const expOrder = saveOrder(fx.db, fx.user, fx.makeOrder("P3-EXPIRY"));
      const expQ = quoteShipment(fx.db, fx.user, { order_id: expOrder }, now);
      const quoteId = expQ.quotes[0].id!;
      assert.equal(expQ.quotes[0].expires_at, now + 900_000);
      assert.throws(
        () =>
          bookShipment(
            fx.db,
            fx.user,
            { quote_id: quoteId, request_key: "exp-at-boundary" },
            now + 900_000,
            fake,
          ),
        /expired/i,
      );
      // Still valid at now + 899_999
      fake.nextBehavior = "accept";
      const okBeforeExpiry = bookShipment(
        fx.db,
        fx.user,
        { quote_id: quoteId, request_key: "ok-before-boundary" },
        now + 899_999,
        fake,
      );
      assert.equal(okBeforeExpiry.state, "booked");
      // Replay after expiry returns original booked shipment without rebooking
      const replayAfterExpiry = bookShipment(
        fx.db,
        fx.user,
        { quote_id: quoteId, request_key: "ok-before-boundary" },
        now + 2_000_000,
        fake,
      );
      assert.equal(replayAfterExpiry.id, okBeforeExpiry.id);
      assert.equal(fake.bookCalls, 1);

      // 4. Lost response after acceptance -> lookup recovers single booking without resubmitting
      const lostOrder = saveOrder(fx.db, fx.user, fx.makeOrder("P3-LOST-RESP"));
      const lostQ = quoteShipment(fx.db, fx.user, { order_id: lostOrder }, now).quotes[0];
      fake.nextBehavior = "lost_after_accept";
      const lostPending = bookShipment(
        fx.db,
        fx.user,
        { quote_id: lostQ.id, request_key: "lost-req-1" },
        now,
        fake,
      );
      assert.equal(lostPending.state, "unknown");
      assert.ok(lostPending.booking_ref);
      const callsAfterLost = fake.bookCalls;
      // Lookup via order_id (simulating page reload where request_key was lost)
      const lostRecovered = reconcileBooking(
        fx.db,
        fx.user,
        { order_id: lostOrder },
        fake,
      );
      assert.equal(lostRecovered.state, "booked");
      assert.equal(lostRecovered.booking_ref, lostPending.booking_ref);
      assert.equal(fake.bookCalls, callsAfterLost); // Lookup NEVER called book!

      // 5. Delayed confirmation (unknown -> accepted with distinct confirmed price_paise)
      const delayOrder = saveOrder(fx.db, fx.user, fx.makeOrder("P3-DELAYED"));
      const delayQ = quoteShipment(fx.db, fx.user, { order_id: delayOrder }, now).quotes[0];
      fake.nextBehavior = "delayed_unknown";
      const delayFirst = bookShipment(
        fx.db,
        fx.user,
        { quote_id: delayQ.id, request_key: "delay-req-1" },
        now,
        fake,
      );
      assert.equal(delayFirst.state, "unknown");
      // Refresh while still unknown -> stays unknown, zero shipments created
      const stillUnknown = reconcileBooking(
        fx.db,
        fx.user,
        { request_key: "delay-req-1" },
        fake,
      );
      assert.equal(stillUnknown.state, "unknown");
      // Provider later accepts with confirmed charge 21500 paise
      const settledAwb = fake.settleDelayed(delayFirst.booking_ref!, 21500);
      const delayBooked = reconcileBooking(
        fx.db,
        fx.user,
        { request_key: "delay-req-1" },
        fake,
      );
      assert.equal(delayBooked.state, "booked");
      assert.equal(delayBooked.price_paise, 21500);
      const savedDelayed = getShipment(fx.db, fx.user, delayBooked.id!);
      assert.equal(savedDelayed.awb, settledAwb);
      assert.equal(savedDelayed.price_paise, 21500);

      // 6. Definitive rejection -> retryable, zero shipments
      const rejOrder = saveOrder(fx.db, fx.user, fx.makeOrder("P3-REJECTED"));
      const rejQ = quoteShipment(fx.db, fx.user, { order_id: rejOrder }, now).quotes[0];
      fake.nextBehavior = "reject";
      const rejRes = bookShipment(
        fx.db,
        fx.user,
        { quote_id: rejQ.id, request_key: "rej-req-1" },
        now,
        fake,
      );
      assert.equal(rejRes.state, "retryable");
      assert.equal(getOrder(fx.db, fx.user, rejOrder).status, "new");

      // 7. Unsupported document format (ZPL returns null; PDF returns bytes) & pickup + cancellation refusal
      assert.ok(fake.document(settledAwb, "pdf") instanceof Uint8Array);
      assert.equal(fake.document(settledAwb, "zpl"), null);
      assert.equal(fake.cancel(settledAwb, "Changed mind").accepted, true);
      assert.equal(fake.pickup(settledAwb, "2026-12-20").accepted, true);
      assert.equal(fake.cancel(settledAwb, "Too late").accepted, false);

      // 8. Duplicate & late scans (retained without reversing delivered state)
      fake.seedScans(settledAwb, [
        {
          event_key: "scan-1",
          occurred_at: new Date(now + 1_000).toISOString(),
          status: "in_transit",
          location: "Chennai Hub",
          note: "Departed",
        },
        {
          event_key: "scan-1",
          occurred_at: new Date(now + 1_000).toISOString(),
          status: "in_transit",
          location: "Chennai Hub",
          note: "Departed",
        },
        {
          event_key: "scan-2",
          occurred_at: new Date(now + 2_000).toISOString(),
          status: "delivered",
          location: "Bengaluru",
          note: "Signed",
        },
        {
          event_key: "scan-late",
          occurred_at: new Date(now + 1_500).toISOString(),
          status: "out_for_delivery",
          location: "Bengaluru Hub",
          note: "Delayed webhook scan",
        },
      ]);
      const dispositions = fake.track(settledAwb).map(
        (scan) =>
          replayTracking(
            fx.db,
            fx.staff,
            { id: delayBooked.id!, ...scan },
            now + 5_000,
          ).disposition,
      );
      assert.deepEqual(dispositions, [
        "applied",
        "duplicate",
        "applied",
        "terminal_state",
      ]);
      assert.equal(getShipment(fx.db, fx.user, delayBooked.id!).status, "delivered");
      // Cancel refused by app after delivery
      assert.throws(
        () =>
          cancelShipment(fx.db, fx.user, {
            id: delayBooked.id!,
            revision: 3,
            note: "Too late",
          }),
        /before pickup/i,
      );

      // 9. Full return using independent fake provider + QA
      const retQ = quoteShipment(
        fx.db,
        fx.user,
        { order_id: delayOrder, parent_id: delayBooked.id! },
        now + 6_000,
      ).quotes[0];
      fake.nextBehavior = "accept";
      const retBook = bookShipment(
        fx.db,
        fx.user,
        { quote_id: retQ.id, request_key: "ret-fake-1" },
        now + 6_000,
        fake,
      );
      assert.equal(retBook.state, "booked");
      const retShip = getShipment(fx.db, fx.user, retBook.id!);
      assert.equal(retShip.direction, "reverse");
      assert.equal(retShip.snapshot.pickup.city, "Bengaluru");
      assert.equal(retShip.snapshot.recipient.city, "Chennai");
      replayTracking(
        fx.db,
        fx.staff,
        {
          id: retBook.id!,
          event_key: "ret-received",
          status: "delivered",
          occurred_at: new Date(now + 7_000).toISOString(),
        },
        now + 8_000,
      );
      reviewReturn(fx.db, fx.staff, {
        id: retBook.id!,
        revision: 2,
        decision: "accepted",
        note: "Return verified",
      });
      assert.equal(getShipment(fx.db, fx.user, retBook.id!).qa_status, "accepted");
    } finally {
      fx.db.close();
    }
  });
});

test("P3 concurrent submissions across two separate SQLite connections produce exactly one booking and timeline", async () => {
  const dir = mkdtempSync(join(tmpdir(), "avon-p3-race-"));
  const dbPath = join(dir, "race.sqlite");
  const fx = await createDbFixture(dbPath);
  const db2 = openDatabase(dbPath);
  try {
    const now = Date.parse("2026-12-19T11:00:00Z");
    const orderId = saveOrder(fx.db, fx.user, fx.makeOrder("P3-RACE-01"));
    const q1 = quoteShipment(fx.db, fx.user, { order_id: orderId }, now).quotes[0];
    const q2 = quoteShipment(db2, fx.user, { order_id: orderId }, now).quotes[0];

    const barrier = new Int32Array(new SharedArrayBuffer(4));
    const clicks = [q1, q2].map((quote, i) => new Promise<string>((resolve, reject) => {
      const request = { quote_id: quote.id, request_key: "race-click-" + i };
      const worker = new Worker(new URL("./p3-booking-worker.ts", import.meta.url), {
        workerData: { dbPath, user: fx.user, request, now, barrier },
      });
      let result = "";
      worker.once("message", (value) => { result = value; });
      worker.once("error", reject);
      worker.once("exit", (code) => code ? reject(new Error("Worker failed")) : resolve(result));
    }));
    const results = await Promise.allSettled(clicks);
    const outcomes = results.map((result) => {
      if (result.status === "rejected") throw result.reason;
      return result.value;
    });
    assert.deepEqual(outcomes.sort(), ["booked", "conflict"]);
    assert.equal(fx.db.prepare("SELECT count(*) n FROM simulator_receipts").get()!.n, 1);

    // Both connections observe exactly 1 shipment, 1 journal row, and 1 booking timeline event
    for (const conn of [fx.db, db2]) {
      assert.equal(
        (conn.prepare("SELECT count(*) AS n FROM shipments WHERE order_id=?").get(orderId) as { n: number }).n,
        1,
      );
      assert.equal(
        (conn.prepare("SELECT count(*) AS n FROM booking_attempts WHERE order_id=?").get(orderId) as { n: number }).n,
        1,
      );
      assert.equal(
        (conn.prepare("SELECT count(*) AS n FROM tracking_events").get() as { n: number }).n,
        1,
      );
    }

    // Built-in simulator fail_once & timeout_after_booking reconciliation + bulk_book per-order output
    const simFailOrder = saveOrder(fx.db, fx.user, fx.makeOrder("P3-SIM-FAIL"));
    const simTimeoutOrder = saveOrder(fx.db, fx.user, fx.makeOrder("P3-SIM-TIMEOUT"));
    const bq = bulkQuotes(fx.db, fx.user, {
      orders: [simFailOrder, simTimeoutOrder],
      strategy: "cheapest",
    });
    assert.equal(bq.length, 2);
    const bulkRes = bulkBook(fx.db, fx.user, {
      rows: [
        { quote_id: bq[0].quote!.id, request_key: "sim-fail-1", scenario: "fail_once" },
        { quote_id: bq[1].quote!.id, request_key: "sim-to-1", scenario: "timeout_after_booking" },
      ],
    });
    assert.equal(bulkRes.results[0].status, "retryable");
    assert.equal(bulkRes.results[1].status, "unknown");
    assert.ok(bulkRes.results[1].booking_ref);

    // Retry fail_once -> booked; reconcile timeout_after_booking -> booked with exact 1 receipt/shipment/timeline
    const retryFail = bookShipment(fx.db, fx.user, {
      quote_id: bq[0].quote!.id,
      request_key: "sim-fail-1",
      scenario: "fail_once",
    });
    assert.equal(retryFail.state, "booked");
    const recTimeout = reconcileBooking(fx.db, fx.user, { order_id: simTimeoutOrder });
    assert.equal(recTimeout.state, "booked");
    assert.equal(recTimeout.price_paise, bq[1].quote!.price_paise);
    assert.equal(
      (fx.db.prepare("SELECT count(*) AS n FROM shipments WHERE order_id=?").get(simTimeoutOrder) as { n: number }).n,
      1,
    );
    assert.equal(
      (fx.db.prepare("SELECT count(*) AS n FROM simulator_receipts WHERE booking_ref=?").get(recTimeout.booking_ref!) as { n: number }).n,
      1,
    );
    assert.equal(
      (fx.db.prepare("SELECT count(*) AS n FROM tracking_events WHERE shipment_id=?").get(recTimeout.id!) as { n: number }).n,
      1,
    );
  } finally {
    db2.close();
    fx.db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("M01 one-click waybill recovers after no-receipt interruption, blocks pending, handles expired confirmation, second click, switch and cancellation", async () => {
  const fx = await createDbFixture();
  try {
    const t0 = Date.now();
    const orderId = saveOrder(fx.db, fx.user, fx.makeOrder("M01-INTERRUPTED"));
    const defaultKey = `wb_${orderId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40)}_r1`;

    // 1. Interrupted local send with no receipt (at t0 - 60_000): unknown -> pending blocks waybill -> reconcile -> retryable
    const initialQuote = quoteShipment(fx.db, fx.user, { order_id: orderId }, t0 - 60_000).quotes[0];
    fx.db.exec(
      "CREATE TEMP TRIGGER m01_stop_receipt BEFORE INSERT ON simulator_receipts BEGIN SELECT RAISE(ABORT,'simulated lost send'); END",
    );
    const interrupted = bookShipment(
      fx.db,
      fx.user,
      { quote_id: initialQuote.id, request_key: defaultKey },
      t0 - 60_000,
    );
    fx.db.exec("DROP TRIGGER m01_stop_receipt");
    assert.equal(interrupted.state, "unknown");

    // Pending attempt cannot generate a second dispatch
    assert.throws(
      () => generateWaybill(fx.db, fx.user, { order_id: orderId }, t0),
      /pending/i,
    );

    // Reconcile by order confirms retryable
    const rec = reconcileBooking(fx.db, fx.user, { order_id: orderId });
    assert.equal(rec.state, "retryable");

    // Generate waybill reuses original still-valid quote and key -> creates exactly 1 receipt, 1 shipment, 1 booking event
    const recovered = generateWaybill(fx.db, fx.user, { order_id: orderId }, t0);
    assert.equal(recovered.state, "booked");
    assert.ok(recovered.awb.startsWith("SIM-"));
    assert.equal(
      (fx.db.prepare("SELECT count(*) AS n FROM shipments WHERE order_id=?").get(orderId) as { n: number }).n,
      1,
    );
    assert.equal(
      (fx.db.prepare("SELECT count(*) AS n FROM simulator_receipts").get() as { n: number }).n,
      1,
    );
    assert.equal(
      (fx.db.prepare("SELECT count(*) AS n FROM tracking_events WHERE shipment_id=?").get(recovered.id) as { n: number }).n,
      1,
    );

    // Second click returns exact same existing shipment without duplicate receipt/shipment
    const secondClick = generateWaybill(fx.db, fx.user, { order_id: orderId }, t0 + 1000);
    assert.equal(secondClick.id, recovered.id);
    assert.equal(
      (fx.db.prepare("SELECT count(*) AS n FROM shipments WHERE order_id=?").get(orderId) as { n: number }).n,
      1,
    );

    // Switched customer (different customer scope) cannot generate waybill for Shop A's order
    const otherCustomer = saveCustomer(fx.db, fx.staff, {
      name: "Other Shop",
      email: "other-m01@example.test",
      phone: "9999999998",
      address: "2 Other Road",
      city: "Chennai",
      state: "Tamil Nadu",
      pincode: "600001",
    });
    const switchedOther = { ...fx.staff, role: "operator" as const, customer_id: otherCustomer };
    assert.throws(
      () => generateWaybill(fx.db, switchedOther, { order_id: orderId }, t0 + 1000),
      /not found/i,
    );

    // Cancel shipment -> revision increments -> generating waybill again books cleanly
    cancelShipment(fx.db, fx.user, {
      id: recovered.id,
      revision: 1,
      note: "Rebook after cancel",
    });
    const rebooked = generateWaybill(fx.db, fx.user, { order_id: orderId }, t0 + 2000);
    assert.equal(rebooked.state, "booked");
    assert.notEqual(rebooked.id, recovered.id);

    // 2. Expired retryable waybill estimate requires reviewing and selecting a new quote
    const expOrderId = saveOrder(fx.db, fx.user, fx.makeOrder("M01-EXPIRED"));
    const expKey = `wb_${expOrderId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40)}_r1`;
    const expQ = quoteShipment(fx.db, fx.user, { order_id: expOrderId }, t0 - 1_000_000).quotes[0];
    fx.db.exec(
      "CREATE TEMP TRIGGER m01_stop_receipt2 BEFORE INSERT ON simulator_receipts BEGIN SELECT RAISE(ABORT,'lost'); END",
    );
    bookShipment(fx.db, fx.user, { quote_id: expQ.id, request_key: expKey }, t0 - 1_000_000);
    fx.db.exec("DROP TRIGGER m01_stop_receipt2");
    assert.equal(reconcileBooking(fx.db, fx.user, { order_id: expOrderId }).state, "retryable");

    // Without confirmation, rejected clearly as expired
    assert.throws(
      () => generateWaybill(fx.db, fx.user, { order_id: expOrderId }, t0),
      /expired|fresh estimate/i,
    );
    // A boolean cannot authorize a price the user hasn't seen.
    assert.throws(
      () => generateWaybill(fx.db, fx.user, { order_id: expOrderId, confirm_fresh_quote: true }, t0),
      /fresh estimate/i,
    );
    const fresh = quoteShipment(fx.db, fx.user, { order_id: expOrderId }, t0).quotes[0];
    const freshBooked = bookShipment(
      fx.db, fx.user, { quote_id: fresh.id, request_key: "reviewed-m01-quote" }, t0,
    );
    assert.equal(freshBooked.price_paise, fresh.price_paise);
    assert.equal(freshBooked.state, "booked");
    assert.equal(
      (fx.db.prepare("SELECT count(*) AS n FROM shipments WHERE order_id=?").get(expOrderId) as { n: number }).n,
      1,
    );

    // 3. Late reply after lost send: reconcile resolves to booked -> generateWaybill returns that same booked shipment
    const lateOrderId = saveOrder(fx.db, fx.user, fx.makeOrder("M01-LATE"));
    const lateKey = `wb_${lateOrderId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40)}_r1`;
    const lateQ = quoteShipment(fx.db, fx.user, { order_id: lateOrderId }, t0).quotes[0];
    const latePending = bookShipment(
      fx.db,
      fx.user,
      { quote_id: lateQ.id, request_key: lateKey, scenario: "timeout_after_booking" },
      t0,
    );
    assert.equal(latePending.state, "unknown");
    const lateReconciled = reconcileBooking(fx.db, fx.user, { order_id: lateOrderId });
    assert.equal(lateReconciled.state, "booked");
    const lateWaybill = generateWaybill(fx.db, fx.user, { order_id: lateOrderId }, t0 + 500);
    assert.equal(lateWaybill.id, lateReconciled.id);
    assert.equal(lateReconciled.awb, lateWaybill.awb);
    const repeated = reconcileBooking(fx.db, fx.user, { order_id: lateOrderId });
    assert.equal(repeated.awb, lateWaybill.awb);
  } finally {
    fx.db.close();
  }
});

test("M06 persisted quote retention remains read-only", () => {
  const dir = mkdtempSync(join(tmpdir(), "avon-retention-"));
  const db = openDatabase(join(dir, "test.sqlite"));
  try {
    assert.equal(pruneExpiredUnusedQuotes(db).dry_run, true);
    assert.throws(
      () => pruneExpiredUnusedQuotes(db, { dryRun: false }),
      /disabled for persistent databases/,
    );
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
