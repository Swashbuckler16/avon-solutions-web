import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import { readSheet } from "read-excel-file/node";
import { excel } from "../lib/excel.ts";
import { openDatabase } from "../lib/db.ts";
import { seed } from "../lib/seed.ts";
import {
  authenticate,
  createSession,
  sessionUser,
  type User,
} from "../lib/auth-core.ts";
import { accessContext, manageAccess, redeemAccess } from "../lib/access.ts";
import {
  changeOrder,
  customers,
  getOrder,
  listOrders,
  saveCustomer,
  saveOrder,
  saveWarehouse,
  warehouses,
  type OrderData,
} from "../lib/orders.ts";
import { overview } from "../lib/overview.ts";
import {
  generateWaybill,
  getProof,
  getShipment,
  listShipments,
  replayTracking,
  reviewProof,
  uploadProof,
} from "../lib/shipping.ts";
import {
  exceptionAction,
  exceptionCases,
  openException,
  saveChannel,
  saveFeedback,
  saveFreight,
} from "../lib/operations.ts";
import {
  reportCsv,
  reportDefinitions,
  reportDownload,
  reportRuns,
  reportWorkbook,
  runReport,
  runScheduledReports,
  savedWorkbook,
  saveReport,
} from "../lib/reports.ts";
import { saveCarrierIntegration } from "../lib/carriers.ts";
import { saveWorkspace } from "../lib/workspace.ts";

const PASS = "synthetic-p2-passphrase";

async function buildMatrixFixture() {
  process.env.AVON_CREDENTIAL_KEY = "p2-matrix-disposable-vault-key-32chars";
  const db = openDatabase(":memory:");
  await seed(db);

  const adminToken = createSession(db, "admin");
  const operatorToken = createSession(db, "operator");
  const viewerToken = createSession(db, "viewer");
  const switchedAdminToken = createSession(db, "admin");

  const admin = sessionUser(db, adminToken)!;
  const operator = sessionUser(db, operatorToken)!;
  const viewer = sessionUser(db, viewerToken)!;

  const shopA = saveCustomer(db, admin, {
    name: "Synthetic Shop A",
    email: "shop-a@matrix.test",
    phone: "9810000001",
    address: "11 Alpha Road",
    city: "Mumbai",
    state: "Maharashtra",
    pincode: "400001",
    active: 1,
  });
  const whA = saveWarehouse(db, admin, {
    customer_id: shopA,
    name: "Alpha Mumbai Hub",
    code: "ALP-01",
    phone: "9810000001",
    address: "11 Alpha Road",
    city: "Mumbai",
    state: "Maharashtra",
    pincode: "400001",
    active: 1,
  });

  const shopB = saveCustomer(db, admin, {
    name: "Synthetic Shop B",
    email: "shop-b@matrix.test",
    phone: "9820000002",
    address: "22 Beta Street",
    city: "Delhi",
    state: "Delhi",
    pincode: "110001",
    active: 1,
  });
  const whB = saveWarehouse(db, admin, {
    customer_id: shopB,
    name: "Beta Delhi Hub",
    code: "BET-01",
    phone: "9820000002",
    address: "22 Beta Street",
    city: "Delhi",
    state: "Delhi",
    pincode: "110001",
    active: 1,
  });

  // Provision Shop A Operator, Shop A Viewer, and Shop B Operator via P2 invite/redeem
  async function provisionCustomerUser(
    customer_id: string,
    role: "operator" | "viewer",
    name: string,
    email: string,
  ) {
    const invited = manageAccess(db, adminToken, {
      action: "invite",
      customer_id,
      role,
      name,
      email,
      reason: `Provision ${name}`,
    });
    assert.ok("code" in invited);
    await redeemAccess(db, { code: invited.code, password: PASS });
    const authed = await authenticate(db, email, PASS);
    assert.ok(authed);
    const token = createSession(db, authed.id);
    return { token, user: sessionUser(db, token)! };
  }

  const shopAOp = await provisionCustomerUser(
    shopA,
    "operator",
    "Shop A Operator",
    "op@shop-a.test",
  );
  const shopAViewer = await provisionCustomerUser(
    shopA,
    "viewer",
    "Shop A Viewer",
    "view@shop-a.test",
  );
  const shopBOp = await provisionCustomerUser(
    shopB,
    "operator",
    "Shop B Operator",
    "op@shop-b.test",
  );

  // Switch switchedAdminToken into Shop A (leaves adminToken in workspace!)
  manageAccess(db, switchedAdminToken, {
    action: "switch",
    from: null,
    customer_id: shopA,
    reason: "Assist Shop A during matrix check",
  });
  const switchedAdmin = sessionUser(db, switchedAdminToken)!;

  function makeOrderData(
    customer_id: string,
    warehouse_id: string,
    reference: string,
    price: string,
  ): OrderData {
    return {
      reference,
      customer_id,
      warehouse_id,
      payment_mode: "prepaid",
      recipient: {
        name: "Test Receiver",
        phone: "9899999999",
        address: "99 Delivery Avenue",
        city: "Pune",
        state: "Maharashtra",
        pincode: "411001",
      },
      items: [
        { name: "Test Parcel", sku: "SKU-1", hsn: "6109", quantity: 1, price },
      ],
      packages: [{ weight: "0.5", length: "15", width: "10", height: "8" }],
      invoice_number: `INV-${reference}`,
      invoice_date: "2026-12-19",
      carrier: "Blue Dart",
      notes: "Synthetic P2 matrix order",
    };
  }

  const orderAId = saveOrder(
    db,
    shopAOp.user,
    makeOrderData(shopA, whA, "SHOPA-1001", "1000.00"),
  );
  const orderBId = saveOrder(
    db,
    shopBOp.user,
    makeOrderData(shopB, whB, "SHOPB-2001", "2500.00"),
  );

  const shipA = generateWaybill(db, shopAOp.user, { order_id: orderAId });
  const shipB = generateWaybill(db, shopBOp.user, { order_id: orderBId });

  return {
    db,
    adminToken,
    operatorToken,
    viewerToken,
    switchedAdminToken,
    admin,
    operator,
    viewer,
    switchedAdmin,
    shopA,
    whA,
    shopB,
    whB,
    shopAOp,
    shopAViewer,
    shopBOp,
    orderAId,
    orderBId,
    shipA,
    shipB,
    makeOrderData,
  };
}

