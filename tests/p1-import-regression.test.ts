import assert from "node:assert/strict";
import test from "node:test";
import { openDatabase } from "../lib/db.ts";
import { seed } from "../lib/seed.ts";
import type { User } from "../lib/auth-core.ts";
import {
  getOrder,
  saveCustomer,
  saveWarehouse,
  type OrderData,
} from "../lib/orders.ts";
import { importOrders } from "../lib/imports.ts";
import {
  bulkExcelHeaders,
  bulkExcelPresetMapping,
  bulkTemplateSampleRow,
} from "../lib/order-format.ts";
import {
  MAX_BATCH_ROWS,
  MAX_IMPORT_ROWS,
  buildCorrectionsCsv,
  buildPreviewKeysForBatch,
  extractSavedGroupByOrder,
  failedSourceRows,
  mapServerBatchResults,
  planImportBatches,
  stripMappingMeta,
  summarizeImport,
  withSavedGroupByOrder,
  type ImportResult,
  type SourceRow,
} from "../lib/import-client.ts";

function makeFixture() {
  const db = openDatabase(":memory:");
  return seed(db).then(() => {
    const admin = db
      .prepare("SELECT id,email,name,role,customer_id FROM users WHERE role='admin'")
      .get() as User;
    const customerA = saveCustomer(db, admin, {
      name: "Synthetic Shop A",
      email: "shop-a@synthetic.test",
      phone: "9800000001",
      address: "10 Trade Street",
      city: "Mumbai",
      state: "Maharashtra",
      pincode: "400001",
      active: 1,
    });
    const warehouseA = saveWarehouse(db, admin, {
      customer_id: customerA,
      name: "Mumbai Hub A",
      code: "MUM-A",
      phone: "9800000001",
      address: "10 Trade Street",
      city: "Mumbai",
      state: "Maharashtra",
      pincode: "400001",
      active: 1,
    });
    const customerB = saveCustomer(db, admin, {
      name: "Synthetic Shop B",
      email: "shop-b@synthetic.test",
      phone: "9800000002",
      address: "20 Park Lane",
      city: "Bengaluru",
      state: "Karnataka",
      pincode: "560001",
      active: 1,
    });
    const warehouseB = saveWarehouse(db, admin, {
      customer_id: customerB,
      name: "Bengaluru Hub B",
      code: "BLR-B",
      phone: "9800000002",
      address: "20 Park Lane",
      city: "Bengaluru",
      state: "Karnataka",
      pincode: "560001",
      active: 1,
    });
    const userA: User = {
      id: "user-shop-a",
      email: "ops@shop-a.test",
      name: "Shop A Operator",
      role: "operator",
      customer_id: customerA,
    };
    const userB: User = {
      id: "user-shop-b",
      email: "ops@shop-b.test",
      name: "Shop B Operator",
      role: "operator",
      customer_id: customerB,
    };
    db.prepare(
      "INSERT INTO users(id,email,name,role,password_hash,created_at,customer_id) VALUES (?,?,?,'operator','unused',0,?)",
    ).run(userA.id, userA.email, userA.name, customerA);
    db.prepare(
      "INSERT INTO users(id,email,name,role,password_hash,created_at,customer_id) VALUES (?,?,?,'operator','unused',0,?)",
    ).run(userB.id, userB.email, userB.name, customerB);
    return { db, admin, customerA, warehouseA, customerB, warehouseB, userA, userB };
  });
}

function rowData(overrides: Record<string, string> = {}): Record<string, string> {
  const sample = bulkTemplateSampleRow("2026-12-19");
  return {
    ...Object.fromEntries(bulkExcelHeaders.map((h, i) => [h, String(sample[i] ?? "")])),
    ...overrides,
  };
}

function toSourceRows(list: Record<string, string>[]): SourceRow[] {
  return list.map((data, idx) => ({
    sourceIndex: idx,
    rowNumber: idx + 2,
    data,
  }));
}

