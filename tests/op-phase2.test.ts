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
  changeOrder,
  getOrder,
  orderInvoices,
  type OrderData,
} from "../lib/orders.ts";
import {
  saveAddress,
  listAddresses,
  savePackage,
  listPackages,
  saveSku,
  listSkus,
  importSkus,
} from "../lib/catalogs.ts";
import {
  saveAllocationRule,
  evaluateAllocation,
  applyAllocationPreview,
  allocationRuleHistory,
} from "../lib/allocation.ts";
import {
  loadComposerBatch,
  releaseHeldOrders,
  composerBulkUpdate,
  composerQuoteBatch,
  composerBookBatch,
  composerReconcileRow,
  composerRequoteRow,
} from "../lib/composer.ts";
import { importOrders } from "../lib/imports.ts";
import { transformOrder } from "../lib/dispatch.ts";
import { bulkTagOrders } from "../lib/trips.ts";
import { saveProfile } from "../lib/rate-cards.ts";
import { quoteShipment, bookShipment, shipmentDetail } from "../lib/shipping.ts";
import { businessDate, packageWeights } from "../lib/order-format.ts";

function staff(role: "admin" | "operator" | "viewer" = "admin"): User {
  return {
    id: role,
    email: `${role}@avon.local`,
    name: `Avon ${role}`,
    role,
    customer_id: null,
  };
}

function shopUser(
  id: string,
  customerId: string,
  role: "operator" | "viewer" = "operator",
): User {
  return {
    id,
    email: `${id}@shop.test`,
    name: `Shop ${id}`,
    role,
    customer_id: customerId,
  };
}

function baseOrder(
  customerId: string,
  warehouseId: string,
  overrides: Record<string, unknown> = {},
) {
  const today = businessDate();
  return {
    reference: "P2-ORD-001",
    customer_id: customerId,
    warehouse_id: warehouseId,
    payment_mode: "prepaid",
    recipient: {
      name: "Meera Nair",
      phone: "+919876543210",
      address: "18 Linking Road",
      city: "Mumbai",
      state: "Maharashtra",
      pincode: "400050",
      email: "meera@example.test",
    },
    items: [
      {
        name: "Linen Shirt",
        sku: "SKU-LINEN-1",
        hsn: "62052000",
        quantity: 2,
        price: "100.25",
        weight: "0.25",
        length: "18",
        width: "14",
        height: "3",
        description: "Woven linen shirt",
      },
      {
        name: "Silk Scarf",
        sku: "SKU-SCARF-2",
        hsn: "62141010",
        quantity: 1,
        price: "49.50",
        weight: "0.1",
      },
    ],
    packages: [{ weight: "0.8", length: "25", width: "20", height: "10" }],
    invoice_number: "INV-P2-01",
    invoice_date: today,
    carrier: "Blue Dart",
    store_name: "Avon Store",
    notes: "Synthetic Phase 2 order",
    ...overrides,
  };
}

async function setupShops() {
  const db = openDatabase(":memory:");
  await seed(db);
  const admin = staff("admin");
  const operator = staff("operator");
  const viewer = staff("viewer");

  const shopA = saveCustomer(db, admin, {
    name: "Alpha Apparel",
    email: "ops@alpha.test",
    phone: "+919810000001",
    address: "11 Textile Park",
    city: "Bengaluru",
    state: "Karnataka",
    pincode: "560001",
  });
  const whA1 = saveWarehouse(db, admin, {
    customer_id: shopA,
    name: "Alpha BLR Primary",
    code: "ALPHA-BLR",
    phone: "+919810000001",
    address: "11 Textile Park",
    city: "Bengaluru",
    state: "Karnataka",
    pincode: "560001",
  });
  const whA2 = saveWarehouse(db, admin, {
    customer_id: shopA,
    name: "Alpha MUM West",
    code: "ALPHA-MUM",
    phone: "+919810000002",
    address: "22 MIDC",
    city: "Mumbai",
    state: "Maharashtra",
    pincode: "400093",
  });

  const shopB = saveCustomer(db, admin, {
    name: "Beta Home",
    email: "ops@beta.test",
    phone: "+919820000001",
    address: "55 Industrial Area",
    city: "Delhi",
    state: "Delhi",
    pincode: "110001",
  });
  const whB1 = saveWarehouse(db, admin, {
    customer_id: shopB,
    name: "Beta DEL Hub",
    code: "BETA-DEL",
    phone: "+919820000001",
    address: "55 Industrial Area",
    city: "Delhi",
    state: "Delhi",
    pincode: "110001",
  });

  db.prepare(
    "INSERT INTO users(id,email,name,role,password_hash,created_at,customer_id) VALUES (?,?,?,?,?,?,?)",
  ).run("op-a", "op@alpha.test", "Alpha Op", "operator", "x", Date.now(), shopA);
  db.prepare(
    "INSERT INTO users(id,email,name,role,password_hash,created_at,customer_id) VALUES (?,?,?,?,?,?,?)",
  ).run("vw-a", "vw@alpha.test", "Alpha View", "viewer", "x", Date.now(), shopA);
  db.prepare(
    "INSERT INTO users(id,email,name,role,password_hash,created_at,customer_id) VALUES (?,?,?,?,?,?,?)",
  ).run("op-b", "op@beta.test", "Beta Op", "operator", "x", Date.now(), shopB);

  return {
    db,
    admin,
    operator,
    viewer,
    shopA,
    whA1,
    whA2,
    shopB,
    whB1,
    opA: shopUser("op-a", shopA, "operator"),
    vwA: shopUser("vw-a", shopA, "viewer"),
    opB: shopUser("op-b", shopB, "operator"),
  };
}

