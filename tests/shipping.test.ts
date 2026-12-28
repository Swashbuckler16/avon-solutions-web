import { blueDartPreview } from "../lib/bluedart-preview.ts";
import { prepareBlueDart } from "../lib/bluedart.ts";
import { bookingDecision, waybillResult } from "../lib/bluedart-response.ts";
import type { OfflineProvider } from "../lib/carrier-provider.ts";
import test from "node:test";
import { performance } from "../lib/performance.ts";
import { reportRows } from "../lib/reports.ts";
import { saveFeedback } from "../lib/operations.ts";
import assert from "node:assert/strict";
import sharp from "sharp";
import { simulatedServices } from "../lib/carrier-simulator.ts";
import { openDatabase } from "../lib/db.ts";
import {
  shippingDetails,
  text,
  saveCustomer,
  saveWarehouse,
  saveOrder,
  getOrder,
  listOrders,
  InputError,
  type OrderData,
} from "../lib/orders.ts";
import {
  pendingBookingForOrder,
  quoteShipment,
  bookShipment,
  generateWaybill,
  reconcileBooking,
  cancelShipment,
  getShipment,
  replayTracking,
  parseTrackingTimestamp,
  activeReturnForShipment,
  expiredUnusedQuotesReport,
  pruneExpiredUnusedQuotes,
  reviewReturn,
  uploadProof,
  getProof,
  reviewProof,
  listShipments,
} from "../lib/shipping.ts";
import { encodeCode128B } from "../lib/barcode.ts";
import { overview } from "../lib/overview.ts";
import type { User } from "../lib/auth-core.ts";
import { trackingEventTime } from "../lib/shipping-format.ts";

test("automatic tracking times are fresh per event and stable on retries", () => {
  const times = new Map<string, string>();
  const first = trackingEventTime(times, "shipment:E1", "", 1000);
  assert.equal(first, new Date(1000).toISOString());
  const second = trackingEventTime(times, "shipment:E2", "", 2000);
  assert.equal(second, new Date(2000).toISOString());
  assert.equal(trackingEventTime(times, "shipment:E1", "", 3000), first);
  assert.equal(trackingEventTime(times, "shipment:E2", "", 4000), second);
  assert.equal(trackingEventTime(times, "other:E1", "", 5000), new Date(5000).toISOString());
  const explicit = "2026-11-29T01:00:00.000Z";
  assert.equal(trackingEventTime(times, "shipment:E1", explicit, 6000), explicit);
  assert.equal(trackingEventTime(times, "shipment:E1", "", 7000), first);
});

test("simulator keeps exact weight boundaries and rounds fractional volume up", () => {
  const address = { name: "Test", phone: "9999999999", address: "Test road", city: "Test", state: "Test", pincode: "600001" };
  const parcel = (weight: string) => ({ weight, length: "1", width: "1", height: "1" });
  const packages = [parcel("99"), ...Array.from({length: 5}, () => parcel("0.2"))];
  assert.equal(simulatedServices(address, address, packages)[0].chargeable_kg, 100);
  assert.equal(simulatedServices(address, address, packages)[0].available, true);
  assert.equal(simulatedServices(address, address, [...packages, parcel("0.001")])[0].available, false);
  assert.equal(simulatedServices(address, address, [{weight: "0.1", length: "25", width: "10", height: "10"}])[0].chargeable_kg, 0.5);
  assert.equal(simulatedServices(address, address, [{weight: "0.1", length: "25.001", width: "10", height: "10"}])[0].chargeable_kg, 1);
});

test("historical shipments cannot produce a simulated waybill", () => {
  const x = setup();
  try {
    x.db.prepare("INSERT INTO shipments(id,order_id,status,carrier,created_date,mode) VALUES ('old',?,'delivered','Local simulator','2026-11-18','fixture')").run(x.order);
    assert.throws(() => generateWaybill(x.db, x.user, { order_id: x.order }), /no printable simulated waybill/);
  } finally { x.db.close(); }
});

test("shipment worklists normalize dates and sort historical records chronologically", () => {
  const x = setup();
  try {
    const insert = x.db.prepare("INSERT INTO shipments(id,order_id,status,carrier,created_date,mode) VALUES (?,?,?,?,?,?)");
    for (const [id, date] of [["m-mid", "2026-11-18"], ["z-old", "2026-11-17"], ["b-new", "2026-11-19"], ["a-oldest", "2026-11-16"]]) {
      insert.run(id, x.order, "cancelled", "Local simulator", date, "fixture");
    }
    assert.deepEqual(listShipments(x.db,x.user,new URLSearchParams()).rows.map((row) => row.id), ["b-new", "m-mid", "z-old", "a-oldest"]);
    assert.equal(listShipments(x.db,x.user,new URLSearchParams({from:"2026-11-19",to:" 2026-11-19"})).total,1);
    assert.throws(() => listShipments(x.db,x.user,new URLSearchParams({from:"2026-11-19",to:"2026-11-18"})),/Start date/);
  } finally { x.db.close(); }
});

