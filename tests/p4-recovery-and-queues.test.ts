import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createSession, type User } from "../lib/auth-core.ts";
import { copyDatabase } from "../lib/backup.ts";
import {
  checkCarrierReadiness,
  saveCarrierIntegration,
  toggleCarrierIntegration,
} from "../lib/carriers.ts";
import { openDatabase } from "../lib/db.ts";
import { listExceptionCases, openException } from "../lib/operations.ts";
import {
  InputError,
  saveCustomer,
  saveOrder,
  saveWarehouse,
} from "../lib/orders.ts";
import {
  reportDownload,
  reportRuns,
  runScheduledReports,
  saveReport,
  savedWorkbook,
} from "../lib/reports.ts";
import {
  bookShipment,
  quoteShipment,
  reconcileBooking,
  replayTracking,
} from "../lib/shipping.ts";

const staffAdmin: User = {
  id: "p4-admin",
  name: "P4 Admin",
  email: "p4-admin@example.test",
  role: "admin",
};

const sampleContact = {
  name: "Synthetic Recipient",
  phone: "9999999999",
  address: "10 Synthetic Lane",
  city: "Chennai",
  state: "Tamil Nadu",
  pincode: "600001",
};

function seedUser(
  db: ReturnType<typeof openDatabase>,
  user: User,
  customerId: string | null = null,
) {
  db.prepare(
    "INSERT INTO users(id,name,email,role,password_hash,created_at,customer_id) VALUES (?,?,?,?,'unused',?,?)",
  ).run(user.id, user.name, user.email, user.role, Date.now(), customerId);
}

function makeOrderPayload(
  customerId: string,
  warehouseId: string,
  reference: string,
  price = "250.00",
) {
  return {
    reference,
    customer_id: customerId,
    warehouse_id: warehouseId,
    recipient: { ...sampleContact },
    payment_mode: "prepaid",
    invoice_number: "INV-" + reference,
    invoice_date: "2026-11-22",
    carrier: "Blue Dart",
    items: [
      {
        name: "Synthetic Item",
        sku: "SKU-P4",
        hsn: "6109",
        quantity: 1,
        price,
      },
    ],
    packages: [{ weight: "1", length: "15", width: "10", height: "8" }],
    notes: "Synthetic P4 test order",
  };
}

test("P4 bounded exception queue paginates at 25, persists filters, and enforces customer isolation", () => {
  const db = openDatabase(":memory:");
  try {
    seedUser(db, staffAdmin);
    const shopA = saveCustomer(db, staffAdmin, {
      ...sampleContact,
      name: "Shop Alpha",
      email: "alpha@example.test",
    });
    const shopB = saveCustomer(db, staffAdmin, {
      ...sampleContact,
      name: "Shop Beta",
      email: "beta@example.test",
    });
    const whA = saveWarehouse(db, staffAdmin, {
      ...sampleContact,
      code: "WH-A",
      customer_id: shopA,
    });
    const whB = saveWarehouse(db, staffAdmin, {
      ...sampleContact,
      code: "WH-B",
      customer_id: shopB,
    });

    for (let i = 1; i <= 27; i++) {
      const orderId = saveOrder(
        db,
        staffAdmin,
        makeOrderPayload(shopA, whA, `ALPHA-EX-${String(i).padStart(2, "0")}`),
      );
      const quote = quoteShipment(db, staffAdmin, { order_id: orderId }).quotes[0];
      const booked = bookShipment(db, staffAdmin, {
        quote_id: quote.id,
        request_key: `req-alpha-${String(i).padStart(2, "0")}`,
      });
      assert.equal(booked.state, "booked");
      if (i % 2 === 0) {
        replayTracking(db, staffAdmin, {
          id: booked.id,
          event_key: `transit-${i}`,
          status: "in_transit",
          occurred_at: new Date(Date.now() + 60_000).toISOString(),
          location: "Chennai",
          note: "Departed hub",
        });
      }
      openException(db, staffAdmin, {
        shipment_id: booked.id,
        kind: i % 2 === 0 ? "ndr" : "npr",
        reason: i % 2 === 0 ? `Delivery failed #${i}` : `Pickup delayed #${i}`,
      });
    }

    const orderB = saveOrder(
      db,
      staffAdmin,
      makeOrderPayload(shopB, whB, "BETA-EX-01"),
    );
    const quoteB = quoteShipment(db, staffAdmin, { order_id: orderB }).quotes[0];
    const bookedB = bookShipment(db, staffAdmin, {
      quote_id: quoteB.id,
      request_key: "req-beta-01",
    });
    openException(db, staffAdmin, {
      shipment_id: bookedB.id,
      kind: "npr",
      reason: "Shop Beta pickup delay",
    });

    const page1 = listExceptionCases(db, staffAdmin, new URLSearchParams());
    assert.equal(page1.total, 28);
    assert.equal(page1.pages, 2);
    assert.equal(page1.limit, 25);
    assert.equal(page1.rows.length, 25);

    const page2 = listExceptionCases(
      db,
      staffAdmin,
      new URLSearchParams({ page: "2" }),
    );
    assert.equal(page2.page, 2);
    assert.equal(page2.rows.length, 3);

    const ndrOnly = listExceptionCases(
      db,
      staffAdmin,
      new URLSearchParams({ queue: "ndr", status: "open" }),
    );
    assert.equal(ndrOnly.total, 13);
    assert.ok(ndrOnly.rows.every((r) => r.kind === "ndr" && r.status === "open"));

    const switchedToA: User = { ...staffAdmin, customer_id: shopA };
    const switchedToB: User = { ...staffAdmin, customer_id: shopB };
    const aView = listExceptionCases(db, switchedToA, new URLSearchParams());
    const bView = listExceptionCases(db, switchedToB, new URLSearchParams());
    assert.equal(aView.total, 27);
    assert.ok(aView.rows.every((r) => r.customer === "Shop Alpha"));
    assert.equal(bView.total, 1);
    assert.equal(bView.rows[0].reference, "BETA-EX-01");
  } finally {
    db.close();
  }
});