test("Tests 1–6: domestic prepaid, COD, multiple invoices, package catalog snapshot immutability, isolated SKU-HSN & address roles", async () => {
  const { db, shopA, whA1, shopB, whB1, opA, vwA, opB } = await setupShops();
  try {
    // TEST 5: SKU-HSN isolation + leading zeroes + bulk import conflicts
    saveSku(db, opA, {
      customer_id: shopA,
      sku: "SHARED-SKU-01",
      product_name: "Dairy Mix A",
      hsn: "040210",
      default_weight_kg: "0.45",
      length_cm: "15",
      width_cm: "10",
      height_cm: "8",
    });
    saveSku(db, opB, {
      customer_id: shopB,
      sku: "SHARED-SKU-01",
      product_name: "Ceramic Cup B",
      hsn: "01012100",
      default_weight_kg: "0.60",
    });
    const skusA = listSkus(db, opA);
    const skusB = listSkus(db, opB);
    assert.equal(skusA.length, 1);
    assert.equal(skusA[0].hsn, "040210"); // leading zero preserved!
    assert.equal(skusB.length, 1);
    assert.equal(skusB[0].hsn, "01012100");
    // Conflict preview blocks silent overwrite until overwrite=true
    const skuPrev = importSkus(
      db,
      opA,
      {
        customer_id: shopA,
        overwrite: false,
        rows: [
          { sku: "SHARED-SKU-01", product_name: "Dairy Mix A", hsn: "62052000" },
          { sku: "NEW-SKU-02", product_name: "Tea Pack", hsn: "090210" },
        ],
      },
      false,
    );
    assert.equal(skuPrev.summary.conflicts, 1);
    assert.equal(skuPrev.summary.ready, 1);
    assert.throws(
      () => saveSku(db, vwA, { customer_id: shopA, sku: "NO", product_name: "No" }),
      /read-only/i,
    );

    // TEST 6: Saved delivery, seller & RTO addresses + deactivation blocks new bookings
    const rtoSaved = saveAddress(db, opA, {
      customer_id: shopA,
      label: "Central RTO Hub",
      role: "rto",
      is_default: 1,
      contact_name: "RTO Desk",
      company_name: "Alpha Returns",
      line1: "Plot 99 Inspection Yard",
      city: "Bengaluru",
      state: "Karnataka",
      pincode: "560048",
      phone: "+919810000099",
      tax_id: "29ABCDE1234F1Z5",
    });
    const delSaved = saveAddress(db, opA, {
      customer_id: shopA,
      label: "Mumbai Flagship",
      role: "delivery",
      is_default: 1,
      contact_name: "Store Manager",
      line1: "45 Bandra West",
      city: "Mumbai",
      state: "Maharashtra",
      pincode: "400050",
      phone: "+919820000050",
    });
    assert.equal(listAddresses(db, opB).length, 0); // Customer B cannot see A's addresses

    // TEST 4: Package catalogue + tare validation
    const pkgSaved = savePackage(db, opA, {
      customer_id: shopA,
      name: "Medium Carton",
      code: "BOX-M",
      package_type: "box",
      length_cm: "30",
      width_cm: "20",
      height_cm: "15",
      tare_kg: "0.2",
      max_kg: "10",
      is_default: 1,
    });
    assert.equal(listPackages(db, opB).length, 0);

    // TEST 1 & 3: Domestic prepaid multi-product + multi-invoice order with saved RTO & box
    const today = businessDate();
    const orderId = saveOrder(
      db,
      opA,
      baseOrder(shopA, whA1, {
        reference: "P2-MULTI-INV-1",
        rto_address_id: rtoSaved.id,
        delivery_address_id: delSaved.id,
        packages: [
          {
            weight: "1.2",
            length: "30",
            width: "20",
            height: "15",
            package_id: pkgSaved.id,
            tare_kg: "0.2",
            weight_basis: "gross",
          },
        ],
        invoices: [
          {
            invoice_number: "INV-A-01",
            invoice_date: today,
            amount: "200.50",
            currency: "INR",
            ewaybill_no: "EWB1001",
            ewaybill_date: today,
          },
          {
            invoice_number: "INV-A-02",
            invoice_date: today,
            amount: "49.50",
            currency: "INR",
          },
        ],
      }),
    );
    const savedOrder = getOrder(db, opA, orderId);
    assert.equal(savedOrder.amount_paise, 25000); // 2*100.25 + 49.50 = 250.00 INR exact!
    const invRows = orderInvoices(db, opA, orderId);
    assert.equal(invRows.length, 2);
    assert.equal(
      invRows.reduce((s, r) => s + r.amount_paise, 0),
      25000,
    );

    // Reject mixed currencies & duplicate invoice numbers
    assert.throws(
      () =>
        saveOrder(
          db,
          opA,
          baseOrder(shopA, whA1, {
            reference: "P2-BAD-CURR",
            shipping: {
              country: "US",
              currency: "USD",
              declared_value: "50",
              purpose: "sale",
              incoterm: "DAP",
              description: "Shirts",
              appointment_date: "",
              appointment_time: "",
              timezone: "Asia/Kolkata",
            },
            recipient: {
              name: "US Buyer",
              phone: "+14155550100",
              address: "1 Main St",
              city: "Austin",
              state: "TX",
              pincode: "78701",
            },
            invoices: [
              { invoice_number: "I1", invoice_date: today, amount: "25.00", currency: "USD" },
              { invoice_number: "I2", invoice_date: today, amount: "25.00", currency: "EUR" },
            ],
          }),
        ),
      /incompatible currencies/i,
    );

    // Book shipment -> verify frozen RTO snapshot & box dimensions survive catalog edits & deactivation!
    const q = quoteShipment(db, opA, { order_id: orderId, mode: "simulator" });
    const booked = bookShipment(db, opA, {
      quote_id: q.quotes[0].id,
      request_key: "p2_hist_immut_key",
      mode: "simulator",
    });
    assert.equal(booked.state, "booked");

    // Edit package dimensions & deactivate RTO address AFTER booking
    savePackage(db, opA, {
      id: pkgSaved.id,
      revision: 1,
      customer_id: shopA,
      name: "Medium Carton",
      code: "BOX-M",
      package_type: "box",
      length_cm: "50",
      width_cm: "40",
      height_cm: "30",
      tare_kg: "0.5",
      max_kg: "20",
      active: 1,
    });
    saveAddress(db, opA, {
      id: rtoSaved.id,
      revision: 1,
      customer_id: shopA,
      label: "Central RTO Hub",
      role: "rto",
      contact_name: "RTO Desk Updated",
      line1: "New Yard",
      city: "Pune",
      state: "Maharashtra",
      pincode: "411001",
      phone: "+919810000099",
      active: 0,
    });

    // Historical shipment snapshot MUST remain unchanged (30x20x15, Bengaluru 560048)
    const detail = shipmentDetail(db, opA, booked.id!);
    assert.equal(detail.shipment.snapshot.order.packages[0].length, "30");
    assert.equal(detail.shipment.snapshot.rto?.pincode, "560048");
    assert.equal(detail.shipment.snapshot.order.invoices?.length, 2);

    // Deactivated RTO address MUST be blocked for new orders
    assert.throws(
      () =>
        saveOrder(
          db,
          opA,
          baseOrder(shopA, whA1, {
            reference: "P2-INACTIVE-RTO",
            rto_address_id: rtoSaved.id,
          }),
        ),
      /deactivated rto address/i,
    );

    // TEST 2: COD order with distinct COD collection amount
    const codId = saveOrder(
      db,
      opA,
      baseOrder(shopA, whA1, {
        reference: "P2-COD-01",
        payment_mode: "cod",
        cod_amount: "200.00",
      }),
    );
    const codOrd = getOrder(db, opA, codId);
    assert.equal(codOrd.payment_mode, "cod");
    assert.equal(codOrd.amount_paise, 25000);
    assert.equal((codOrd.details as OrderData).cod_amount, "200.00");
    assert.equal(
      packageWeights([{ weight: "0.8", length: "30", width: "20", height: "15" }])
        .chargeableKg,
      2,
    );
  } finally {
    db.close();
  }
});