function setup() {
  const db = openDatabase(":memory:");
  const staff: User = {
    id: "staff",
    email: "staff@example.test",
    name: "Test Staff",
    role: "admin",
  };
  db.prepare(
    "INSERT INTO users(id,email,name,role,password_hash,created_at) VALUES (?,?,?,?,?,?)",
  ).run(staff.id, staff.email, staff.name, staff.role, "unused", 0);
  const pickup = {
    name: "Synthetic Shop",
    phone: "9999999999",
    address: "1 Example Road",
    city: "Chennai",
    state: "Tamil Nadu",
    pincode: "600001",
  };
  const a = saveCustomer(db, staff, { ...pickup, email: "a@example.test" }),
    b = saveCustomer(db, staff, { ...pickup, email: "b@example.test" });
  const warehouse = saveWarehouse(db, staff, {
    ...pickup,
    customer_id: a,
    code: "SHIP-A",
  });
  const user: User = { ...staff, role: "operator", customer_id: a },
    other: User = { ...staff, role: "operator", customer_id: b };
  const data: OrderData = {
    reference: "SHIP-1",
    customer_id: a,
    warehouse_id: warehouse,
    recipient: {
      ...pickup,
      name: "Test Recipient",
      city: "Bengaluru",
      state: "Karnataka",
      pincode: "560001",
    },
    items: [
      {
        name: "Test item",
        sku: "TEST",
        hsn: "6109",
        quantity: 2,
        price: "100.25",
      },
    ],
    packages: [{ weight: "0.5", length: "20", width: "15", height: "10" }],
    payment_mode: "prepaid",
    invoice_number: "TEST-INVOICE",
    invoice_date: "2026-11-19",
    carrier: "Blue Dart",
    notes: "",
  };
  const order = saveOrder(db, user, data),
    now = Date.now() - 10000;
  const quote = () =>
    quoteShipment(db, user, { order_id: order }, now).quotes.find(
      (q) => q.carrier === "Blue Dart" && q.available,
    )!;
  return { db, staff, user, other, data, order, warehouse, now, quote };
}
test("simulated booking snapshots, ownership and duplicate prevention", () => {
  const x = setup();
  try {
    const q = x.quote();
    const request = {
      quote_id: q.id,
      request_key: "request-0001",
      scenario: "success",
    };
    const booked = bookShipment(x.db, x.user, request, x.now);
    assert.equal(booked.state, "booked");
    const s = getShipment(x.db, x.user, booked.id!);
    assert.match(s.awb!, /^SIM-/);
    assert.equal(s.snapshot.pickup.city, "Chennai");
    assert.equal(s.snapshot.recipient.city, "Bengaluru");
    assert.equal(getOrder(x.db, x.user, x.order).status, "shipped");
    assert.equal(
      bookShipment(x.db, x.user, request, x.now + 99999999).id,
      s.id,
    );
    assert.throws(
      () =>
        bookShipment(
          x.db,
          x.user,
          { ...request, request_key: "request-0002" },
          x.now,
        ),
      /ready|active shipment/,
    );
    assert.throws(
      () => getShipment(x.db, x.other, s.id),
      (e) => e instanceof InputError && e.status === 404,
    );
    assert.equal(listShipments(x.db, x.other, new URLSearchParams()).total, 0);
    assert.throws(
      () => bookShipment(x.db, x.other, request, x.now),
      /not found/,
    );
    assert.throws(
      () =>
        quoteShipment(
          x.db,
          { ...x.staff, role: "viewer" },
          { order_id: x.order },
        ),
      /read-only/,
    );
  } finally {
    x.db.close();
  }
});
test("quote expiration, stale order/pickup revisions and unserviceable test PIN", () => {
  const x = setup();
  try {
    const q = x.quote();
    assert.throws(
      () =>
        bookShipment(
          x.db,
          x.user,
          { quote_id: q.id, request_key: "expired-0001" },
          x.now + 900001,
        ),
      /expired/,
    );
    assert.equal(
      reconcileBooking(x.db, x.user, { request_key: "expired-0001" }).state,
      "retryable",
    );
    x.db
      .prepare("UPDATE warehouses SET revision=revision+1 WHERE id=?")
      .run(x.warehouse);
    assert.throws(
      () =>
        bookShipment(
          x.db,
          x.user,
          { quote_id: q.id, request_key: "stale-0001" },
          x.now,
        ),
      /changed/,
    );
    const q2 = x.quote();
    saveOrder(
      x.db,
      x.user,
      { ...x.data, notes: "Changed", revision: 1 },
      x.order,
    );
    assert.throws(
      () =>
        bookShipment(
          x.db,
          x.user,
          { quote_id: q2.id, request_key: "stale-0002" },
          x.now,
        ),
      /changed/,
    );
    const invalid = { ...x.data.recipient, pincode: "999999" };
    assert.throws(() => saveOrder(x.db, x.user, {
      ...x.data, recipient: invalid, revision: 2,
    }, x.order), /PIN code/);
    assert.ok(simulatedServices(x.data.recipient, invalid, x.data.packages).every(q => !q.available));
  } finally {
    x.db.close();
  }
});
test("failure and lost-response retries recover exactly one shipment", () => {
  for (const scenario of ["fail_once", "timeout_after_booking"]) {
    const x = setup();
    try {
      const request = {
        quote_id: x.quote().id,
        request_key: "retry-request",
        scenario,
      };
      const initial = bookShipment(x.db, x.user, request, x.now);
      assert.equal(
        initial.state,
        scenario === "fail_once" ? "retryable" : "unknown",
      );
      if (scenario === "timeout_after_booking")
        assert.equal(reconcileBooking(x.db, x.user, request).state, "booked");
      const recovered = bookShipment(x.db, x.user, request, x.now + 1);
      assert.equal(recovered.state, "booked");
      assert.equal(
        bookShipment(x.db, x.user, request, x.now + 2).id,
        recovered.id,
      );
      assert.equal(
        x.db.prepare("SELECT count(*) n FROM shipments").get()!.n,
        1,
      );
      assert.throws(
        () =>
          bookShipment(
            x.db,
            x.user,
            {
              ...request,
              scenario: scenario === "fail_once" ? "success" : "fail_once",
            },
            x.now,
          ),
        /different booking/,
      );
    } finally {
      x.db.close();
    }
  }
});
test("cancellation restores editability; rebooking does not duplicate dashboard activity", () => {
  const x = setup();
  try {
    const first = bookShipment(
      x.db,
      x.user,
      { quote_id: x.quote().id, request_key: "cancel-0001" },
      x.now,
    ).id!;
    cancelShipment(x.db, x.user, {
      id: first,
      revision: 1,
      note: "Customer request",
    });
    assert.equal(getOrder(x.db, x.user, x.order).status, "new");
    saveOrder(
      x.db,
      x.user,
      { ...x.data, notes: "Changed after cancellation", revision: 3 },
      x.order,
    );
    const second = bookShipment(
      x.db,
      x.user,
      { quote_id: x.quote().id, request_key: "rebook-0001" },
      x.now,
    ).id!;
    assert.notEqual(first, second);
    assert.equal(
      overview(x.db, 7, "", new Date(), x.user.customer_id!).activity.length,
      1,
    );
    replayTracking(x.db, x.staff, {
      id: second,
      event_key: "pickup-1",
      status: "in_transit",
      occurred_at: new Date(x.now + 1000).toISOString(),
    });
    assert.throws(
      () =>
        cancelShipment(x.db, x.user, {
          id: second,
          revision: 2,
          note: "Too late",
        }),
      /before pickup/,
    );
  } finally {
    x.db.close();
  }
});
test("tracking replay deduplicates, retains late events and protects terminal states", () => {
  const x = setup();
  try {
    const id = bookShipment(
      x.db,
      x.user,
      { quote_id: x.quote().id, request_key: "events-0001" },
      x.now,
    ).id!;
    const event = {
      id,
      event_key: "evt-1",
      status: "in_transit",
      location: "Chennai",
      note: "Pickup scan",
      occurred_at: new Date(x.now + 1000).toISOString(),
    };
    assert.throws(() => replayTracking(x.db, x.user, event), /staff access/);
    assert.equal(replayTracking(x.db, x.staff, event).applied, true);
    assert.equal(replayTracking(x.db, x.staff, event).disposition, "duplicate");
    assert.throws(
      () => replayTracking(x.db, x.staff, { ...event, note: "Different" }),
      /different content/,
    );
    assert.equal(
      replayTracking(x.db, x.staff, {
        ...event,
        event_key: "late",
        status: "info_received",
        occurred_at: new Date(x.now + 500).toISOString(),
      }).disposition,
      "out_of_order",
    );
    assert.equal(
      replayTracking(x.db, x.staff, {
        ...event,
        event_key: "delivered",
        status: "delivered",
        occurred_at: new Date(x.now + 3000).toISOString(),
      }).applied,
      true,
    );
    assert.equal(
      replayTracking(x.db, x.staff, {
        ...event,
        event_key: "regress",
        occurred_at: new Date(x.now + 4000).toISOString(),
      }).disposition,
      "terminal_state",
    );
    assert.equal(getShipment(x.db, x.user, id).status, "delivered");
    assert.equal(
      x.db.prepare("SELECT count(*) n FROM tracking_events").get()!.n,
      5,
    );
  } finally {
    x.db.close();
  }
});
test("full return reverses snapshots, prevents duplicates and requires staff QA after receipt", () => {
  const x = setup();
  try {
    const id = bookShipment(
      x.db,
      x.user,
      { quote_id: x.quote().id, request_key: "return-fwd" },
      x.now,
    ).id!;
    assert.throws(
      () =>
        quoteShipment(
          x.db,
          x.user,
          { order_id: x.order, parent_id: id },
          x.now,
        ),
      /delivered/,
    );
    replayTracking(x.db, x.staff, {
      id,
      event_key: "delivered",
      status: "delivered",
      occurred_at: new Date(x.now + 1000).toISOString(),
    });
    const q = quoteShipment(
      x.db,
      x.user,
      { order_id: x.order, parent_id: id },
      x.now + 2000,
    ).quotes[0];
    const reverse = bookShipment(
      x.db,
      x.user,
      { quote_id: q.id, request_key: "return-rev" },
      x.now + 2000,
    ).id!;
    const s = getShipment(x.db, x.user, reverse);
    assert.equal(s.snapshot.pickup.city, "Bengaluru");
    assert.equal(s.snapshot.recipient.city, "Chennai");
    assert.equal(s.snapshot.order.payment_mode, "prepaid");
    assert.throws(
      () =>
        quoteShipment(
          x.db,
          x.user,
          { order_id: x.order, parent_id: id },
          x.now + 2000,
        ),
      /return already exists/,
    );
    assert.throws(
      () =>
        reviewReturn(x.db, x.staff, {
          id: reverse,
          revision: 1,
          decision: "accepted",
          note: "Test",
        }),
      /received return/,
    );
    replayTracking(x.db, x.staff, {
      id: reverse,
      event_key: "received",
      status: "delivered",
      occurred_at: new Date(x.now + 3000).toISOString(),
    });
    assert.equal(getShipment(x.db, x.user, reverse).qa_status, "pending");
    assert.throws(
      () =>
        reviewReturn(x.db, x.user, {
          id: reverse,
          revision: 2,
          decision: "accepted",
          note: "Test",
        }),
      /staff access/,
    );
    reviewReturn(x.db, x.staff, {
      id: reverse,
      revision: 2,
      decision: "accepted",
      note: "Items intact",
    });
    assert.equal(getShipment(x.db, x.user, reverse).qa_status, "accepted");
  } finally {
    x.db.close();
  }
});
test("POD image validation, private access, duplicate uploads and review concurrency", async () => {
  const x = setup();
  try {
    const id = bookShipment(
      x.db,
      x.user,
      { quote_id: x.quote().id, request_key: "proof-0001" },
      x.now,
    ).id!;
    const png = await sharp({
      create: { width: 4, height: 4, channels: 3, background: "#ffffff" },
    })
      .png()
      .toBuffer();
    const input = {
      id,
      filename: "synthetic-proof.png",
      content: png.toString("base64"),
    };
    await assert.rejects(uploadProof(x.db, x.user, input), /delivered/);
    replayTracking(x.db, x.staff, {
      id,
      event_key: "delivered",
      status: "delivered",
      occurred_at: new Date(x.now + 1000).toISOString(),
    });
    await assert.rejects(
      uploadProof(x.db, x.user, {
        ...input,
        content: Buffer.from("<svg></svg>").toString("base64"),
      }),
      /valid PNG/,
    );
    const proof = await uploadProof(x.db, x.user, input);
    assert.equal((await uploadProof(x.db, x.user, input)).id, proof.id);
    assert.throws(() => getProof(x.db, x.other, proof.id), /not found/);
    assert.throws(
      () =>
        reviewProof(x.db, x.user, {
          id: proof.id,
          revision: 1,
          decision: "verified",
          note: "Test",
        }),
      /staff access/,
    );
    reviewProof(x.db, x.staff, {
      id: proof.id,
      revision: 1,
      decision: "verified",
      note: "Manual check complete",
    });
    assert.equal(getProof(x.db, x.user, proof.id).status, "verified");
    assert.throws(
      () =>
        reviewProof(x.db, x.staff, {
          id: proof.id,
          revision: 1,
          decision: "rejected",
          note: "Stale",
        }),
      /already reviewed/,
    );
  } finally {
    x.db.close();
  }
});