function runClientImportFlow(
  db: ReturnType<typeof openDatabase>,
  user: User,
  customerId: string,
  warehouseId: string,
  sourceRows: SourceRow[],
  commit: boolean,
  previousResults = new Map<number, ImportResult>(),
  groupByOrder = true,
) {
  const plan = planImportBatches(sourceRows, bulkExcelPresetMapping, groupByOrder);
  const results = new Map<number, ImportResult>(previousResults);
  for (const [idx, err] of plan.localErrors) {
    results.set(idx, err);
  }
  for (const batch of plan.batches) {
    const server = importOrders(
      db,
      user,
      {
        rows: batch.rows.map((r) => r.data),
        preview_keys: commit
          ? buildPreviewKeysForBatch(batch, previousResults)
          : undefined,
        mapping: bulkExcelPresetMapping,
        customer_id: customerId,
        warehouse_id: warehouseId,
        group_by_order: groupByOrder,
      },
      commit,
    ) as ImportResult[];
    for (const [idx, res] of mapServerBatchResults(batch, server)) {
      results.set(idx, res);
    }
  }
  return { plan, results };
}

test("P1 fixture: rows 1 and 251 sharing an Order ID group together across batch boundaries, preserve sheet row numbers, and reconcile DB totals", async () => {
  const { db, userA, customerA, warehouseA } = await makeFixture();
  try {
    const raw: Record<string, string>[] = [];
    // Data row 1 (sheet row 2)
    raw.push(
      rowData({
        "Order ID": "AVN-SPLIT-251",
        "Parcel Reference No": "PRC-SPLIT-251",
        "Product Name": "Cotton Shirt",
        SKU: "SHIRT-01",
        Quantity: "2",
        "Product Price": "500.00",
        "Box No": "1",
      }),
    );
    // Data rows 2..250 (249 distinct independent orders)
    for (let i = 2; i <= 250; i++) {
      raw.push(
        rowData({
          "Order ID": `AVN-IND-${String(i).padStart(4, "0")}`,
          "Parcel Reference No": `PRC-IND-${String(i).padStart(4, "0")}`,
          Quantity: "1",
          "Product Price": "100.00",
          "Box No": "1",
        }),
      );
    }
    // Data row 251 (sheet row 252) shares trimmed lowercase Order ID with row 1!
    raw.push(
      rowData({
        "Order ID": "  avn-split-251  ",
        "Parcel Reference No": "PRC-SPLIT-251",
        "Product Name": "Linen Trouser",
        SKU: "TROUSER-02",
        Quantity: "1",
        "Product Price": "750.00",
        "Box No": "2",
        "Parcel Weight": "0.8",
      }),
    );
    // Data rows 252..255 (4 more independent orders)
    for (let i = 252; i <= 255; i++) {
      raw.push(
        rowData({
          "Order ID": `AVN-IND-${String(i).padStart(4, "0")}`,
          "Parcel Reference No": `PRC-IND-${String(i).padStart(4, "0")}`,
          Quantity: "1",
          "Product Price": "100.00",
          "Box No": "1",
        }),
      );
    }

    const source = toSourceRows(raw);
    const preview = runClientImportFlow(
      db,
      userA,
      customerA,
      warehouseA,
      source,
      false,
    );
    // Whole-file grouping placed row 1 (index 0) and row 251 (index 250) in batch 0 together
    assert.equal(preview.plan.batches.length, 2);
    const batch0Indices = new Set(
      preview.plan.batches[0].rows.map((r) => r.sourceIndex),
    );
    assert.ok(batch0Indices.has(0));
    assert.ok(batch0Indices.has(250));
    assert.equal(preview.results.get(0)?.row, 2);
    assert.equal(preview.results.get(250)?.row, 252);
    assert.equal(preview.results.get(0)?.status, "ready");
    assert.equal(preview.results.get(250)?.status, "ready");
    assert.ok(preview.results.get(0)?.preview_key);
    assert.equal(
      preview.results.get(0)?.preview_key,
      preview.results.get(250)?.preview_key,
    );

    const previewSummary = summarizeImport(
      source,
      bulkExcelPresetMapping,
      true,
      preview.results,
    );
    assert.equal(previewSummary.readyOrders, 254);
    assert.equal(previewSummary.readyItems, 255);
    assert.equal(previewSummary.readyBoxes, 255);
    assert.equal(previewSummary.rejectedRows, 0);

    const committed = runClientImportFlow(
      db,
      userA,
      customerA,
      warehouseA,
      source,
      true,
      preview.results,
    );
    const commitSummary = summarizeImport(
      source,
      bulkExcelPresetMapping,
      true,
      committed.results,
    );
    assert.equal(commitSummary.importedOrders, 254);
    assert.equal(commitSummary.importedItems, 255);
    assert.equal(commitSummary.importedBoxes, 255);
    assert.equal(commitSummary.rejectedRows, 0);

    // Reconcile database counts and monetary totals
    const dbStats = db
      .prepare(
        "SELECT count(*) AS n, sum(amount_paise) AS total_paise FROM orders WHERE customer_id=?",
      )
      .get(customerA) as { n: number; total_paise: number };
    assert.equal(dbStats.n, 254);
    // AVN-SPLIT-251 = 2*500 + 1*750 = 1750 INR (175000 paise); 253 others * 100 INR (10000 paise) = 2530000 paise
    assert.equal(dbStats.total_paise, 175000 + 253 * 10000);

    const splitId = committed.results.get(0)!.id!;
    assert.equal(splitId, committed.results.get(250)!.id);
    const savedSplit = getOrder(db, userA, splitId);
    const details = savedSplit.details as OrderData;
    assert.equal(details.items.length, 2);
    assert.equal(details.packages.length, 2);

    // Replaying the same file creates zero duplicates and returns existing_id on every row
    const replay = runClientImportFlow(
      db,
      userA,
      customerA,
      warehouseA,
      source,
      false,
    );
    const replaySummary = summarizeImport(
      source,
      bulkExcelPresetMapping,
      true,
      replay.results,
    );
    assert.equal(replaySummary.readyOrders, 0);
    assert.equal(replaySummary.existingOrders, 254);
    assert.equal(replay.results.get(0)?.existing_id, splitId);
    assert.equal(replay.results.get(250)?.existing_id, splitId);
    assert.equal(
      (db.prepare("SELECT count(*) AS n FROM orders WHERE customer_id=?").get(customerA) as { n: number }).n,
      254,
    );
  } finally {
    db.close();
  }
});