test("Tests 7 & 8: prioritized warehouse/package/carrier allocation rules, fallback provenance & stale preview rejection", async () => {
  const { db, admin, shopA, whA1, whA2, opA, vwA } = await setupShops();
  try {
    const pkg = savePackage(db, opA, {
      customer_id: shopA,
      name: "Apparel Box S",
      code: "APP-S",
      length_cm: "28",
      width_cm: "22",
      height_cm: "10",
      tare_kg: "0.15",
      max_kg: "5",
    });

    // Manual rate card for DTDC only so fallback provenance is observable!
    saveProfile(db, admin, {
      kind: "rate",
      customer_id: shopA,
      name: "DTDC Mumbai Manual Card",
      priority: 10,
      active: 1,
      country: "IN",
      prefix: "400",
      carrier: "DTDC",
      service: "West Air",
      base: "80.00",
      per_kg: "25.00",
      max_kg: "50",
      eta_days: "2",
    });

    // Two conflicting warehouse rules (priority 10 vs priority 50)
    const whRuleHigh = saveAllocationRule(db, admin, {
      rule_type: "warehouse",
      customer_id: shopA,
      name: "Mumbai West Hub",
      priority: 10,
      active: 1,
      conditions: { pin_prefix: "400" },
      action: { warehouse_id: whA2 },
    });
    saveAllocationRule(db, admin, {
      rule_type: "warehouse",
      customer_id: shopA,
      name: "Fallback BLR Hub",
      priority: 50,
      active: 1,
      conditions: { state: "Maharashtra" },
      action: { warehouse_id: whA1 },
    });

    // Package rule matching SKU-LINEN-1
    saveAllocationRule(db, admin, {
      rule_type: "package",
      customer_id: shopA,
      name: "Linen Box",
      priority: 10,
      active: 1,
      conditions: { sku: "SKU-LINEN-1", max_weight_kg: 5 },
      action: { package_id: pkg.id },
    });

    // Carrier rule with primary Blue Dart (unavailable on manual card) -> fallback DTDC!
    saveAllocationRule(db, admin, {
      rule_type: "carrier",
      customer_id: shopA,
      name: "West Priority Chain",
      priority: 10,
      active: 1,
      conditions: { pin_prefix: "400", payment_mode: "prepaid" },
      action: {
        strategy: "fallback",
        carrier: "Blue Dart",
        fallback_carriers: ["DTDC", "Delhivery"],
      },
    });

    const ordId = saveOrder(db, opA, baseOrder(shopA, whA1, { reference: "RULE-ORD-1" }));

    // Preview must explain winner, conflicts, fallback & manual rate card provenance without mutating order!
    const prev = evaluateAllocation(db, opA, ordId, { includeQuotes: true });
    assert.equal(prev.stages.warehouse.winner?.id, whRuleHigh.id);
    assert.equal(prev.stages.warehouse.conflicts.length, 1);
    assert.equal(prev.proposed.warehouse_id, whA2);
    assert.equal(prev.proposed.packages[0].length, "28");
    assert.equal(prev.proposed.recommended_quote?.carrier, "DTDC");
    assert.equal(prev.proposed.recommended_quote?.provenance, "manual_rate_card");
    assert.equal(getOrder(db, opA, ordId).warehouse_id, whA1); // preview did NOT mutate!

    assert.throws(() => saveAllocationRule(db, admin, {
      id: whRuleHigh.id, revision: whRuleHigh.revision, customer_id: shopA,
      rule_type: "package", name: "Changed type", priority: 10, active: 1,
      conditions: { sku: "SKU-LINEN-1" }, action: { package_id: pkg.id },
    }), /Rule type cannot be changed/);

    // TEST 8: Modify winning rule AFTER preview -> stale preview MUST be rejected with 409!
    saveAllocationRule(db, admin, {
      id: whRuleHigh.id,
      revision: whRuleHigh.revision,
      rule_type: "warehouse",
      customer_id: shopA,
      name: "Mumbai West Hub Revised",
      priority: 10,
      active: 1,
      conditions: { pin_prefix: "400" },
      action: { warehouse_id: whA2 },
    });
    assert.equal(allocationRuleHistory(db, admin, whRuleHigh.id).length, 2);
    assert.throws(
      () =>
        applyAllocationPreview(db, opA, {
          order_id: ordId,
          preview_token: prev.preview_token,
        }),
      /changed since preview/i,
    );

    // Fresh preview succeeds and applies cleanly; viewer blocked from saving/applying rules
    const fresh = evaluateAllocation(db, opA, ordId, { includeQuotes: false });
    assert.throws(
      () =>
        applyAllocationPreview(db, vwA, {
          order_id: ordId,
          preview_token: fresh.preview_token,
        }),
      /read-only/i,
    );
    applyAllocationPreview(db, opA, {
      order_id: ordId,
      include_quotes: false,
      preview_token: fresh.preview_token,
    });
    assert.equal(getOrder(db, opA, ordId).warehouse_id, whA2);
  } finally {
    db.close();
  }
});