test("medium regressions: fresh scans, scoped references, international returns and multiline feedback", () => {
  const x = setup();
  try {
    const old = x.now - 9 * 86400000;
    const q = quoteShipment(x.db, x.user, {order_id:x.order}, old).quotes[0];
    const id = bookShipment(x.db,x.user,{quote_id:q.id,request_key:"medium-forward"},old).id!;
    replayTracking(x.db,x.staff,{id:id,event_key:"transit",status:"in_transit",occurred_at:new Date(old+1000).toISOString()});
    assert.equal(performance(reportRows(x.db,x.user,{}),x.now).stale,1);
    replayTracking(x.db,x.staff,{id:id,event_key:"fresh",status:"in_transit",occurred_at:new Date(x.now).toISOString()});
    assert.equal(performance(reportRows(x.db,x.user,{}),x.now).stale,0);
    assert.equal(getShipment(x.db,x.user,id).last_event_at,old+1000);
    const otherWarehouse = saveWarehouse(x.db,x.staff,{...x.data.recipient,customer_id:x.other.customer_id,code:"OTHER"});
    const otherOrder = saveOrder(x.db,x.other,{...x.data,customer_id:x.other.customer_id,warehouse_id:otherWarehouse});
    assert.throws(() => saveOrder(x.db,x.other,{...x.data,reference:"ship-1",customer_id:x.other.customer_id,warehouse_id:otherWarehouse}),/already exists/);
    const otherQuote = quoteShipment(x.db,x.other,{order_id:otherOrder}).quotes[0];
    bookShipment(x.db,x.other,{quote_id:otherQuote.id,request_key:"medium-other"});
    const customers = performance(reportRows(x.db,x.staff,{})).customers;
    assert.equal(customers.length,2);
    assert.notEqual(customers[0][0],customers[1][0]);
    assert.deepEqual(customers.map(c=>c[1]),[1,1]);
    const international = saveOrder(x.db,x.user,{...x.data,reference:"MEDIUM-GB",recipient:{...x.data.recipient,pincode:"SW1A 1AA",city:"London",state:"London"},shipping:shippingDetails({country:"GB",currency:"GBP",declared_value:"50",description:"Shirts"})});
    const iq=quoteShipment(x.db,x.user,{order_id:international},x.now).quotes[0];
    const parent=bookShipment(x.db,x.user,{quote_id:iq.id,request_key:"medium-international"},x.now).id!;
    replayTracking(x.db,x.staff,{id:parent,event_key:"delivered",status:"delivered",occurred_at:new Date(x.now+1000).toISOString()});
    saveFeedback(x.db,x.user,{shipment_id:parent,score:9,note:"First line\r\nSecond line",revision:0});
    assert.equal(x.db.prepare("SELECT note FROM shipment_feedback WHERE shipment_id=?").get(parent)?.note,"First line\nSecond line");
    assert.throws(()=>saveFeedback(x.db,x.user,{shipment_id:parent,score:9,note:"Bad\x00note",revision:1}),/control/);
    assert.throws(()=>text("bad\nidentifier","ID"),/control/);
    x.db.prepare("UPDATE warehouses SET active=0,revision=revision+1 WHERE id=?").run(x.warehouse);
    const replacement=saveWarehouse(x.db,x.user,{...x.data.recipient,code:"RETURN",customer_id:x.user.customer_id});
    assert.throws(()=>quoteShipment(x.db,x.user,{order_id:international,parent_id:parent}),/warehouse|pickup/i);
    assert.throws(()=>quoteShipment(x.db,x.user,{order_id:international,parent_id:parent,return_warehouse_id:otherWarehouse}),/warehouse|pickup/i);
    const returns=quoteShipment(x.db,x.user,{order_id:international,parent_id:parent,return_warehouse_id:replacement});
    assert.equal(returns.snapshot.pickup_country,"GB");
    assert.equal(returns.snapshot.recipient_country,"IN");
    assert.equal(returns.snapshot.recipient.city,x.data.recipient.city);
    assert.equal(returns.quotes.length,1);
    assert.equal(returns.quotes[0].service,"Simulated international return");
    const returned=bookShipment(x.db,x.user,{quote_id:returns.quotes[0].id,request_key:"medium-return"});
    assert.equal(getShipment(x.db,x.user,returned.id!).snapshot.order.warehouse_id,replacement);
    assert.equal(getOrder(x.db,x.user,international).warehouse_id,x.warehouse);
  } finally { x.db.close(); }
});


