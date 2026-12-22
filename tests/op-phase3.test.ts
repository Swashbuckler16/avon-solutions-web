import { shipmentLabel } from "../lib/shipment-display.ts";
import { overview } from "../lib/overview.ts";
import { performance } from "../lib/performance.ts";
import { listExceptionCases } from "../lib/operations.ts";
import { changeUpdates, publicTimeline, shipmentUpdates, simulateUpdates } from "../lib/updates.ts";
import { authenticate, createSession, sessionUser } from "../lib/auth-core.ts";
import { manageAccess } from "../lib/access.ts";
import { savePackage } from "../lib/catalogs.ts";
import { importFields, importOrders } from "../lib/imports.ts";
import { listOrders } from "../lib/orders.ts";
import { composerReconcileRow } from "../lib/composer.ts";
import { getProof, reviewProof, uploadProof } from "../lib/shipping.ts";
import { analytics, reportRuns, saveReport, runScheduledReports, savedWorkbook } from "../lib/reports.ts";
import sharp from "sharp";
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { openDatabase } from "../lib/db.ts";
import { seed } from "../lib/seed.ts";
import { copyDatabase } from "../lib/backup.ts";
import type { User } from "../lib/auth-core.ts";
import {
  saveCustomer,
  saveWarehouse,
  saveOrder,
  getOrder,
  type OrderData,
} from "../lib/orders.ts";
import { saveAllocationRule } from "../lib/allocation.ts";
import { composerQuoteBatch, composerBookBatch } from "../lib/composer.ts";
import {
  quoteShipment,
  bookShipment,
  cancelShipment,
  getShipment,
  listShipments,
  replayTracking,
  reviewReturn,
} from "../lib/shipping.ts";
import { exceptionAction, exceptionCases } from "../lib/operations.ts";
import { trackingImport, transformOrder } from "../lib/dispatch.ts";
import { createTrip } from "../lib/trips.ts";
import {
  effectiveShipmentWarehouseId,
  cloneShipmentToDraftOrder,
  amendEwaybill,
  effectiveShipmentInvoices,
  listEwaybillAmendments,
  recordDocumentEvent,
  listDocumentHistory,
  createDeclaration,
  generatePickList,
} from "../lib/warehouse-docs.ts";
import {
  createManifest,
  finalizeManifest,
  reprintManifest,
  voidManifest,
  replaceManifest,
  getManifest,
  createPickupRequest,
  transitionPickupRequest,
} from "../lib/handover.ts";
import {
  enrollExternalTracking,
  bulkEnrollExternalTracking,
  listExternalShipments,
  externalShipmentDetail,
  replayExternalTracking,
} from "../lib/external-tracking.ts";
import { encodeCode128B } from "../lib/barcode.ts";
import { businessDate } from "../lib/order-format.ts";
import { resolveTrackingMilestone, trackingSubstatusLabel } from "../lib/shipping-format.ts";

function staff(role: User["role"] = "admin"): User {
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
    email: `${id}@shop.test`,
    name: id,
    role,
    customer_id: customerId,
  };
}

async function setupEnv(dbPath = ":memory:") {
  const db = openDatabase(dbPath);
  const accounts=await seed(db);
  const admin = staff("admin");
  const shopA = saveCustomer(db, admin, {
    name: "Phase3 Shop A",
    email: "p3a@test.local",
    phone: "+919820001111",
    address: "10 Dock Rd",
    city: "Bengaluru",
    state: "Karnataka",
    pincode: "560001",
  });
  const shopB = saveCustomer(db, admin, {
    name: "Phase3 Shop B",
    email: "p3b@test.local",
    phone: "+919820002222",
    address: "20 Port Rd",
    city: "Chennai",
    state: "Tamil Nadu",
    pincode: "600001",
  });
  const whA1 = saveWarehouse(db, admin, {
    customer_id: shopA,
    name: "Shop A BLR Hub",
    code: "P3-A-BLR",
    phone: "+919820001111",
    address: "10 Dock Rd",
    city: "Bengaluru",
    state: "Karnataka",
    pincode: "560001",
  });
  const whA2 = saveWarehouse(db, admin, {
    customer_id: shopA,
    name: "Shop A MUM Hub",
    code: "P3-A-MUM",
    phone: "+919820001199",
    address: "55 BKC Lane",
    city: "Mumbai",
    state: "Maharashtra",
    pincode: "400051",
  });
  const whB1 = saveWarehouse(db, admin, {
    customer_id: shopB,
    name: "Shop B MAA Hub",
    code: "P3-B-MAA",
    phone: "+919820002222",
    address: "20 Port Rd",
    city: "Chennai",
    state: "Tamil Nadu",
    pincode: "600001",
  });
  for (const [id, cid, role] of [
    ["p3-op-a", shopA, "operator"],
    ["p3-vw-a", shopA, "viewer"],
    ["p3-op-b", shopB, "operator"],
  ] as const) {
    db.prepare(
      "INSERT INTO users(id,email,name,role,password_hash,created_at,customer_id) VALUES (?,?,?,?,'hash',1,?)",
    ).run(id, `${id}@shop.test`, id, role, cid);
  }
  return {
    db,accounts,
    admin,
    operator: staff("operator"),
    viewer: staff("viewer"),
    shopA,
    shopB,
    whA1,
    whA2,
    whB1,
    opA: customerUser("p3-op-a", shopA, "operator"),
    vwA: customerUser("p3-vw-a", shopA, "viewer"),
    opB: customerUser("p3-op-b", shopB, "operator"),
  };
}