test("Tests 9 & 20: bulk multi-invoice import with SKU conflict warning & manual-vs-imported order parity", async () => {
  const { db, shopA, whA1, opA } = await setupShops();
  try {
    saveSku(db, opA, {
      customer_id: shopA,
      sku: "PARITY-SKU",
      product_name: "Parity Tee",
      hsn: "040210",
      default_weight_kg: "0.3",
    });
    const pkg = savePackage(db, opA, {
      customer_id: shopA,
      name: "Parity Box",
      code: "PBOX-1",
      length_cm: "25",
      width_cm: "20",
      height_cm: "10",
      tare_kg: "0.1",
      max_kg: "10",
    });
    const rto = saveAddress(db, opA, {
      customer_id: shopA,
      label: "Parity RTO",
      role: "rto",
      contact_name: "RTO Lead",
      line1: "9 Return Lane",
      city: "Bengaluru",
      state: "Karnataka",
      pincode: "560001",
      phone: "+919810000011",
    });

    const today = businessDate();
    const mapping = {
      reference: "Order ID",
      recipient_name: "Receiver",
      phone: "Phone",
      address: "Address",
      city: "City",
      state: "State",
      pincode: "PIN",
      product: "Product",
      sku: "SKU",
      hsn: "HSN",
      quantity: "Qty",
      price: "Price",
      weight: "BoxWeight",
      package_code: "PkgCode",
      rto_address_label: "RTO",
      invoice_number: "InvNo",
      invoice_date: "InvDate",
      invoice_value: "InvVal",
      payment_mode: "Payment",
      carrier: "Carrier",
    };

    const importRows = [
      {
        "Order ID": "IMP-PARITY-1",
        Receiver: "Kiran Rao",
        Phone: "+919876543210",
        Address: "10 Main Rd",
        City: "Mumbai",
        State: "Maharashtra",
        PIN: "400001",
        Product: "Parity Tee",
        SKU: "PARITY-SKU",
        HSN: "", // auto-filled from SKU catalog -> 040210!
        Qty: "2",
        Price: "150.25",
        BoxWeight: "1.0",
        PkgCode: "PBOX-1",
        RTO: "Parity RTO",
        InvNo: "IMP-INV-1",
        InvDate: today,
        InvVal: "300.50",
        Payment: "prepaid",
        Carrier: "Blue Dart",
      },
      {
        "Order ID": "IMP-PARITY-1",
        Receiver: "Kiran Rao",
        Phone: "+919876543210",
        Address: "10 Main Rd",
        City: "Mumbai",
        State: "Maharashtra",
        PIN: "400001",
        Product: "Extra Cap",
        SKU: "PARITY-SKU",
        HSN: "65050090", // conflicts with saved 040210 -> kept + warning!
        Qty: "1",
        Price: "99.50",
        BoxWeight: "1.0",
        PkgCode: "PBOX-1",
        RTO: "Parity RTO",
        InvNo: "IMP-INV-2",
        InvDate: today,
        InvVal: "99.50",
        Payment: "prepaid",
        Carrier: "Blue Dart",
      },
    ];

    for (const [payment, amount] of [["cod", "0"], ["prepaid", "10"]]) {
      const [invalid] = importOrders(db, opA, {
        customer_id: shopA, warehouse_id: whA1,
        mapping: { ...mapping, cod_amount: "Collect" },
        rows: [{ ...importRows[0], Payment: payment, Collect: amount }],
      }, false);
      assert.equal(invalid.status, "error");
      assert.match(invalid.message, /COD/i);
    }
    const preview = importOrders(
      db,
      opA,
      {
        customer_id: shopA,
        warehouse_id: whA1,
        mapping,
        group_by_order: true,
        rows: importRows,
      },
      false,
    );
    assert.equal(preview[0].status, "ready");
    assert.ok(preview[0].warnings?.some((w) => w.includes("040210")));

    const committed = importOrders(
      db,
      opA,
      {
        customer_id: shopA,
        warehouse_id: whA1,
        mapping,
        group_by_order: true,
        rows: importRows,
        preview_keys: preview.map((r) => r.preview_key),
      },
      true,
    );
    assert.equal(committed[0].status, "imported");
    const impOrder = getOrder(db, opA, committed[0].id!);
    const impInvs = orderInvoices(db, opA, impOrder.id);
    assert.equal(impInvs.length, 2);
    assert.equal(impOrder.amount_paise, 40000); // 2*150.25 + 99.50 = 400.00 INR
    assert.equal((impOrder.details as OrderData).items[0].hsn, "040210");
    assert.equal((impOrder.details as OrderData).items[1].hsn, "65050090");

    // TEST 20: Create equivalent manual order & assert identical totals, classification, weights & booking inputs
    const manualId = saveOrder(db, opA, {
      reference: "MAN-PARITY-1",
      customer_id: shopA,
      warehouse_id: whA1,
      rto_address_id: rto.id,
      payment_mode: "prepaid",
      recipient: {
        name: "Kiran Rao",
        phone: "+919876543210",
        address: "10 Main Rd",
        city: "Mumbai",
        state: "Maharashtra",
        pincode: "400001",
      },
      items: [
        { name: "Parity Tee", sku: "PARITY-SKU", hsn: "040210", quantity: 2, price: "150.25", weight: "0.3" },
        { name: "Extra Cap", sku: "PARITY-SKU", hsn: "65050090", quantity: 1, price: "99.50", weight: "0.3" },
      ],
      packages: [
        { weight: "1.0", length: "25", width: "20", height: "10", package_id: pkg.id, tare_kg: "0.1", weight_basis: "gross", box_type: "Parity Box" },
        { weight: "1.0", length: "25", width: "20", height: "10", package_id: pkg.id, tare_kg: "0.1", weight_basis: "gross", box_type: "Parity Box" },
      ],
      invoices: [
        { invoice_number: "IMP-INV-1", invoice_date: today, amount: "300.50", currency: "INR" },
        { invoice_number: "IMP-INV-2", invoice_date: today, amount: "99.50", currency: "INR" },
      ],
      invoice_number: "IMP-INV-1",
      invoice_date: today,
      carrier: "Blue Dart",
      notes: "",
    });
    const manOrder = getOrder(db, opA, manualId);
    assert.equal(impOrder.amount_paise, manOrder.amount_paise);
    assert.deepEqual(
      (impOrder.details as OrderData).items.map((i) => [i.sku, i.hsn, i.quantity, i.price]),
      (manOrder.details as OrderData).items.map((i) => [i.sku, i.hsn, i.quantity, i.price]),
    );
    const qImp = quoteShipment(db, opA, { order_id: impOrder.id, mode: "simulator" });
    const qMan = quoteShipment(db, opA, { order_id: manOrder.id, mode: "simulator" });
    assert.equal(qImp.quotes[0].price_paise, qMan.quotes[0].price_paise);
    assert.equal(qImp.quotes[0].chargeable_kg, qMan.quotes[0].chargeable_kg);
    assert.deepEqual(qImp.snapshot.rto, qMan.snapshot.rto);
  } finally {
    db.close();
  }
});

