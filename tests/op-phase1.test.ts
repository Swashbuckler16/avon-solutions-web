import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openDatabase } from "../lib/db.ts";
import { seed } from "../lib/seed.ts";
import { copyDatabase } from "../lib/backup.ts";
import type { User } from "../lib/auth-core.ts";
import {
  saveCustomer,
  saveWarehouse,
  saveOrder,
  changeOrder,
  listOrders,
  getOrder,
} from "../lib/orders.ts";
import {
  createTrip,
  addOrdersToTrip,
  removeOrderFromTrip,
  updateTripStatus,
  tripDetail,
  bulkTagOrders,
  previewMergeCandidates,
} from "../lib/trips.ts";
import {
  quoteShipment,
  bookShipment,
  replayTracking,
  listShipments,
  addShipmentNote,
  shipmentDetail,
} from "../lib/shipping.ts";
import { openException, listExceptionCases } from "../lib/operations.ts";
import { overview } from "../lib/overview.ts";
import { saveWorkspace, tableColumnPreferences } from "../lib/workspace.ts";
import { businessDate } from "../lib/order-format.ts";

function staffUser(role: "admin" | "operator" | "viewer" = "admin"): User {
  return {
    id: role === "admin" ? "admin" : role === "operator" ? "operator" : "viewer",
    email: `${role}@avon.local`,
    name: `Avon ${role}`,
    role,
    customer_id: null,
  };
}

function customerUser(
  id: string,
  customerId: string,
  role: "operator" | "viewer" = "operator",
): User {
  return {
    id,
    email: `${id}@shop.local`,
    name: `Customer ${id}`,
    role,
    customer_id: customerId,
  };
}

function sampleOrderInput(
  customerId: string,
  warehouseId: string,
  overrides: Record<string, unknown> = {},
) {
  const today = businessDate();
  return {
    reference: "ORD-TEST-001",
    customer_id: customerId,
    warehouse_id: warehouseId,
    payment_mode: "prepaid",
    recipient: {
      name: "Asha Rao",
      phone: "+919876543210",
      address: "12 MG Road",
      city: "Mumbai",
      state: "Maharashtra",
      pincode: "400001",
      email: "asha@example.com",
    },
    items: [
      {
        name: "Cotton Shirt",
        sku: "SKU-SHIRT-1",
        hsn: "62052000",
        quantity: 2,
        price: "499.00",
      },
    ],
    packages: [{ weight: "0.8", length: "25", width: "20", height: "10" }],
    invoice_number: "INV-2026-01",
    invoice_date: today,
    carrier: "Blue Dart",
    store_name: "Avon Direct",
    notes: "Synthetic test order",
    ...overrides,
  };
}

async function setupTwoShops() {
  const db = openDatabase(":memory:");
  await seed(db);
  const admin = staffUser("admin");
  const viewer = staffUser("viewer");

  const shopA = saveCustomer(db, admin, {
    name: "Alpha Retail",
    email: "ops@alpha.test",
    phone: "+919811111111",
    address: "10 Industrial Estate",
    city: "Bengaluru",
    state: "Karnataka",
    pincode: "560001",
  });
  const whA = saveWarehouse(db, admin, {
    customer_id: shopA,
    name: "Alpha BLR Hub",
    code: "ALPHA-BLR",
    phone: "+919811111111",
    address: "10 Industrial Estate",
    city: "Bengaluru",
    state: "Karnataka",
    pincode: "560001",
  });

  const shopB = saveCustomer(db, admin, {
    name: "Beta Logistics",
    email: "ops@beta.test",
    phone: "+919822222222",
    address: "20 Commerce Park",
    city: "Delhi",
    state: "Delhi",
    pincode: "110001",
  });
  const whB = saveWarehouse(db, admin, {
    customer_id: shopB,
    name: "Beta DEL Hub",
    code: "BETA-DEL",
    phone: "+919822222222",
    address: "20 Commerce Park",
    city: "Delhi",
    state: "Delhi",
    pincode: "110001",
  });

  // Insert real user rows for FK compliance on trips/tags/notes.
  db.prepare(
    "INSERT INTO users(id,email,name,role,password_hash,created_at,customer_id) VALUES (?,?,?,?,?,?,?)",
  ).run("user-a", "a@alpha.test", "Alpha Operator", "operator", "x", Date.now(), shopA);
  db.prepare(
    "INSERT INTO users(id,email,name,role,password_hash,created_at,customer_id) VALUES (?,?,?,?,?,?,?)",
  ).run("user-b", "b@beta.test", "Beta Operator", "operator", "x", Date.now(), shopB);
  db.prepare(
    "INSERT INTO users(id,email,name,role,password_hash,created_at,customer_id) VALUES (?,?,?,?,?,?,?)",
  ).run("viewer-a", "v@alpha.test", "Alpha Viewer", "viewer", "x", Date.now(), shopA);

  return {
    db,
    admin,
    viewer,
    shopA,
    whA,
    shopB,
    whB,
    userA: customerUser("user-a", shopA, "operator"),
    userB: customerUser("user-b", shopB, "operator"),
    viewerA: customerUser("viewer-a", shopA, "viewer"),
  };
}