test("P1 fixtures: mixed addresses, conflicting box measurements, invalid later weight unit, and later international declared value", async () => {
  const { db, userA, customerA, warehouseA } = await makeFixture();
  try {
    const source = toSourceRows([
      // 1. Mixed addresses across rows 1 & 2 -> reject whole order
      rowData({
        "Order ID": "MIX-ADDR",
        "Parcel Reference No": "PRC-MIX-ADDR",
        "Receiver Street1": "10 Main St",
      }),
      rowData({
        "Order ID": "MIX-ADDR",
        "Parcel Reference No": "PRC-MIX-ADDR",
        "Receiver Street1": "99 Other St",
      }),
      // 2. Conflicting box measurements for same Box No -> reject whole order
      rowData({
        "Order ID": "BAD-BOX",
        "Parcel Reference No": "PRC-BAD-BOX",
        "Box No": "1",
        "Parcel Weight": "0.5",
      }),
      rowData({
        "Order ID": "BAD-BOX",
        "Parcel Reference No": "PRC-BAD-BOX",
        "Box No": "1",
        "Parcel Weight": "1.8",
      }),
      // 3. Invalid weight unit in a later row -> reject whole order
      rowData({
        "Order ID": "BAD-UOM",
        "Parcel Reference No": "PRC-BAD-UOM",
        "Weight UOM": "kg",
        "Box No": "1",
      }),
      rowData({
        "Order ID": "BAD-UOM",
        "Parcel Reference No": "PRC-BAD-UOM",
        "Weight UOM": "stones",
        "Box No": "2",
      }),
      // 4. Later explicit international declared value -> valid & honors explicit amount
      rowData({
        "Order ID": "INTL-EXPLICIT",
        "Parcel Reference No": "PRC-INTL-1",
        "Receiver Country Code": "GB",
        "Order Currency": "GBP",
        "Product Currency": "GBP",
        HSN: "6109",
        "Order Total Amount": "",
        "Box No": "1",
      }),
      rowData({
        "Order ID": "INTL-EXPLICIT",
        "Parcel Reference No": "PRC-INTL-1",
        "Receiver Country Code": "GB",
        "Order Currency": "GBP",
        "Product Currency": "GBP",
        HSN: "6109",
        "Order Total Amount": "4250",
        "Box No": "2",
      }),
      // 5. Conflicting international declared values -> reject whole order
      rowData({
        "Order ID": "INTL-CONFLICT",
        "Parcel Reference No": "PRC-INTL-2",
        "Receiver Country Code": "GB",
        "Order Currency": "GBP",
        "Product Currency": "GBP",
        HSN: "6109",
        "Order Total Amount": "4250",
      }),
      rowData({
        "Order ID": "INTL-CONFLICT",
        "Parcel Reference No": "PRC-INTL-2",
        "Receiver Country Code": "GB",
        "Order Currency": "GBP",
        "Product Currency": "GBP",
        HSN: "6109",
        "Order Total Amount": "4300",
      }),
    ]);

    const preview = runClientImportFlow(
      db,
      userA,
      customerA,
      warehouseA,
      source,
      false,
    );
    const pSum = summarizeImport(
      source,
      bulkExcelPresetMapping,
      true,
      preview.results,
    );
    assert.equal(pSum.readyOrders, 1);
    assert.equal(pSum.readyItems, 2);
    assert.equal(pSum.readyBoxes, 2);
    assert.equal(pSum.rejectedOrders, 4);
    assert.equal(pSum.rejectedRows, 8);

    // Commit with partial file (valid independent orders proceed; failed groups write 0 rows)
    const committed = runClientImportFlow(
      db,
      userA,
      customerA,
      warehouseA,
      source,
      true,
      preview.results,
    );
    assert.equal(
      (db.prepare("SELECT count(*) AS n FROM orders WHERE customer_id=?").get(customerA) as { n: number }).n,
      1,
    );
    const intlOrder = getOrder(db, userA, committed.results.get(6)!.id!);
    assert.equal((intlOrder.details as OrderData).shipping?.declared_value, "4250");
    assert.equal((intlOrder.details as OrderData).shipping?.currency, "GBP");

    // Corrections CSV exports only the 8 failed rows with original row numbers and deduplicates meta columns
    const corrections = buildCorrectionsCsv(
      Array.from(bulkExcelHeaders),
      source,
      committed.results,
    );
    const failed = failedSourceRows(source, committed.results);
    assert.equal(failed.length, 8);
    assert.match(corrections, /"Original Row","Error Details"/);
    assert.doesNotMatch(corrections, /INTL-EXPLICIT/);
    assert.match(corrections, /MIX-ADDR/);
    assert.match(corrections, /BAD-BOX/);
    assert.match(corrections, /BAD-UOM/);
    assert.match(corrections, /INTL-CONFLICT/);
  } finally {
    db.close();
  }
});