test("Tests 10–14: multi-shipment composer, mixed eligibility, lost response reconciliation, expired quote & customer switch", async () => {
  const { db, shopA, whA1, whA2, shopB, opA, opB } = await setupShops();
  try {
    const readyId = saveOrder(db, opA, baseOrder(shopA, whA1, { reference: "CMP-READY-1" }));
    const heldId = saveOrder(db, opA, baseOrder(shopA, whA1, { reference: "CMP-HELD-2" }));
    changeOrder(db, opA, heldId, "hold", 1, "Waiting verification");
    const oversizeId = saveOrder(
      db,
      opA,
      baseOrder(shopA, whA1, {
        reference: "CMP-OVER-3",
        packages: [{ weight: "150", length: "80", width: "60", height: "50" }],
      }),
    );
    const cancelledId = saveOrder(db, opA, baseOrder(shopA, whA1, { reference: "CMP-CANC-4" }));
    changeOrder(db, opA, cancelledId, "cancel", 1, "Cancelled by buyer");

    // TEST 14: Customer B cannot load Customer A's Phase 1 contract (scope mismatch -> 409)
    assert.throws(
      () =>
        loadComposerBatch(db, opB, {
          from_contract: true,
          version: 1,
          scope_customer: shopA,
          order_ids: [readyId],
        }),
      /customer context changed/i,
    );
    // Even if Customer B forges scope_customer=shopB, Customer A's orders resolve as "missing" (zero leak!)
    const forgedB = loadComposerBatch(db, opB, {
      from_contract: true,
      version: 1,
      scope_customer: shopB,
      order_ids: [readyId],
    });
    assert.equal(forgedB.cards[0].eligibility, "missing");

    // TEST 10 & 11: Customer A loads mixed batch (including duplicate ID)
    const loaded = loadComposerBatch(db, opA, {
      from_contract: true,
      version: 1,
      scope_customer: shopA,
      order_ids: [readyId, readyId, heldId, oversizeId, cancelledId],
    });
    assert.equal(loaded.summary.duplicates_removed, 1);
    assert.equal(loaded.summary.ready, 2); // ready + oversize (valid order, fails quote!)
    assert.equal(loaded.summary.held, 1);
    assert.equal(loaded.summary.excluded, 1);

    // Explicit release of held order
    const released = releaseHeldOrders(db, opA, {
      orders: [{ id: heldId, revision: getOrder(db, opA, heldId).revision }],
    });
    assert.equal(released.results[0].status, "released");

    // Bulk update pickup warehouse on ready + held
    const bulkUpd = composerBulkUpdate(db, opA, {
      orders: [
        { id: readyId, revision: getOrder(db, opA, readyId).revision },
        { id: heldId, revision: getOrder(db, opA, heldId).revision },
      ],
      patch: { warehouse_id: whA2 },
    });
    assert.equal(bulkUpd.results.filter((r) => r.status === "updated").length, 2);

    // Quote mixed batch: ready + released held succeed; oversize fails cleanly!
    const quoted = composerQuoteBatch(db, opA, {
      quote_mode: "rules",
      order_ids: [readyId, heldId, oversizeId, cancelledId],
      mode: "simulator",
    });
    assert.equal(quoted.summary.eligible_count, 2);
    assert.equal(quoted.summary.invalid_count, 2); // oversize + cancelled

    // TEST 12: Simulate lost response on readyId -> unknown -> reconcile recovers 1 shipment, zero duplicates!
    const qReady = quoted.rows.find((r) => r.order_id === readyId)!;
    const lostBook = composerBookBatch(db, opA, {
      mode: "simulator",
      rows: [
        {
          order_id: readyId,
          quote_id: qReady.selected_quote_id,
          request_key: qReady.request_key,
          scenario: "timeout_after_booking",
        },
      ],
    });
    assert.equal(lostBook.results[0].status, "unknown");
    const reconciled = composerReconcileRow(db, opA, {
      order_id: readyId,
      request_key: qReady.request_key,
      mode: "simulator",
    });
    assert.equal(reconciled.state, "booked");
    assert.ok(reconciled.id);
    const activeForReady = Number(
      db
        .prepare("SELECT count(*) n FROM shipments WHERE order_id=? AND status<>'cancelled'")
        .get(readyId)?.n,
    );
    assert.equal(activeForReady, 1);

    // TEST 13: Generate an expired quote (injected past clock, honoring immutable shipping_quotes) -> booking returns "expired" -> requote -> book succeeds!
    const expiredQuote = quoteShipment(
      db,
      opA,
      { order_id: heldId, mode: "simulator" },
      Date.now() - 1_000_000,
    ).quotes[0];
    const expiredAttempt = composerBookBatch(db, opA, {
      mode: "simulator",
      rows: [
        {
          order_id: heldId,
          quote_id: expiredQuote.id,
          request_key: "p2_expired_quote_key",
          scenario: "success",
        },
      ],
    });
    assert.equal(expiredAttempt.results[0].status, "expired");
    const freshQ = composerRequoteRow(db, opA, { order_id: heldId, mode: "simulator" });
    const bookedFresh = composerBookBatch(db, opA, {
      mode: "simulator",
      rows: [
        {
          order_id: heldId,
          quote_id: freshQ.quotes[0].id,
          request_key: freshQ.request_key,
          scenario: "success",
        },
      ],
    });
    assert.equal(bookedFresh.results[0].status, "booked");
  } finally {
    db.close();
  }
});