test("P4 customer switch blocks cross-customer report downloads and retry history exposes scheduled_for and attempt", () => {
  const db = openDatabase(":memory:");
  try {
    seedUser(db, staffAdmin);
    const shopA = saveCustomer(db, staffAdmin, {
      ...sampleContact,
      name: "Report Shop A",
      email: "rep-a@example.test",
    });
    const shopB = saveCustomer(db, staffAdmin, {
      ...sampleContact,
      name: "Report Shop B",
      email: "rep-b@example.test",
    });
    const scopedA: User = { ...staffAdmin, customer_id: shopA };
    const scopedB: User = { ...staffAdmin, customer_id: shopB };

    saveReport(db, scopedA, {
      name: "Shop A Scheduled Workbook",
      filters: {},
      format: "xlsx",
      interval_hours: 1,
    });
    const due = Date.now() + 3_600_001;
    const ran = runScheduledReports(db, due, scopedA);
    assert.equal(ran.length, 1);
    assert.equal(ran[0].status, "ready");
    assert.equal(ran[0].attempt, 1);

    const runsA = reportRuns(db, scopedA);
    assert.equal(runsA.length, 1);
    assert.equal(runsA[0].attempt, 1);
    assert.ok(Number(runsA[0].scheduled_for) > 0);

    // Same staff member switched to Shop B or workspace cannot download Shop A's run.
    assert.ok(reportDownload(db, scopedA, String(runsA[0].id)).includes("Reference"));
    assert.ok(savedWorkbook(db, scopedA, String(runsA[0].id)).length > 0);
    assert.throws(
      () => reportDownload(db, scopedB, String(runsA[0].id)),
      (err) => err instanceof InputError && err.status === 404,
    );
    assert.throws(
      () => savedWorkbook(db, scopedB, String(runsA[0].id)),
      (err) => err instanceof InputError && err.status === 404,
    );
    assert.throws(
      () => reportDownload(db, staffAdmin, String(runsA[0].id)),
      (err) => err instanceof InputError && err.status === 404,
    );
  } finally {
    db.close();
  }
});