test("P2 matrix: dashboard totals, search, orders, customers, warehouses, shipments, waybills and POD isolation", async () => {
  const fx = await buildMatrixFixture();
  try {
    const {
      db,
      admin,
      operator,
      viewer,
      switchedAdmin,
      shopA,
      whA,
      shopB,
      whB,
      shopAOp,
      shopAViewer,
      shopBOp,
      orderAId,
      orderBId,
      shipA,
      shipB,
      makeOrderData,
    } = fx;

    // 1. Dashboard & search: workspace roles see both shops; Shop A & switched staff see ONLY Shop A; Shop B sees ONLY Shop B
    assert.equal(overview(db, 30, "SHOPB-2001", new Date(), null).matches, 1);
    assert.equal(overview(db, 30, "SHOPB-2001", new Date(), shopA).matches, 0);
    assert.equal(overview(db, 30, "SHOPA-1001", new Date(), shopA).matches, 1);
    assert.equal(overview(db, 30, "SHOPA-1001", new Date(), shopB).matches, 0);

    // 2. Order reads & search across all 6 actors
    assert.equal(listOrders(db, admin, new URLSearchParams({ q: "SHOPB-2001" })).total, 1);
    assert.equal(listOrders(db, operator, new URLSearchParams({ q: "SHOPB-2001" })).total, 1);
    assert.equal(listOrders(db, viewer, new URLSearchParams({ q: "SHOPB-2001" })).total, 1);
    assert.equal(listOrders(db, switchedAdmin, new URLSearchParams({ q: "SHOPB-2001" })).total, 0);
    assert.equal(listOrders(db, shopAOp.user, new URLSearchParams({ q: "SHOPB-2001" })).total, 0);
    assert.equal(listOrders(db, shopAViewer.user, new URLSearchParams({ q: "SHOPB-2001" })).total, 0);
    assert.equal(listOrders(db, shopBOp.user, new URLSearchParams({ q: "SHOPA-1001" })).total, 0);

    // Direct detail isolation
    assert.ok(getOrder(db, switchedAdmin, orderAId));
    assert.throws(() => getOrder(db, switchedAdmin, orderBId), /not found/i);
    assert.throws(() => getOrder(db, shopAOp.user, orderBId), /not found/i);
    assert.throws(() => getOrder(db, shopAViewer.user, orderBId), /not found/i);

    // 3. Order writes: viewers denied, switched staff & Shop A operator write own only, denied on Shop B
    assert.throws(
      () => saveOrder(db, viewer, makeOrderData(shopA, whA, "VIEWER-DENY", "100")),
      /read-only/i,
    );
    assert.throws(
      () => saveOrder(db, shopAViewer.user, makeOrderData(shopA, whA, "CVIEW-DENY", "100")),
      /read-only/i,
    );
    assert.throws(
      () => saveOrder(db, switchedAdmin, makeOrderData(shopB, whB, "SW-DENY-B", "100")),
      /customer|active/i,
    );
    const swOrderId = saveOrder(
      db,
      switchedAdmin,
      makeOrderData(shopA, whA, "SW-OWN-A", "300.00"),
    );
    assert.ok(swOrderId);
    changeOrder(db, switchedAdmin, swOrderId, "hold", 1, "Switched staff hold");
    assert.throws(
      () => changeOrder(db, shopAOp.user, orderBId, "hold", 1, "Cross shop"),
      /not found/i,
    );

    // 4. Customer directory & warehouses
    assert.equal(customers(db, switchedAdmin).length, 1);
    assert.equal(customers(db, switchedAdmin)[0].id, shopA);
    assert.equal(warehouses(db, switchedAdmin).every((w) => w.customer_id === shopA), true);
    assert.throws(
      () =>
        saveCustomer(db, switchedAdmin, {
          name: "Denied New Shop",
          email: "denied@x.test",
          phone: "9899999999",
          address: "1 Rd",
          city: "Pune",
          state: "MH",
          pincode: "411001",
        }),
      /workspace|staff|admin|customer/i,
    );
    assert.throws(
      () =>
        saveWarehouse(db, shopAViewer.user, {
          customer_id: shopA,
          name: "Viewer WH",
          code: "VWH-1",
          phone: "9899999999",
          address: "1 Rd",
          city: "Pune",
          state: "MH",
          pincode: "411001",
        }),
      /read-only/i,
    );
    const swWh = saveWarehouse(db, switchedAdmin, {
      customer_id: shopA,
      name: "Switched Added Hub",
      code: "SW-HUB-1",
      phone: "9810000001",
      address: "12 Alpha Annex",
      city: "Mumbai",
      state: "Maharashtra",
      pincode: "400002",
    });
    assert.ok(swWh);

    // 5. Shipments, waybills, tracking replay, POD upload & review
    assert.ok(getShipment(db, switchedAdmin, shipA.id));
    assert.throws(() => getShipment(db, switchedAdmin, shipB.id), /not found/i);
    assert.equal(listShipments(db, switchedAdmin, new URLSearchParams()).rows.every((r) => r.id !== shipB.id), true);

    // Tracking replay: workspace admin/operator allowed; viewer, switched staff, customer op denied
    const nowIso = new Date().toISOString();
    assert.throws(
      () =>
        replayTracking(db, switchedAdmin, {
          id: shipA.id,
          event_key: "ev-sw",
          status: "in_transit",
          location: "Mumbai",
          note: "Denied",
          occurred_at: nowIso,
        }),
      /staff/i,
    );
    replayTracking(db, operator, {
      id: shipA.id,
      event_key: "ev-a-1",
      status: "in_transit",
      location: "Mumbai Hub",
      note: "In transit",
      occurred_at: new Date(Date.now() + 1_000).toISOString(),
    });
    replayTracking(db, operator, {
      id: shipA.id,
      event_key: "ev-a-2",
      status: "delivered",
      location: "Pune",
      note: "Delivered",
      occurred_at: new Date(Date.now() + 2_000).toISOString(),
    });

    // POD upload: Shop A op & switched staff allowed on own delivered shipment; Shop A viewer & Shop B denied
    const png = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 20, g: 120, b: 110 } },
    })
      .png()
      .toBuffer();
    const contentB64 = png.toString("base64");
    await assert.rejects(
      () =>
        uploadProof(db, shopAViewer.user, {
          id: shipA.id,
          filename: "pod.png",
          content: contentB64,
        }),
      /read-only/i,
    );
    const proof = await uploadProof(db, switchedAdmin, {
      id: shipA.id,
      filename: "pod.png",
      content: contentB64,
    });
    assert.ok(getProof(db, shopAViewer.user, proof.id));
    assert.throws(() => getProof(db, shopBOp.user, proof.id), /not found/i);

    // POD review: staff only; switched staff denied
    assert.throws(
      () => reviewProof(db, switchedAdmin, { id: proof.id, decision: "verified", revision: 1, note: "Denied" }),
      /staff/i,
    );
    reviewProof(db, operator, {
      id: proof.id,
      decision: "verified",
      revision: 1,
      note: "Verified by staff",
    });
  } finally {
    fx.db.close();
  }
});