test("P1 fixtures: cross-batch duplicate parcels, lost-response retry with existing_id, limits (5,000 rows / 100 items / 20 boxes), and customer isolation", async () => {
  const { db, userA, userB, customerA, warehouseA, customerB, warehouseB } =
    await makeFixture();
  try {
    // 1. Cross-batch duplicate parcel reference (row 1 vs row 260) rejects BOTH orders before upload
    const xBatchRaw: Record<string, string>[] = [];
    for (let i = 1; i <= 260; i++) {
      xBatchRaw.push(
        rowData({
          "Order ID": `XB-${i}`,
          "Parcel Reference No":
            i === 1 || i === 260 ? "PRC-SHARED-XBATCH" : `PRC-XB-${i}`,
        }),
      );
    }
    const xBatchSource = toSourceRows(xBatchRaw);
    const xBatchPlan = planImportBatches(
      xBatchSource,
      bulkExcelPresetMapping,
      true,
    );
    assert.equal(xBatchPlan.localErrors.size, 2);
    assert.match(
      xBatchPlan.localErrors.get(0)?.message || "",
      /Duplicate parcel reference/,
    );
    assert.match(
      xBatchPlan.localErrors.get(259)?.message || "",
      /Duplicate parcel reference/,
    );

    // 2. Oversized groups (>100 items and >20 boxes) rejected locally without aborting valid sibling
    const oversizedSource = toSourceRows([
      ...Array.from({ length: 101 }, () =>
        rowData({
          "Order ID": "OVER-100-ITEMS",
          "Parcel Reference No": "PRC-OVER-ITEMS",
          "Box No": "1",
        }),
      ),
      ...Array.from({ length: 21 }, (_, idx) =>
        rowData({
          "Order ID": "OVER-20-BOXES",
          "Parcel Reference No": "PRC-OVER-BOXES",
          "Box No": String(idx + 1),
        }),
      ),
      rowData({
        "Order ID": "VALID-SIBLING",
        "Parcel Reference No": "PRC-VALID-SIBLING",
        "Box No": "1",
      }),
    ]);
    const overPreview = runClientImportFlow(
      db,
      userA,
      customerA,
      warehouseA,
      oversizedSource,
      false,
    );
    assert.equal(overPreview.plan.localErrors.size, 122);
    assert.match(
      overPreview.results.get(0)?.message || "",
      /1–100 items/,
    );
    assert.match(
      overPreview.results.get(101)?.message || "",
      /1–20 packages/,
    );
    assert.equal(overPreview.results.get(122)?.status, "ready");

    // 3. Supported file maximum (5,000 rows OK, 5,001 rejected) and batch size <= 500
    const maxRows = toSourceRows(
      Array.from({ length: MAX_IMPORT_ROWS }, (_, i) =>
        rowData({
          "Order ID": `MAX-${i + 1}`,
          "Parcel Reference No": `PRC-MAX-${i + 1}`,
        }),
      ),
    );
    const maxPlan = planImportBatches(maxRows, bulkExcelPresetMapping, true);
    assert.equal(maxPlan.localErrors.size, 0);
    assert.ok(maxPlan.batches.every((b) => b.rows.length <= MAX_BATCH_ROWS));
    assert.equal(
      maxPlan.batches.reduce((sum, b) => sum + b.rows.length, 0),
      MAX_IMPORT_ROWS,
    );
    assert.throws(
      () =>
        planImportBatches(
          [...maxRows, { sourceIndex: 5000, rowNumber: 5002, data: rowData() }],
          bulkExcelPresetMapping,
          true,
        ),
      /5,000/,
    );

    // 4. Two unrelated customers using the exact same Order ID & Parcel Ref + lost response retry
    const sharedSource = toSourceRows([
      rowData({
        "Order ID": "SHARED-REF-01",
        "Parcel Reference No": "SHARED-PRC-01",
      }),
    ]);
    const previewA = runClientImportFlow(
      db,
      userA,
      customerA,
      warehouseA,
      sharedSource,
      false,
    );
    const commitA = runClientImportFlow(
      db,
      userA,
      customerA,
      warehouseA,
      sharedSource,
      true,
      previewA.results,
    );
    const savedAId = commitA.results.get(0)!.id!;
    assert.equal(commitA.results.get(0)?.status, "imported");

    // Simulated lost-response retry for Customer A links existing_id without claiming a new import
    const lostRetryA = runClientImportFlow(
      db,
      userA,
      customerA,
      warehouseA,
      sharedSource,
      true,
      previewA.results,
    );
    assert.equal(lostRetryA.results.get(0)?.status, "error");
    assert.equal(lostRetryA.results.get(0)?.existing_id, savedAId);
    const retrySummary = summarizeImport(
      sharedSource,
      bulkExcelPresetMapping,
      true,
      lostRetryA.results,
    );
    assert.equal(retrySummary.importedOrders, 0);
    assert.equal(retrySummary.existingOrders, 1);
    const parcelConflict = runClientImportFlow(
      db, userA, customerA, warehouseA,
      toSourceRows([rowData({ "Order ID": "OTHER", "Parcel Reference No": "shared-prc-01" })]),
      false,
    ).results.get(0)!;
    assert.equal(parcelConflict.status, "error");
    assert.equal(parcelConflict.existing_id, savedAId);
    assert.match(parcelConflict.message, /parcel reference/i);

    // Customer B imports the exact same Order ID & Parcel Ref cleanly
    const previewB = runClientImportFlow(
      db,
      userB,
      customerB,
      warehouseB,
      sharedSource,
      false,
    );
    const commitB = runClientImportFlow(
      db,
      userB,
      customerB,
      warehouseB,
      sharedSource,
      true,
      previewB.results,
    );
    assert.equal(commitB.results.get(0)?.status, "imported");
    assert.notEqual(commitB.results.get(0)?.id, savedAId);

    // Customer B cannot access Customer A's order or import into Customer A's scope
    assert.throws(() => getOrder(db, userB, savedAId), /not found/i);
    const countABefore = (
      db
        .prepare("SELECT count(*) AS n FROM orders WHERE customer_id=?")
        .get(customerA) as { n: number }
    ).n;
    const forged = importOrders(
      db,
      userB,
      {
        rows: [rowData({ "Order ID": "FORGED-B", "Parcel Reference No": "PRC-FORGED-B" })],
        mapping: bulkExcelPresetMapping,
        customer_id: customerA,
        warehouse_id: warehouseA,
        group_by_order: true,
      },
      true,
    );
    assert.equal(forged[0].status, "error");
    assert.match(forged[0].message, /customer|access|forbidden|active/i);
    assert.equal(
      (
        db
          .prepare("SELECT count(*) AS n FROM orders WHERE customer_id=?")
          .get(customerA) as { n: number }
      ).n,
      countABefore,
    );
  } finally {
    db.close();
  }
});

