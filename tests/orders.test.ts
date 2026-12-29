import { packageWeights, shipmentModes, visibleOrderSelection } from "../lib/order-format.ts";
import { simulatedServices } from "../lib/carrier-simulator.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { openDatabase } from "../lib/db.ts";
import {
  saveCustomer,
  saveWarehouse,
  saveOrder,
  getOrder,
  changeOrder,
  listOrders,
  validateOrder,
  generateOrderNumbers,
  InputError,
  orderEvents,
  type OrderData,
} from "../lib/orders.ts";
import { importOrders } from "../lib/imports.ts";
import {
  csv,
  importFields,
  businessDate,
  bulkExcelHeaders,
  bulkExcelPresetMapping,
  bulkTemplateSampleRow,
} from "../lib/order-format.ts";
import { bulkOrderOptions, excel } from "../lib/excel.ts";
import { readSheet } from "read-excel-file/node";
import { overview } from "../lib/overview.ts";
import { createSession, sessionUser, type User } from "../lib/auth-core.ts";
const staff: User = {
  id: "staff",
  email: "staff@example.test",
  name: "Staff",
  role: "admin",
};
const contact = {
  name: "Test Shop",
  phone: "9999999999",
  address: "1 Fictional Road",
  city: "Chennai",
  state: "Tamil Nadu",
  pincode: "600001",
};

test("archiving revokes all customer sessions permanently without affecting other users", () => {
  const { db, a, b } = fixture();
  try {
    for (const [id, customer] of [["a1", a], ["a2", a], ["b1", b]])
      db.prepare("INSERT INTO users(id,email,name,role,password_hash,created_at,customer_id) VALUES (?,?,?,'operator','unused',0,?)")
        .run(id, `${id}@example.test`, id, customer);
    const tokens = ["a1", "a1", "a2"].map(id => createSession(db, id));
    const other = createSession(db, "b1"), staffToken = createSession(db, staff.id);
    const customer = { ...contact, id: a, email: "a@example.test", active: 0 };
    assert.throws(() => saveCustomer(db, staff, { ...customer, revision: 0 }), /changed/);
    for (const token of tokens) assert.ok(sessionUser(db, token));
    saveCustomer(db, staff, { ...customer, revision: 1 });
    for (const token of tokens) assert.equal(sessionUser(db, token), null);
    assert.equal(db.prepare("SELECT count(*) n FROM sessions").get()!.n, 2);
    saveCustomer(db, staff, { ...customer, active: 1, revision: 2 });
    for (const token of tokens) assert.equal(sessionUser(db, token), null);
    assert.ok(sessionUser(db, other));
    assert.ok(sessionUser(db, staffToken));
    assert.ok(sessionUser(db, createSession(db, "a1")));
  } finally { db.close(); }
});