test("Test 15: multi-invoice split & merge conserve integer paise, preserve all invoices & prevent duplicate e-waybills", async () => {
  const { db, shopA, whA1, opA } = await setupShops();
  try {
    const today = businessDate();
    const id1 = saveOrder(
      db,
      opA,
      baseOrder(shopA, whA1, {
        reference: "M-SRC-1",
        invoice_number: "INV-M1",
        invoices: [
          {
            invoice_number: "INV-M1",
            invoice_date: today,
            amount: "250.00",
            currency: "INR",
            ewaybill_no: "EWB-SHARED",
            ewaybill_date: today,
          },
        ],
      }),
    );
    const id2 = saveOrder(
      db,
      opA,
      baseOrder(shopA, whA1, {
        reference: "M-SRC-2",
        invoice_number: "INV-M2",
        invoices: [
          {
            invoice_number: "INV-M2",
            invoice_date: today,
            amount: "250.00",
            currency: "INR",
            ewaybill_no: "EWB-SHARED",
            ewaybill_date: today,
          },
        ],
      }),
    );

    const merged = transformOrder(db, opA, {
      kind: "merge",
      reference: "M-COMBINED",
      sources: [
        { id: id1, revision: 1 },
        { id: id2, revision: 1 },
      ],
    });
    const mergedId = merged.results[0].id;
    const mergedInvs = orderInvoices(db, opA, mergedId);
    assert.equal(mergedInvs.length, 2);
    assert.equal(
      mergedInvs.reduce((s, i) => s + i.amount_paise, 0),
      50000,
    );
    // E-waybill cleared from replacement, preserved on cancelled source
    assert.equal(mergedInvs[0].ewaybill_no, "");
    assert.equal(orderInvoices(db, opA, id1)[0].ewaybill_no, "EWB-SHARED");

    // Multi-invoice split without explicit invoice allocation MUST fail
    assert.throws(
      () =>
        transformOrder(db, opA, {
          kind: "split",
          sources: [{ id: mergedId, revision: 1 }],
          reference_a: "SPL-A",
          reference_b: "SPL-B",
          quantities: [2, 1, 0, 0],
          packages_a: [{ weight: "0.8", length: "25", width: "20", height: "10" }],
          packages_b: [{ weight: "0.8", length: "25", width: "20", height: "10" }],
        }),
      /explicit invoice allocation/i,
    );

    // 1-paise mismatch MUST reject & roll back leaving mergedId active
    assert.throws(
      () =>
        transformOrder(db, opA, {
          kind: "split",
          sources: [{ id: mergedId, revision: 1 }],
          reference_a: "SPL-A",
          reference_b: "SPL-B",
          quantities: [2, 1, 0, 0],
          packages_a: [{ weight: "0.8", length: "25", width: "20", height: "10" }],
          packages_b: [{ weight: "0.8", length: "25", width: "20", height: "10" }],
          invoices_a: [{ invoice_number: "INV-M1", invoice_date: today, amount: "250.01" }],
          invoices_b: [{ invoice_number: "INV-M2", invoice_date: today, amount: "250.00" }],
        }),
      /add up exactly/i,
    );
    assert.equal(getOrder(db, opA, mergedId).status, "new");

    // Exact paise split succeeds
    const splitOk = transformOrder(db, opA, {
      kind: "split",
      sources: [{ id: mergedId, revision: 1 }],
      reference_a: "SPL-A",
      reference_b: "SPL-B",
      quantities: [2, 1, 0, 0],
      packages_a: [{ weight: "0.8", length: "25", width: "20", height: "10" }],
      packages_b: [{ weight: "0.8", length: "25", width: "20", height: "10" }],
      invoices_a: [{ invoice_number: "INV-M1", invoice_date: today, amount: "250.00" }],
      invoices_b: [{ invoice_number: "INV-M2", invoice_date: today, amount: "250.00" }],
    });
    assert.equal(splitOk.results.length, 2);
    assert.equal(getOrder(db, opA, mergedId).status, "cancelled");
    assert.equal(orderInvoices(db, opA, splitOk.results[0].id)[0].amount_paise, 25000);
    assert.equal(orderInvoices(db, opA, splitOk.results[1].id)[0].amount_paise, 25000);
  } finally {
    db.close();
  }
});