test("P4 synthetic backup/restore drill verifies integrity, totals, paused schedules, reconciliation, data loss, and missing-key recovery", async () => {
  const workDir = mkdtempSync(join(tmpdir(), "avon-p4-drill-"));
  const srcDir = join(workDir, "source");
  const restoreWithKeyDir = join(workDir, "restore-with-key");
  const restoreWithoutKeyDir = join(workDir, "restore-without-key");
  const srcDbPath = join(srcDir, "source.sqlite");
  const backupPath = join(workDir, "backup.sqlite");
  const restoredWithKeyPath = join(restoreWithKeyDir, "restored.sqlite");
  const restoredNoKeyPath = join(restoreWithoutKeyDir, "restored.sqlite");

  const prevDbPath = process.env.AVON_DB_PATH;
  const prevCredKey = process.env.AVON_CREDENTIAL_KEY;
  const syntheticTestKey = randomUUID();
  const wrongTestKey = randomUUID();

  try {
    process.env.AVON_DB_PATH = srcDbPath;
    process.env.AVON_CREDENTIAL_KEY = syntheticTestKey;

    const src = openDatabase(srcDbPath);
    let carrierId = "";
    let carrierRevision = 1;
    let pendingRequestKey = "p4-pending-timeout-key";
    let preSnapshotOrderCount = 0;
    let preSnapshotPaise = 0;
    let savedEncBlob = "";
    let savedRun = "", originalCsv = "";

    try {
      seedUser(src, staffAdmin);
      const sessionToken = createSession(src, staffAdmin.id);
      assert.ok(sessionToken.length > 10);

      // Pending setup/access link that must be revoked on restore.
      src
        .prepare(
          "INSERT INTO access_links(user_id,token_hash,purpose,expires_at) VALUES (?,'synthetic-hash','invite',?)",
        )
        .run(staffAdmin.id, Date.now() + 3_600_000);

      const custId = saveCustomer(src, staffAdmin, {
        ...sampleContact,
        name: "Drill Synthetic Co",
        email: "drill@example.test",
      });
      const whId = saveWarehouse(src, staffAdmin, {
        ...sampleContact,
        code: "DRILL-WH",
        customer_id: custId,
      });

      // Marker #1 BEFORE snapshot: delivered order + tracking + POD.
      const beforeOrderId = saveOrder(
        src,
        staffAdmin,
        makeOrderPayload(custId, whId, "MARKER-BEFORE-SNAPSHOT", "450.00"),
      );
      const q1 = quoteShipment(src, staffAdmin, { order_id: beforeOrderId }).quotes[0];
      const b1 = bookShipment(src, staffAdmin, {
        quote_id: q1.id,
        request_key: "drill-complete-booking",
      });
      assert.equal(b1.state, "booked");
      assert.ok(b1.id);
      replayTracking(src, staffAdmin, {
        id: b1.id,
        event_key: "drill-ev-1",
        status: "delivered",
        occurred_at: new Date(Date.now() + 60_000).toISOString(),
        location: "Chennai",
        note: "Delivered synthetic parcel",
      });
      src
        .prepare(
          "INSERT INTO delivery_proofs(id,shipment_id,uploaded_by,filename,content,sha256,status,created_at) VALUES ('pod-1',?,?,'proof.png',X'89504E47','synthetic-sha','verified',?)",
        )
        .run(b1.id, staffAdmin.id, Date.now());

      // Pending booking (timeout_after_booking) to reconcile after restore.
      const pendingOrderId = saveOrder(
        src,
        staffAdmin,
        makeOrderPayload(custId, whId, "MARKER-PENDING-BOOKING", "300.00"),
      );
      const q2 = quoteShipment(src, staffAdmin, { order_id: pendingOrderId }).quotes[0];
      const b2 = bookShipment(src, staffAdmin, {
        quote_id: q2.id,
        request_key: pendingRequestKey,
        scenario: "timeout_after_booking",
      });
      assert.equal(b2.state, "unknown");

      // Encrypted carrier integration (synthetic credentials, never real).
      const carrier = saveCarrierIntegration(src, staffAdmin, {
        carrier_slug: "bluedart",
        alias_name: "DRILL-BLUEDART-SANDBOX",
        environment: "sandbox",
        vendor_id: "900001",
        services: ["DomesticPriority", "Apex"],
        active: true,
        terms_accepted: true,
        credentials: {
          login_id: "DRILL_LOGIN",
          customer_code: "900001",
          origin_area: "BOM",
          licence_key: "synthetic-license-secret-value-1234",
          tracking_licence_key: "synthetic-tracking-secret-value-5678",
        },
        label_settings: { paper_size: "4x6", format: "pdf" },
        poc_details: { name: "Drill Ops", email: "ops@example.test" },
      });
      carrierId = carrier.id;
      const carrierRow = src
        .prepare("SELECT revision, credentials_enc FROM carrier_integrations WHERE id=?")
        .get(carrierId) as { revision: number; credentials_enc: string };
      carrierRevision = carrierRow.revision;
      savedEncBlob = carrierRow.credentials_enc;

      // Active scheduled report + completed run.
      saveReport(src, staffAdmin, {
        name: "Drill Active Schedule",
        filters: {},
        interval_hours: 6,
      });
      const due = Date.now() + 6 * 3_600_000 + 1000;
      const doneRuns = runScheduledReports(src, due, staffAdmin);
      assert.equal(doneRuns.length, 1);
      assert.equal(doneRuns[0].status, "ready");
      savedRun = doneRuns[0].id;
      originalCsv = reportDownload(src, staffAdmin, savedRun);
      assert.match(originalCsv, /MARKER-BEFORE-SNAPSHOT/);

      const summary = src
        .prepare("SELECT count(*) n, sum(amount_paise) paise FROM orders")
        .get() as { n: number; paise: number };
      preSnapshotOrderCount = summary.n;
      preSnapshotPaise = summary.paise;
      assert.equal(preSnapshotOrderCount, 2);
      assert.equal(preSnapshotPaise, 75_000);

      // Take verified backup BEFORE post-snapshot marker #2.
      await copyDatabase(srcDbPath, backupPath);

      // Marker #2 AFTER snapshot (expected lost write upon restore).
      saveOrder(
        src,
        staffAdmin,
        makeOrderPayload(custId, whId, "MARKER-AFTER-SNAPSHOT", "199.00"),
      );
      assert.equal(
        Number(src.prepare("SELECT count(*) n FROM orders").get()?.n),
        3,
      );
    } finally {
      src.close();
    }

    // --- DRILL A: Restore into empty location WITH matching key ---
    await copyDatabase(backupPath, restoredWithKeyPath, true);
    process.env.AVON_DB_PATH = restoredWithKeyPath;
    process.env.AVON_CREDENTIAL_KEY = syntheticTestKey;
    const restoredA = openDatabase(restoredWithKeyPath);
    try {
      const ledger = restoredA
        .prepare("SELECT version FROM schema_migrations ORDER BY version")
        .all()
        .map((r) => Number(r.version));
      assert.deepEqual(ledger, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19]);
      assert.equal(
        restoredA.prepare("PRAGMA integrity_check").get()?.integrity_check,
        "ok",
      );
      assert.equal(restoredA.prepare("PRAGMA foreign_key_check").all().length, 0);

      // Exact pre-snapshot totals & markers (marker #2 lost).
      const totals = restoredA
        .prepare("SELECT count(*) n, sum(amount_paise) paise FROM orders")
        .get() as { n: number; paise: number };
      assert.equal(totals.n, preSnapshotOrderCount);
      assert.equal(totals.paise, preSnapshotPaise);
      assert.ok(
        restoredA
          .prepare("SELECT id FROM orders WHERE reference='MARKER-BEFORE-SNAPSHOT'")
          .get(),
      );
      assert.equal(
        restoredA
          .prepare("SELECT id FROM orders WHERE reference='MARKER-AFTER-SNAPSHOT'")
          .get(),
        undefined,
      );

      // Tracking, POD, and report history preserved.
      assert.equal(
        Number(restoredA.prepare("SELECT count(*) n FROM tracking_events").get()?.n),
        2,
      );
      assert.equal(
        Number(restoredA.prepare("SELECT count(*) n FROM delivery_proofs").get()?.n),
        1,
      );
      assert.equal(
        Number(restoredA.prepare("SELECT count(*) n FROM report_runs").get()?.n),
        1,
      );

      assert.equal(reportDownload(restoredA, staffAdmin, savedRun), originalCsv);
      const proof = restoredA.prepare(
        "SELECT hex(p.content) bytes,o.reference FROM delivery_proofs p JOIN shipments s ON s.id=p.shipment_id JOIN orders o ON o.id=s.order_id WHERE p.id='pod-1'",
      ).get();
      assert.equal(proof?.bytes, "89504E47");
      assert.equal(proof?.reference, "MARKER-BEFORE-SNAPSHOT");

      // Sessions & access links revoked; schedules paused with zero attempts & available_at.
      assert.equal(
        Number(restoredA.prepare("SELECT count(*) n FROM sessions").get()?.n),
        0,
      );
      assert.equal(
        Number(restoredA.prepare("SELECT count(*) n FROM access_links").get()?.n),
        0,
      );
      const sched = restoredA
        .prepare(
          "SELECT interval_hours, next_run, attempts, available_at FROM report_definitions",
        )
        .get() as {
        interval_hours: number;
        next_run: number;
        attempts: number;
        available_at: number;
      };
      assert.deepEqual(
        { ...sched },
        {
          interval_hours: 0,
          next_run: 0,
          attempts: 0,
          available_at: 0,
        },
      );

      // Encrypted carrier settings decrypt cleanly with matching test key.
      const ready = checkCarrierReadiness(restoredA, staffAdmin, {
        id: carrierId,
      });
      assert.equal(ready.ready_for_adapter, true);
      assert.equal(ready.key_mismatch, false);

      // Pending booking reconciles cleanly into single booked shipment.
      const reconciled = reconcileBooking(restoredA, staffAdmin, {
        request_key: pendingRequestKey,
      });
      assert.equal(reconciled.state, "booked");
      assert.equal(reconcileBooking(restoredA, staffAdmin, {
        request_key: pendingRequestKey,
      }).id, reconciled.id);
      const match = restoredA.prepare(
        `SELECT count(*) n FROM booking_attempts b JOIN simulator_receipts r USING(booking_ref)
         JOIN shipments s ON s.id=b.shipment_id JOIN tracking_events t ON t.shipment_id=s.id
         WHERE b.request_key=? AND s.awb=r.awb AND s.price_paise=r.price_paise AND t.event_key='booking'`,
      ).get(pendingRequestKey);
      assert.equal(match?.n, 1);
      assert.equal(
        Number(restoredA.prepare("SELECT count(*) n FROM shipments").get()?.n),
        2,
      );
    } finally {
      restoredA.close();
    }

    // --- DRILL B: Restore into second empty location WITHOUT matching key ---
    await copyDatabase(backupPath, restoredNoKeyPath, true);
    process.env.AVON_DB_PATH = restoredNoKeyPath;
    delete process.env.AVON_CREDENTIAL_KEY;

    const restoredB = openDatabase(restoredNoKeyPath);
    try {
      // 1) Completely missing key: must NOT auto-create credential.key; must give clear recovery path.
      const missingReadiness = checkCarrierReadiness(restoredB, staffAdmin, {
        id: carrierId,
      });
      assert.equal(missingReadiness.ready_for_adapter, false);
      assert.equal(missingReadiness.key_mismatch, true);
      assert.match(missingReadiness.message, /AVON_CREDENTIAL_KEY/);
      assert.equal(
        existsSync(join(restoreWithoutKeyDir, "credential.key")),
        false,
        "Readiness check must not silently generate a new mismatched key file.",
      );

      // 2) Wrong key: also blocked from overwriting or activating.
      process.env.AVON_CREDENTIAL_KEY = wrongTestKey;
      const wrongReadiness = checkCarrierReadiness(restoredB, staffAdmin, {
        id: carrierId,
      });
      assert.equal(wrongReadiness.ready_for_adapter, false);
      assert.equal(wrongReadiness.key_mismatch, true);

      // Prevent overwrite on metadata edit OR partial secret entry.
      assert.throws(
        () =>
          saveCarrierIntegration(restoredB, staffAdmin, {
            id: carrierId,
            revision: carrierRevision,
            carrier_slug: "bluedart",
            alias_name: "ATTEMPTED-OVERWRITE",
            environment: "sandbox",
            vendor_id: "900001",
            services: ["DomesticPriority"],
            active: true,
            terms_accepted: true,
            credentials: {
              login_id: "DRILL_LOGIN",
              customer_code: "900001",
              origin_area: "BOM",
              // Only passing one of two stored secrets must still refuse overwrite!
              licence_key: "partial-new-key",
            },
          }),
        (err) => err instanceof InputError && err.status === 409,
      );

      // Prevent enabling while credentials are locked.
      assert.throws(
        () =>
          toggleCarrierIntegration(restoredB, staffAdmin, {
            id: carrierId,
            revision: carrierRevision,
            active: true,
          }),
        (err) => err instanceof InputError && err.status === 409,
      );

      // Ciphertext remained untouched.
      assert.equal(
        restoredB
          .prepare("SELECT credentials_enc FROM carrier_integrations WHERE id=?")
          .get(carrierId)?.credentials_enc,
        savedEncBlob,
      );

      // 3) Provision the original test key separately -> unlocks without regenerating or displaying secrets.
      process.env.AVON_CREDENTIAL_KEY = syntheticTestKey;
      const recovered = checkCarrierReadiness(restoredB, staffAdmin, {
        id: carrierId,
      });
      assert.equal(recovered.ready_for_adapter, true);
      assert.equal(recovered.key_mismatch, false);
      assert.ok(
        !JSON.stringify(recovered).includes("synthetic-license-secret-value-1234"),
        "Plaintext secret must never be returned in readiness output.",
      );
    } finally {
      restoredB.close();
    }
  } finally {
    if (prevDbPath === undefined) delete process.env.AVON_DB_PATH;
    else process.env.AVON_DB_PATH = prevDbPath;
    if (prevCredKey === undefined) delete process.env.AVON_CREDENTIAL_KEY;
    else process.env.AVON_CREDENTIAL_KEY = prevCredKey;
    rmSync(workDir, { recursive: true, force: true });
  }
});