function makeOrder(
  customerId: string,
  warehouseId: string,
  overrides: Partial<OrderData> = {},
) {
  const today = businessDate();
  return {
    reference: `P3-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    customer_id: customerId,
    warehouse_id: warehouseId,
    payment_mode: "prepaid",
    recipient: {
      name: "Meera Nair",
      phone: "+919876543210",
      address: "18 MG Road",
      city: "Mumbai",
      state: "Maharashtra",
      pincode: "400001",
    },
    items: [
      {
        name: "Cotton Kurta",
        sku: "KURTA-01",
        hsn: "62052000",
        quantity: 2,
        price: "500.00",
      },
    ],
    packages: [{ weight: "1.0", length: "25", width: "20", height: "10" }],
    invoice_number: "INV-P3-1",
    invoice_date: today,
    carrier: "Blue Dart",
    notes: "",
    ...overrides,
  };
}

function quickBook(db: DatabaseSync, user: User, orderId: string, carrier = "Blue Dart") {
  const qRes = quoteShipment(db, user, { order_id: orderId, mode: "simulator" });
  const chosen = qRes.quotes.find((q) => q.available && q.carrier === carrier) || qRes.quotes.find((q) => q.available)!;
  const booked = bookShipment(db, user, {
    quote_id: chosen.id,
    request_key: `p3_bk_${orderId.slice(0, 12)}_${Math.random().toString(36).slice(2, 6)}`,
    scenario: "success",
    mode: "simulator",
  });
  assert.equal(booked.state, "booked");
  return getShipment(db, user, booked.id!);
}

test("Tests 1, 2, 6: Effective booked warehouse (Rule A->B) flows consistently to snapshot, pick list, manifest, pickup & ID 27 filters", async () => {
  const { db, admin, shopA, whA1, whA2, opA } = await setupEnv();
  try {
    // Rule allocates Mumbai PIN 400xxx to whA2 even though order starts on whA1!
    saveAllocationRule(db, admin, {
      rule_type: "warehouse",
      customer_id: shopA,
      name: "West India Hub",
      priority: 10,
      conditions: { pin_prefix: "400" },
      action: { warehouse_id: whA2 },
    });

    const ordId = saveOrder(db, opA, makeOrder(shopA, whA1, { reference: "EFF-WH-1" }));
    const quoted = composerQuoteBatch(db, opA, {
      quote_mode: "rules",
      order_ids: [ordId],
      mode: "simulator",
    });
    assert.equal(quoted.summary.eligible_count, 1);
    const booked = composerBookBatch(db, opA, {
      mode: "simulator",
      rows: [
        {
          order_id: ordId,
          quote_id: quoted.rows[0].selected_quote_id,
          request_key: quoted.rows[0].request_key,
          scenario: "success",
        },
      ],
    });
    assert.equal(booked.summary.booked, 1);
    const shp = getShipment(db, opA, booked.results[0].shipment_id!);

    // Effective booked warehouse MUST be whA2 everywhere (NOT original order warehouse whA1)!
    assert.equal(effectiveShipmentWarehouseId(db, shp), whA2);
    assert.equal(shp.snapshot.pickup.city, "Mumbai");

    // Audit ID 27 warehouse filter matches whA2, NOT whA1
    const listWh2 = listShipments(db, opA, new URLSearchParams({ warehouse: whA2 }), "forward");
    assert.equal(listWh2.rows.some((r) => r.id === shp.id), true);
    const listWh1 = listShipments(db, opA, new URLSearchParams({ warehouse: whA1 }), "forward");
    assert.equal(listWh1.rows.some((r) => r.id === shp.id), false);

    // Pick list uses effective warehouse whA2 (rejects wrong warehouse whA1)
    assert.throws(
      () => generatePickList(db, opA, { shipment_ids: [shp.id], warehouse_id: whA1 }),
      /different effective pickup warehouse/i,
    );
    const pick = generatePickList(db, opA, { shipment_ids: [shp.id] });
    assert.equal(pick.warehouse_id, whA2);
    assert.equal(pick.total_units, 2);

    // Manifest & Pickup inherit whA2!
    const mnf = createManifest(db, opA, { shipment_ids: [shp.id], finalize: true });
    assert.equal(mnf.manifest.warehouse_id, whA2);
    const pku = createPickupRequest(db, opA, {
      manifest_id: mnf.id,
      request_key: "p3_eff_wh_pickup_1",
      pickup_date: businessDate(),
      window_start: "10:00",
      window_end: "16:00",
    });
    assert.equal(pku.pickup.warehouse_id, whA2);
  } finally {
    db.close();
  }
});

test("Tests 3, 4, 7, 8: Clone shipment, multi-invoice e-waybill amendments, batch labels/reprints & draft declarations", async () => {
  const { db, shopA, whA1, opA } = await setupEnv();
  try {
    const today = businessDate();
    const ordId = saveOrder(
      db,
      opA,
      makeOrder(shopA, whA1, {
        reference: "MULTI-INV-CLN",
        payment_mode: "cod",
        cod_amount: "900.00",
        invoices: [
          {
            invoice_number: "INV-A",
            invoice_date: today,
            amount: "600.00",
            currency: "INR",
            ewaybill_no: "EWB-ORIG-A",
            ewaybill_date: today,
          },
          {
            invoice_number: "INV-B",
            invoice_date: today,
            amount: "400.00",
            currency: "INR",
            ewaybill_no: "EWB-ORIG-B",
            ewaybill_date: today,
          },
        ],
        invoice_number: "INV-A",
      }),
    );
    const shp = quickBook(db, opA, ordId);
    const origSnapJson = JSON.stringify(shp.snapshot);

    // Test 3: Clone shipment -> fresh unbooked draft with NO AWB, e-waybill, receipt or scans
    const cloned = cloneShipmentToDraftOrder(db, opA, { shipment_id: shp.id });
    const draftOrd = getOrder(db, opA, cloned.order_id);
    assert.equal(draftOrd.status, "new");
    assert.notEqual(draftOrd.reference, shp.reference);
    assert.equal(draftOrd.details.external_awb, undefined);
    assert.equal(draftOrd.details.ewaybill_no, undefined);
    assert.equal(draftOrd.details.invoices?.every((i) => !i.ewaybill_no), true);
    assert.equal(draftOrd.details.cod_amount, "900.00");

    // Test 4: Amend ONLY INV-B twice -> INV-A untouched, original snapshot immutable, stale revision rejected
    const am1 = amendEwaybill(db, opA, {
      shipment_id: shp.id,
      shipment_revision: shp.revision,
      invoice_number: "INV-B",
      ewaybill_no: "EWB-AMEND-B1",
      ewaybill_date: today,
      expiry_date: today,
      reason: "Extended transit window",
    });
    assert.equal(am1.version, 1);
    assert.throws(
      () =>
        amendEwaybill(db, opA, {
          shipment_id: shp.id,
          shipment_revision: shp.revision, // stale!
          invoice_number: "INV-B",
          ewaybill_no: "EWB-STALE",
          ewaybill_date: today,
          reason: "Should fail",
        }),
      /concurrently|Reload/i,
    );
    const am2 = amendEwaybill(db, opA, {
      shipment_id: shp.id,
      shipment_revision: am1.shipment_revision,
      invoice_number: "INV-B",
      ewaybill_no: "EWB-AMEND-B2",
      ewaybill_date: today,
      reason: "Vehicle changed",
    });
    assert.equal(am2.version, 2);

    const effInvs = effectiveShipmentInvoices(db, opA, shp.id);
    const invA = effInvs.find((i) => i.invoice_number === "INV-A")!;
    const invB = effInvs.find((i) => i.invoice_number === "INV-B")!;
    assert.equal(invA.ewaybill_no, "EWB-ORIG-A");
    assert.equal(invA.amended, false);
    assert.equal(invB.ewaybill_no, "EWB-AMEND-B2");
    assert.equal(invB.amendment_version, 2);
    // Original booking snapshot MUST stay byte-for-byte unchanged!
    assert.equal(JSON.stringify(getShipment(db, opA, shp.id).snapshot), origSnapJson);
    assert.equal(listEwaybillAmendments(db, opA, shp.id).length, 2);

    // Tests 7 & 8: Label generation, reprint history, barcode encoding, declaration draft & ID 27 label filter
    const bc = encodeCode128B(shp.awb!);
    assert.equal(bc.value, shp.awb);
    assert.ok(bc.bars.length > 10);

    const doc1 = recordDocumentEvent(db, opA, {
      shipment_id: shp.id,
      doc_type: "label",
      action: "generated",
      label_size: "4x6",
    });
    assert.equal(doc1.records[0].action, "generated");
    const doc2 = recordDocumentEvent(db, opA, {
      shipment_id: shp.id,
      doc_type: "label",
      action: "generated",
      label_size: "a4",
    });
    assert.equal(doc2.records[0].action, "reprint_requested");
    assert.equal(doc2.records[0].version, 2);

    const decl = createDeclaration(db, opA, {
      shipment_id: shp.id,
      purpose: "sale",
      notes: "Non-hazardous apparel",
    });
    assert.equal(decl.version, 1);
    assert.match(String(decl.payload.disclaimer), /NOT LEGALLY/i);

    const reprintedList = listShipments(
      db,
      opA,
      new URLSearchParams({ label_status: "reprinted" }),
      "forward",
    );
    assert.equal(reprintedList.rows.some((r) => r.id === shp.id), true);
    assert.equal(listDocumentHistory(db, opA, { shipment_id: shp.id }).length, 3);
    recordDocumentEvent(db, opA, { shipment_id: shp.id, doc_type: "declaration", action: "reprint_requested" });
    assert.equal(listDocumentHistory(db, opA, { shipment_id: shp.id, doc_type: "declaration", limit: 1 })[0].payload.purpose, "sale");
    const wrongAccount = trackingImport(db, staff(), { rows: [{
      awb: shp.awb, account_ref: "other-account", status: "picked_up",
      event_key: "wrong-account", occurred_at: new Date().toISOString(),
    }] });
    assert.match(wrongAccount.results[0].message, /not found/i);
  } finally {
    db.close();
  }
});

test("Test 5: Pick list accuracy across repeated SKUs, split/merged orders, missing-SKU exceptions & trip lookup", async () => {
  const { db, shopA, shopB, whA1, whB1, opA, opB, admin } = await setupEnv();
  try {
    const o1 = saveOrder(
      db,
      opA,
      makeOrder(shopA, whA1, {
        reference: "PK-ORD-1",
        items: [
          { name: "Cotton Kurta", sku: "KURTA-01", hsn: "62052000", quantity: 3, price: "400.00" },
          { name: "Custom Scarf", sku: "", hsn: "", quantity: 2, price: "200.00" },
        ],
      }),
    );
    const o2 = saveOrder(
      db,
      opA,
      makeOrder(shopA, whA1, {
        reference: "PK-ORD-2",
        items: [
          { name: "Cotton Kurta", sku: "KURTA-01", hsn: "62052000", quantity: 4, price: "400.00" },
        ],
      }),
    );
    // Split o2 into two children -> original o2 is cancelled and MUST NOT double-count!
    const split = transformOrder(db, opA, {
      kind: "split",
      sources: [{ id: o2, revision: 1 }],
      reference_a: "PK-SPLIT-A",
      reference_b: "PK-SPLIT-B",
      quantities: [1],
      packages_a: [{ weight: "0.5", length: "20", width: "15", height: "10" }],
      packages_b: [{ weight: "0.8", length: "20", width: "15", height: "10" }],
    });
    const trip = createTrip(db, opA, {
      customer_id: shopA,
      name: "Morning Pick",
      code: "TRP-PK-01",
      order_ids: [o1, o2, split.results[0].id, split.results[1].id],
    });

    const pick = generatePickList(db, opA, { trip_id: trip.id });
    assert.equal(pick.order_count, 3); // o1 + 2 split children; cancelled o2 excluded!
    assert.equal(pick.total_units, 9); // 3 + 2 + 1 + 3 = 9 (zero double counting!)
    const kurta = pick.consolidated.find((r) => r.sku === "KURTA-01")!;
    assert.equal(kurta.total_qty, 7);
    assert.ok(pick.exceptions.some((e) => e.issue.includes("Missing SKU")));

    // Cross-customer pick list mixing MUST be blocked!
    const oB = saveOrder(db, opB, makeOrder(shopB, whB1, { reference: "PK-B-1" }));
    assert.throws(
      () => generatePickList(db, admin, { order_ids: [o1, oB] }),
      /Cannot mix unrelated customers/i,
    );
  } finally {
    db.close();
  }
});

test("Tests 9, 10, 11, 12, 13: Manifest uniqueness, dual-connection concurrency, void/replace & simulated pickup -> NPR", async () => {
  const root = mkdtempSync(join(tmpdir(), "avon-p3-conc-"));
  const dbPath = join(root, "conc.sqlite");
  try {
    const { db, shopA, whA1, opA, admin } = await setupEnv(dbPath);
    const db2 = openDatabase(dbPath);
    try {
      const o1 = saveOrder(db, opA, makeOrder(shopA, whA1, { reference: "MNF-1" }));
      const o2 = saveOrder(db, opA, makeOrder(shopA, whA1, { reference: "MNF-2" }));
      const s1 = quickBook(db, opA, o1);
      const s2 = quickBook(db, opA, o2);

      function assertStage(expected: string) {
        const order = listOrders(db, opA, new URLSearchParams({ status: "shipped" }))
          .rows.find((row) => row.id === o1);
        assert.ok(order?.shipment_status);
        assert.equal(shipmentLabel({
          status: order.shipment_status, substatus: order.shipment_substatus,
          mode: order.shipment_mode, pickup_status: order.pickup_status,
        }), expected);
        const shipment = listShipments(db, opA, new URLSearchParams())
          .rows.find((row) => row.id === s1.id);
        assert.ok(shipment);
        assert.equal(shipmentLabel(shipment), expected);
      }
      assertStage("Shipment booked");

      // Test 10: Two separate SQLite connections trying to manifest s1 -> second MUST fail!
      const m1 = createManifest(db, opA, { shipment_ids: [s1.id, s2.id], finalize: false });
      assert.throws(
        () => createManifest(db2, opA, { shipment_ids: [s1.id], finalize: false }),
        /active manifest|conflict/i,
      );

      // Finalize manifest -> reprint records history without creating a second manifest
      const fin = finalizeManifest(db, opA, { id: m1.id, revision: m1.manifest.revision });
      assert.equal(fin.manifest.status, "finalized");
      const rep = reprintManifest(db, opA, { id: m1.id });
      assert.equal(rep.version, 2);

      // Finalized manifest blocks direct cancellation of s2!
      assert.throws(
        () =>
          cancelShipment(db, opA, {
            id: s2.id,
            revision: getShipment(db, opA, s2.id).revision,
            note: "Blocked while manifested",
            mode: "simulator",
          }),
        /finalized manifest/i,
      );

      // Test 11: Replace finalized manifest excluding s2 -> old superseded, s2 now cancellable!
      const replaced = replaceManifest(db, opA, {
        id: m1.id,
        revision: getManifest(db, opA, m1.id).revision,
        exclude_shipment_ids: [s2.id],
        reason: "Customer cancelled parcel 2 before handover",
      });
      assert.equal(getManifest(db, opA, m1.id).status, "superseded");
      assert.equal(replaced.manifest.replaces_id, m1.id);
      assert.equal(replaced.manifest.shipment_count, 1);

      const cancelledS2 = cancelShipment(db, opA, {
        id: s2.id,
        revision: getShipment(db, opA, s2.id).revision,
        note: "Released via replacement manifest",
        mode: "simulator",
      });
      assert.match(cancelledS2.message, /cancelled/i);

      // Audit ID 27 manifest_status filter matches s1 as finalized
      const finList = listShipments(
        db,
        opA,
        new URLSearchParams({ manifest_status: "finalized" }),
        "forward",
      );
      assert.equal(finList.rows.some((r) => r.id === s1.id), true);

      // Test 12 & 13: Pickup lifecycle, idempotent request_key, duplicate active guard & missed -> 1 NPR!
      const pku1 = createPickupRequest(db, opA, {
        manifest_id: replaced.new_id,
        request_key: "pickup_idemp_key_001",
        pickup_date: businessDate(),
        window_start: "10:00",
        window_end: "16:00",
      });
      assert.equal(pku1.replayed, false);
      assert.equal(pku1.pickup.status, "requested");
      // Submitting pickup request MUST NOT mark shipment collected!
      assert.equal(getShipment(db, opA, s1.id).status, "info_received");

      assertStage("Pickup requested");
      // Replay with same request_key returns existing pickup without duplicating
      const pkuReplay = createPickupRequest(db, opA, {
        manifest_id: replaced.new_id,
        request_key: "pickup_idemp_key_001",
        pickup_date: businessDate(),
        window_start: "10:00",
        window_end: "16:00",
      });
      assert.equal(pkuReplay.replayed, true);
      assert.equal(pkuReplay.id, pku1.id);

      // Different request_key for same manifest rejected!
      assert.throws(
        () =>
          createPickupRequest(db, opA, {
            manifest_id: replaced.new_id,
            request_key: "pickup_second_key_002",
            pickup_date: businessDate(),
            window_start: "10:00",
            window_end: "16:00",
          }),
        /active pickup request.*already exists/i,
      );

      // Simulated accept -> records pickup_registered substatus (still not collected!)
      const acc = transitionPickupRequest(db, opA, {
        id: pku1.id,
        revision: pku1.pickup.revision,
        status: "simulated_accepted",
      });
      assert.equal(getShipment(db, opA, s1.id).substatus, "pickup_registered");
      assert.equal(getShipment(db, opA, s1.id).status, "info_received");

      assertStage("Pickup scheduled");
      // Reschedule -> Missed pickup -> triggers exactly ONE NPR case!
      const resch = transitionPickupRequest(db, opA, {
        id: pku1.id,
        revision: acc.pickup.revision,
        status: "rescheduled",
        pickup_date: businessDate(),
        window_start: "14:00",
        window_end: "18:00",
        note: "Moved to afternoon slot",
      });
      assertStage("Pickup rescheduled");
      const missed = transitionPickupRequest(db, opA, {
        id: pku1.id,
        revision: resch.pickup.revision,
        status: "missed",
        note: "Courier did not arrive before dock close",
      });
      assertStage("Pickup exception");
      assert.equal(missed.npr_case_ids.length, 1);
      const nprCount = Number(
        db
          .prepare("SELECT count(*) n FROM exception_cases WHERE shipment_id=? AND kind='npr'")
          .get(s1.id)?.n,
      );
      assert.equal(nprCount, 1);

      // Reschedule again & mark collected -> shipment advances to in_transit / picked_up!
      const resch2 = transitionPickupRequest(db, opA, {
        id: pku1.id,
        revision: missed.pickup.revision,
        status: "rescheduled",
        pickup_date: businessDate(),
        window_start: "10:00",
        window_end: "15:00",
      });
      const coll = transitionPickupRequest(db, opA, {
        id: pku1.id,
        revision: resch2.pickup.revision,
        status: "collected",
        note: "Handed over at bay 2",
      });
      assert.equal(coll.pickup.status, "collected");
      const s1After = getShipment(db, opA, s1.id);
      assert.equal(s1After.status, "in_transit");
      assert.equal(s1After.substatus, "picked_up");

      assertStage("Picked up");
      // Audit ID 27 pickup_status filter finds s1 as collected
      const collList = listShipments(
        db,
        opA,
        new URLSearchParams({ pickup_status: "collected" }),
        "forward",
      );
      assert.equal(collList.rows.some((r) => r.id === s1.id), true);

      // Voiding a fresh draft manifest releases its shipment cleanly
      const o3 = saveOrder(db, opA, makeOrder(shopA, whA1, { reference: "MNF-VOID-3" }));
      const s3 = quickBook(db, opA, o3);
      const mVoid = createManifest(db, opA, { shipment_ids: [s3.id], finalize: false });
      voidManifest(db, opA, { id: mVoid.id, revision: mVoid.manifest.revision, reason: "Wrong carrier" });
      assert.equal(getManifest(db, opA, mVoid.id).status, "voided");
      const voidList = listShipments(
        db,
        admin,
        new URLSearchParams({ manifest_status: "voided" }),
        "forward",
      );
      assert.equal(voidList.rows.some((r) => r.id === s3.id), true);
    } finally {
      db2.close();
      db.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("Tests 14–20: External AWB enrollment, cross-carrier collision, ambiguity rejection, extended milestones & terminal protection", async () => {
  const { db, admin, shopA, shopB, whA1, opA, opB } = await setupEnv();
  try {
    const beforeShipments = Number(db.prepare("SELECT count(*) n FROM shipments").get()?.n);

    // Tests 14, 15, 16: Same AWB on Blue Dart AND DTDC coexists cleanly; zero Avon bookings/charges created!
    const e1 = enrollExternalTracking(db, opA, {
      customer_id: shopA,
      awb: "SHARED-EXT-777",
      carrier: "Blue Dart",
      account_ref: "BD-01",
      order_reference: "EXT-ORD-1",
    });
    assert.equal(e1.status, "enrolled");
    const e1Dup = enrollExternalTracking(db, opA, {
      customer_id: shopA,
      awb: "SHARED-EXT-777",
      carrier: "Blue Dart",
      account_ref: "BD-01",
      order_reference: "EXT-ORD-1",
    });
    assert.equal(e1Dup.status, "duplicate");

    const e2 = enrollExternalTracking(db, opA, {
      customer_id: shopA,
      awb: "SHARED-EXT-777",
      carrier: "DTDC",
      account_ref: "DT-01",
      order_reference: "EXT-ORD-2",
    });
    assert.equal(e2.status, "enrolled");
    // ZERO rows added to Avon booked shipments table!
    assert.equal(Number(db.prepare("SELECT count(*) n FROM shipments").get()?.n), beforeShipments);

    // Test 17: Bulk enrollment preview rolls back completely; commit handles valid + duplicate + error
    const bulkPrev = bulkEnrollExternalTracking(
      db,
      opA,
      {
        customer_id: shopA,
        rows: [
          { awb: "BULK-EXT-1", carrier: "Delhivery" },
          { awb: "SHARED-EXT-777", carrier: "Blue Dart", account_ref: "BD-01", order_reference: "EXT-ORD-1" },
          { awb: "BAD AWB!", carrier: "Delhivery" },
        ],
      },
      false,
    );
    assert.equal(bulkPrev.summary.valid, 1);
    assert.equal(bulkPrev.summary.duplicate, 1);
    assert.equal(bulkPrev.summary.error, 1);
    // Preview MUST NOT persist BULK-EXT-1
    assert.equal(listExternalShipments(db, opA, { q: "BULK-EXT-1" }).length, 0);

    const bulkCommit = bulkEnrollExternalTracking(
      db,
      opA,
      {
        customer_id: shopA,
        rows: [
          { awb: "BULK-EXT-1", carrier: "Delhivery" },
          { awb: "SHARED-EXT-777", carrier: "Blue Dart", account_ref: "BD-01", order_reference: "EXT-ORD-1" },
        ],
      },
      true,
    );
    assert.equal(bulkCommit.summary.saved, 1);
    assert.equal(bulkCommit.summary.duplicate, 1);

    // Test 18: Bulk tracking import rejects ambiguous AWB without carrier, rejects impossible dates, disambiguates with carrier!
    const t0 = Date.now() - 600_000;
    const ambigPreview = trackingImport(
      db,
      admin,
      {
        rows: [
          {
            awb: "SHARED-EXT-777",
            event_key: "ambig-1",
            status: "picked_up",
            occurred_at: new Date(t0).toISOString(),
            location: "Mumbai",
          },
          {
            awb: "SHARED-EXT-777",
            carrier: "Blue Dart",
            event_key: "bad-date-1",
            status: "picked_up",
            occurred_at: "2026-02-30T10:00:00+05:30",
            location: "Mumbai",
          },
          {
            awb: "SHARED-EXT-777",
            carrier: "Blue Dart",
            event_key: "good-bd-1",
            status: "picked_up",
            occurred_at: new Date(t0).toISOString(),
            location: "Mumbai",
            note: "Collected",
          },
        ],
      },
      false,
    );
    assert.equal(ambigPreview.results[0].status, "error");
    assert.match(ambigPreview.results[0].message, /Ambiguous waybill/i);
    assert.equal(ambigPreview.results[1].status, "error");
    assert.equal(ambigPreview.results[2].status, "valid");
    // Preview rolled back completely!
    assert.equal(externalShipmentDetail(db, opA, e1.id).events.length, 0);

    // Test 19 & 20: Extended milestones + terminal state protection on external AND simulator shipments (including RTO substages)
    const r1 = replayExternalTracking(db, opA, {
      id: e1.id,
      event_key: "ext-ev-1",
      substatus: "picked_up",
      occurred_at: new Date(t0).toISOString(),
      location: "Mumbai",
    });
    assert.equal(r1.applied, true);
    const r2 = replayExternalTracking(db, opA, {
      id: e1.id,
      event_key: "ext-ev-2",
      substatus: "delivered",
      occurred_at: new Date(t0 + 120_000).toISOString(),
      location: "Pune",
    });
    assert.equal(r2.applied, true);
    // Late in_transit scan MUST NOT reverse delivered!
    const r3 = replayExternalTracking(db, opA, {
      id: e1.id,
      event_key: "ext-ev-late",
      substatus: "in_transit",
      occurred_at: new Date(t0 + 60_000).toISOString(),
      location: "Lonavala",
    });
    assert.equal(r3.applied, false);
    assert.equal(r3.disposition, "terminal_state");
    assert.equal(externalShipmentDetail(db, opA, e1.id).shipment.status, "delivered");

    // Simulator RTO substages: rto_initiated -> rto_in_transit -> rto_delivered -> terminal!
    const oRto = saveOrder(db, opA, makeOrder(shopA, whA1, { reference: "RTO-SUB-1" }));
    const sRto = quickBook(db, opA, oRto);
    const baseTime = sRto.created_at + 1000;
    const rt1 = replayTracking(db, admin, {
      id: sRto.id,
      event_key: "rt-1",
      substatus: "rto_initiated",
      occurred_at: new Date(baseTime).toISOString(),
      location: "Pune",
    }, baseTime + 5000);
    assert.equal(rt1.applied, true);
    const rt2 = replayTracking(db, admin, {
      id: sRto.id,
      event_key: "rt-2",
      substatus: "rto_in_transit",
      occurred_at: new Date(baseTime + 1000).toISOString(),
      location: "Mumbai",
    }, baseTime + 5000);
    assert.equal(rt2.applied, true);
    const rt3 = replayTracking(db, admin, {
      id: sRto.id,
      event_key: "rt-3",
      substatus: "rto_delivered",
      occurred_at: new Date(baseTime + 2000).toISOString(),
      location: "Bengaluru",
    }, baseTime + 5000);
    assert.equal(rt3.applied, true);
    const rt4 = replayTracking(db, admin, {
      id: sRto.id,
      event_key: "rt-4",
      substatus: "in_transit",
      occurred_at: new Date(baseTime + 3000).toISOString(),
      location: "Late scan",
    }, baseTime + 5000);
    assert.equal(rt4.disposition, "terminal_state");

    // Customer B isolation check on Shop A's external AWBs
    assert.equal(listExternalShipments(db, opB).length, 0);
    assert.throws(() => externalShipmentDetail(db, opB, e1.id), /not found/i);
    assert.throws(
      () =>
        enrollExternalTracking(db, opB, {
          customer_id: shopA,
          awb: "CROSS-CUST-99",
          carrier: "Blue Dart",
        }),
      /own customer/i,
    );
  } finally {
    db.close();
  }
});

test("Tests 21, 22, 25: Role permissions (viewer blocked on all writes), customer isolation & v16->v17 migration + restore", async () => {
  const { db, viewer, vwA, opA, opB, shopA, whA1 } = await setupEnv();
  try {
    const oA = saveOrder(db, opA, makeOrder(shopA, whA1, { reference: "ISO-P3-1" }));
    const sA = quickBook(db, opA, oA);
    const mnfA = createManifest(db, opA, { shipment_ids: [sA.id], finalize: true });

    // Viewer (staff & customer) MUST be blocked from EVERY Phase 3 write action!
    for (const vUser of [viewer, vwA]) {
      assert.throws(() => cloneShipmentToDraftOrder(db, vUser, { shipment_id: sA.id }), /read-only|cannot|not permitted/i);
      assert.throws(
        () =>
          amendEwaybill(db, vUser, {
            shipment_id: sA.id,
            invoice_number: "INV-P3-1",
            ewaybill_no: "EWB-NOPE",
            ewaybill_date: businessDate(),
            reason: "Blocked",
          }),
        /read-only|cannot|not permitted/i,
      );
      assert.throws(() => generatePickList(db, vUser, { shipment_ids: [sA.id] }), /read-only|cannot|not permitted/i);
      assert.throws(() => createManifest(db, vUser, { shipment_ids: [sA.id] }), /read-only|cannot|not permitted/i);
      assert.throws(
        () =>
          createPickupRequest(db, vUser, {
            manifest_id: mnfA.id,
            request_key: "viewer_blocked_key_1",
            pickup_date: businessDate(),
            window_start: "10:00",
            window_end: "16:00",
          }),
        /read-only|cannot|not permitted/i,
      );
      assert.throws(
        () =>
          enrollExternalTracking(db, vUser, {
            customer_id: shopA,
            awb: "VIEWER-AWB-1",
            carrier: "Blue Dart",
          }),
        /read-only|cannot|not permitted/i,
      );
    }

    // Shop B cannot inspect or mutate Shop A's manifest, documents, or shipment
    assert.throws(() => getManifest(db, opB, mnfA.id), /not found/i);
    assert.throws(() => createDeclaration(db, opB, { shipment_id: sA.id }), /not found/i);
  } finally {
    db.close();
  }

  // Test 25: Upgrade a disposable v16 database to v17, verify backfill, restart & backup/restore
  const root = mkdtempSync(join(tmpdir(), "avon-p3-mig-"));
  const dbPath = join(root, "v16.sqlite");
  const backupPath = join(root, "v17-backup.sqlite");
  const restoredPath = join(root, "v17-restored.sqlite");
  try {
    const pre = new DatabaseSync(dbPath);
    try {
      pre.exec(
        "PRAGMA foreign_keys = ON; CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)",
      );
      const migs = [
        "001-foundation.sql", "002-orders.sql", "003-order-sequence.sql",
        "004-shipping.sql", "005-operations.sql", "006-exception-followup.sql",
        "007-dispatch.sql", "008-final-workspace.sql", "009-customer-references.sql",
        "010-waybill-and-bulk-fields.sql", "011-carrier-integrations.sql",
        "012-account-access.sql", "013-booking-intent.sql", "014-report-claims.sql",
        "015-operational-phase1.sql", "016-operational-phase2.sql",
      ];
      for (const [idx, file] of migs.entries()) {
        if (idx + 1 === 9) pre.exec("PRAGMA foreign_keys=OFF");
        pre.exec(readFileSync(resolve("migrations", file), "utf8"));
        if (idx + 1 === 9) pre.exec("PRAGMA foreign_keys=ON");
        pre.prepare("INSERT INTO schema_migrations VALUES (?,0)").run(idx + 1);
      }
      await seed(pre);
      pre.exec(readFileSync(resolve("migrations", "017-operational-phase3.sql"), "utf8"));
      pre.exec(`
        INSERT INTO schema_migrations VALUES (17,0);
        INSERT INTO exception_cases(id,shipment_id,kind,reason,status,revision,created_at,follow_up_date)
          SELECT 'legacy',id,'npr','Missed','requested',2,123,'2026-12-25' FROM shipments LIMIT 1;
        INSERT INTO exception_history(id,case_id,user_id,action,note,created_at)
          VALUES (900,'legacy','admin','reattempt','Next day',124);
      `);
    } finally {
      pre.close();
    }

    const upgraded = openDatabase(dbPath);
    try {
      const version = Number(
        upgraded.prepare("SELECT MAX(version) v FROM schema_migrations").get()?.v,
      );
      assert.equal(version, 19);
      const legacy = upgraded.prepare("SELECT * FROM case_details WHERE id='legacy'").get();
      assert.equal(legacy?.revision, 2);
      assert.equal(legacy?.follow_up_date, "2026-12-25");
      assert.equal(legacy?.response, "pending");
      assert.equal(legacy?.request_kind, "reattempt");
      assert.equal(upgraded.prepare("SELECT note FROM exception_history WHERE id=900 AND case_id='legacy'").get()?.note, "Next day");
      assert.equal(upgraded.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
      assert.equal(upgraded.prepare("PRAGMA foreign_key_check").all().length, 0);
      // Verify effective_warehouse_id was backfilled for all existing shipments
      const nullCount = Number(
        upgraded.prepare("SELECT count(*) n FROM shipments WHERE effective_warehouse_id IS NULL").get()?.n,
      );
      assert.equal(nullCount, 0);
    } finally {
      upgraded.close();
    }

    await copyDatabase(dbPath, backupPath, false);
    await copyDatabase(backupPath, restoredPath, true);
    const restored = openDatabase(restoredPath);
    try {
      assert.equal(restored.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
      assert.equal(restored.prepare("PRAGMA foreign_key_check").all().length, 0);
    } finally {
      restored.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("CodeRabbit Phase 3 regression suite: milestone safety, draft manifest totals, pickup overlaps & reactivation, empty trip, and staff customer_id disambiguation", async () => {
  const { db, admin, opA, opB, shopA, shopB, whA1 } = await setupEnv();
  try {
    // 1. Prototype key and invalid explicit substatus rejection
    assert.equal(resolveTrackingMilestone("constructor"), null);
    assert.equal(resolveTrackingMilestone("in_transit", "constructor"), null);
    assert.equal(resolveTrackingMilestone("in_transit", "not_a_real_substatus"), null);
    assert.equal(resolveTrackingMilestone("in_transit", "cancelled"), null);
    assert.equal(trackingSubstatusLabel("constructor"), "constructor");

    // 2. Cancelling a shipment in a draft manifest recomputes parcel_count, total_weight_kg, and cod_paise
    const oDraft1 = saveOrder(
      db,
      opA,
      makeOrder(shopA, whA1, {
        reference: "CR-DRF-1",
        payment_mode: "cod",
        cod_amount: "450.00",
        packages: [{ length: "20", width: "15", height: "10", weight: "1.500" }],
      }),
    );
    const oDraft2 = saveOrder(
      db,
      opA,
      makeOrder(shopA, whA1, {
        reference: "CR-DRF-2",
        payment_mode: "cod",
        cod_amount: "250.00",
        packages: [
          { length: "20", width: "15", height: "10", weight: "0.750" },
          { length: "20", width: "15", height: "10", weight: "0.750" },
        ],
      }),
    );
    const sDraft1 = quickBook(db, opA, oDraft1);
    const sDraft2 = quickBook(db, opA, oDraft2);
    const draftMnf = createManifest(db, opA, {
      shipment_ids: [sDraft1.id, sDraft2.id],
      finalize: false,
    });
    assert.equal(draftMnf.manifest.shipment_count, 2);
    assert.equal(draftMnf.manifest.cod_paise, 70000);
    cancelShipment(db, opA, {
      id: sDraft1.id,
      revision: sDraft1.revision,
      note: "Removed before handover",
    });
    const afterCancelMnf = getManifest(db, opA, draftMnf.id);
    assert.equal(afterCancelMnf.shipment_count, 1);
    assert.equal(afterCancelMnf.parcel_count, 2);
    assert.equal(afterCancelMnf.total_weight_kg, 1.5);
    assert.equal(afterCancelMnf.cod_paise, 25000);

    // 3. Status-only RTO substage change on reused event_key triggers 409 content conflict
    const oRto = saveOrder(db, opA, makeOrder(shopA, whA1, { reference: "CR-RTO-KEY" }));
    const sRto = quickBook(db, opA, oRto);
    const tRto = sRto.created_at + 1000;
    replayTracking(
      db,
      admin,
      {
        id: sRto.id,
        event_key: "rto-same-key",
        status: "rto_initiated",
        occurred_at: new Date(tRto).toISOString(),
      },
      tRto + 5000,
    );
    assert.throws(
      () =>
        replayTracking(
          db,
          admin,
          {
            id: sRto.id,
            event_key: "rto-same-key",
            status: "rto_in_transit",
            occurred_at: new Date(tRto).toISOString(),
          },
          tRto + 5000,
        ),
      /different content/i,
    );

    // 4. Manifest-backed pickup cannot overlap an existing direct pickup on the same shipment
    const oOv = saveOrder(db, opA, makeOrder(shopA, whA1, { reference: "CR-OV-1" }));
    const sOv = quickBook(db, opA, oOv);
    const directPku = createPickupRequest(db, opA, {
      shipment_ids: [sOv.id],
      request_key: "cr_direct_pku_1",
      pickup_date: businessDate(),
      window_start: "10:00",
      window_end: "12:00",
    });
    const mnfOv = createManifest(db, opA, { shipment_ids: [sOv.id], finalize: true });
    assert.throws(
      () =>
        createPickupRequest(db, opA, {
          manifest_id: mnfOv.id,
          request_key: "cr_mnf_overlap_pku_1",
          pickup_date: businessDate(),
          window_start: "13:00",
          window_end: "15:00",
        }),
      /already covered by active pickup/i,
    );
    // Cancel the direct pickup, then test reactivation guard after manifest is voided!
    transitionPickupRequest(db, opA, {
      id: directPku.id,
      status: "cancelled",
      revision: directPku.pickup.revision,
      note: "Switching to manifest pickup",
    });
    const mnfPku = createPickupRequest(db, opA, {
      manifest_id: mnfOv.id,
      request_key: "cr_mnf_pku_valid_1",
      pickup_date: businessDate(),
      window_start: "13:00",
      window_end: "15:00",
      submit: false,
    });
    assert.equal(mnfPku.pickup.status, "draft");
    voidManifest(db, opA, {
      id: mnfOv.id,
      revision: mnfOv.manifest.revision,
      reason: "Manifest cancelled before handover",
    });
    assert.throws(
      () =>
        transitionPickupRequest(db, opA, {
          id: mnfPku.id,
          status: "requested",
          revision: mnfPku.pickup.revision,
        }),
      /Only pickups for finalized manifests/i,
    );

    // 5. Pickup milestone transitions MUST NOT regress an already-advanced shipment
    const oAdv = saveOrder(db, opA, makeOrder(shopA, whA1, { reference: "CR-ADV-1" }));
    const sAdv = quickBook(db, opA, oAdv);
    const pAdv = createPickupRequest(db, opA, {
      shipment_ids: [sAdv.id],
      request_key: "cr_adv_pku_1",
      pickup_date: businessDate(),
      window_start: "10:00",
      window_end: "12:00",
    });
    const tAdv = sAdv.created_at + 2000;
    replayTracking(
      db,
      admin,
      {
        id: sAdv.id,
        event_key: "adv-ofd",
        substatus: "out_for_delivery",
        occurred_at: new Date(tAdv).toISOString(),
      },
      tAdv + 5000,
    );
    const accAdv = transitionPickupRequest(db, opA, {
      id: pAdv.id,
      status: "simulated_accepted",
      revision: pAdv.pickup.revision,
    });
    assert.equal(getShipment(db, opA, sAdv.id).status, "out_for_delivery");
    assert.equal(getShipment(db, opA, sAdv.id).substatus, "out_for_delivery");
    transitionPickupRequest(db, opA, {
      id: pAdv.id,
      status: "collected",
      revision: accAdv.pickup.revision,
    });
    assert.equal(getShipment(db, opA, sAdv.id).status, "out_for_delivery");
    assert.equal(getShipment(db, opA, sAdv.id).substatus, "out_for_delivery");

    // 6. Empty trip pick list throws explicit error instead of falling through to warehouse-wide selection
    const emptyTrip = createTrip(db, opA, { name: "Empty Pick Trip", order_ids: [] });
    assert.throws(
      () => generatePickList(db, opA, { trip_id: emptyTrip.id, warehouse_id: whA1 }),
      /has no orders/i,
    );

    // 7. Staff bulk tracking disambiguates same AWB+carrier+account across Shop A and Shop B via customer_id
    const eA = enrollExternalTracking(db, opA, {
      customer_id: shopA,
      awb: "SHARED-CUST-AWB-9",
      carrier: "Blue Dart",
      account_ref: "SHARED-ACC",
    });
    const eB = enrollExternalTracking(db, opB, {
      customer_id: shopB,
      awb: "SHARED-CUST-AWB-9",
      carrier: "Blue Dart",
      account_ref: "SHARED-ACC",
    });
    const scanTs = new Date(Date.now() - 5000).toISOString();
    const ambRes = trackingImport(
      db,
      admin,
      {
        rows: [
          {
            awb: "SHARED-CUST-AWB-9",
            carrier: "Blue Dart",
            account_ref: "SHARED-ACC",
            event_key: "cust-disambig-1",
            status: "picked_up",
            occurred_at: scanTs,
          },
          {
            awb: "SHARED-CUST-AWB-9",
            carrier: "Blue Dart",
            account_ref: "SHARED-ACC",
            customer_id: shopB,
            event_key: "cust-disambig-2",
            status: "picked_up",
            occurred_at: scanTs,
          },
        ],
      },
      true,
    );
    assert.equal(ambRes.results[0].status, "error");
    assert.match(ambRes.results[0].message, /customer_id/i);
    assert.equal(ambRes.results[1].status, "saved");
    assert.equal(externalShipmentDetail(db, opA, eA.id).shipment.status, "info_received");
    assert.equal(externalShipmentDetail(db, opB, eB.id).shipment.status, "in_transit");
  } finally {
    db.close();
  }
});

test("COD collections are forward-only, including returns to another warehouse", async () => {
  const { db, admin, shopA, whA1, whA2 } = await setupEnv();
  try {
    const id = saveOrder(
      db,
      admin,
      makeOrder(shopA, whA1, { payment_mode: "cod", cod_amount: "812.25" }),
    );
    const shipment = quickBook(db, admin, id);
    replayTracking(db, admin, {
      id: shipment.id,
      status: "delivered",
      event_key: "cod-delivery",
      occurred_at: new Date(shipment.created_at + 1000).toISOString(),
    });
    const quote = quoteShipment(db, admin, {
      order_id: id,
      parent_id: shipment.id,
      return_warehouse_id: whA2,
      return_pickup: {
        ...shipment.snapshot.recipient,
        address: "Edited pickup street",
      },
    });
    const reverse = bookShipment(db, admin, {
      quote_id: quote.quotes[0].id,
      request_key: "reverse-cod-test",
    });
    const snap = getShipment(db, admin, reverse.id!).snapshot;
    assert.equal(snap.pickup.address, "Edited pickup street");
    assert.notEqual(shipment.snapshot.recipient.address, snap.pickup.address);
    assert.equal(snap.order.payment_mode, "prepaid");
    assert.equal(snap.order.cod_amount, undefined);
    assert.equal(snap.order.warehouse_id, whA2);
    const ret = getShipment(db, admin, reverse.id!);
    const reverseList = listShipments(db, admin, new URLSearchParams({q:ret.awb!,payment:"prepaid"}),"reverse");
    assert.equal(reverseList.rows[0].payment_mode,"prepaid");
    assert.equal(listShipments(db,admin,new URLSearchParams({q:ret.awb!,payment:"cod"}),"reverse").total,0);
    replayTracking(db, admin, {
      id: ret.id,
      event_key: "qa-arrival",
      status: "delivered",
      occurred_at: new Date(ret.created_at + 1000).toISOString(),
    });
    const review = {
      id: ret.id,
      revision: ret.revision + 1,
      decision: "rejected",
      note: "Packaging damaged",
    };
    assert.throws(
      () => reviewReturn(db, admin, { ...review, note: "" }),
      /note/i,
    );
    reviewReturn(db, admin, review);
    assert.equal(
      listShipments(
        db,
        admin,
        new URLSearchParams({ qa: "rejected", q: ret.awb! }),
        "reverse",
      ).total,
      1,
    );
    assert.throws(() => reviewReturn(db, admin, review), /awaiting review/i);
    assert.equal(
      getShipment(db, admin, shipment.id).snapshot.order.cod_amount,
      "812.25",
    );
  } finally {
    db.close();
  }
});

test("a collected parcel cannot be scheduled for pickup again", async () => {
  const {db,admin,shopA,whA1} = await setupEnv();
  try {
    const shipment = quickBook(db,admin,saveOrder(db,admin,makeOrder(shopA,whA1)));
    replayTracking(db,admin,{id:shipment.id,status:"picked_up",event_key:"pickup-test",occurred_at:new Date(shipment.created_at+1000).toISOString()});
    assert.throws(()=>createPickupRequest(db,admin,{shipment_ids:[shipment.id],request_key:"late-pickup-123",pickup_date:businessDate(),window_start:"12:00",window_end:"15:00"}),/before pickup/i);
  } finally { db.close(); }
});

test("pickup failure counts no delivery attempts and active pickup blocks cancellation", async () => {
  const {db,admin,shopA,whA1} = await setupEnv();
  try {
    const shipment = quickBook(db,admin,saveOrder(db,admin,makeOrder(shopA,whA1)));
    createPickupRequest(db,admin,{shipment_ids:[shipment.id],request_key:"guard-pickup-123",pickup_date:businessDate(),window_start:"12:00",window_end:"15:00"});
    assert.throws(()=>cancelShipment(db,admin,{id:shipment.id,revision:shipment.revision,note:"cancel"}),/active pickup/);
    replayTracking(db,admin,{id:shipment.id,status:"pickup_exception",event_key:"missed-test",occurred_at:new Date(shipment.created_at+1000).toISOString()});
    replayTracking(db, admin, {
      id: shipment.id, status: "exception", event_key: "missed-again",
      occurred_at: new Date(shipment.created_at+2000).toISOString(),
    });
    const list=listShipments(db,admin,new URLSearchParams({q:shipment.awb!}),"forward");
    assert.equal(list.rows[0].attempts,0);
    assert.equal(list.rows[0].substatus,"pickup_exception");
  } finally { db.close(); }
});

test("a partial pickup opens NPR only for parcels still awaiting collection", async () => {
  const { db, admin, shopA, whA1 } = await setupEnv();
  try {
    const [a, b] = ["A", "B"].map((reference) =>
      quickBook(
        db,
        admin,
        saveOrder(
          db,
          admin,
          makeOrder(shopA, whA1, { reference: "PARTIAL-" + reference }),
        ),
      ),
    );
    const request = createPickupRequest(db, admin, {
      shipment_ids: [a.id, b.id],
      request_key: "partial-pickup-123",
      pickup_date: businessDate(),
      window_start: "10:00",
      window_end: "17:00",
    });
    const accepted = transitionPickupRequest(db, admin, {
      id: request.id,
      revision: request.pickup.revision,
      status: "simulated_accepted",
    });
    replayTracking(db, admin, {
      id: a.id,
      event_key: "partial-first",
      status: "picked_up",
      occurred_at: new Date(Date.now() + 1000).toISOString(),
    });
    transitionPickupRequest(db, admin, {
      id: request.id,
      revision: accepted.pickup.revision,
      status: "missed",
      note: "One left",
    });
    assert.equal(getShipment(db, admin, a.id).status, "in_transit");
    assert.deepEqual(
      db
        .prepare("SELECT shipment_id FROM exception_cases WHERE kind='npr'")
        .all()
        .map((r) => r.shipment_id),
      [b.id],
    );
  } finally {
    db.close();
  }
});

test("OP4 two sessions editing the same delivery case keep only the first revision", async () => {
  const root = mkdtempSync(join(tmpdir(), "avon-op4-race-"));
  const path = join(root, "race.sqlite");
  const { db, shopA, whA1, opA, admin } = await setupEnv(path);
  const second = openDatabase(path);
  try {
    const shipment = quickBook(db, admin, saveOrder(db, admin, makeOrder(shopA, whA1)));
    for (const [index, status] of ["picked_up", "delivery_exception"].entries()) {
      replayTracking(db, admin, {
        id: shipment.id, status, event_key: "case-" + index,
        occurred_at: new Date(shipment.created_at + (index + 1) * 1000).toISOString(),
      });
    }
    const first = exceptionCases(db, opA)[0];
    const stale = exceptionCases(second, admin)[0];
    assert.equal(first.attempts, 1);
    const change = { action: "correction", field: "address", value: "10 Test Lane", note: "Unit missing" };
    assert.equal(exceptionAction(db, opA, { ...change, cases: [first] }).results[0].status, "saved");
    assert.equal(exceptionAction(second, admin, { ...change, value: "Other lane", cases: [stale] }).results[0].status, "error");
    const saved = exceptionCases(second, admin)[0];
    assert.equal(saved.revision, first.revision + 1);
    assert.match(saved.history[0].proposal!, /10 Test Lane/);
    assert.equal(exceptionAction(second, admin, { action: "accept", cases: [saved], note: "Verified" }).results[0].status, "saved");
    assert.equal(getShipment(db, opA, shipment.id).status, "exception");
  } finally {
    second.close();
    db.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("OP5 full local shift, restart and recovery on one synthetic database", async () => {
  const root = mkdtempSync(join(tmpdir(), "avon-shift-"));
  const path = join(root, "shift.sqlite");
  const { db, accounts, shopA, whA1, opA, opB } = await setupEnv(path);
  const input = join(root, "snapshot.sqlite"),
    restored = join(root, "restore.sqlite");
  try {
    const login = accounts.find((a) => a.role === "admin")!;
    const staffUser = await authenticate(db, login.email, login.password);
    assert.ok(staffUser);
    const session = createSession(db, staffUser.id);
    manageAccess(db, session, {
      action: "switch",
      from: null,
      customer_id: shopA,
      reason: "Shift",
    });
    const scoped = sessionUser(db, session)!;
    assert.equal(scoped.customer_id, shopA);
    const box = savePackage(db, scoped, {
      customer_id: shopA,
      name: "Shift box",
      code: "SHIFT",
      length_cm: "25",
      width_cm: "20",
      height_cm: "10",
      tare_kg: "0.1",
      max_kg: "5",
    });
    const row = {
      recipient_name: "Test name",
      phone: "9999999999",
      address: "1 Test Road",
      city: "Mumbai",
      state: "Maharashtra",
      pincode: "400001",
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
      invoice_date: businessDate(),
      payment_mode: "prepaid",
      carrier: "Blue Dart",
      reference: "SHIFT-IMPORT",
    };
    const batch = {
      mapping: Object.fromEntries(importFields.map((k) => [k, k])),
      customer_id: shopA,
      warehouse_id: whA1,
      rows: [row, { ...row, reference: "SHIFT-BAD", quantity: "-1" }],
    };
    const preview = importOrders(db, scoped, batch);
    assert.deepEqual(
      preview.map((r) => r.status),
      ["ready", "error"],
    );
    const imported = importOrders(
      db,
      scoped,
      { ...batch, preview_keys: preview.map((r) => r.preview_key) },
      true,
    );
    assert.equal(imported[0].status, "imported");
    const data = makeOrder(shopA, whA1, {
      reference: "SHIFT-A",
      packages: [
        {
          weight: "1",
          length: "25",
          width: "20",
          height: "10",
          package_id: box.id,
        },
      ],
    });
    const a = saveOrder(db, scoped, data),
      b = saveOrder(
        db,
        scoped,
        makeOrder(shopA, whA1, {
          reference: "SHIFT-B",
          payment_mode: "cod",
          cod_amount: "500",
        }),
      );
    const trip = createTrip(db, scoped, {
      customer_id: shopA,
      name: "Shift",
      code: "SHIFT-TRIP",
      order_ids: [a, b],
    });
    assert.equal(
      listOrders(db, scoped, new URLSearchParams({ trip: trip.id })).total,
      2,
    );
    const ids = new URLSearchParams({ ids: "SHIFT-A,SHIFT-B" });
    assert.equal(listOrders(db, scoped, ids).total, 2);
    assert.equal(listOrders(db, opB, ids).total, 0);
    const stale = quoteShipment(db, scoped, { order_id: a }).quotes.find(
      (q) => q.available,
    )!;
    saveOrder(db, scoped, { ...data, revision: 1, notes: "Corrected" }, a);
    assert.throws(
      () =>
        bookShipment(db, scoped, {
          quote_id: stale.id,
          request_key: "shift-stale",
        }),
      /changed/,
    );
    const quotes = composerQuoteBatch(db, scoped, {
      mode: "simulator",
      quote_mode: "rules",
      order_ids: [a, b],
    });
    const jobs = quotes.rows.map((r, i) => ({
      order_id: r.order_id,
      quote_id: r.selected_quote_id,
      request_key: r.request_key,
      scenario: i ? "success" : "timeout_after_booking",
    }));
    const booked = composerBookBatch(db, scoped, {
      mode: "simulator",
      rows: jobs,
    });
    assert.equal(booked.summary.unknown, 1);
    const first = composerReconcileRow(db, scoped, {
      ...jobs[0],
      mode: "simulator",
    }).id!;
    const second = booked.results[1].shipment_id!;
    assert.equal(
      composerReconcileRow(db, scoped, { ...jobs[0], mode: "simulator" }).id,
      first,
    );
    const shipments = [first, second];
    assert.equal(
      generatePickList(db, scoped, { shipment_ids: shipments }).total_units,
      4,
    );
    recordDocumentEvent(db, scoped, {
      shipment_ids: shipments,
      doc_type: "batch_label",
    });
    const manifest = createManifest(db, scoped, {
      shipment_ids: shipments,
      finalize: true,
    });
    const req = {
      manifest_id: manifest.id,
      request_key: "shift-request-0001",
      pickup_date: businessDate(),
      window_start: "10:00",
      window_end: "16:00",
    };
    const pickup = createPickupRequest(db, scoped, req);
    assert.equal(createPickupRequest(db, scoped, req).id, pickup.id);
    assert.equal(getManifest(db, scoped, manifest.id).shipment_count, 2);
    amendEwaybill(db, scoped, {
      shipment_id: first,
      shipment_revision: getShipment(db, scoped, first).revision,
      invoice_number: "INV-P3-1",
      ewaybill_no: "EWB-SHIFT",
      ewaybill_date: businessDate(),
      reason: "Shift correction",
    });
    assert.equal(
      recordDocumentEvent(db, scoped, { shipment_id: first, doc_type: "label" })
        .records[0].action,
      "reprint_requested",
    );
    const ext = enrollExternalTracking(db, scoped, {
      carrier: "Blue Dart",
      awb: "SHIFT-EXTERNAL",
    });
    manageAccess(db, session, {
      action: "switch",
      from: shopA,
      customer_id: null,
      reason: "Review",
    });
    const admin = sessionUser(db, session)!;
    const t = Date.now() + 1000;
    const event = (status: string, i: number) => ({
      id: first,
      status,
      event_key: "shift-" + i,
      occurred_at: new Date(t + i * 1000).toISOString(),
    });
    replayExternalTracking(db, admin, {
      ...event("pickup_exception", 1),
      id: ext.id,
    });
    const link = changeUpdates(db, opA, {
      id: first,
      action: "issue",
      revision: 0,
      hours: 24,
    });
    changeUpdates(db, opA, {
      id: first,
      action: "preferences",
      revision: 1,
      events: ["delivered"],
      template: "{waybill} {status}",
    });
    const ack = transitionPickupRequest(db, opA, {
      id: pickup.id,
      revision: pickup.pickup.revision,
      status: "simulated_accepted",
    });
    transitionPickupRequest(db, opA, {
      id: pickup.id,
      revision: ack.pickup.revision,
      status: "collected",
    });
    replayTracking(db, admin, event("delivery_exception", 2));
    const cases = exceptionCases(db, opA);
    assert.equal(cases.length, 2);
    const failure = cases.find((c) => c.kind === "ndr")!;
    const act = (action: string, revision: number) =>
      exceptionAction(db, admin, {
        cases: [{ id: failure.id, revision }],
        action,
        field: "phone",
        value: "9000000001",
        note: "Shift verification",
      }).results[0].status;
    for (const [i, action] of [
      "correction",
      "accept",
      "reattempt",
      "accept",
    ].entries())
      assert.equal(act(action, i + 1), "saved");
    replayTracking(db, admin, event("delivered", 4));
    replayTracking(db, admin, event("in_transit", 3));
    assert.equal(publicTimeline(db, link.token!)[0].step, "delivered");
    assert.equal(shipmentUpdates(db, opA, first).history.length, 1);
    const quote = quoteShipment(db, opA, {
      order_id: a,
      parent_id: first,
    }).quotes.find((q) => q.available)!;
    const reverse = bookShipment(db, opA, {
      quote_id: quote.id,
      request_key: "shift-return-001",
    }).id!;
    replayTracking(db, admin, { ...event("delivered", 6), id: reverse });
    reviewReturn(db, admin, {
      id: reverse,
      revision: getShipment(db, opA, reverse).revision,
      decision: "accepted",
      note: "Received intact",
    });
    const image = await sharp({
      create: { width: 5, height: 5, channels: 3, background: "#ffffff" },
    })
      .png()
      .toBuffer();
    const proof = await uploadProof(db, opA, {
      id: reverse,
      filename: "proof.png",
      content: image.toString("base64"),
    });
    reviewProof(db, admin, {
      id: proof.id,
      revision: 1,
      decision: "verified",
      note: "Checked",
    });
    assert.throws(() => getProof(db, opB, proof.id), /not found/i);
    const dash = overview(db,7,"",new Date(),shopA);
    const window = {from:dash.start,to:dash.end};
    const cohort = analytics(db, opA, {...window,mode:"all",direction:"forward"});
    assert.equal(cohort.total,dash.shipments);
    assert.equal(cohort.delivered,dash.delivered);
    assert.equal(cohort.carriers.reduce((sum,c)=>sum+c.total,0),2);
    assert.equal(listOrders(db,opA,new URLSearchParams(window)).total,dash.orders);
    assert.equal(listExceptionCases(db,opA,new URLSearchParams({...window,queue:"npr"})).total,dash.nprCases);
    assert.equal(listExceptionCases(db,opA,new URLSearchParams({...window,queue:"ndr"})).total,dash.ndrCases);
    const grouped = performance(cohort.rows);
    assert.deepEqual(grouped.payments,[["cod",1],["prepaid",1]]);
    assert.deepEqual(grouped.regions,[["IN / maharashtra",2]]);
    assert.deepEqual(grouped.weights,[["0.5–2 kg",2]]);
    const filter = { ids: "SHIFT-A,SHIFT-B", zone: "IST", basis: "delivered" };
    assert.equal(analytics(db, opA, filter).total, 2);
    const report = saveReport(db, opA, {
      filters: filter,
      name: "Shift close",
      format: "xlsx",
      interval_hours: 1,
    });
    const due = Number(
      db
        .prepare("SELECT next_run FROM report_definitions WHERE id=?")
        .get(report.id)?.next_run,
    );
    const totals = (d: DatabaseSync) => ({
      orders: d
        .prepare(
          "SELECT id,amount_paise,details FROM orders WHERE customer_id=? ORDER BY id",
        )
        .all(shopA),
      bookings: d
        .prepare(
          "SELECT id,order_id,price_paise,status FROM shipments WHERE mode='simulator' ORDER BY id",
        )
        .all(),
      events: d
        .prepare("SELECT id,event_key,applied FROM tracking_events ORDER BY id")
        .all(),
      queue: d.prepare("SELECT event_id,state FROM shipment_outbox").all(),
      permissions: d
        .prepare("SELECT id,role,customer_id FROM users ORDER BY id")
        .all(),
    });
    const baseline = totals(db);
    assert.equal(baseline.bookings.length, 3);
    await copyDatabase(path, input);
    changeUpdates(db, opA, { id: first, action: "revoke", revision: 2 });
    assert.equal(publicTimeline(db, link.token!).length, 0);
    db.close();
    const restart = openDatabase(path);
    try {
      assert.equal(runScheduledReports(restart, due + 1).length, 1);
      assert.equal(runScheduledReports(restart, due + 1).length, 0);
      const run = reportRuns(restart, opA)[0];
      assert.equal(run.status, "ready");
      assert.equal(
        savedWorkbook(restart, opA, String(run.id))[0].rows[1][1],
        2,
      );
      assert.equal(simulateUpdates(restart), 1);
      assert.equal(simulateUpdates(restart), 0);
    } finally {
      restart.close();
    }
    await copyDatabase(input, restored, true);
    const recovery = openDatabase(restored);
    try {
      assert.deepEqual(totals(recovery), baseline);
      assert.equal(publicTimeline(recovery, link.token!).length, 0);
      assert.equal(runScheduledReports(recovery, due + 1).length, 0);
      assert.equal(getProof(recovery, opA, proof.id).status, "verified");
      assert.equal(exceptionCases(recovery, opB).length, 0);
    } finally {
      recovery.close();
    }
  } finally {
    if (db.isOpen) db.close();
    rmSync(root, { recursive: true, force: true });
  }
});