test("Phase 1: 60-reference bulk search across pages, duplicates, invalid, shared refs, zero cross-customer leak, export parity", async () => {
  const { db, admin, shopA, whA, shopB, whB, userA, userB } =
    await setupTwoShops();
  try {
    const refsA: string[] = [];
    for (let i = 1; i <= 60; i++) {
      const ref = `BULK-A-${String(i).padStart(3, "0")}`;
      refsA.push(ref);
      saveOrder(
        db,
        userA,
        sampleOrderInput(shopA, whA, {
          reference: ref,
          payment_mode: i % 3 === 0 ? "cod" : "prepaid",
        }),
      );
    }
    // Overlapping shared reference in both Shop A and Shop B.
    saveOrder(db, userA, sampleOrderInput(shopA, whA, { reference: "SHARED-REF-01" }));
    saveOrder(db, userB, sampleOrderInput(shopB, whB, { reference: "SHARED-REF-01" }));
    // Reference existing ONLY in Shop B.
    saveOrder(db, userB, sampleOrderInput(shopB, whB, { reference: "ONLY-B-999" }));

    const pasted = [
      ...refsA,
      "SHARED-REF-01",
      "ONLY-B-999",
      "BULK-A-001", // duplicate
      "BAD!REF@#", // invalid
      "MISSING-000", // unmatched
    ].join("\n");

    const params = new URLSearchParams({
      bulk_mode: "order_ids",
      ids: pasted,
      sort: "reference",
    });

    // Customer A view: sees 61 orders across 4 pages, zero leak of ONLY-B-999.
    const page1 = listOrders(db, userA, params);
    assert.equal(page1.total, 61);
    assert.equal(page1.pages, 4);
    assert.equal(page1.rows.length, 20);
    assert.ok(page1.bulkSummary);
    assert.equal(page1.bulkSummary.matched_tokens.length, 61);
    assert.deepEqual(page1.bulkSummary.duplicates, ["BULK-A-001"]);
    assert.deepEqual(page1.bulkSummary.invalid, ["BAD!REF@#"]);
    assert.ok(page1.bulkSummary.unmatched.includes("ONLY-B-999"));
    assert.ok(page1.bulkSummary.unmatched.includes("MISSING-000"));
    assert.equal(page1.bulkSummary.ambiguous.length, 0);

    // Collect all pages and compare against exportAll=true (exact parity).
    const pagedIds = new Set<string>();
    for (let p = 1; p <= page1.pages; p++) {
      const pParams = new URLSearchParams(params);
      pParams.set("page", String(p));
      const res = listOrders(db, userA, pParams);
      for (const row of res.rows) {
        assert.equal(row.customer_id, shopA);
        pagedIds.add(row.id);
      }
    }
    const exported = listOrders(db, userA, params, true);
    assert.equal(exported.rows.length, 61);
    assert.equal(pagedIds.size, 61);
    assert.deepEqual(
      new Set(exported.rows.map((r) => r.id)),
      pagedIds,
    );

    // Workspace admin view: detects SHARED-REF-01 ambiguity across Alpha & Beta.
    const staffRes = listOrders(db, admin, params);
    assert.equal(staffRes.total, 63); // 60 A + 2 SHARED + 1 ONLY-B-999
    assert.ok(staffRes.bulkSummary);
    assert.equal(staffRes.bulkSummary.ambiguous.length, 1);
    assert.equal(staffRes.bulkSummary.ambiguous[0].token, "SHARED-REF-01");
    assert.deepEqual(staffRes.bulkSummary.ambiguous[0].customers, [
      "Alpha Retail",
      "Beta Logistics",
    ]);
  } finally {
    db.close();
  }
});