test("exception recovery retains the last applied milestone and keeps rejected scans", () => {
  const x = setup();
  try {
    const id=bookShipment(x.db,x.user,{quote_id:x.quote().id,request_key:"exception-recovery"},x.now).id!;
    let sequence=0;
    const replay=(status:string) => replayTracking(x.db,x.staff,{
      id,event_key:`recovery-${++sequence}`,status,
      occurred_at:new Date(x.now+sequence*100).toISOString(),
    });
    assert.equal(replay("out_for_delivery").applied,true);
    assert.equal(replay("exception").applied,true);
    assert.equal(replay("in_transit").disposition,"no_progress");
    assert.equal(replay("info_received").disposition,"no_progress");
    assert.equal(getShipment(x.db,x.user,id).status,"exception");
    assert.equal(replay("out_for_delivery").applied,true);
    assert.equal(replay("exception").applied,true);
    assert.equal(replay("exception").disposition,"no_progress");
    assert.equal(replay("in_transit").disposition,"no_progress");
    assert.equal(replay("delivered").applied,true);
    assert.equal(replay("in_transit").disposition,"terminal_state");
    assert.equal(x.db.prepare("SELECT count(*) n FROM tracking_events WHERE shipment_id=? AND applied=0").get(id)?.n,5);
  } finally { x.db.close(); }
});