test("P1 helpers: mapper grouping choice round-trip preserves true/false and strips metadata before API calls", () => {
  const savedGrouped = withSavedGroupByOrder(bulkExcelPresetMapping, true);
  assert.equal(extractSavedGroupByOrder(savedGrouped), true);
  assert.equal(stripMappingMeta(savedGrouped).__group_by_order, undefined);

  const savedSingle = withSavedGroupByOrder(bulkExcelPresetMapping, false);
  assert.equal(extractSavedGroupByOrder(savedSingle), false);
  assert.equal(extractSavedGroupByOrder(bulkExcelPresetMapping), undefined);
});

test("P1 batches bound UTF-8 request bytes without splitting groups", () => {
  const rows = toSourceRows(Array.from({length: 100}, (_, i) => rowData({
    "Order ID": "B-" + (i % 2),
    "Parcel Reference No": "P-" + (i % 2),
    "Extra": "क".repeat(7000),
  })));
  const plan = planImportBatches(rows, bulkExcelPresetMapping, true);
  assert.deepEqual(plan.batches.map(b => b.rows.length), [50, 50]);
  for (const batch of plan.batches) {
    assert.equal(new Set(batch.rows.map(r => r.data["Order ID"])).size, 1);
    assert.throws(() => mapServerBatchResults(batch, []), /Incomplete/);
  }
  for (const row of rows) {
    row.data["Order ID"] = "ONE";
    row.data["Parcel Reference No"] = "PARCEL";
  }
  const oversized = planImportBatches(rows, bulkExcelPresetMapping, true);
  assert.equal(oversized.batches.length, 0);
  assert.equal(oversized.localErrors.size, 100);
  assert.match(oversized.localErrors.get(0)!.message, /size limit/);
});