test("Phase 1: advanced order filters, status tabs, tags, trips & RBAC isolation", async () => {
  const { db, admin, viewer, shopA, whA, shopB, whB, userA, userB, viewerA } =
    await setupTwoShops();
  try {
    const idReady = saveOrder(
      db,
      userA,
      sampleOrderInput(shopA, whA, {
        reference: "ADV-001",
        payment_mode: "cod",
        store_name: "Shopify West",
        order_source: "import",
        items: [
          {
            name: "Jacket",
            sku: "SKU-JKT-99",
            hsn: "62019300",
            quantity: 1,
            price: "1999.00",
          },
        ],
        recipient: {
          name: "Rohan Verma",
          phone: "+919900011223",
          address: "44 Park St",
          city: "Pune",
          state: "Maharashtra",
          pincode: "411001",
          email: "rohan@pune.test",
        },
      }),
    );
    const existing = getOrder(db, userA, idReady);
    saveOrder(db, userA, { ...existing.details, revision: existing.revision, order_source: "manual" }, idReady);
    assert.equal(getOrder(db, userA, idReady).details.order_source, "import");
    const idHeld = saveOrder(
      db,
      userA,
      sampleOrderInput(shopA, whA, {
        reference: "ADV-002",
        payment_mode: "prepaid",
        shipping: {
          country: "US",
          currency: "USD",
          declared_value: "120",
          purpose: "sale",
          incoterm: "DAP",
          description: "Apparel sample",
          appointment_date: "",
          appointment_time: "",
          timezone: "Asia/Kolkata",
        },
        recipient: {
          name: "Jane Doe",
          phone: "+14155550199",
          address: "100 Market St",
          city: "San Francisco",
          state: "California",
          pincode: "94105",
        },
      }),
    );
    changeOrder(db, userA, idHeld, "hold", 1, "Awaiting KYC");

    const idCancelled = saveOrder(
      db,
      userA,
      sampleOrderInput(shopA, whA, { reference: "ADV-003" }),
    );
    changeOrder(db, userA, idCancelled, "cancel", 1, "Customer cancelled");

    const idOtherCustomer = saveOrder(
      db,
      userB,
      sampleOrderInput(shopB, whB, { reference: "BETA-001" }),
    );

    const withoutSamples = new URLSearchParams({ source: "non_sample" });
    const visible = listOrders(db, admin, withoutSamples, true);
    assert.ok(visible.total < listOrders(db, admin, new URLSearchParams()).total);
    assert.ok(visible.rows.every((row) => !row.synthetic));
    assert.ok(visible.rows.some((row) => row.id === idOtherCustomer));
    const scoped = listOrders(db, userA, withoutSamples);
    assert.ok(scoped.rows.some((row) => row.id === idReady));
    assert.ok(!scoped.rows.some((row) => row.id === idOtherCustomer));

    // Tags
    assert.throws(
      () =>
        bulkTagOrders(db, viewerA, {
          mode: "add",
          tag: "Priority",
          order_ids: [idReady],
        }),
      /read-only/i,
    );
    bulkTagOrders(db, userA, {
      mode: "add",
      tag: "Priority",
      order_ids: [idReady],
    });

    // Verify each advanced filter accurately narrows results
    assert.equal(listOrders(db, userA, new URLSearchParams({ source: "import" })).total, 1);
    assert.equal(listOrders(db, userA, new URLSearchParams({ country: "US" })).total, 1);
    assert.equal(listOrders(db, userA, new URLSearchParams({ destination: "Pune" })).total, 1);
    assert.equal(listOrders(db, userA, new URLSearchParams({ state: "California" })).total, 1);
    assert.equal(listOrders(db, userA, new URLSearchParams({ sender: "ALPHA-BLR" })).total, 3);
    assert.equal(listOrders(db, userA, new URLSearchParams({ receiver: "Rohan" })).total, 1);
    assert.equal(listOrders(db, userA, new URLSearchParams({ sku: "SKU-JKT-99" })).total, 1);
    assert.equal(listOrders(db, userA, new URLSearchParams({ store: "Shopify West" })).total, 1);
    assert.equal(listOrders(db, userA, new URLSearchParams({ tag: "priority" })).total, 1);

    // Tab counts reconcile
    const allA = listOrders(db, userA, new URLSearchParams());
    assert.equal(allA.tabCounts.all, 3);
    assert.equal(allA.tabCounts.new, 1);
    assert.equal(allA.tabCounts.unprocessed, 1);
    assert.equal(allA.tabCounts.cancelled, 1);
    assert.equal(allA.tabCounts.shipped, 0);
    assert.equal(allA.tabCounts.cod, 1);

    // Trips: viewer blocked, operator creates trip & assigns orders
    assert.throws(
      () =>
        createTrip(db, viewer, {
          customer_id: shopA,
          name: "Blocked",
        }),
      /read-only/i,
    );
    const createdA = createTrip(db, userA, {
      code: "TRP-SHARED",
      name: "Alpha Morning Run",
      order_ids: [idReady, idHeld, idCancelled, idOtherCustomer],
    });
    assert.equal(createdA.trip.total_orders, 2); // ready + held added; cancelled & shopB rejected
    assert.equal(createdA.trip.ready_orders, 1);
    assert.equal(createdA.trip.held_orders, 1);
    assert.equal(
      createdA.results.filter((r) => r.status === "rejected").length,
      2,
    );

    // Shop B creates trip with identical code TRP-SHARED
    const createdB = createTrip(db, userB, {
      code: "TRP-SHARED",
      name: "Beta Run",
      order_ids: [idOtherCustomer],
    });
    assert.equal(createdB.trip.total_orders, 1);

    // Customer A cannot inspect Customer B's trip
    assert.throws(() => tripDetail(db, userA, createdB.id), /not found/i);

    // Bulk trip_ids search respects isolation & flags ambiguity for staff
    const tripSearchA = listOrders(
      db,
      userA,
      new URLSearchParams({ bulk_mode: "trip_ids", ids: "TRP-SHARED" }),
    );
    assert.equal(tripSearchA.total, 2);
    assert.equal(tripSearchA.bulkSummary?.ambiguous.length, 0);

    const tripSearchAdmin = listOrders(
      db,
      admin,
      new URLSearchParams({ bulk_mode: "trip_ids", ids: "TRP-SHARED" }),
    );
    assert.equal(tripSearchAdmin.total, 3);
    assert.equal(tripSearchAdmin.bulkSummary?.ambiguous.length, 1);

    // Trip status close prevents edits until reopened; history records every step
    updateTripStatus(db, userA, { trip_id: createdA.id, status: "closed" });
    assert.throws(
      () =>
        removeOrderFromTrip(db, userA, {
          trip_id: createdA.id,
          order_id: idHeld,
        }),
      /reopen/i,
    );
    updateTripStatus(db, userA, { trip_id: createdA.id, status: "open" });
    removeOrderFromTrip(db, userA, { trip_id: createdA.id, order_id: idHeld });
    const detail = tripDetail(db, userA, createdA.id);
    assert.equal(detail.members.length, 1);
    assert.ok(detail.history.length >= 4);

    // Merge candidate preview reports eligible pairs and exclusions
    const idPair1 = saveOrder(db, userA, sampleOrderInput(shopA, whA, { reference: "MRG-1" }));
    const idPair2 = saveOrder(db, userA, sampleOrderInput(shopA, whA, { reference: "MRG-2" }));
    const mergeReview = previewMergeCandidates(db, userA, {
      order_ids: [idPair1, idPair2, idCancelled],
    });
    assert.equal(mergeReview.eligible_groups.length, 1);
    assert.equal(mergeReview.eligible_groups[0].orders.length, 2);
    assert.equal(mergeReview.ineligible.length, 1);
    assert.equal(mergeReview.ineligible[0].reference, "ADV-003");
  } finally {
    db.close();
  }
});