test("1-click waybill generation assigns unique tracking no, survives cancellation rebooking, enforces isolation and encodes Code 128B barcodes", () => {
  const x = setup();
  try {
    assert.throws(
      () => generateWaybill(x.db, x.other, { order_id: x.order }, x.now),
      (e) => e instanceof InputError && e.status === 404,
    );
    const first = generateWaybill(x.db, x.user, { order_id: x.order }, x.now);
    assert.equal(first.state, "booked");
    assert.match(first.awb, /^SIM-[A-F0-9]{16}$/);
    assert.match(first.parcel_reference, /^PRC-\d{8}-[A-F0-9]{6}$/);
    // Idempotent repeat click returns the exact same shipment & tracking number.
    const repeat = generateWaybill(x.db, x.user, { order_id: x.order }, x.now + 1000);
    assert.equal(repeat.id, first.id);
    assert.equal(repeat.awb, first.awb);
    // Order worklist exposes tracking no and supports searching by AWB.
    const listed = listOrders(x.db, x.user, new URLSearchParams({ q: first.awb }));
    assert.equal(listed.total, 1);
    assert.equal(listed.rows[0].awb, first.awb);
    assert.equal(listed.rows[0].shipment_id, first.id);
    // Cancel before pickup and regenerate cleanly with a brand-new unique AWB.
    cancelShipment(x.db, x.user, { id: first.id, revision: 1, note: "Recheck box" });
    const second = generateWaybill(x.db, x.user, { order_id: x.order }, x.now + 2000);
    assert.notEqual(second.id, first.id);
    assert.notEqual(second.awb, first.awb);
    assert.equal(getShipment(x.db, x.user, second.id).snapshot.parcel_reference, first.parcel_reference);
    // Code 128B SVG barcode geometry is deterministic and non-empty.
    const geom = encodeCode128B(second.awb);
    assert.equal(geom.value, second.awb);
    assert.ok(geom.width > 100 && geom.bars.length > 30);
    assert.deepEqual(encodeCode128B(second.awb), geom);
    assert.equal(encodeCode128B("A\nB\u0000C").value, "ABC");
  } finally {
    x.db.close();
  }
});

test("P3 lost acceptance blocks other requests, edits and waybills until scoped lookup", () => {
  const x = setup();
  try {
    const quote = x.quote(), alternate = x.quote();
    const request = { quote_id: quote.id, request_key: "lost-acceptance", scenario: "timeout_after_booking" };
    const pending = bookShipment(x.db, x.user, request, x.now);
    assert.equal(pending.state, "unknown");
    assert.ok(pending.booking_ref);
    assert.equal(pendingBookingForOrder(x.db, x.user, x.order)?.booking_ref, pending.booking_ref);
    assert.equal(pendingBookingForOrder(x.db, x.other, x.order), null);
    assert.equal(x.db.prepare("SELECT count(*) n FROM shipments").get()!.n, 0);
    assert.equal(x.db.prepare("SELECT count(*) n FROM simulator_receipts").get()!.n, 1);
    assert.throws(() => bookShipment(x.db, x.staff, {
      quote_id: alternate.id, request_key: "second-click",
    }, x.now), /pending/);
    assert.throws(() => generateWaybill(x.db, x.staff, { order_id: x.order }), /pending/);
    assert.throws(() => saveOrder(x.db, x.user, { ...x.data, revision: 1 }, x.order), /pending/);
    assert.throws(() => reconcileBooking(x.db, x.other, request), /not found/);
    assert.throws(() => reconcileBooking(x.db, x.other, { order_id: x.order }), /not found/);
    assert.throws(() => x.db.prepare("UPDATE shipping_quotes SET price_paise=1 WHERE id=?").run(quote.id), /immutable/);
    const recovered = reconcileBooking(x.db, x.staff, { order_id: x.order });
    assert.equal(recovered.state, "booked");
    assert.equal(recovered.booking_ref, pending.booking_ref);
    assert.equal(pendingBookingForOrder(x.db, x.user, x.order), null);
    assert.equal(recovered.price_paise, quote.price_paise);
    assert.equal(bookShipment(x.db, x.user, request, x.now + 999999).id, recovered.id);
    assert.equal(x.db.prepare("SELECT count(*) n FROM tracking_events").get()!.n, 1);
  } finally { x.db.close(); }
});