test("correction CSV keeps source data even when metadata headings collide", () => {
  const rows = toSourceRows([{"Original Row":"A", "Error Details":"B"}]);
  const results = new Map([[0, {row:2,reference:"",status:"error",message:"reason"}]]);
  const csv = buildCorrectionsCsv(["Original Row", "Error Details"], rows, results);
  assert.match(csv, /"Original Row","Error Details"/);
  assert.match(csv, /"A","B"/);
});

test("P1 reports committed rows and stops after an unexpected database failure", async () => {
  const {db, userA, customerA, warehouseA} = await makeFixture();
  try {
    const source = toSourceRows(["FIRST","SECOND","THIRD"].map(id => rowData({
      "Order ID": id, "Parcel Reference No": "P-" + id,
    })));
    const preview = runClientImportFlow(db,userA,customerA,warehouseA,source,false);
    const batch = preview.plan.batches[0];
    const malformed = [...preview.results.values()];
    delete malformed[1];
    assert.throws(() => mapServerBatchResults(batch, malformed), /Incomplete/);
    db.exec("CREATE TRIGGER fail_second BEFORE INSERT ON orders WHEN NEW.reference='SECOND' BEGIN SELECT RAISE(ABORT,'synthetic failure'); END;");
    const saved = runClientImportFlow(db,userA,customerA,warehouseA,source,true,preview.results);
    assert.equal(saved.results.get(0)?.status, "imported");
    assert.equal(saved.results.get(1)!.interrupted, true);
    assert.match(saved.results.get(1)!.message, /interrupted/);
    assert.match(saved.results.get(2)!.message, /Not attempted/);
    assert.equal(db.prepare("SELECT count(*) n FROM orders WHERE customer_id=?").get(customerA)!.n, 1);
  } finally { db.close(); }
});