test("Phase 1: shipment worklists, multi-AWB search, drawer notes, dashboard reconciliation & persistent columns", async () => {
  const { db, admin, shopA, whA, shopB, whB, userA, userB, viewerA } =
    await setupTwoShops();
  try {
    const orderA1 = saveOrder(
      db,
      userA,
      sampleOrderInput(shopA, whA, { reference: "SHP-A-1", payment_mode: "cod" }),
    );
    const orderA2 = saveOrder(
      db,
      userA,
      sampleOrderInput(shopA, whA, { reference: "SHP-A-2", payment_mode: "prepaid" }),
    );
    const orderB1 = saveOrder(
      db,
      userB,
      sampleOrderInput(shopB, whB, { reference: "SHP-B-1", payment_mode: "prepaid" }),
    );
    bulkTagOrders(db, userA, { mode: "add", tag: "Express", order_ids: [orderA1] });

    const qA1 = quoteShipment(db, userA, { order_id: orderA1, mode: "simulator" });
    const bA1 = bookShipment(db, userA, {
      quote_id: qA1.quotes[0].id,
      request_key: "op1_book_a1_key",
      mode: "simulator",
    });
    assert.equal(bA1.state, "booked");

    const qA2 = quoteShipment(db, userA, { order_id: orderA2, mode: "simulator" });
    const bA2 = bookShipment(db, userA, {
      quote_id: qA2.quotes[0].id,
      request_key: "op1_book_a2_key",
      mode: "simulator",
    });
    assert.equal(bA2.state, "booked");

    const qB1 = quoteShipment(db, userB, { order_id: orderB1, mode: "simulator" });
    const bB1 = bookShipment(db, userB, {
      quote_id: qB1.quotes[0].id,
      request_key: "op1_book_b1_key",
      mode: "simulator",
    });
    assert.equal(bB1.state, "booked");

    const sA1 = shipmentDetail(db, userA, bA1.id!).shipment;
    const sA2 = shipmentDetail(db, userA, bA2.id!).shipment;
    const sB1 = shipmentDetail(db, userB, bB1.id!).shipment;

    const now = Date.now();
    // Advance A1 to out_for_delivery -> exception (auto-opens NDR case!), advance A2 to delivered.
    replayTracking(db, admin, {
      id: sA1.id,
      event_key: "ev-a1-tr",
      status: "in_transit",
      location: "Bengaluru Hub",
      note: "Departed origin hub",
      occurred_at: new Date(now + 10_000).toISOString(),
    });
    replayTracking(db, admin, {
      id: sA1.id,
      event_key: "ev-a1-ofd",
      status: "out_for_delivery",
      location: "Mumbai Hub",
      note: "Out with rider",
      occurred_at: new Date(now + 20_000).toISOString(),
    });
    replayTracking(db, admin, {
      id: sA1.id,
      event_key: "ev-a1-exc",
      status: "exception",
      location: "Mumbai Hub",
      note: "Consignee unreachable",
      occurred_at: new Date(now + 30_000).toISOString(),
    });
    replayTracking(db, admin, {
      id: sA2.id,
      event_key: "ev-a2-del",
      status: "delivered",
      location: "Mumbai",
      note: "Delivered to buyer",
      occurred_at: new Date(now + 40_000).toISOString(),
    });

    // Open an NPR case on B1 as staff
    openException(db, admin, {
      shipment_id: sB1.id,
      kind: "npr",
      reason: "Gate closed at pickup",
    });

    // Shipment lifecycle tabs & filters
    const listA = listShipments(db, userA, new URLSearchParams());
    assert.equal(listA.tabCounts.all, 2);
    assert.equal(listA.tabCounts.in_process, 1); // A1 (exception)
    assert.equal(listA.tabCounts.delivered, 1); // A2
    assert.equal(listA.tabCounts.exception, 1);

    const inProc = listShipments(
      db,
      userA,
      new URLSearchParams({ status: "in_process" }),
    );
    assert.equal(inProc.total, 1);
    assert.equal(inProc.rows[0].id, sA1.id);

    assert.equal(
      listShipments(db, userA, new URLSearchParams({ payment: "cod" })).total,
      1,
    );
    assert.equal(
      listShipments(db, userA, new URLSearchParams({ tag: "Express" })).total,
      1,
    );
    assert.equal(
      listShipments(db, userA, new URLSearchParams({ substatus: "unreachable" }))
        .total,
      1,
    );
    assert.equal(
      listShipments(db, userA, new URLSearchParams({ attempts: "1" })).total,
      2,
    );
    // One out_for_delivery + its exception result counts as 1 delivery attempt, not 2.
    assert.equal(
      listShipments(db, userA, new URLSearchParams({ attempts: "2" })).total,
      0,
    );
    // A second out_for_delivery retry increments attempts to 2.
    replayTracking(db, admin, {
      id: sA1.id,
      event_key: "ev-a1-ofd-retry",
      status: "out_for_delivery",
      location: "Mumbai Hub",
      note: "Second delivery attempt",
      occurred_at: new Date(now + 50_000).toISOString(),
    });
    assert.equal(
      listShipments(db, userA, new URLSearchParams({ attempts: "2" })).total,
      1,
    );
    // A rejected (applied=0) out-of-order/terminal scan must not overwrite substatus.
    replayTracking(db, admin, {
      id: sA2.id,
      event_key: "ev-a2-rejected",
      status: "in_transit",
      location: "Late Hub",
      note: "ShouldBeIgnoredSubstatus",
      occurred_at: new Date(now + 60_000).toISOString(),
    });
    assert.equal(
      listShipments(
        db,
        userA,
        new URLSearchParams({ substatus: "ShouldBeIgnoredSubstatus" }),
      ).total,
      0,
    );
    assert.equal(
      listShipments(db, userA, new URLSearchParams({ label_status: "available" }))
        .total,
      2,
    );
    assert.equal(
      listShipments(
        db,
        userA,
        new URLSearchParams({ manifest_status: "manifested" }),
      ).total,
      0,
    );

    // Multi-AWB search isolates customers
    const awbSearch = listShipments(
      db,
      userA,
      new URLSearchParams({
        awbs: `${sA1.awb}\n${sA1.awb}\n${sB1.awb}\nBAD!!AWB`,
      }),
    );
    assert.equal(awbSearch.total, 1);
    assert.equal(awbSearch.rows[0].id, sA1.id);
    assert.deepEqual(awbSearch.awbSummary?.duplicates, [sA1.awb!]);
    assert.deepEqual(awbSearch.awbSummary?.invalid, ["BAD!!AWB"]);
    assert.deepEqual(awbSearch.awbSummary?.unmatched, [sB1.awb!]);

    // Shipment drawer notes: operator writes, viewer blocked, Shop B gets 404
    assert.throws(
      () =>
        addShipmentNote(db, viewerA, {
          shipment_id: sA1.id,
          note: "Should fail",
        }),
      /read-only/i,
    );
    addShipmentNote(db, userA, {
      shipment_id: sA1.id,
      note: "Called buyer; retry tomorrow 10 AM.",
    });
    const detailA1 = shipmentDetail(db, userA, sA1.id);
    assert.equal(detailA1.notes.length, 1);
    assert.match(detailA1.notes[0].note, /retry tomorrow/i);
    assert.throws(() => shipmentDetail(db, userB, sA1.id), /not found/i);

    // Dashboard metrics reconcile 1:1 with filtered queues for Shop A
    const dashA = overview(db, 7, "", new Date(), shopA);
    assert.equal(dashA.orders, 2);
    assert.equal(dashA.shipments, 2);
    assert.equal(dashA.inProcess, 1);
    assert.equal(dashA.delivered, 1);
    assert.equal(dashA.ndrCases, 1);
    assert.equal(dashA.nprCases, 0);

    const queueOrders = listOrders(
      db,
      userA,
      new URLSearchParams({ from: dashA.start, to: dashA.end }),
    );
    const queueShipments = listShipments(
      db,
      userA,
      new URLSearchParams({ from: dashA.start, to: dashA.end }),
    );
    const queueNdr = listExceptionCases(
      db,
      userA,
      new URLSearchParams({ queue: "ndr", from: dashA.start, to: dashA.end }),
    );
    assert.equal(queueOrders.total, dashA.orders);
    assert.equal(queueShipments.total, dashA.shipments);
    assert.equal(queueNdr.total, dashA.ndrCases);

    // Per-user column preferences work for both operator and viewer
    saveWorkspace(db, viewerA, {
      kind: "table_columns",
      screen: "orders",
      hidden: ["parcel_reference", "source"],
    });
    saveWorkspace(db, viewerA, {
      kind: "table_columns",
      screen: "shipments",
      hidden: ["manifest_status", "tags"],
    });
    assert.deepEqual(tableColumnPreferences(db, viewerA, "orders"), [
      "parcel_reference",
      "source",
    ]);
    assert.deepEqual(tableColumnPreferences(db, viewerA, "shipments"), [
      "manifest_status",
      "tags",
    ]);
    assert.deepEqual(tableColumnPreferences(db, userA, "orders"), [
      "parcel_reference", "warehouse", "source", "trips", "tags",
    ]);
    saveWorkspace(db, userA, { kind: "table_columns", screen: "orders", hidden: [] });
    assert.deepEqual(tableColumnPreferences(db, userA, "orders"), []);
    assert.throws(
      () =>
        saveWorkspace(db, viewerA, {
          kind: "table_columns",
          screen: "orders",
          hidden: ["nonexistent_column"],
        }),
      /unknown table column/i,
    );
    // Verify existing order read still works cleanly
    assert.equal(getOrder(db, userA, orderA1).reference, "SHP-A-1");
  } finally {
    db.close();
  }
});