test("P3 shipment write failure rolls back local changes but retains acceptance for recovery", () => {
  const x = setup();
  try {
    const request = { quote_id: x.quote().id, request_key: "local-write-failed" };
    x.db.exec("CREATE TEMP TRIGGER stop_event BEFORE INSERT ON tracking_events BEGIN SELECT RAISE(ABORT,'test failure'); END");
    assert.throws(() => bookShipment(x.db, x.user, request, x.now), /test failure/);
    x.db.exec("DROP TRIGGER stop_event");
    assert.equal(getOrder(x.db, x.user, x.order).status, "new");
    assert.equal(x.db.prepare("SELECT outcome FROM booking_attempts").get()!.outcome, "pending");
    const recovered = reconcileBooking(x.db, x.user, request);
    assert.equal(recovered.state, "booked");
    assert.equal(x.db.prepare("SELECT count(*) n FROM shipments").get()!.n, 1);
    assert.equal(x.db.prepare("SELECT count(*) n FROM simulator_receipts").get()!.n, 1);
  } finally { x.db.close(); }
});

test("P3 transport errors never resubmit, even after expiry, and confirmed paise come from lookup", () => {
  const x = setup();
  try {
    const request = { quote_id: x.quote().id, request_key: "transport-001" };
    let calls = 0, ref = "", committed = false;
    const provider: OfflineProvider = {
      id: "test", mode: "simulator", capabilities: ["book", "lookup"],
      book(input) {
        calls++;
        ref = input.booking_ref;
        committed = !x.db.isTransaction && !!x.db.prepare(
          "SELECT 1 FROM booking_attempts WHERE booking_ref=? AND outcome='pending'",
        ).get(ref);
        input.snapshot.pickup.city = "Mutated copy";
        throw new Error("No response");
      },
      lookup() { return { state: "unknown" }; },
    };
    const first = bookShipment(x.db, x.user, request, x.now, provider);
    assert.ok(committed);
    assert.equal(first.state, "unknown");
    assert.equal(first.booking_ref, ref);
    assert.equal(bookShipment(x.db, x.user, request, x.now + 900001, provider).state, "unknown");
    assert.throws(() => reconcileBooking(x.db, x.user, request), /provider unavailable/);
    provider.lookup = () => ({ state: "accepted", awb: "SIM-LATE", price_paise: 12.5 });
    assert.equal(reconcileBooking(x.db, x.user, request, provider).state, "unknown");
    provider.lookup = () => ({ state: "accepted", awb: "SIM-LATE", price_paise: 12345 });
    const result = reconcileBooking(x.db, x.user, request, provider);
    assert.equal(result.state, "booked");
    assert.equal(result.price_paise, 12345);
    assert.equal(getShipment(x.db, x.user, result.id!).snapshot.pickup.city, "Chennai");
    assert.equal(calls, 1);
  } finally { x.db.close(); }
});

test("P3 local crash before acceptance allows a fenced retry only after lookup", () => {
  const x = setup();
  try {
    const request = { quote_id: x.quote().id, request_key: "before-accept" };
    x.db.exec("CREATE TEMP TRIGGER stop_receipt BEFORE INSERT ON simulator_receipts BEGIN SELECT RAISE(ABORT,'test interruption'); END");
    const first = bookShipment(x.db, x.user, request, x.now - 60000);
    x.db.exec("DROP TRIGGER stop_receipt");
    assert.equal(first.state, "unknown");
    assert.equal(reconcileBooking(x.db, x.user, request).state, "retryable");
    const result = bookShipment(x.db, x.user, request, x.now);
    assert.equal(result.state, "booked");
    assert.equal(first.booking_ref, result.booking_ref);
    assert.equal(x.db.prepare("SELECT attempts FROM booking_attempts").get()!.attempts, 2);
  } finally { x.db.close(); }
});