test("Test 16: upgrade disposable Phase 1 (v15) DB to Phase 2 (v16), backfill invoices, restart & backup/restore", async () => {
  const root = mkdtempSync(join(tmpdir(), "avon-op2-mig-"));
  const dbPath = join(root, "v15.sqlite");
  const backupPath = join(root, "v16-backup.sqlite");
  const restoredPath = join(root, "v16-restored.sqlite");
  try {
    // 1. Build a genuine Phase 1 (migrations 001..015 only!) database with an existing single-invoice order.
    const pre = new DatabaseSync(dbPath);
    try {
      pre.exec(
        "PRAGMA foreign_keys = ON; CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at INTEGER NOT NULL)",
      );
      const preFiles = [
        "001-foundation.sql", "002-orders.sql", "003-order-sequence.sql",
        "004-shipping.sql", "005-operations.sql", "006-exception-followup.sql",
        "007-dispatch.sql", "008-final-workspace.sql", "009-customer-references.sql",
        "010-waybill-and-bulk-fields.sql", "011-carrier-integrations.sql",
        "012-account-access.sql", "013-booking-intent.sql", "014-report-claims.sql",
        "015-operational-phase1.sql",
      ];
      for (const [idx, file] of preFiles.entries()) {
        if (idx + 1 === 9) pre.exec("PRAGMA foreign_keys=OFF");
        pre.exec(readFileSync(resolve("migrations", file), "utf8"));
        if (idx + 1 === 9) pre.exec("PRAGMA foreign_keys=ON");
        pre.prepare("INSERT INTO schema_migrations VALUES (?,0)").run(idx + 1);
      }
      await seed(pre);
      const admin = staff("admin");
      const shop = saveCustomer(pre, admin, {
        name: "PreMig Shop",
        email: "pre@mig.test",
        phone: "+919844444444",
        address: "1 Old Rd",
        city: "Jaipur",
        state: "Rajasthan",
        pincode: "302001",
      });
      const wh = saveWarehouse(pre, admin, {
        customer_id: shop,
        name: "Jaipur Hub",
        code: "JAI-1",
        phone: "+919844444444",
        address: "1 Old Rd",
        city: "Jaipur",
        state: "Rajasthan",
        pincode: "302001",
      });
      // Insert a legacy single-invoice order directly into v15 schema
      pre.prepare(
        `INSERT INTO orders(id,reference,parcel_reference,customer,destination,warehouse_id,customer_id,status,payment_mode,amount_paise,created_date,synthetic,details,updated_at,creation_seq)
         VALUES ('ord-v15','V15-HIST-1','PRC-V15','PreMig Shop','Mumbai',?,?,'new','prepaid',75000,'2026-12-19',0,?,1700000000000,99)`,
      ).run(
        wh,
        shop,
        JSON.stringify({
          reference: "V15-HIST-1",
          customer_id: shop,
          warehouse_id: wh,
          payment_mode: "prepaid",
          invoice_number: "V15-INV-99",
          invoice_date: "2026-12-19",
          ewaybill_no: "EWB-V15",
          ewaybill_date: "2026-12-19",
          carrier: "Blue Dart",
          notes: "",
        }),
      );
    } finally {
      pre.close();
    }

    // 2. Open with current openDatabase -> applies migration 016 & backfills order_invoices!
    let upgraded = openDatabase(dbPath);
    try {
      const admin = staff("admin");
      const version = Number(
        upgraded.prepare("SELECT MAX(version) v FROM schema_migrations").get()?.v,
      );
      assert.equal(version, 19);
      const backfilled = orderInvoices(upgraded, admin, "ord-v15");
      assert.equal(backfilled.length, 1);
      assert.equal(backfilled[0].invoice_number, "V15-INV-99");
      assert.equal(backfilled[0].amount_paise, 75000);
      assert.equal(backfilled[0].ewaybill_no, "EWB-V15");
    } finally {
      upgraded.close();
    }

    // 3. Backup & restore drill verifies full schema 016 integrity
    await copyDatabase(dbPath, backupPath, false);
    await copyDatabase(backupPath, restoredPath, true);
    const restored = openDatabase(restoredPath);
    try {
      const admin = staff("admin");
      assert.equal(orderInvoices(restored, admin, "ord-v15")[0].invoice_number, "V15-INV-99");
    } finally {
      restored.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("CodeRabbit Phase 2 regressions: inactive ref bypass, partial dims, tag sync, COD/invoice conservation, high-value quotes, composer query", async () => {
  const { db, shopA, whA1, opA } = await setupShops();
  try {
    const today = businessDate();

    // 1. Caller-supplied _allowInactiveRefs CANNOT bypass inactive address/package checks
    const rto = saveAddress(db, opA, {
      customer_id: shopA,
      label: "Inactive RTO",
      role: "rto",
      contact_name: "RTO",
      line1: "1 Rd",
      city: "Bengaluru",
      state: "Karnataka",
      pincode: "560001",
      phone: "+919800001111",
    });
    saveAddress(db, opA, {
      id: rto.id,
      revision: 1,
      customer_id: shopA,
      label: "Inactive RTO",
      role: "rto",
      contact_name: "RTO",
      line1: "1 Rd",
      city: "Bengaluru",
      state: "Karnataka",
      pincode: "560001",
      phone: "+919800001111",
      active: 0,
    });
    assert.throws(
      () =>
        saveOrder(db, opA, {
          ...baseOrder(shopA, whA1, { reference: "BYPASS-ATTEMPT", rto_address_id: rto.id }),
          _allowInactiveRefs: true,
        }),
      /Deactivated RTO address/,
    );

    // 2. Partial item dimensions in bulk import are rejected instead of silently dropped
    const partialRes = importOrders(db, opA, {
      customer_id: shopA,
      warehouse_id: whA1,
      commit: false,
      mapping: {
        reference: "reference",
        recipient_name: "recipient_name",
        phone: "phone",
        address: "address",
        city: "city",
        state: "state",
        pincode: "pincode",
        product: "product",
        sku: "sku",
        quantity: "quantity",
        price: "price",
        item_length: "item_length",
        weight: "weight",
        length: "length",
        width: "width",
        height: "height",
        invoice_number: "invoice_number",
        invoice_date: "invoice_date",
        payment_mode: "payment_mode",
      },
      rows: [
        {
          reference: "IMP-PARTIAL-DIM",
          recipient_name: "A",
          phone: "+919800001111",
          address: "1 Rd",
          city: "Mumbai",
          state: "Maharashtra",
          pincode: "400001",
          product: "Item",
          sku: "PARTIAL-1",
          quantity: "1",
          price: "100.00",
          item_length: "12",
          weight: "0.5",
          length: "20",
          width: "15",
          height: "10",
          invoice_number: "INV-PD",
          invoice_date: today,
          payment_mode: "prepaid",
        },
      ],
    });
    assert.equal(partialRes[0].status, "error");
    assert.match(partialRes[0].message, /dimensions/i);

    // 3. Domestic order with USD currency and no explicit invoices array is rejected
    assert.throws(
      () =>
        saveOrder(
          db,
          opA,
          baseOrder(shopA, whA1, {
            reference: "DOM-USD-FAIL",
            shipping: {
              country: "IN",
              currency: "USD",
              declared_value: "10.00",
              purpose: "sale",
              incoterm: "DAP",
              description: "",
              appointment_date: "",
              appointment_time: "",
              timezone: "Asia/Kolkata",
            },
          }),
        ),
      /Domestic order invoices must use INR/,
    );

    // 4. High-value generated invoice (50000000.00 x 2 = 100000000.00) remains quoteable
    const hiId = saveOrder(
      db,
      opA,
      baseOrder(shopA, whA1, {
        reference: "HI-VAL-1",
        items: [{ name: "Server Rack", sku: "SRV-1", hsn: "8471", quantity: 2, price: "50000000.00" }],
      }),
    );
    const hiQuote = quoteShipment(db, opA, { order_id: hiId, mode: "simulator" });
    assert.ok(hiQuote.quotes.length > 0);

    // 5. Tag synchronization between bulkTagOrders and getOrder()
    const tagOrderId = saveOrder(
      db,
      opA,
      baseOrder(shopA, whA1, { reference: "TAG-SYNC-1", tags: ["priority", "fragile"] }),
    );
    bulkTagOrders(db, opA, {
      order_ids: [tagOrderId],
      mode: "remove",
      tag: "priority",
    });
    assert.deepEqual(getOrder(db, opA, tagOrderId).details.tags, ["fragile"]);

    // 6. Single-invoice split when invoice != item total + COD override split & merge conservation
    const codSrc = saveOrder(
      db,
      opA,
      baseOrder(shopA, whA1, {
        reference: "COD-SPLIT-SRC",
        payment_mode: "cod",
        cod_amount: "150.00",
        items: [{ name: "Pack", sku: "PK-1", hsn: "6205", quantity: 2, price: "50.00" }],
        invoices: [{ invoice_number: "INV-DIFF", invoice_date: today, amount: "120.00", currency: "INR" }],
        invoice_number: "INV-DIFF",
      }),
    );
    const splitRes = transformOrder(db, opA, {
      kind: "split",
      sources: [{ id: codSrc, revision: 1 }],
      reference_a: "COD-SPLIT-A",
      reference_b: "COD-SPLIT-B",
      quantities: [1],
      packages_a: [{ weight: "0.4", length: "20", width: "15", height: "10" }],
      packages_b: [{ weight: "0.4", length: "20", width: "15", height: "10" }],
    });
    const childA = getOrder(db, opA, splitRes.results[0].id);
    const childB = getOrder(db, opA, splitRes.results[1].id);
    assert.equal(childA.details.invoices![0].amount, "60.00");
    assert.equal(childB.details.invoices![0].amount, "60.00");
    assert.equal(childA.details.cod_amount, "75.00");
    assert.equal(childB.details.cod_amount, "75.00");

    // Re-merge childA + childB -> COD override sums back to 150.00!
    const mergedCod = transformOrder(db, opA, {
      kind: "merge",
      sources: [
        { id: childA.id, revision: childA.revision },
        { id: childB.id, revision: childB.revision },
      ],
      reference: "COD-MERGED-1",
    });
    const mergedOrder = getOrder(db, opA, mergedCod.results[0].id);
    assert.equal(mergedOrder.details.cod_amount, "150.00");

    // 7. Composer query lookup finds eligible orders by reference across all pages
    const found = loadComposerBatch(db, opA, { query: "COD-MERGED-1" });
    assert.equal(found.cards.length, 1);
    assert.equal(found.cards[0].reference, "COD-MERGED-1");

    // 8. CodeRabbit Pass 2 regressions:
    // 8a. Demoting default package bumps sibling revision
    const pDef1 = savePackage(db, opA, {
      customer_id: shopA,
      name: "Def Box 1",
      code: "DB-1",
      package_type: "box",
      length_cm: "20",
      width_cm: "15",
      height_cm: "10",
      tare_kg: "0.2",
      max_kg: "10",
      is_default: 1,
    });
    const pDef2 = savePackage(db, opA, {
      customer_id: shopA,
      name: "Def Box 2",
      code: "DB-2",
      package_type: "box",
      length_cm: "25",
      width_cm: "20",
      height_cm: "15",
      tare_kg: "0",
      max_kg: "10",
      is_default: 1,
    });
    assert.equal(pDef2.pkg.is_default, 1);
    // Stale revision 1 on pDef1 must now fail with 409 because demotion incremented its revision!
    assert.throws(
      () =>
        savePackage(db, opA, {
          id: pDef1.id,
          revision: 1,
          customer_id: shopA,
          name: "Def Box 1",
          code: "DB-1",
          package_type: "box",
          length_cm: "20",
          width_cm: "15",
          height_cm: "10",
          tare_kg: "0.2",
          max_kg: "10",
          is_default: 1,
        }),
      /changed|Reload/i,
    );

    // 8b. Crossed order_id / quote_id in composerBookBatch is rejected (never books order B under A)
    const ordX = saveOrder(db, opA, baseOrder(shopA, whA1, { reference: "CROSS-X", carrier: "No preference" }));
    const ordY = saveOrder(db, opA, baseOrder(shopA, whA1, { reference: "CROSS-Y" }));
    const qY = quoteShipment(db, opA, { order_id: ordY, mode: "simulator" }).quotes[0];
    const crossed = composerBookBatch(db, opA, {
      mode: "simulator",
      rows: [{ order_id: ordX, quote_id: qY.id, request_key: "cross_order_guard_key_1", scenario: "success" }],
    });
    assert.equal(crossed.results[0].status, "error");
    assert.match(crossed.results[0].message, /does not belong/i);
    assert.equal(getOrder(db, opA, ordY).status, "new");

    // 8c. Preview (includeQuotes: true) + applyAllocationPreview parity with "No preference" carrier
    const previewNoPref = evaluateAllocation(db, opA, ordX, { includeQuotes: true });
    const appliedNoPref = applyAllocationPreview(db, opA, {
      order_id: ordX,
      preview_token: previewNoPref.preview_token,
    });
    assert.equal(getOrder(db, opA, ordX).details.carrier, previewNoPref.proposed.carrier);
    assert.match(appliedNoPref.message, /Allocation applied/i);

    // 8d. Applying 0-tare package profile via composerBulkUpdate clears previous tare_kg
    const ordTare = saveOrder(
      db,
      opA,
      baseOrder(shopA, whA1, {
        reference: "TARE-CLEAR-1",
        packages: [{ weight: "1.0", length: "20", width: "15", height: "10", package_id: pDef1.id, tare_kg: "0.2" }],
      }),
    );
    composerBulkUpdate(db, opA, {
      orders: [{ id: ordTare, revision: 1 }],
      patch: { package_id: pDef2.id },
    });
    assert.equal(getOrder(db, opA, ordTare).details.packages[0].tare_kg, undefined);

    // 8e. Deactivating RTO address between quote and booking rejects bookShipment
    const liveRto = saveAddress(db, opA, {
      customer_id: shopA,
      label: "Temp Active RTO",
      role: "rto",
      contact_name: "RTO",
      line1: "99 Return Rd",
      city: "Mumbai",
      state: "Maharashtra",
      pincode: "400001",
      phone: "+919800002222",
    });
    const rtoOrd = saveOrder(db, opA, baseOrder(shopA, whA1, { reference: "RTO-DEACT-1" }));
    const rtoQuote = quoteShipment(db, opA, {
      order_id: rtoOrd,
      rto_address_id: liveRto.id,
      mode: "simulator",
    }).quotes[0];
    saveAddress(db, opA, {
      id: liveRto.id,
      revision: liveRto.address.revision,
      customer_id: shopA,
      label: "Temp Active RTO",
      role: "rto",
      contact_name: "RTO",
      line1: "99 Return Rd",
      city: "Mumbai",
      state: "Maharashtra",
      pincode: "400001",
      phone: "+919800002222",
      active: 0,
    });
    const rtoBookRes = composerBookBatch(db, opA, {
      mode: "simulator",
      rows: [{ order_id: rtoOrd, quote_id: rtoQuote.id, request_key: "rto_deact_check_key_1", scenario: "success" }],
    });
    assert.equal(rtoBookRes.results[0].status, "error");
    assert.match(rtoBookRes.results[0].message, /Deactivated RTO/i);
    assert.equal(getOrder(db, opA, rtoOrd).status, "new");

    // 8f. 3 units x 50000000.00 = 150000000.00 invoice passes quoteShipment revalidation
    const hi3 = saveOrder(
      db,
      opA,
      baseOrder(shopA, whA1, {
        reference: "HI-VAL-3X",
        items: [{ name: "Cluster", sku: "CL-1", hsn: "8471", quantity: 3, price: "50000000.00" }],
      }),
    );
    assert.ok(quoteShipment(db, opA, { order_id: hi3, mode: "simulator" }).quotes.length > 0);
  } finally {
    db.close();
  }
});