test("P1 converts leading decimals and bounds generated international descriptions", async () => {
  const {db, userA, customerA, warehouseA} = await makeFixture();
  try {
    const rows = toSourceRows(["A","B","C"].map(letter => rowData({
      "Product Name": letter.repeat(90), "Parcel Contents":"", "Receiver Country Code":"GB",
      HSN:"6109", "Weight UOM":"lb", "Dimensions UOM":"in",
      "Parcel Weight":".5", "Parcel Length":".5",
    })));
    const preview = runClientImportFlow(db,userA,customerA,warehouseA,rows,false);
    const saved = runClientImportFlow(db,userA,customerA,warehouseA,rows,true,preview.results);
    const order = getOrder(db,userA,saved.results.get(0)!.id!).details as OrderData;
    assert.equal(order.packages[0].weight, "0.227");
    assert.equal(order.packages[0].length, "1.27");
    assert.ok(order.shipping!.description.length <= 250);
    assert.match(order.shipping!.description, /2 other products/);
    for (const r of rows) r.data["Parcel Contents"] = "X".repeat(251);
    const invalid = runClientImportFlow(db,userA,customerA,warehouseA,rows,false);
    assert.match(invalid.results.get(0)!.message, /description/i);
  } finally { db.close(); }
});

test("P1 duplicate rows still claim parcels, and each repeated box is validated", async () => {
  const {db, userA, customerA, warehouseA} = await makeFixture();
  try {
    const rows = [["A","P1"],["B","P2"],["b","p1"]].map(([id, parcel]) =>
      rowData({"Order ID": id, "Parcel Reference No":parcel, Quantity:"2.00"}));
    const plan = planImportBatches(toSourceRows(rows),bulkExcelPresetMapping,false);
    assert.deepEqual(plan.batches[0].rows.map(r => r.sourceIndex), [1]);
    const input = {customer_id:customerA, warehouse_id:warehouseA, mapping:bulkExcelPresetMapping, rows};
    for (const commit of [false,true]) {
      const results = importOrders(db,userA,input,commit);
      assert.deepEqual(results.map(r=>r.status), ["error",commit ? "imported" : "ready","error"]);
    }
    const first = rowData({"Parcel Weight":"1"});
    for (const weight of ["1.000","00000000001"]) {
      const preview = importOrders(db,userA,{...input,group_by_order:true,
        rows:[first,{...first,"Parcel Weight":weight}]});
      assert.ok(preview.every(r=>r.status === (weight === "1.000" ? "ready" : "error")));
    }
  } finally { db.close(); }
});
