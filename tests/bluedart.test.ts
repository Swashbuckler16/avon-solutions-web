import test from "node:test";
import assert from "node:assert/strict";
import {
  prepareBlueDart,
  bookingReference,
  type Options,
  type Draft,
} from "../lib/bluedart.ts";
import { blueDartSession } from "../lib/bluedart-session.ts";
import { blueDartClient } from "../lib/bluedart-client.ts";
import { readTracking } from "../lib/bluedart-tracking.ts";
import {
  batchResults,
  bookingDecision,
  importDrafts,
  laneResult,
  pdfBytes,
  pickupResult,
  resultState,
  waybillResult,
} from "../lib/bluedart-response.ts";
import type { ShippingSnapshot } from "../lib/shipping.ts";

const options: Options = {
  product: "Ground",
  originArea: "TST",
  customerCode: "000000",
  day: "2031-03-02",
  time: "12:05",
  registerPickup: false,
};
const origin = {
  name: "Test store",
  address: "Synthetic street",
  phone: "0000000000",
  city: "Chennai",
  state: "Tamil Nadu",
  pincode: "600001",
};
const recipient = {
  ...origin,
  name: "Synthetic buyer",
  pincode: "560001",
  city: "Bengaluru",
  state: "Karnataka",
};
const box = { weight: "0.5", length: "10", width: "20", height: "12" };
function input(ref = "fixture-one") {
  const snapshot: ShippingSnapshot = {
    customer: "Example",
    reference: ref,
    direction: "forward",
    pickup: origin,
    recipient,
    total_paise: 12099,
    order: {
      customer_id: "c1",
      warehouse_id: "w1",
      reference: ref,
      recipient,
      payment_mode: "cod",
      cod_amount: "100.50",
      items: [
        { name: "Tee", price: "120.99", quantity: 1, sku: "x", hsn: "6109" },
      ],
      packages: [box, box],
      invoice_number: "test",
      invoice_date: "2031-03-01",
      carrier: "Blue Dart",
      notes: "",
    },
  };
  return { carrier: "Blue Dart", booking_ref: ref, snapshot, parent_awb: null };
}
const number = "000000000001";
const issue = async () => ({ token: "synthetic" });
const draft = prepareBlueDart(input(), options);
const ok = { IsError: false, AWBNo: number };

test("domestic draft preserves COD, package counts, pickup date, stable reference and snapshot", () => {
  const original = input(),
    before = structuredClone(original);
  const {
    waybill: { Services: s },
  } = prepareBlueDart(original, options);
  assert.equal(s.CollactableAmount, 100.5);
  assert.equal(s.DeclaredValue, 120.99);
  assert.equal(s.ProductCode, "E");
  assert.equal(s.SubProductCode, "C");
  assert.equal(s.PieceCount, 2);
  assert.equal(s.ActualWeight, 1);
  assert.equal(s.Dimensions[0].Breadth, 20);
  assert.equal(s.PickupTime, "1205");
  assert.equal(
    new Date(s.PickupDate).toISOString(),
    "2031-03-01T18:30:00.000Z",
  );
  assert.match(s.CreditReferenceNo, /^[A-Z0-9]{20}$/);
  assert.equal(bookingReference(original.booking_ref), s.CreditReferenceNo);
  assert.deepEqual(original, before);
});
test("reverse waybill requires an original carrier AWB and cannot collect COD", () => {
  const r = input();
  r.snapshot.direction = "reverse";
  r.snapshot.pickup = recipient;
  r.snapshot.recipient = origin;
  assert.throws(() => prepareBlueDart(r, options), /prepaid/);
  r.snapshot.order.payment_mode = "prepaid";
  assert.throws(() => prepareBlueDart(r, options), /waybill/);
  const { waybill } = prepareBlueDart({ ...r, parent_awb: number }, options);
  assert.equal(waybill.Services.ForwardAWBNo, number);
  assert.equal(waybill.Services.CollactableAmount, undefined);
  assert.equal(waybill.Shipper.CustomerName, recipient.name);
});
test("invalid account, time, amount, address and non-domestic routes fail closed", () => {
  for (const patch of [
    { originArea: "--" },
    { day: "2031-02-29" },
    { time: "24:10" },
    { customerCode: "1" },
  ])
    assert.throws(() => prepareBlueDart(input(), { ...options, ...patch }));
  const r = input();
  r.snapshot.order.cod_amount = "125";
  assert.throws(() => prepareBlueDart(r, options), /COD/);
  r.snapshot.order.cod_amount = "80";
  r.snapshot.pickup = { ...origin, address: "x".repeat(91) };
  assert.throws(() => prepareBlueDart(r, options), /street/);
  r.snapshot.recipient_country = "US";
  assert.throws(() => prepareBlueDart(r, options), /export/);
});