test("H03 strict tracking timestamp validation rejects impossible calendar dates and invalid clocks while allowing valid leap and offset-crossing dates", () => {
  const x = setup();
  try {
    const bookedAt = Date.parse("2024-02-20T10:00:00Z");
    const evalNow = Date.parse("2026-05-01T12:00:00Z");
    const q = quoteShipment(x.db, x.user, { order_id: x.order }, bookedAt).quotes[0];
    const shipId = bookShipment(x.db, x.user, { quote_id: q.id, request_key: "h03-strict-ts" }, bookedAt).id!;

    for (const bad of [
      "2026-02-30T10:00:00Z",
      "2025-02-29T10:00:00Z",
      "2026-04-31T10:00:00Z",
      "2026-02-21T24:00:00Z",
      "2026-02-21T10:60:00Z",
      "2026-02-21T10:00:60Z",
      "2026-02-21T10:00:00+25:00",
    ]) {
      assert.throws(
        () =>
          replayTracking(
            x.db,
            x.staff,
            { id: shipId, event_key: "bad-" + bad, status: "delivered", occurred_at: bad },
            evalNow,
          ),
        /date|clock|offset|Event time/i,
        `Should reject ${bad}`,
      );
    }
    assert.equal(getShipment(x.db, x.user, shipId).status, "info_received");
    assert.equal(
      x.db.prepare("SELECT count(*) n FROM tracking_events WHERE shipment_id=?").get(shipId)!.n,
      1,
    );

    const leap = replayTracking(
      x.db,
      x.staff,
      { id: shipId, event_key: "leap-ok", status: "in_transit", occurred_at: "2024-02-29T12:00:00Z" },
      evalNow,
    );
    assert.equal(leap.applied, true);
    const offsetCross = parseTrackingTimestamp("2024-03-01T00:30:00+05:30", true);
    assert.equal(new Date(offsetCross).toISOString(), "2024-02-29T19:00:00.000Z");
    const delivered = replayTracking(
      x.db,
      x.staff,
      { id: shipId, event_key: "offset-ok", status: "delivered", occurred_at: "2024-03-01T00:30:00+05:30" },
      evalNow,
    );
    assert.equal(delivered.applied, true);
    assert.equal(getShipment(x.db, x.user, shipId).status, "delivered");
  } finally {
    x.db.close();
  }
});

test("M03 return candidate query excludes already-returned shipments before pagination and restores eligibility on cancellation", () => {
  const x = setup();
  try {
    const deliveredIds: string[] = [];
    for (let i = 1; i <= 21; i++) {
      const ordId = saveOrder(x.db, x.user, { ...x.data, reference: `M03-ORD-${String(i).padStart(2, "0")}` });
      const q = quoteShipment(x.db, x.user, { order_id: ordId }, x.now).quotes[0];
      const sid = bookShipment(x.db, x.user, { quote_id: q.id, request_key: `m03-fwd-${String(i).padStart(2, "0")}` }, x.now).id!;
      replayTracking(x.db, x.staff, {
        id: sid,
        event_key: `m03-deliv-${i}`,
        status: "delivered",
        occurred_at: new Date(x.now + 1000).toISOString(),
      }, x.now + 2000);
      deliveredIds.push(sid);
    }

    const before = listShipments(x.db, x.user, new URLSearchParams({ page: "1" }), "forward", { eligibleForReturn: true });
    assert.equal(before.total, 21);
    assert.equal(before.pages, 2);
    assert.equal(before.rows.length, 20);
    assert.equal(activeReturnForShipment(x.db, x.user, deliveredIds[0]), null);

    const firstShip = getShipment(x.db, x.user, deliveredIds[0]);
    const rq = quoteShipment(x.db, x.user, { order_id: firstShip.order_id, parent_id: firstShip.id }, x.now + 3000).quotes[0];
    const ret = bookShipment(x.db, x.user, { quote_id: rq.id, request_key: "m03-ret-01" }, x.now + 3000);
    assert.equal(ret.state, "booked");
    assert.equal(activeReturnForShipment(x.db, x.user, deliveredIds[0])?.id, ret.id);
    assert.equal(activeReturnForShipment(x.db, x.other, deliveredIds[0]), null);

    const afterBook = listShipments(x.db, x.user, new URLSearchParams({ page: "1" }), "forward", { eligibleForReturn: true });
    assert.equal(afterBook.total, 20);
    assert.equal(afterBook.pages, 1);
    assert.ok(!afterBook.rows.some((r) => r.id === deliveredIds[0]));

    cancelShipment(x.db, x.user, { id: ret.id, revision: 1, note: "Customer cancelled return" });
    assert.equal(activeReturnForShipment(x.db, x.user, deliveredIds[0]), null);
    const afterCancel = listShipments(x.db, x.user, new URLSearchParams({ page: "1" }), "forward", { eligibleForReturn: true });
    assert.equal(afterCancel.total, 21);
    assert.equal(afterCancel.pages, 2);
  } finally {
    x.db.close();
  }
});