test("Phase 1: disk database persistence across restart and backup/restore with migration 015", async () => {
  const root = mkdtempSync(join(tmpdir(), "avon-op1-disk-"));
  const dbPath = join(root, "primary.sqlite");
  const backupPath = join(root, "backup.sqlite");
  const restoredPath = join(root, "restored.sqlite");
  try {
    let db = openDatabase(dbPath);
    try {
      await seed(db);
      const admin = staffUser("admin");
      const shop = saveCustomer(db, admin, {
        name: "Persist Co",
        email: "ops@persist.test",
        phone: "+919833333333",
        address: "5 Dock Rd",
        city: "Chennai",
        state: "Tamil Nadu",
        pincode: "600001",
      });
      const wh = saveWarehouse(db, admin, {
        customer_id: shop,
        name: "Chennai Hub",
        code: "MAA-01",
        phone: "+919833333333",
        address: "5 Dock Rd",
        city: "Chennai",
        state: "Tamil Nadu",
        pincode: "600001",
      });
      const ordId = saveOrder(
        db,
        admin,
        sampleOrderInput(shop, wh, { reference: "PERSIST-001" }),
      );
      createTrip(db, admin, {
        customer_id: shop,
        code: "TRP-PERSIST-1",
        name: "Chennai Morning",
        order_ids: [ordId],
      });
      bulkTagOrders(db, admin, {
        mode: "add",
        tag: "Fragile",
        order_ids: [ordId],
      });
      saveWorkspace(db, admin, {
        kind: "table_columns",
        screen: "orders",
        hidden: ["tags"],
      });
    } finally {
      db.close();
    }

    // Reopen disk DB to confirm persistence after restart
    db = openDatabase(dbPath);
    try {
      const admin = staffUser("admin");
      assert.deepEqual(tableColumnPreferences(db, admin, "orders"), ["tags"]);
      const res = listOrders(
        db,
        admin,
        new URLSearchParams({ bulk_mode: "trip_ids", ids: "TRP-PERSIST-1" }),
      );
      assert.equal(res.total, 1);
      assert.deepEqual(res.rows[0].tags, ["Fragile"]);
    } finally {
      db.close();
    }

    // Backup & restore drill passes schema 015 validation
    await copyDatabase(dbPath, backupPath, false);
    await copyDatabase(backupPath, restoredPath, true);
    const restored = openDatabase(restoredPath);
    try {
      const admin = staffUser("admin");
      const version = Number(
        restored
          .prepare("SELECT MAX(version) v FROM schema_migrations")
          .get()?.v,
      );
      assert.equal(version, 19);
      assert.deepEqual(tableColumnPreferences(restored, admin, "orders"), [
        "tags",
      ]);
      const res = listOrders(
        restored,
        admin,
        new URLSearchParams({ tag: "Fragile" }),
      );
      assert.equal(res.total, 1);
      assert.equal(res.rows[0].reference, "PERSIST-001");
    } finally {
      restored.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