test("account sessions isolate and coalesce authentication, expire early, never retry mutations", async () => {
  let now = 0,
    issues = 0,
    calls = 0;
  const issuer = async () => ({ token: "test-" + ++issues });
  const session = blueDartSession(
    issuer,
    async () => ({ status: 200, body: null }),
    () => now,
  );
  await Promise.all([
    session("ShipmentDetails", {}),
    session("ShipmentStatus", {}),
  ]);
  assert.equal(issues, 1);
  now = 86400000 - 59000;
  await session("ShipmentStatus", {});
  assert.equal(issues, 2);
  const denied = blueDartSession(issuer, async () => {
    calls++;
    return { status: 401, body: null };
  });
  await denied("GenerateWayBill", {});
  assert.equal(calls, 1);
  await denied("ShipmentDetails", {});
  assert.equal(calls, 3);
  assert.equal(issues, 5);
});
test("timeouts and malformed replies never establish that a booking failed", async () => {
  let count = 0;
  const client = blueDartClient(
    blueDartSession(
      issue,
      async () => {
        count++;
        return new Promise<never>(() => {});
      },
      Date.now,
      15,
    ),
  );
  assert.equal((await client.book(draft)).state, "unknown");
  assert.equal(count, 1);
  for (const status of [429, 500, 504, 401, 0]) {
    const result = waybillResult(status, ok, false);
    assert.equal(bookingDecision(result, 100).state, "unknown");
  }
  assert.equal(resultState(400, { IsError: true }), "rejected");
  assert.equal(resultState(400, { IsError: true, AWBNo: number }), "unknown");
  assert.equal(waybillResult(200, { IsError: false }, false).state, "unknown");
  assert.equal(pickupResult(200, { IsError: false }).state, "unknown");
});
test("accepted waybill survives failed pickup and bad PDF, tokens are independently validated", async () => {
  const both = prepareBlueDart(input(), { ...options, registerPickup: true });
  const client = blueDartClient(
    blueDartSession(issue, async () => ({
      status: 200,
      body: { ...ok, IsErrorInPU: true, AWBPrintContent: "broken" },
    })),
  );
  const r = await client.book(both);
  assert.equal(r.state, "accepted");
  assert.equal(r.pickup, "failed");
  assert.equal(r.pdf, null);
  assert.deepEqual(bookingDecision(r, 1250), {
    state: "accepted",
    awb: number,
    price_paise: 1250,
  });
  await assert.rejects(client.pickup(both, number), /Reconcile/);
  const bytes = Buffer.from("%PDF-1.7\n%%EOF");
  assert.deepEqual(pdfBytes(bytes.toString("base64")), bytes);
  assert.deepEqual(pdfBytes([...bytes]), bytes);
  assert.equal(pdfBytes([256]), null);
  assert.equal(pdfBytes(Buffer.from("not a pdf")), null);
});
test("batch correlation is ordered by reference, with missing, repeated or conflicting receipts unresolved", () => {
  const two = prepareBlueDart(input("fixture-two"), options);
  const reply = (d: Draft) => ({
    ...ok,
    CCRCRDREF: d.waybill.Services.CreditReferenceNo,
  });
  const all = [draft, two];
  assert.deepEqual(
    batchResults(all, [reply(two)]).map((x) => x.result.state),
    ["unknown", "accepted"],
  );
  assert.deepEqual(
    batchResults(all, [reply(two), reply(draft)]).map((x) => x.result.state),
    ["unknown", "unknown"],
  );
  assert.equal(
    batchResults(all, [reply(two), reply(two)])[1].result.state,
    "unknown",
  );
  assert.throws(() => importDrafts([draft, draft]), /duplicate/);
  assert.throws(
    () => importDrafts([draft, { ...two, customerId: "other" }]),
    /customer/,
  );
});
test("offline product, route, PIN, pickup, cancellation, amendment and delivery instruction contracts", async () => {
  const client = blueDartClient(
    blueDartSession(issue, async (op, req) => {
      const r = req as Record<string, unknown>;
      if (op === "GetServicesforPincodeAndProduct")
        return {
          status: 200,
          body: {
            IsError: false,
            Product: "E",
            SubProduct: "C",
            PinCode: r.pinCode,
            PickupService: "Y",
            DeliveryService: "Y",
          },
        };
      if (op === "GetAllProductsAndSubProducts")
        return {
          status: 200,
          body: {
            IsError: false,
            ProductList: [{ ProductName: "Ground", SubProducts: ["P"] }],
          },
        };
      if (op === "DownloadPinCodeMaster")
        return { status: 200, body: [{ PinCode: "600001", AreaCode: "TST" }] };
      if (op === "RegisterPickup")
        return { status: 200, body: { IsError: false, TokenNumber: 1234 } };
      return {
        status: 200,
        body: { IsError: false, ExpectedDateDelivery: "2031-03-08" },
      };
    }),
  );
  assert.equal(await client.serviceability(draft), "available");
  assert.equal(laneResult(draft, {}, {}), "unknown");
  assert.equal(await client.transit(draft), "2031-03-08");
  assert.equal((await client.products())?.length, 1);
  assert.equal((await client.pinChanges("2031-03-01"))?.[0].pin, "600001");
  assert.equal((await client.pickup(draft, number)).token, "1234");
  assert.equal(
    await client.cancelPickup(1234, options.day, "duplicate"),
    "accepted",
  );
  assert.throws(() => client.cancelWaybill(number, false), /in-scan/);
  assert.equal(await client.cancelWaybill(number, true), "accepted");
  assert.equal(await client.instruct(number, "DT", options.day), "accepted");
  assert.throws(() => client.instruct(number, "AM", "abc"), /phone/);
  assert.equal(
    await client.amend(
      number,
      "0".repeat(15),
      "INV",
      options.day,
      "0".repeat(12),
      options.day,
      false,
    ),
    "accepted",
  );
});
test("tracking XML binds AWB, deduplicates scans, rejects unsafe XML and holds unmapped codes", () => {
  const codes = new Map([["ZZ", "in_transit" as const]]);
  const scan =
    "<ScanDetail><ScanCode>ZZ</ScanCode><ScanDate>03-Mar-2031</ScanDate><ScanTime>10:00</ScanTime><ScannedLocation>Test &amp; Lab</ScannedLocation></ScanDetail>";
  const xml =
    '<ShipmentData><Shipment WaybillNo="' +
    number +
    '"><Scans>' +
    scan +
    scan +
    scan.replace("ZZ", "XX") +
    "</Scans></Shipment></ShipmentData>";
  const { scans, unmapped } = readTracking(xml, number, codes);
  assert.equal(scans.length, 1);
  assert.equal(scans[0].occurred_at, "2031-03-03T04:30:00.000Z");
  assert.equal(scans[0].location, "Test & Lab");
  assert.deepEqual(unmapped, ["XX"]);
  assert.throws(() => readTracking(xml, "42", codes));
  assert.throws(() => readTracking("<!DOCTYPE bad>" + xml, number, codes));
  assert.throws(() => readTracking(xml.slice(0, -9), number, codes));
  const latest =
    '<ShipmentData><Shipment WaybillNo="' +
    number +
    '"><StatusType>ZZ</StatusType><StatusDate>03 March 2031</StatusDate><StatusTime>10:00</StatusTime></Shipment></ShipmentData>';
  assert.equal(
    readTracking(latest, number, codes).scans[0].status,
    "in_transit",
  );
});