test("P2 matrix: exceptions, freight, feedback, CSV/XLSX reports, scheduled jobs, carriers, channels, branding & admin actions", async () => {
  const fx = await buildMatrixFixture();
  try {
    const {
      db,
      adminToken,
      switchedAdminToken,
      admin,
      operator,
      viewer,
      switchedAdmin,
      shopA,
      shopB,
      shopAOp,
      shopAViewer,
      shopBOp,
      shipA,
      shipB,
    } = fx;

    // 1. Exceptions: staff open & close; customer/switched staff request action only; cross-shop denied
    replayTracking(db, operator, {
      id: shipA.id,
      event_key: "ev-ndr-transit",
      status: "in_transit",
      location: "Pune Hub",
      note: "Arrived at destination hub",
      occurred_at: new Date(Date.now() + 1_000).toISOString(),
    });
    const excA = openException(db, operator, {
      shipment_id: shipA.id,
      kind: "ndr",
      reason: "Buyer unavailable",
    });
    assert.equal(exceptionCases(db, shopBOp.user).length, 0);
    assert.equal(exceptionCases(db, switchedAdmin).length, 1);
    assert.throws(
      () =>
        exceptionAction(db, switchedAdmin, {
          cases: [{ id: excA.id, revision: 1 }],
          action: "resolve",
          note: "Switched cannot close",
        }),
      /staff/i,
    );
    const reqRes = exceptionAction(db, switchedAdmin, {
      cases: [{ id: excA.id, revision: 1 }],
      action: "reattempt",
      follow_up_date: "2026-12-21",
      note: "Customer requested reattempt",
    });
    assert.equal(reqRes.results[0].status, "saved");

    // 2. Freight (staff only) vs Feedback (customer/switched write own; viewer read-only)
    assert.throws(
      () =>
        saveFreight(db, switchedAdmin, {
          shipment_id: shipA.id,
          quoted: "120.00",
          invoiced: "150.00",
          invoice_ref: "FR-DENY",
          revision: 0,
        }),
      /staff/i,
    );
    saveFreight(db, operator, {
      shipment_id: shipA.id,
      quoted: "120.00",
      invoiced: "150.00",
      invoice_ref: "FR-001",
      revision: 0,
    });
    // Mark shipA delivered so feedback is eligible
    replayTracking(db, operator, {
      id: shipA.id,
      event_key: "ev-fb-del",
      status: "delivered",
      location: "Pune",
      note: "Delivered",
      occurred_at: new Date(Date.now() + 2_000).toISOString(),
    });
    assert.throws(
      () =>
        saveFeedback(db, shopAViewer.user, {
          shipment_id: shipA.id,
          score: 9,
          note: "Denied",
          revision: 0,
        }),
      /read-only/i,
    );
    saveFeedback(db, switchedAdmin, {
      shipment_id: shipA.id,
      score: 10,
      note: "Smooth delivery",
      revision: 0,
    });

    // 3. Live CSV & XLSX report exports: switched staff & Shop A NEVER see Shop B rows
    const csvA = reportCsv(db, switchedAdmin, { mode: "all" });
    assert.match(csvA, /SHOPA-1001/);
    assert.doesNotMatch(csvA, /SHOPB-2001/);

    const xlsxA = await excel(reportWorkbook(db, switchedAdmin, { mode: "all" }));
    const summarySheet = await readSheet(xlsxA, "Shipments");
    const serialized = JSON.stringify(summarySheet);
    assert.match(serialized, /SHOPA-1001/);
    assert.doesNotMatch(serialized, /SHOPB-2001/);

    // 4. Saved reports & scheduled jobs: owner + scope isolation + role-change pause
    const defA = saveReport(db, switchedAdmin, {
      name: "Shop A Scheduled",
      filters: { mode: "all" },
      format: "xlsx",
      interval_hours: 1,
    });
    const runA = runReport(db, switchedAdmin, defA.id);
    assert.ok(reportDownload(db, switchedAdmin, runA.id));
    assert.ok(savedWorkbook(db, switchedAdmin, runA.id));
    // Workspace admin session (different scope: null) & Shop B CANNOT see/download Shop A's scoped report
    assert.equal(reportDefinitions(db, admin).some((d) => d.id === defA.id), false);
    assert.equal(reportRuns(db, shopBOp.user).length, 0);
    assert.throws(() => reportDownload(db, shopBOp.user, runA.id), /not found/i);
    assert.throws(() => savedWorkbook(db, admin, runA.id), /not found/i);
    // Customer viewer cannot create saved reports
    assert.throws(
      () => saveReport(db, shopAViewer.user, { name: "Viewer Denied", filters: {}, interval_hours: 0 }),
      /read-only/i,
    );

    // Role change pauses scheduled report for Shop A Operator
    const opDef = saveReport(db, shopAOp.user, {
      name: "Op Schedule",
      filters: { mode: "all" },
      format: "csv",
      interval_hours: 1,
    });
    assert.ok(opDef.id);
    manageAccess(db, adminToken, {
      action: "role",
      id: shopAOp.user.id,
      revision: 2,
      role: "viewer",
      reason: "Role review pauses scheduled jobs",
    });
    assert.equal(sessionUser(db, shopAOp.token), null);
    const pausedRow = db
      .prepare("SELECT interval_hours, next_run FROM report_definitions WHERE id=?")
      .get(opDef.id) as { interval_hours: number; next_run: number };
    assert.equal(pausedRow.interval_hours, 0);
    assert.equal(pausedRow.next_run, 0);
    // Due scheduled run executes ONLY switchedAdmin's active Shop A report, not paused opDef
    const dueRuns = runScheduledReports(db, Date.now() + 3_700_000);
    assert.equal(dueRuns.length, 1);
    const savedDueRun = db
      .prepare("SELECT definition_id FROM report_runs WHERE id=?")
      .get(dueRuns[0].id) as { definition_id: string } | undefined;
    assert.equal(savedDueRun?.definition_id, defA.id);
    assert.equal(
      reportRuns(db, switchedAdmin).some((r) => r.id === dueRuns[0].id),
      true,
    );
    const runsForOpDef = db
      .prepare("SELECT id FROM report_runs WHERE definition_id=?")
      .all(opDef.id);
    assert.equal(runsForOpDef.length, 0);

    // 5. Carrier & channel configuration writes: workspace admin ONLY (operator, viewer, switched admin denied!)
    for (const denied of [operator, viewer, switchedAdmin, shopAViewer.user, shopBOp.user] as User[]) {
      assert.throws(
        () =>
          saveCarrierIntegration(db, denied, {
            carrier_slug: "bluedart",
            alias_name: "DENIED-BD",
            environment: "sandbox",
            services: ["DomesticPriority"],
            terms_accepted: true,
            active: true,
          }),
        /administrator/i,
      );
      assert.throws(
        () =>
          saveChannel(db, denied, {
            name: "Denied Channel",
            customer_id: shopA,
            active: 1,
            callbacks: 1,
          }),
        /administrator|admin|workspace|staff|read-only/i,
      );
    }

    // 6. Workspace branding (admin only) vs personal preferences (every user including viewer & switched staff)
    assert.throws(
      () =>
        saveWorkspace(db, switchedAdmin, {
          kind: "brand",
          name: "Hijack Brand",
          initials: "HB",
          accent: "teal",
          revision: 1,
        }),
      /administrator/i,
    );
    saveWorkspace(db, shopAViewer.user, {
      kind: "preferences",
      theme: "dark",
      density: "compact",
      revision: 0,
    });
    saveWorkspace(db, admin, {
      kind: "brand",
      name: "Avon Verified",
      initials: "AV",
      accent: "teal",
      revision: 1,
    });

    // 7. Admin self-management denied; switched admin denied admin actions & history; returning restores admin
    assert.throws(
      () =>
        manageAccess(db, adminToken, {
          action: "disable",
          id: admin.id,
          revision: 1,
          reason: "Self disable denied",
        }),
      /Another administrator/,
    );
    assert.equal(accessContext(db, switchedAdminToken).history.length, 0);
    assert.ok(accessContext(db, adminToken).history.length > 0);
    manageAccess(db, switchedAdminToken, {
      action: "switch",
      from: shopA,
      customer_id: null,
      reason: "Return to workspace after check",
    });
    const backAdmin = sessionUser(db, switchedAdminToken)!;
    assert.equal(backAdmin.role, "admin");
    assert.equal(backAdmin.customer_id, null);
    assert.equal(backAdmin.switched, false);

    // Confirm zero cross-shop leakage for shipB
    assert.ok(getShipment(db, backAdmin, shipB.id));
    assert.ok(getShipment(db, shopBOp.user, shipB.id));
  } finally {
    fx.db.close();
  }
});