test("India business date crosses midnight correctly", () => {
  assert.equal(businessDate(new Date("2026-11-18T20:30:00Z")), "2026-11-19");
  assert.equal(businessDate(new Date("2026-11-18T18:29:00Z")), "2026-11-18");
});
test("new warehouse archive flag and immutable same-day order sequence are preserved", () => {
  const { db, data, userA, a } = fixture();
  try {
    const archived = saveWarehouse(db, userA, {
      ...contact,
      customer_id: a,
      code: "ARCHIVED",
      active: 0,
    });
    assert.equal(
      db.prepare("SELECT active FROM warehouses WHERE id=?").get(archived)!
        .active,
      0,
    );
    assert.throws(
      () => saveOrder(db, userA, { ...data, warehouse_id: archived }),
      /active pickup/,
    );
    const first = saveOrder(db, userA, { ...data, reference: "FIRST" });
    const second = saveOrder(db, userA, { ...data, reference: "SECOND" });
    saveOrder(
      db,
      userA,
      { ...data, reference: "FIRST", revision: 1, notes: "Edited later" },
      first,
    );
    assert.equal(
      listOrders(db, userA, new URLSearchParams("sort=newest")).rows[0].id,
      second,
    );
    assert.equal(
      listOrders(db, userA, new URLSearchParams("sort=oldest")).rows[0].id,
      first,
    );
    assert.equal(
      listOrders(db, userA, new URLSearchParams("sort=__proto__")).rows[0].id,
      second,
    );
  } finally {
    db.close();
  }
});
export function fixture() {
  const db = openDatabase(":memory:");
  db.prepare(
    "INSERT INTO users(id,email,name,role,password_hash,created_at) VALUES (?,?,?,?,?,?)",
  ).run(staff.id, staff.email, staff.name, staff.role, "unused", Date.now());
  const a = saveCustomer(db, staff, { ...contact, email: "a@example.test" }),
    b = saveCustomer(db, staff, {
      ...contact,
      name: "Second Shop",
      email: "b@example.test",
    });
  const wa = saveWarehouse(db, staff, {
      ...contact,
      customer_id: a,
      code: "TEST-A",
    }),
    wb = saveWarehouse(db, staff, {
      ...contact,
      customer_id: b,
      code: "TEST-B",
    });
  const userA: User = { ...staff, role: "operator", customer_id: a },
    userB: User = { ...staff, role: "operator", customer_id: b };
  const data: OrderData = {
    reference: "TEST-1",
    customer_id: a,
    warehouse_id: wa,
    payment_mode: "prepaid",
    recipient: contact,
    items: [
      {
        name: "Product",
        sku: "SKU-1",
        hsn: "6109",
        quantity: 3,
        price: "0.10",
      },
    ],
    packages: [{ weight: "0.2", length: "10", width: "12", height: "14" }],
    invoice_number: "INV-1",
    invoice_date: "2026-11-19",
    carrier: "DTDC",
    notes: "",
  };
  return { db, a, b, wa, wb, userA, userB, data };
}
test("shipment mode and ten independent box weights survive saving and agree with quotes", () => {
  const { db, data, userA } = fixture();
  try {
    for (const shipment_mode of shipmentModes)
      assert.equal(validateOrder(db, userA, { ...data, shipment_mode }).data.shipment_mode, shipment_mode);
    assert.throws(() => validateOrder(db, userA, { ...data, shipment_mode: "Unknown" }), /Shipment mode/);
    const packages = Array.from({ length: 10 }, (_, i) => ({
      ...data.packages[0], volumetric_kg: String(i + 1),
    }));
    const id = saveOrder(db, userA, { ...data, shipment_mode: "Train", packages });
    const saved = getOrder(db, userA, id).details!;
    assert.equal(saved.shipment_mode, "Train");
    assert.deepEqual(saved.packages.map(p => p.volumetric_kg), packages.map(p => p.volumetric_kg));
    assert.equal(saved.items[0].weight, undefined);
    assert.deepEqual(packageWeights(saved.packages), { actualKg: 2, volumetricKg: 55, chargeableKg: 55 });
    assert.equal(simulatedServices(contact, contact, saved.packages)[0].chargeable_kg, 55);
    assert.equal(packageWeights(data.packages).volumetricKg, 0.336);
    assert.equal(packageWeights([{ ...packages[0], length: "100", volumetric_kg: "0.01" }]).chargeableKg, 3.5);
    for (const volumetric_kg of ["0", "-1", "1.2345", "25001", "abc"])
      assert.throws(() => validateOrder(db, userA, {
        ...data, packages: [...packages, { ...packages[0], volumetric_kg }],
      }), /Volumetric weight/);
  } finally { db.close(); }
});