test("domestic product restrictions and item invoices cannot silently change an order", () => {
  const r = input();
  const priority = { ...options, product: "DomesticPriority" as const };
  assert.throws(() => prepareBlueDart(r, priority), /COD/);
  r.snapshot.order.payment_mode = "prepaid";
  r.snapshot.order.ewaybill_no = "000000000001";
  assert.throws(() => prepareBlueDart(r, priority), /e-waybill/);
  r.snapshot.order.ewaybill_date = "2031-03-01";
  const d = prepareBlueDart(r, priority);
  assert.equal(d.waybill.Services.SubProductCode, "");
  assert.deepEqual(d.pickup.SubProducts, []);
  assert.equal(d.waybill.Services.ItemDtl[0].InvoiceNumber, "test");
  assert.equal(d.waybill.Services.ItemDtl[0].eWaybillDate, "20310301");
  r.snapshot.order.external_awb = "existing";
  assert.throws(() => prepareBlueDart(r, priority), /external waybill/);
});
test("invalid auth and reply data stay out of normal results", async () => {
  const session = blueDartSession(
    async () => {
      throw Error("private test marker");
    },
    async () => {
      throw Error("unexpected");
    },
  );
  const reply = await session("GenerateWayBill", {});
  assert.deepEqual(reply, { status: 401, body: null });
  const client = blueDartClient(
    blueDartSession(issue, async () => ({
      status: 200,
      body: { ...ok, CCRCRDREF: "wrong" },
    })),
  );
  assert.equal((await client.book(draft)).state, "unknown");
});