test("M06 expired unused quote diagnostic and dry-run/bounded maintenance preserve referenced and fresh quotes cleanly", () => {
  const x = setup();
  try {
    const oldTime = x.now - 72 * 3600_000;
    // Generate 5 old quote batches (5 * 6 = 30 quotes) + 1 fresh quote batch (6 quotes)
    const oldBatches = Array.from({ length: 5 }, () =>
      quoteShipment(x.db, x.user, { order_id: x.order }, oldTime).quotes,
    );
    const freshBatch = quoteShipment(x.db, x.user, { order_id: x.order }, x.now).quotes;

    // Reference one old quote with a retryable attempt (fail_once) -> must NEVER be deleted
    const refRetryQuote = oldBatches[0][0];
    const retryRes = bookShipment(
      x.db,
      x.user,
      { quote_id: refRetryQuote.id, request_key: "m06-ref-retry", scenario: "fail_once" },
      oldTime,
    );
    assert.equal(retryRes.state, "retryable");

    // Reference another old quote with a pending attempt (timeout_after_booking) on a second order -> must NEVER be deleted
    const ord2 = saveOrder(x.db, x.user, { ...x.data, reference: "M06-ORD-2" });
    const oldQ2 = quoteShipment(x.db, x.user, { order_id: ord2 }, oldTime).quotes;
    const pendRes = bookShipment(
      x.db,
      x.user,
      { quote_id: oldQ2[0].id, request_key: "m06-ref-pend", scenario: "timeout_after_booking" },
      oldTime,
    );
    assert.equal(pendRes.state, "unknown");

    // Capture snapshots of referenced and fresh quotes to assert byte-identity after maintenance
    const refRetrySnapBefore = x.db
      .prepare("SELECT snapshot FROM shipping_quotes WHERE id=?")
      .get(refRetryQuote.id!)!.snapshot;
    const refPendSnapBefore = x.db
      .prepare("SELECT snapshot FROM shipping_quotes WHERE id=?")
      .get(oldQ2[0].id!)!.snapshot;
    const freshSnapBefore = x.db
      .prepare("SELECT snapshot FROM shipping_quotes WHERE id=?")
      .get(freshBatch[0].id!)!.snapshot;

    // Read-only diagnostic & dry-run preview agree exactly (36 old quotes - 2 referenced = 34 expired unused)
    const diag = expiredUnusedQuotesReport(x.db, { now: x.now, graceMs: 24 * 3600_000 });
    assert.equal(diag.deletion_enabled, false);
    assert.equal(diag.expired_unreferenced_count, 34);
    assert.ok(diag.oldest_age_ms >= 71 * 3600_000);
    assert.ok(diag.snapshot_chars > 0);

    const dry = pruneExpiredUnusedQuotes(x.db, { now: x.now, graceMs: 24 * 3600_000, limit: 10 });
    assert.equal(dry.dry_run, true);
    assert.equal(dry.eligible_count, 34);
    assert.equal(dry.batch_count, 10);
    assert.equal(dry.deleted_count, 0);

    // Bounded execution in batches of 10 resumes cleanly until 0 remain
    const run1 = pruneExpiredUnusedQuotes(x.db, { now: x.now, graceMs: 24 * 3600_000, limit: 10, dryRun: false });
    assert.equal(run1.deleted_count, 10);
    assert.equal(run1.remaining_count, 24);
    const run2 = pruneExpiredUnusedQuotes(x.db, { now: x.now, graceMs: 24 * 3600_000, limit: 100, dryRun: false });
    assert.equal(run2.deleted_count, 24);
    assert.equal(run2.remaining_count, 0);

    // Repeat run does zero further work
    const run3 = pruneExpiredUnusedQuotes(x.db, { now: x.now, graceMs: 24 * 3600_000, limit: 100, dryRun: false });
    assert.equal(run3.deleted_count, 0);
    assert.equal(run3.remaining_count, 0);

    // Referenced and fresh rows remain byte-identical, and integrity + FK checks pass
    assert.equal(
      x.db.prepare("SELECT snapshot FROM shipping_quotes WHERE id=?").get(refRetryQuote.id!)!.snapshot,
      refRetrySnapBefore,
    );
    assert.equal(
      x.db.prepare("SELECT snapshot FROM shipping_quotes WHERE id=?").get(oldQ2[0].id!)!.snapshot,
      refPendSnapBefore,
    );
    assert.equal(
      x.db.prepare("SELECT snapshot FROM shipping_quotes WHERE id=?").get(freshBatch[0].id!)!.snapshot,
      freshSnapBefore,
    );
    assert.equal(x.db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
    assert.equal(x.db.prepare("PRAGMA foreign_key_check").all().length, 0);
  } finally {
    x.db.close();
  }
});

test("Blue Dart admin order check is read-only, tenant safe and never returns payloads",()=>{
  const {db,order,staff,user,other}=setup();
  try {
    const params={order_id:order, product:"Apex",day:"2099-03-10",time:"15:10"};
    for(const denied of [user,other,{...staff,role:"operator" as const},{...staff,customer_id:user.customer_id}])
      assert.throws(()=>blueDartPreview(db,denied,params),/administrator/);
    const count=()=>db.prepare("SELECT total_changes() AS n").get()?.n;
    const before=count();
    const result=blueDartPreview(db,staff,params);
    assert.deepEqual(result,{product:"A",payment:"P",pieces:1,kg:0.5,cod:0,estimates:[]});
    assert.equal(count(),before);
    assert.throws(()=>blueDartPreview(db,staff,{...params,product:"invalid"}),/product/);
  } finally {db.close();}
});
test("Blue Dart draft uses the committed intent and recovers a lost response without rebooking",()=>{
  const {db,user,quote,now}=setup();
  try {
    const q=quote();
    let submissions=0;
    const receipts=new Map<string,ReturnType<typeof bookingDecision>>();
    const provider:OfflineProvider={
      id:"bluedart-fixture",mode:"simulator",capabilities:["book","lookup"],
      book(input) {
        submissions++;
        const draft=prepareBlueDart(input,{product:"Ground",customerCode:"000000",originArea:"TST",
          registerPickup:true,day:"2099-01-02",time:"10:00"});
        if(db.isTransaction || !draft.waybill.Services.CreditReferenceNo) throw Error("Invalid booking boundary");
        const receipt=waybillResult(200,{IsError:false,AWBNo:"000000000001",IsErrorInPU:true},true);
        receipts.set(input.booking_ref,bookingDecision(receipt,input.price_paise));
        throw Error("Synthetic dropped response");
      },
      lookup(key) { return receipts.get(key) ?? {state:"unknown"}; },
    };
    const r={quote_id:q.id,request_key:"blue-dart-test"};
    assert.equal(bookShipment(db,user,r,now,provider).state,"unknown");
    assert.equal(bookShipment(db,user,r,now,provider).state,"booked");
    assert.equal(submissions,1);
  }finally{db.close();}
});