test("order totals, revisions, audit, clone and status transitions", () => {
  const { db, data, userA } = fixture();
  try {
    const id = saveOrder(db, userA, data);
    assert.equal(getOrder(db, userA, id).amount_paise, 30);
    saveOrder(
      db,
      userA,
      {
        ...data,
        revision: 1,
        items: [{ ...data.items[0], quantity: 2, price: "12.34" }],
      },
      id,
    );
    assert.equal(getOrder(db, userA, id).amount_paise, 2468);
    assert.throws(
      () => saveOrder(db, userA, { ...data, revision: 1 }, id),
      /changed/,
    );
    changeOrder(db, userA, id, "hold", 2, "Needs review");
    assert.equal(getOrder(db, userA, id).status, "unprocessed");
    changeOrder(db, userA, id, "ready", 3, "Corrected");
    const clone = saveOrder(db, userA, {
      ...getOrder(db, userA, id).details,
      reference: "CLONE-1",
    });
    assert.equal(getOrder(db, userA, clone).status, "new");
    changeOrder(db, userA, id, "cancel", 4, "Customer requested cancellation");
    assert.throws(
      () => saveOrder(db, userA, { ...data, revision: 5 }, id),
      /unbooked/,
    );
    assert.equal(orderEvents(db, userA, id).length, 5);
    assert.throws(
      () => saveOrder(db, userA, { ...data, reference: "clone-1" }),
      /already exists/,
    );
  } finally {
    db.close();
  }
});
test("customer isolation covers details, writes, worklists, dashboard and export selection", () => {
  const { db, data, userA, userB, b, wb } = fixture();
  try {
    const id = saveOrder(db, userA, data);
    assert.throws(
      () => getOrder(db, userB, id),
      (e) => e instanceof InputError && e.status === 404,
    );
    assert.throws(() => saveOrder(db, userB, { ...data, reference: "FORGED" }));
    assert.throws(() =>
      saveWarehouse(db, userB, {
        ...contact,
        customer_id: userA.customer_id,
        code: "FORGED",
      }),
    );
    assert.throws(() =>
      saveCustomer(db, userA, { ...contact, email: "forged@example.test" }),
    );
    assert.equal(listOrders(db, userB, new URLSearchParams(), true).total, 0);
    assert.equal(overview(db, 30, "", new Date(), b).orders, 0);
    assert.equal(listOrders(db, userA, new URLSearchParams()).total, 1);
    assert.throws(() => saveOrder(db, userA, { ...data, warehouse_id: wb }));
    assert.throws(
      () => saveOrder(db, { ...staff, role: "viewer" }, data),
      /read-only/,
    );
    assert.throws(
      () => changeOrder(db, userB, id, "cancel", 1, "forged"),
      /not found/,
    );
  } finally {
    db.close();
  }
});
test("validation rejects invalid money, dates, quantities, addresses and archived pickup", () => {
  const { db, data, userA, wa } = fixture();
  try {
    for (const bad of ["-1", "1.001", "1e5", "NaN"])
      assert.throws(() =>
        validateOrder(db, userA, {
          ...data,
          items: [{ ...data.items[0], price: bad }],
        }),
      );
    assert.throws(() =>
      validateOrder(db, userA, { ...data, invoice_date: "2026-02-30" }),
    );
    assert.throws(() =>
      validateOrder(db, userA, {
        ...data,
        recipient: { ...contact, pincode: "000000" },
      }),
    );
    assert.throws(() =>
      validateOrder(db, userA, {
        ...data,
        items: [{ ...data.items[0], quantity: 1.5 }],
      }),
    );
    assert.throws(() =>
      validateOrder(db, userA, {
        ...data,
        packages: [{ ...data.packages[0], weight: "0" }],
      }),
    );
    db.prepare("UPDATE warehouses SET active=0 WHERE id=?").run(wa);
    assert.throws(() => saveOrder(db, userA, data), /active pickup/);
  } finally {
    db.close();
  }
});
test("bulk import previews without writes, reports per-row errors and safely retries", () => {
  const { db, data, userA } = fixture();
  try {
    const row = {
      reference: "IMPORT-1",
      recipient_name: contact.name,
      phone: contact.phone,
      address: contact.address,
      city: contact.city,
      state: contact.state,
      pincode: contact.pincode,
      product: "Shirt",
      sku: "SKU",
      hsn: "6109",
      quantity: "2",
      price: "9.99",
      weight: "0.5",
      length: "10",
      width: "10",
      height: "10",
      invoice_number: "INV-1",
      invoice_date: "2026-11-19",
      payment_mode: "cod",
      carrier: "Blue Dart",
    };
    const payload = {
      customer_id: data.customer_id,
      warehouse_id: data.warehouse_id,
      mapping: Object.fromEntries(importFields.map((f) => [f, f])),
      rows: [
        row,
        { ...row, reference: "IMPORT-2", pincode: "BAD" },
        row,
        { ...row, reference: "IMPORT-3" },
      ],
    };
    const preview = importOrders(db, userA, payload);
    assert.deepEqual(
      preview.map((r) => r.status),
      ["ready", "error", "error", "ready"],
    );
    assert.equal(listOrders(db, userA, new URLSearchParams()).total, 0);
    const imported = importOrders(db, userA, payload, true);
    assert.deepEqual(
      imported.map((r) => r.status),
      ["imported", "error", "error", "imported"],
    );
    assert.ok(
      importOrders(db, userA, payload, true).every((r) => r.status === "error"),
    );
    assert.equal(listOrders(db, userA, new URLSearchParams()).total, 2);
  } finally {
    db.close();
  }
});
test("filters, literal search, paging and formula-safe CSV preserve expected records", () => {
  const { db, data, userA } = fixture();
  try {
    for (let i = 0; i < 23; i++)
      saveOrder(db, userA, {
        ...data,
        reference: "PAGE-" + String(i).padStart(2, "0"),
      });
    assert.equal(listOrders(db, userA, new URLSearchParams()).rows.length, 20);
    assert.equal(
      listOrders(db, userA, new URLSearchParams("page=2")).rows.length,
      3,
    );
    assert.equal(listOrders(db, userA, new URLSearchParams("q=%25")).total, 0);
    assert.equal(
      listOrders(db, userA, new URLSearchParams("payment=cod")).total,
      0,
    );
    assert.equal(
      listOrders(db, userA, new URLSearchParams("sort=reference")).rows[0]
        .reference,
      "PAGE-00",
    );
    assert.throws(() =>
      listOrders(db, userA, new URLSearchParams("from=2026-02-30")),
    );
    assert.match(csv([['=HYPERLINK("bad")', "normal,comma"]]), /"'=HYPERLINK/);
  } finally {
    db.close();
  }
});


test("bulk selection follows visible IDs and invalidates confirmation on revision changes", () => {
  const selected=["a","b"];
  const before=visibleOrderSelection([{id:"a",revision:1},{id:"b",revision:1}],selected);
  const refreshed=visibleOrderSelection([{id:"b",revision:1},{id:"c",revision:1}],selected);
  assert.equal(before.length,2);
  assert.deepEqual(refreshed,[{id:"b",revision:1}]);
  const changed=visibleOrderSelection([{id:"b",revision:2},{id:"c",revision:1}],selected);
  assert.notEqual(JSON.stringify(refreshed),JSON.stringify(changed));
  assert.deepEqual(changed,[{id:"b",revision:2}]);
  assert.deepEqual(visibleOrderSelection([{id:"c",revision:1}],selected),[]);
});

test("unique order & parcel references auto-generate and enforce customer-scoped uniqueness", () => {
  const { db, data, userA, userB, a, b, wb } = fixture();
  try {
    const nums = generateOrderNumbers(db, userA, { customer_id: a });
    assert.match(nums.reference, /^AVN-\d{8}-[A-F0-9]{6}$/);
    assert.match(nums.parcel_reference, /^PRC-\d{8}-[A-F0-9]{6}$/);
    const firstId = saveOrder(db, userA, {
      ...data,
      reference: nums.reference,
      parcel_reference: nums.parcel_reference,
      store_name: "Avon Web",
      shipment_type: "document",
      ewaybill_no: "EWB1234567890",
      ewaybill_date: "2026-12-17",
    });
    const first = getOrder(db, userA, firstId);
    assert.equal(first.parcel_reference, nums.parcel_reference);
    assert.equal((first.details as OrderData).ewaybill_no, "EWB1234567890");
    assert.throws(
      () =>
        saveOrder(db, userA, {
          ...data,
          reference: "OTHER-REF",
          parcel_reference: nums.parcel_reference.toLowerCase(),
        }),
      /parcel reference already exists/i,
    );
    // Customer B may reuse the same parcel reference independently.
    const otherB = saveOrder(db, userB, {
      ...data,
      customer_id: b,
      warehouse_id: wb,
      reference: nums.reference,
      parcel_reference: nums.parcel_reference,
    });
    assert.equal(getOrder(db, userB, otherB).parcel_reference, nums.parcel_reference);
    // Omitting parcel_reference auto-generates a unique one (including on clones).
    const autoId = saveOrder(db, userA, {
      ...data,
      reference: "AUTO-PARCEL-1",
    });
    const autoOrder = getOrder(db, userA, autoId);
    assert.match(autoOrder.parcel_reference, /^PRC-\d{8}-[A-F0-9]{6}$/);
    assert.notEqual(autoOrder.parcel_reference, nums.parcel_reference);
    assert.equal(
      listOrders(db, userA, new URLSearchParams({ q: nums.parcel_reference }))
        .total,
      1,
    );
  } finally {
    db.close();
  }
});

test("Excel bulk template round-trips with UOM conversion, COD boolean and multi-row Order ID grouping", async () => {
  const { db, data, userA } = fixture();
  try {
    const sampleA = bulkTemplateSampleRow("2026-12-17");
    const sampleA2 = [...sampleA];
    sampleA2[3] = "SHIRT-02";
    sampleA2[4] = "Linen Trouser";
    sampleA2[6] = 600; // 600 g -> 0.6 kg
    sampleA2[7] = "g";
    sampleA2[12] = 10; // 10 in -> 25.4 cm
    sampleA2[13] = 8;
    sampleA2[14] = 4;
    sampleA2[15] = "in";
    sampleA2[66] = 600;
    sampleA2[67] = 10;
    sampleA2[68] = 8;
    sampleA2[69] = 4;
    sampleA2[72] = 1.75; // Always kg, even when Weight UOM is g.
    sampleA2[18] = "2"; // Box 2 -> adds a 2nd package
    sampleA2[20] = sampleA[20]; // Payment mode belongs to the whole order.
    const sampleB = bulkTemplateSampleRow("2026-12-17");
    sampleB[1] = "AVN-1002";
    sampleB[17] = "PRC-1002";
    sampleB[20] = "TRUE";
    const blankRef = bulkTemplateSampleRow("2026-12-17");
    blankRef[1] = "";
    const blankRef2 = bulkTemplateSampleRow("2026-12-17");
    blankRef2[1] = "";

    const buffer = await excel([
      {
        name: "bulk_upload",
        rows: [Array.from(bulkExcelHeaders), sampleA, sampleA2, sampleB, blankRef, blankRef2],
      },
    ], bulkOrderOptions);
    const table = await readSheet(buffer);
    assert.deepEqual(table[0].slice(71), ["Shipment Mode", "Volumetric Weight (kg)"]);
    const headers = table[0].map((v) => String(v ?? "").trim());
    const rows = table.slice(1).map((r) =>
      Object.fromEntries(headers.map((h, i) => [h, String(r[i] ?? "")])),
    );

    const preview = importOrders(db, userA, {
      customer_id: data.customer_id,
      warehouse_id: data.warehouse_id,
      mapping: bulkExcelPresetMapping,
      rows,
      group_by_order: true,
    });
    assert.deepEqual(
      preview.map((r) => r.status),
      ["ready", "ready", "ready", "error", "error"],
    );
    // Blank references must report required, never duplicate.
    assert.match(preview[3].message, /required/i);
    assert.match(preview[4].message, /required/i);

    const imported = importOrders(
      db,
      userA,
      {
        customer_id: data.customer_id,
        warehouse_id: data.warehouse_id,
        mapping: bulkExcelPresetMapping,
        rows,
        group_by_order: true,
      },
      true,
    );
    assert.equal(imported[0].status, "imported");
    assert.equal(imported[0].id, imported[1].id);
    const combined = getOrder(db, userA, imported[0].id!);
    assert.equal(combined.parcel_reference, "PRC-1001");
    assert.equal(combined.details?.shipment_mode, "Surface");
    assert.deepEqual(combined.details?.packages.map(p => p.volumetric_kg), ["0.6", "1.75"]);
    assert.equal((combined.details as OrderData).items.length, 2);
    assert.equal((combined.details as OrderData).packages.length, 2);
    assert.equal((combined.details as OrderData).packages[1].weight, "0.6");
    assert.equal((combined.details as OrderData).packages[1].length, "25.4");
    const codOrder = getOrder(db, userA, imported[2].id!);
    assert.equal(codOrder.payment_mode, "cod");
    assert.equal(codOrder.parcel_reference, "PRC-1002");

    // Regressions: unknown country names and unsupported currencies must fail cleanly,
    // blank shipment_type defaults to parcel, and invalid tax reports field label.
    const badCountry = Object.fromEntries(headers.map((h, i) => [h, String(sampleB[i] ?? "")]));
    badCountry["Order ID"] = "AVN-BAD-COUNTRY";
    badCountry["Parcel Reference No"] = "PRC-BAD-COUNTRY";
    badCountry["Receiver Country Code"] = "JAPAN";
    const badCurrency = Object.fromEntries(headers.map((h, i) => [h, String(sampleB[i] ?? "")]));
    badCurrency["Order ID"] = "AVN-BAD-CURR";
    badCurrency["Parcel Reference No"] = "PRC-BAD-CURR";
    badCurrency["Receiver Country Code"] = "GB";
    badCurrency["Order Currency"] = "JPY";
    const badCheck = importOrders(db, userA, {
      customer_id: data.customer_id,
      warehouse_id: data.warehouse_id,
      mapping: bulkExcelPresetMapping,
      rows: [badCountry, badCurrency],
    });
    assert.equal(badCheck[0].status, "error");
    assert.match(badCheck[0].message, /country/i);
    assert.equal(badCheck[1].status, "error");
    assert.match(badCheck[1].message, /currency/i);
    assert.equal(
      validateOrder(db, userA, { ...data, shipment_type: "" }).data.shipment_type,
      undefined,
    );
    assert.throws(
      () =>
        validateOrder(db, userA, {
          ...data,
          items: [{ ...data.items[0], tax: "-1" }],
        }),
      /Product tax/i,
    );
  } finally {
    db.close();
  }
});

function bulkRow(fields: Record<string, string> = {}) {
  const sample = bulkTemplateSampleRow("2026-12-17");
  return {
    ...Object.fromEntries(bulkExcelHeaders.map((key, i) => [key, String(sample[i])])),
    ...fields,
  };
}
function groupedInput(data: OrderData, ...rows: Record<string, string>[]) {
  return {
    customer_id: data.customer_id, warehouse_id: data.warehouse_id,
    mapping: bulkExcelPresetMapping, group_by_order: true, rows,
  };
}

test("ten boxes import with one mode, shared box rows, and legacy Excel headers", async () => {
  const {db, userA, data} = fixture();
  try {
    const rows = Array.from({length: 10}, (_, i) => bulkRow({
      "Box No": String(i + 1), "Shipment Mode": i === 3 ? "train" : "",
      "Volumetric Weight (kg)": String(i + 1),
    }));
    rows.unshift({...rows[0], "Volumetric Weight (kg)": ""});
    const buffer = await excel([{name: "bulk_upload", rows: [
      [...bulkExcelHeaders], ...rows.map(row => bulkExcelHeaders.map(h => row[h])),
    ]}], bulkOrderOptions);
    const [headers, ...lines] = await readSheet(buffer);
    const input = groupedInput(data, ...lines.map(line => Object.fromEntries(
      headers.map((h, i) => [String(h), String(line[i] ?? "")]),
    )));
    assert.ok(importOrders(db, userA, input).every(r => r.status === "ready"));
    const saved = importOrders(db, userA, input, true);
    assert.ok(saved.every(r => r.status === "imported" && r.id === saved[0].id));
    const order = getOrder(db, userA, saved[0].id!).details!;
    assert.equal(order.shipment_mode, "Train");
    assert.equal(order.items.length, 11);
    assert.deepEqual(order.packages.map(p => p.volumetric_kg), rows.slice(1).map(r => r["Volumetric Weight (kg)"]));
    assert.equal(packageWeights(order.packages).volumetricKg, 55);

    const old = bulkRow({"Order ID": "OLD-01", "Parcel Reference No": "OLD-PARCEL"});
    const legacy = Object.fromEntries(bulkExcelHeaders.slice(0, 71).map(h => [h, old[h]]));
    const [result] = importOrders(db, userA, groupedInput(data, legacy), true);
    assert.equal(result.status, "imported", result.message);
    const original = getOrder(db, userA, result.id!).details!;
    assert.equal(original.shipment_mode, undefined);
    assert.equal(packageWeights(original.packages).volumetricKg, 0.6);
  } finally { db.close(); }
});

for (const field of [
  ["Shipment Mode", "Train"], ["Shipment Mode", "invalid"],
  ["Volumetric Weight (kg)", "1.25"], ["Volumetric Weight (kg)", "0"],
  ["Volumetric Weight (kg)", "1.2345"],
  ["Receiver Street1", "Another street"], ["Parcel Weight", "2"],
  ["Weight UOM", "bad"], ["Is COD Order", "TRUE"], ["Order Total Amount", "1"],
  ["Quantity", "0x10"], ["Order Currency", "USD"], ["Product Currency", "USD"],
  ["Parcel Reference No", "other"], ["Dimensions UOM", "bad"],
]) {
  test("reject whole order on inconsistent " + field[0], () => {
    const {db, userA, data} = fixture();
    try {
      const bad = bulkRow({[field[0]]: field[1], "Order ID": " avn-1001 "});
      for (const rows of [[bad, bulkRow()], [bulkRow(), bad]]) {
        for (const commit of [false, true]) {
          const result = importOrders(db, userA, groupedInput(data, ...rows), commit);
          assert.deepEqual(result.map(r => r.status), ["error", "error"]);
          assert.equal(result[0].message, result[1].message);
        }
      }
      assert.equal(db.prepare("SELECT count(*) n FROM orders").get()!.n, 0);
    } finally { db.close(); }
  });
}

test("international import honors a later declared amount and sums only when absent", () => {
  const {db, userA, data} = fixture();
  try {
    const row = bulkRow({"Receiver Country Code":"GB", "Order Total Amount":"", HSN: "6109"});
    for (const amount of ["5000", ""]) {
      const rows = [row, {...row, "Order Total Amount": amount}].map(r => ({
        ...r, "Order ID": "ORDER-" + (amount || "SUM"), "Parcel Reference No": "",
      }));
      const result = importOrders(db, userA, groupedInput(data, ...rows), true);
      assert.equal(result[0].status, "imported", result[0].message);
      const saved = getOrder(db, userA, result[0].id!).details as OrderData;
      assert.equal(Number(saved.shipping?.declared_value), amount ? 5000 : 1998);
    }
  } finally { db.close(); }
});

test("preview protects complete groups, source revisions and repeat requests", () => {
  const {db, data, userA} = fixture();
  try {
    const input = groupedInput(data, bulkRow(), bulkRow({"Box No":"2"}));
    const preview = () => importOrders(db, userA, input).map(r => r.preview_key);
    const keys = preview();
    assert.ok(keys[0] && keys[0] === keys[1]);
    const commit = (preview_keys: (string | undefined)[], rows = input.rows) =>
      importOrders(db, userA, {...input, rows, preview_keys}, true);
    assert.match(commit(keys.slice(0,1), input.rows.slice(0,1))[0].message, /changed/);
    assert.match(commit(keys, [bulkRow(), bulkRow({"Box No":"2", Quantity:"3"})])[0].message, /changed/);
    db.prepare("UPDATE warehouses SET revision=revision+1 WHERE id=?").run(data.warehouse_id);
    assert.match(commit(keys)[0].message, /changed/);
    const next = preview();
    db.prepare("UPDATE customers SET revision=revision+1 WHERE id=?").run(data.customer_id);
    assert.match(commit(next)[0].message, /changed/);
    const final = preview();
    const saved = commit(final);
    assert.equal(saved[0].status, "imported");
    assert.equal(commit(final)[0].existing_id, saved[0].id);
    assert.equal(db.prepare("SELECT count(*) n FROM orders").get()!.n, 1);
  } finally { db.close(); }
});

test("group limits, shared parcel conflicts and unaffected orders", () => {
  const {db, data, userA} = fixture();
  try {
    const tooMany = Array.from({length:101}, () => bulkRow());
    const result = importOrders(db, userA, groupedInput(data, ...tooMany), true);
    assert.equal(result.length, tooMany.length);
    assert.ok(result.every(r => r.status === "error"));
    const other = bulkRow({"Order ID":"INDEPENDENT", "Parcel Reference No":"OTHER"});
    const mixed = groupedInput(data, bulkRow(), other, bulkRow({"Order ID":"DIFFERENT"}));
    assert.deepEqual(importOrders(db, userA, mixed, true).map(r => r.status), ["error","imported","error"]);
    assert.equal(db.prepare("SELECT count(*) n FROM orders").get()!.n, 1);
  } finally { db.close(); }
});
