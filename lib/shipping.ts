import { randomUUID, createHash } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { User } from "./auth-core.ts";
import {
  InputError,
  record,
  text,
  multilineText,
  writable,
  transaction,
  getOrder,
  requireNoPendingBooking,
  validateOrder,
  address,
  date,
  moneyTotal,
  type OrderData,
  type Address,
} from "./orders.ts";
import { packageWeights } from "./order-format.ts";
import type { Decision, Dispatch, OfflineProvider } from "./carrier-provider.ts";
import { simulatedServices, simulatorProvider } from "./carrier-simulator.ts";
import { manualServices } from "./rate-cards.ts";
import {
  evaluateTrackingTransition,
  resolveTrackingMilestone,
  trackingStatuses,
  type TrackingStatus,
} from "./shipping-format.ts";
import { parseIdentifierList } from "./trips.ts";

export type ShippingSnapshot = {
  pricing_source?: string;
  order: OrderData;
  pickup_country?: string;
  recipient_country?: string;
  pickup: Address;
  recipient: Address;
  rto?: Address;
  total_paise: number;
  reference: string;
  parcel_reference?: string;
  customer: string;
  direction: "forward" | "reverse";
};
export type Shipment = {
  id: string;
  order_id: string;
  status: string;
  substatus?: string;
  effective_warehouse_id?: string | null;
  carrier: string;
  created_date: string;
  mode: "fixture" | "simulator";
  direction: "forward" | "reverse";
  parent_id: string | null;
  awb: string | null;
  service: string;
  price_paise: number;
  snapshot: ShippingSnapshot;
  created_at: number;
  last_event_at: number;
  last_scan_at?: number;
  expected_delivery_at?: number;
  revision: number;
  qa_status: string;
  qa_note: string;
  reference: string;
  customer: string;
  customer_id: string | null;
};
type Quote = {
  id: string;
  order_id: string;
  parent_id: string | null;
  order_revision: number;
  warehouse_revision: number;
  carrier: string;
  service: string;
  price_paise: number;
  chargeable_kg: number;
  eta_days: number;
  snapshot: ShippingSnapshot;
  expires_at: number;
};
export function getShipment(
  db: DatabaseSync,
  user: User,
  id: string,
): Shipment {
  const row = db
    .prepare(
      `SELECT s.*,o.reference,o.customer,o.customer_id FROM shipments s JOIN orders o ON o.id=s.order_id WHERE s.id=? ${user.customer_id ? "AND o.customer_id=?" : ""}`,
    )
    .get(id, ...(user.customer_id ? [user.customer_id] : []));
  if (!row) throw new InputError("Shipment not found.", 404);
  return { ...row, snapshot: JSON.parse(String(row.snapshot)) } as Shipment;
}
function simulatorOnly(s: Shipment) {
  if (s.mode !== "simulator")
    throw new InputError(
      "Historical fixtures cannot perform shipping operations. Create a complete order first.",
      409,
    );
}
function audit(
  db: DatabaseSync,
  user: User,
  id: string,
  action: string,
  note = "",
) {
  db.prepare(
    "INSERT INTO shipment_audit(shipment_id,user_id,action,note,created_at) VALUES (?,?,?,?,?)",
  ).run(id, user.id, action, note, Date.now());
}
function staff(user: User) {
  writable(user);
  if (user.customer_id)
    throw new InputError("Avon staff access is required for this action.", 403);
}
function eligibility(
  db: DatabaseSync,
  user: User,
  orderId: string,
  parentId?: string | null,
) {
  const order = getOrder(db, user, orderId);
  requireNoPendingBooking(db, orderId);
  if (parentId) {
    const parent = getShipment(db, user, parentId);
    simulatorOnly(parent);
    if (
      parent.order_id !== orderId ||
      parent.direction !== "forward" ||
      parent.status !== "delivered"
    )
      throw new InputError(
        "Only a delivered forward shipment can be returned.",
        409,
      );
    if (
      db
        .prepare(
          "SELECT id FROM shipments WHERE parent_id=? AND status<>'cancelled'",
        )
        .get(parentId)
    )
      throw new InputError("A return already exists for this shipment.", 409);
  } else {
    if (order.status !== "new")
      throw new InputError("Mark the order ready (new) before booking.", 409);
    if (
      db
        .prepare(
          "SELECT id FROM shipments WHERE order_id=? AND direction='forward' AND status<>'cancelled'",
        )
        .get(orderId)
    )
      throw new InputError(
        "An active shipment already exists for this order.",
        409,
      );
  }
  return order;
}
export function quoteShipment(
  db: DatabaseSync,
  user: User,
  input: unknown,
  now = Date.now(),
  proposal?: { warehouse_id?: string; packages?: OrderData["packages"] },
) {
  writable(user);
  const v = record(input);
  requireSimulator(v);
  const orderId = text(v.order_id, "Order ID"),
    parentId = v.parent_id ? text(v.parent_id, "Parent shipment") : null;
  return transaction(db, () => {
    const order = eligibility(db, user, orderId, parentId);
    const original = parentId ? getShipment(db, user, parentId).snapshot : null;
    const rtoOverrideId =
      !parentId && typeof v.rto_address_id === "string" && v.rto_address_id.trim()
        ? v.rto_address_id.trim()
        : undefined;
    const { data, total } = validateOrder(
      db,
      user,
      original
        ? {
            ...original.order,
            payment_mode: "prepaid",
            cod_amount: undefined,
            warehouse_id: v.return_warehouse_id || original.order.warehouse_id,
          }
        : {
            ...order.details,
            ...(proposal?.warehouse_id ? { warehouse_id: proposal.warehouse_id } : {}),
            ...(proposal?.packages ? { packages: proposal.packages } : {}),
            ...(rtoOverrideId ? { rto_address_id: rtoOverrideId, rto_address: undefined } : {}),
          },
      original ? { allowInactiveRefs: true } : undefined,
    );
    const warehouse = db
      .prepare("SELECT details,revision FROM warehouses WHERE id=?")
      .get(data.warehouse_id)!;
    let pickup = address(JSON.parse(String(warehouse.details))),
      recipient = data.recipient;
    const rto = data.rto_address || pickup;
    if (parentId) {
      recipient = pickup;
      pickup = v.return_pickup === undefined ? original!.recipient :
        address(v.return_pickup, original!.recipient_country || original!.order.shipping?.country || "IN");
    }
    const snapshot: ShippingSnapshot = {
      order: {
        ...data,
        payment_mode: parentId ? "prepaid" : data.payment_mode,
      },
      pickup,
      recipient,
      rto: parentId ? pickup : rto,
      pickup_country: parentId ? original!.recipient_country || original!.order.shipping?.country || "IN" : "IN",
      recipient_country: parentId ? "IN" : data.shipping?.country || "IN",
      total_paise: total,
      reference: order.reference,
      parcel_reference: order.parcel_reference || "",
      customer: order.customer,
      direction: parentId ? "reverse" : "forward",
    };
    const fictional = simulatedServices(pickup, recipient, data.packages);
    const manual = parentId
      ? []
      : manualServices(db, data, fictional[0].chargeable_kg);
    const services = manual.length
      ? manual
      : snapshot.pickup_country !== "IN" || snapshot.recipient_country !== "IN"
        ? fictional.slice(0, 1).map((s) => ({
            ...s,
            carrier: "Local simulator",
            service: parentId ? "Simulated international return" : "Simulated international",
            eta_days: 10,
            reason:
              "Fictional international service; no customs clearance or carrier availability verified.",
          }))
        : fictional;
    const quotes = services.map((service) => {
      if (!Number.isSafeInteger(service.price_paise) || service.price_paise < 0)
        throw new InputError("Invalid quote amount.", 409);
      if (!service.available)
        return { ...service, id: null, expires_at: now + 900000 };
      const id = randomUUID();
      db.prepare(
        "INSERT INTO shipping_quotes VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
      ).run(
        id,
        orderId,
        parentId,
        order.revision,
        Number(warehouse.revision),
        service.carrier,
        service.service,
        service.price_paise,
        service.chargeable_kg,
        service.eta_days,
        JSON.stringify({ ...snapshot, pricing_source: service.reason }),
        now + 900000,
      );
      return { ...service, id, expires_at: now + 900000 };
    });
    return { mode: "simulator", snapshot, quotes };
  });
}
export function requireSimulator(v: Record<string, unknown>) {
  if (v.mode !== undefined && v.mode !== "simulator")
    throw new InputError("Live shipping is unavailable. Only simulator mode is supported.", 503);
}

export function pendingBookingForOrder(db: DatabaseSync, user: User, orderId: string) {
  const row = db.prepare(
    `SELECT b.booking_ref, b.request_key, q.carrier, q.service, q.price_paise, b.created_at
     FROM booking_attempts b JOIN shipping_quotes q ON q.id=b.quote_id
     JOIN orders o ON o.id=b.order_id
     WHERE b.order_id=? AND b.outcome='pending' AND (? IS NULL OR o.customer_id=?)`,
  ).get(orderId, user.customer_id ?? null, user.customer_id ?? null);
  return row ? {
    booking_ref: String(row.booking_ref),
    request_key: String(row.request_key),
    carrier: String(row.carrier),
    service: String(row.service),
    price_paise: Number(row.price_paise),
    created_at: Number(row.created_at),
  } : null;
}

export type BookingResult = {
  state: "booked" | "retryable" | "unknown";
  booking_ref?: string;
  id?: string;
  price_paise?: number;
  message: string;
};
type Attempt = {
  provider: string;
  booking_ref: string;
  user_id: string;
  order_id: string;
  quote_id: string;
  attempts: number;
  scenario: string;
  outcome: string;
  shipment_id: string | null;
  created_at: number;
};

function loadQuote(db: DatabaseSync, id: string): Quote {
  const row = db.prepare("SELECT * FROM shipping_quotes WHERE id=?").get(id);
  if (!row) throw new InputError("Quote not found.", 404);
  return { ...row, snapshot: JSON.parse(String(row.snapshot)) } as Quote;
}

function status(db: DatabaseSync, user: User, attempt?: Attempt): BookingResult {
  const booking_ref = attempt?.booking_ref;
  if (attempt?.shipment_id) {
    const s = getShipment(db, user, attempt.shipment_id);
    return { state: "booked", booking_ref, id: s.id, price_paise: s.price_paise,
      message: "Existing simulated booking recovered. No duplicate created." };
  }
  if (!attempt || attempt.outcome === "retryable")
    return { state: "retryable", booking_ref, message: "No booking recorded for this request. Check the order before retrying." };
  return { state: "unknown", booking_ref, message: "Booking pending. Refresh its status before submitting another booking." };
}

function settle(db: DatabaseSync, user: User, attempt: Attempt, result: Decision): BookingResult {
  return transaction(db, () => {
    const ref = attempt.booking_ref;
    const current = db.prepare("SELECT * FROM booking_attempts WHERE booking_ref=?").get(ref) as Attempt;
    getOrder(db, user, current.order_id);
    if (current.outcome !== "pending" || current.attempts !== attempt.attempts)
      return status(db, user, current);
    if (result.state === "rejected") {
      db.prepare("UPDATE booking_attempts SET outcome='retryable' WHERE booking_ref=?").run(ref);
      return status(db, user, { ...current, outcome: "retryable" });
    }
    if (result.state !== "accepted" || !Number.isSafeInteger(result.price_paise) ||
        result.price_paise < 0 || typeof result.awb !== "string" || !result.awb.trim())
      return status(db, user, current);

    // Re-read the committed dispatch. An adapter cannot mutate the stored snapshot.
    const quote = loadQuote(db, attempt.quote_id);
    const now = attempt.created_at, id = randomUUID(), awb = result.awb;
    db.prepare(
      "INSERT INTO shipments(id,order_id,status,substatus,effective_warehouse_id,carrier,created_date,synthetic,mode,direction,parent_id,awb,service,price_paise,snapshot,created_at,last_event_at) VALUES (?,?,'info_received','info_received',?,?,?,1,'simulator',?,?,?,?,?,?,?,?)",
    ).run(
      id,
      quote.order_id,
      quote.snapshot.order.warehouse_id || null,
      quote.carrier,
      new Date(now).toISOString().slice(0, 10),
      quote.snapshot.direction,
      quote.parent_id,
      awb,
      quote.service,
      result.price_paise,
      JSON.stringify(quote.snapshot),
      now,
      now,
    );
    db.prepare("UPDATE shipments SET expected_delivery_at=?,last_scan_at=? WHERE id=?").run(
      now + quote.eta_days * 86400000,
      now,
      id,
    );
    db.prepare(
      "INSERT INTO tracking_events(shipment_id,event_key,status,substatus,source_status,location,reason,note,source_type,occurred_at,received_at,applied,disposition,raw) VALUES (?,'booking','info_received','info_received','BOOKING_ACCEPTED',?,'','Simulated booking accepted','simulator',?,?,1,'applied',?)",
    ).run(
      id,
      quote.snapshot.pickup.city,
      now,
      now,
      JSON.stringify({ source: "simulator", status: "info_received", substatus: "info_received" }),
    );
    if (!quote.parent_id) {
      db.prepare(
        "UPDATE orders SET status='shipped',revision=revision+1,updated_at=? WHERE id=?",
      ).run(now, quote.order_id);
      db.prepare(
        "INSERT INTO order_events(order_id,user_id,action,note,created_at) VALUES (?,?,?,?,?)",
      ).run(
        quote.order_id,
        attempt.user_id,
        "shipment_booked",
        "Local simulator: " + awb,
        now,
      );
    }
    audit(
      db,
      user,
      id,
      quote.parent_id ? "reverse_booked" : "booked",
      "Local simulator",
    );
    db.prepare(
      "UPDATE booking_attempts SET outcome='booked',shipment_id=? WHERE booking_ref=?",
    ).run(id, ref);
    return { state: "booked", booking_ref: ref, id, price_paise: result.price_paise,
      message: "Simulated shipment booked. No real pickup or charge." };
  });
}

function resolveAttempt(db: DatabaseSync, user: User, attempt: Attempt, provider: OfflineProvider) {
  getOrder(db, user, attempt.order_id);
  if (attempt.outcome !== "pending") return status(db, user, attempt);
  if (attempt.provider !== provider.id || provider.mode !== "simulator" ||
      !provider.capabilities.includes("lookup"))
    throw new InputError("Original booking provider unavailable.", 503);

  // Only the built-in simulator has an authoritative local receipt ledger.
  // Fence a crashed sender under the same write lock as the negative lookup.
  if (provider.id === "local") {
    return transaction(db, () => {
      const receipt = provider.lookup(attempt.booking_ref);
      if (receipt.state === "unknown" && Date.now() - attempt.created_at >= 30000)
        return settle(db, user, attempt, { state: "rejected" });
      return settle(db, user, attempt, receipt);
    });
  }
  let result: Decision;
  try {
    result = provider.lookup(attempt.booking_ref);
  } catch {
    return status(db, user, attempt);
  }
  return settle(db, user, attempt, result);
}

export function reconcileBooking(
  db: DatabaseSync, user: User, input: unknown, provider = simulatorProvider(db),
): BookingResult {
  writable(user);
  const v = record(input);
  requireSimulator(v);
  let row;
  if (v.order_id !== undefined) {
    const order = getOrder(db, user, text(v.order_id, "Order ID"));
    row = db.prepare(
      "SELECT * FROM booking_attempts WHERE order_id=? ORDER BY outcome='pending' DESC, created_at DESC,rowid DESC LIMIT 1",
    ).get(order.id);
  } else {
    row = db.prepare(
      "SELECT * FROM booking_attempts WHERE user_id=? AND request_key=?",
    ).get(user.id, text(v.request_key, "Request key", 80));
  }
  if (!row) return status(db, user);
  return resolveAttempt(db, user, row as Attempt, provider);
}

export function bookShipment(
  db: DatabaseSync, user: User, input: unknown, now = Date.now(),
  provider: OfflineProvider = simulatorProvider(db),
): BookingResult {
  writable(user);
  const v = record(input);
  requireSimulator(v);
  if (db.isTransaction) throw new InputError("Booking needs its own committed intent.", 409);
  const quoteId = text(v.quote_id, "Quote ID"),
    key = text(v.request_key, "Request key", 80),
    scenario = text(v.scenario ?? "success", "Simulation scenario", 40);
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(key))
    throw new InputError("Use a stable request key of 8–80 letters, digits, _ or -.");
  if (!["success", "fail_once", "timeout_after_booking"].includes(scenario))
    throw new InputError("Unknown simulation scenario.");
  const intent = transaction(db, () => {
    const quote = loadQuote(db, quoteId);
    getOrder(db, user, quote.order_id);
    const previous = db.prepare(
      "SELECT * FROM booking_attempts WHERE user_id=? AND request_key=?",
    ).get(user.id, key) as Attempt | undefined;
    if (previous && (previous.quote_id !== quoteId || previous.scenario !== scenario || previous.provider !== provider.id))
      throw new InputError("Request key was already used for a different booking.", 409);
    if (previous && previous.outcome !== "retryable") return { attempt: previous };
    const operation = quote.parent_id ? "returns" : "book";
    if (provider.mode !== "simulator" || !provider.capabilities.includes(operation) ||
        !provider[operation] || !provider.capabilities.includes("lookup"))
      throw new InputError("Requested shipping capability is unavailable.", 503);
    if (!Number.isSafeInteger(quote.price_paise) || quote.price_paise < 0)
      throw new InputError("Invalid quote amount.", 409);
    if (quote.expires_at <= now)
      throw new InputError("Quote expired. Fetch services again.", 409);
    const order = eligibility(db, user, quote.order_id, quote.parent_id);
    const bookingData = quote.parent_id ? quote.snapshot.order : quote.snapshot.order || order.details;
    validateOrder(db, user, bookingData, quote.parent_id ? { allowInactiveRefs: true } : undefined);
    const warehouse = db
      .prepare("SELECT revision FROM warehouses WHERE id=?")
      .get(bookingData.warehouse_id)!;
    if (
      order.revision !== quote.order_revision ||
      Number(warehouse.revision) !== quote.warehouse_revision
    )
      throw new InputError(
        "Order or pickup changed. Fetch services again.",
        409,
      );
    const attempt = db.prepare(
      `INSERT INTO booking_attempts(user_id,request_key,quote_id,scenario,attempts,outcome,created_at,booking_ref,order_id,provider)
       VALUES (?,?,?,?,1,'pending',?,?,?,?)
       ON CONFLICT(user_id,request_key) DO UPDATE SET
         attempts=attempts+1,outcome='pending',created_at=excluded.created_at RETURNING *`,
    ).get(user.id, key, quoteId, scenario, now, randomUUID(), order.id, provider.id) as Attempt;
    const dispatch: Dispatch = {
      booking_ref: attempt.booking_ref, attempt: attempt.attempts, quote_id: quoteId, carrier: quote.carrier,
      service: quote.service, price_paise: quote.price_paise, expires_at: quote.expires_at,
      snapshot: quote.snapshot,
      parent_awb: quote.parent_id ? getShipment(db, user, quote.parent_id).awb : null,
    };
    return { attempt, dispatch };
  });

  const { attempt, dispatch } = intent;
  if (!dispatch) return resolveAttempt(db, user, attempt, provider);
  if (scenario === "fail_once" && attempt.attempts === 1)
    return settle(db, user, attempt, { state: "rejected" });
  let result: Decision;
  try {
    result = dispatch.snapshot.direction === "reverse"
      ? provider.returns!(dispatch)
      : provider.book(dispatch);
  } catch {
    // A transport error does not prove that the provider rejected the booking.
    return status(db, user, attempt);
  }
  if (scenario === "timeout_after_booking" && result.state === "accepted")
    return status(db, user, attempt);
  return settle(db, user, attempt, result);
}
export function generateWaybill(
  db: DatabaseSync,
  user: User,
  input: unknown,
  now = Date.now(),
  provider?: OfflineProvider,
) {
  writable(user);
  const v = record(input);
  requireSimulator(v);
  const orderId = text(v.order_id, "Order ID"),
    suppliedKey = v.request_key
      ? text(v.request_key, "Request key", 80)
      : null;
  const order = getOrder(db, user, orderId);
  const key =
    suppliedKey ||
    `wb_${orderId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40)}_r${order.revision}`;
  const existing = db
    .prepare(
      "SELECT id,awb,carrier,service,mode FROM shipments WHERE order_id=? AND direction='forward' AND status<>'cancelled' ORDER BY created_at DESC,id DESC LIMIT 1",
    )
    .get(orderId) as
    | { id: string; awb: string | null; carrier: string; service: string; mode: string }
    | undefined;
  if (existing) {
    if (existing.mode !== "simulator" || !existing.awb)
      throw new InputError("This shipment has no printable simulated waybill.", 409);
    return {
      state: "booked" as const,
      id: existing.id,
      awb: existing.awb,
      carrier: existing.carrier,
      service: existing.service,
      reference: order.reference,
      parcel_reference: order.parcel_reference || "",
      message: "Existing simulated waybill ready.",
    };
  }
  const pending = pendingBookingForOrder(db, user, orderId);
  if (pending)
    throw new InputError(
      `Booking ${pending.booking_ref} is pending confirmation. Refresh booking status before generating a waybill.`,
      409,
    );

  const prior = db.prepare(
    "SELECT * FROM booking_attempts WHERE user_id=? AND request_key=?",
  ).get(user.id, key) as Attempt | undefined;
  let quoteId: string;
  if (prior) {
    if (prior.order_id !== orderId || prior.outcome !== "retryable")
      throw new InputError("Request key was already used for a different booking.", 409);
    const quote = loadQuote(db, prior.quote_id);
    const pickup = db.prepare("SELECT active, revision FROM warehouses WHERE id=?").get(quote.snapshot.order.warehouse_id);
    if (quote.expires_at <= now || order.revision !== quote.order_revision ||
        !pickup?.active || pickup.revision !== quote.warehouse_revision)
      throw new InputError(
        "The estimate expired or the order changed. Review a fresh estimate before booking.",
        409,
      );
    quoteId = prior.quote_id;
  } else {
    const quoted = quoteShipment(db, user, { order_id: orderId }, now);
    const available = quoted.quotes.filter((q) => q.available && q.id);
    if (!available.length)
      throw new InputError(
        "No simulated service is available for this order's route or weight.",
        409,
      );
    const preferredCarrier = quoted.snapshot.order.carrier;
    const chosen =
      available.find((q) => q.carrier === preferredCarrier) ||
      [...available].sort(
        (a, b) =>
          a.price_paise - b.price_paise || a.carrier.localeCompare(b.carrier),
      )[0];
    quoteId = chosen.id!;
  }

  const booked = bookShipment(
    db,
    user,
    { quote_id: quoteId, request_key: key, scenario: prior?.scenario ?? "success" },
    now,
    provider,
  );
  if (!booked.id) throw new InputError(booked.message, 409);
  const created = getShipment(db, user, booked.id!);
  return {
    state: "booked" as const,
    id: created.id,
    awb: created.awb || "",
    carrier: created.carrier,
    service: created.service,
    reference: order.reference,
    parcel_reference: order.parcel_reference || "",
    message:
      "Simulated waybill generated with unique tracking number. No real pickup or charge.",
  };
}
export function cancelShipment(db: DatabaseSync, user: User, input: unknown) {
  writable(user);
  const v = record(input);
  requireSimulator(v);
  const id = text(v.id, "Shipment ID"),
    note = multilineText(v.note, "Cancellation reason", 250);
  return transaction(db, () => {
    const s = getShipment(db, user, id);
    simulatorOnly(s);
    if (s.status === "cancelled") return { id, message: "Already cancelled." };
    if (s.revision !== Number(v.revision))
      throw new InputError("Shipment changed. Reload before cancelling.", 409);
    if (s.status !== "info_received")
      throw new InputError(
        "Simulator cancellation is supported only before pickup.",
        409,
      );
    const activeManifest = db
      .prepare(
        `SELECT m.id, m.manifest_no, m.status FROM manifest_shipments ms
         JOIN manifests m ON m.id=ms.manifest_id
         WHERE ms.shipment_id=? AND ms.active=1 LIMIT 1`,
      )
      .get(id) as { id: string; manifest_no: string; status: string } | undefined;
    if (activeManifest && activeManifest.status === "finalized") {
      throw new InputError(
        `Shipment belongs to finalized manifest ${activeManifest.manifest_no}. Void or replace the manifest before cancelling this shipment.`,
        409,
      );
    }
    if (db.prepare(`SELECT 1 FROM pickup_requests p, json_each(p.shipment_ids_json) j
        WHERE j.value=? AND p.status IN ('draft','requested','simulated_accepted','rescheduled') LIMIT 1`).get(id))
      throw new InputError("Cancel the active pickup request before cancelling this shipment.", 409);
    const now = Date.now();
    if (activeManifest && activeManifest.status === "draft") {
      db.prepare(
        "UPDATE manifest_shipments SET active=0,removed_at=? WHERE manifest_id=? AND shipment_id=? AND active=1",
      ).run(now, activeManifest.id, id);
      const remaining = db
        .prepare(
          `SELECT sh.snapshot
           FROM manifest_shipments ms
           JOIN shipments sh ON sh.id=ms.shipment_id
           WHERE ms.manifest_id=? AND ms.active=1`,
        )
        .all(activeManifest.id) as { snapshot: string }[];
      let parcelCount = 0;
      let totalWeightKg = 0;
      let codPaise = 0;
      for (const row of remaining) {
        const snap = JSON.parse(row.snapshot) as ShippingSnapshot;
        const pkgs = snap?.order?.packages || [];
        const weights = packageWeights(pkgs);
        parcelCount += Math.max(1, pkgs.length);
        totalWeightKg += weights.actualKg;
        if (snap?.order?.payment_mode === "cod") {
          codPaise += snap.order.cod_amount
            ? moneyTotal(snap.order.cod_amount, "COD amount")
            : Number(snap.total_paise || 0);
        }
      }
      db.prepare(
        `UPDATE manifests
         SET shipment_count=?,parcel_count=?,total_weight_kg=?,cod_paise=?,revision=revision+1,updated_at=?
         WHERE id=?`,
      ).run(
        remaining.length,
        parcelCount,
        Number(totalWeightKg.toFixed(3)),
        codPaise,
        now,
        activeManifest.id,
      );
    }
    db.prepare(
      "UPDATE shipments SET status='cancelled',substatus='cancelled',revision=revision+1,last_event_at=? WHERE id=?",
    ).run(now, id);
    db.prepare(
      "INSERT INTO tracking_events(shipment_id,event_key,status,substatus,source_status,location,reason,note,source_type,occurred_at,received_at,applied,disposition,raw) VALUES (?,'cancellation','cancelled','cancelled','CANCELLED','',?,?,'local_cancellation',?,?,1,'applied',?)",
    ).run(
      id,
      note,
      note,
      now,
      now,
      JSON.stringify({ source: "local_cancellation", note }),
    );
    if (s.direction === "forward") {
      db.prepare(
        "UPDATE orders SET status='new',revision=revision+1,updated_at=? WHERE id=?",
      ).run(now, s.order_id);
      db.prepare(
        "INSERT INTO order_events(order_id,user_id,action,note,created_at) VALUES (?,?,?,?,?)",
      ).run(s.order_id, user.id, "shipment_cancelled", note, now);
    }
    audit(db, user, id, "cancelled", note);
    return {
      id,
      message:
        "Simulated shipment cancelled. Forward orders can be edited and rebooked.",
    };
  });
}
export function parseTrackingTimestamp(
  value: unknown,
  requireOffset = false,
): number {
  const raw = text(value, "Event time", 40);
  const match =
    /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(?:(Z)|([+-])(\d{2}):(\d{2}))?$/i.exec(
      raw,
    );
  if (!match) {
    throw new InputError(
      requireOffset
        ? "Tracking timestamp needs a valid ISO date/time with Z or an explicit offset."
        : "Event time must be a valid ISO date/time.",
    );
  }
  const [
    ,
    datePart,
    hh,
    mm,
    ss = "00",
    frac = "",
    zulu,
    sign,
    offH,
    offM,
  ] = match;
  if (requireOffset && !zulu && !sign) {
    throw new InputError(
      "Tracking timestamp needs an ISO date/time with Z or an explicit offset.",
    );
  }
  // Strictly verify calendar date in the supplied date component before UTC conversion.
  date(datePart, "Event date");
  const [year, month, day] = datePart.split("-").map(Number);
  const hour = Number(hh),
    minute = Number(mm),
    second = Number(ss),
    ms = frac ? Number(frac.slice(0, 3).padEnd(3, "0")) : 0;
  if (hour > 23 || minute > 59 || second > 59) {
    throw new InputError("Event time must contain a valid clock value.");
  }
  if (zulu || sign) {
    let offsetMinutes = 0;
    if (sign) {
      const oh = Number(offH),
        om = Number(offM);
      if (oh > 23 || om > 59)
        throw new InputError("Event time offset must be within ±23:59.");
      offsetMinutes = (sign === "+" ? 1 : -1) * (oh * 60 + om);
    }
    return (
      Date.UTC(year, month - 1, day, hour, minute, second, ms) -
      offsetMinutes * 60_000
    );
  }
  const local = new Date(year, month - 1, day, hour, minute, second, ms);
  if (
    !Number.isFinite(local.getTime()) ||
    local.getFullYear() !== year ||
    local.getMonth() !== month - 1 ||
    local.getDate() !== day
  ) {
    throw new InputError("Event time must be a real calendar date and time.");
  }
  return local.getTime();
}

export function activeReturnForShipment(
  db: DatabaseSync,
  user: User,
  parentId: string,
) {
  const row = db
    .prepare(
      `SELECT r.id, r.awb, r.status, r.qa_status
       FROM shipments r JOIN orders o ON o.id=r.order_id
       WHERE r.parent_id=? AND r.status<>'cancelled' AND (? IS NULL OR o.customer_id=?)
       ORDER BY r.created_at DESC, r.id DESC LIMIT 1`,
    )
    .get(parentId, user.customer_id ?? null, user.customer_id ?? null);
  return row
    ? {
        id: String(row.id),
        awb: row.awb ? String(row.awb) : null,
        status: String(row.status),
        qa_status: String(row.qa_status),
      }
    : null;
}

export function replayTracking(
  db: DatabaseSync,
  user: User,
  input: unknown,
  now = Date.now(),
) {
  staff(user);
  const v = record(input),
    id = text(v.id, "Shipment ID"),
    eventKey = text(v.event_key, "Event ID", 80),
    rawStatus = text(v.status ?? v.substatus ?? "", "Status", 40),
    rawSubstatus = text(v.substatus ?? "", "Substatus", 40, false),
    sourceStatus = text(v.source_status ?? "", "Source status", 80, false),
    location = text(v.location ?? "", "Location", 100, false),
    reason = text(v.reason ?? "", "Reason", 160, false),
    note = multilineText(v.note ?? "", "Note", 250, false),
    sourceType = text(v.source_type ?? "manual", "Source type", 30, false) || "manual";
  const resolved = resolveTrackingMilestone(rawStatus, rawSubstatus);
  if (!resolved) throw new InputError("Unknown tracking status.");
  const status: TrackingStatus = resolved.primary;
  const occurred = parseTrackingTimestamp(v.occurred_at, false);
  if (!Number.isFinite(occurred) || occurred > now + 300000)
    throw new InputError(
      "Event time must be valid and no more than five minutes in the future.",
    );
  const raw = JSON.stringify({
    status,
    substatus: resolved.substatus,
    source_status: sourceStatus || undefined,
    location,
    reason: reason || undefined,
    note,
    occurred_at: new Date(occurred).toISOString(),
  });
  return transaction(db, () => {
    const s = getShipment(db, user, id);
    simulatorOnly(s);
    // When legacy "exception" is sent without an explicit substatus, preserve pre-pickup -> pickup_exception (NPR).
    const effectiveSubstatus =
      !rawSubstatus && rawStatus.trim().toLowerCase() === "exception" && s.status === "info_received"
        ? "pickup_exception"
        : resolved.substatus;
    const old = db
      .prepare(
        "SELECT raw,disposition FROM tracking_events WHERE shipment_id=? AND event_key=?",
      )
      .get(id, eventKey);
    if (old) {
      if (old.raw !== raw)
        throw new InputError("Event ID already has different content.", 409);
      return {
        applied: false,
        disposition: "duplicate",
        message: "Duplicate event ignored.",
      };
    }
    if (occurred < s.created_at)
      throw new InputError("Event cannot precede booking.");
    const lastMilestoneRow = db
      .prepare(
        "SELECT substatus, status FROM tracking_events WHERE shipment_id=? AND applied=1 AND status<>'exception' ORDER BY occurred_at DESC,id DESC LIMIT 1",
      )
      .get(id) as { substatus?: string; status?: string } | undefined;
    const milestoneSub =
      s.status === "exception"
        ? String(lastMilestoneRow?.substatus || lastMilestoneRow?.status || "info_received")
        : String(s.substatus || s.status);
    const disposition = evaluateTrackingTransition({
      currentStatus: s.status,
      currentSubstatus: String(s.substatus || s.status),
      lastAppliedMilestoneSubstatus: milestoneSub,
      lastEventAt: s.last_event_at,
      occurredAt: occurred,
      nextPrimary: status,
      nextSubstatus: effectiveSubstatus,
    });
    const applied = disposition === "applied";
    db.prepare(
      "INSERT INTO tracking_events(shipment_id,event_key,status,substatus,source_status,location,reason,note,source_type,occurred_at,received_at,applied,disposition,raw) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    ).run(
      id,
      eventKey,
      status,
      effectiveSubstatus,
      sourceStatus,
      location,
      reason,
      note,
      sourceType,
      occurred,
      now,
      applied ? 1 : 0,
      disposition,
      raw,
    );
    if (applied)
      db.prepare(
        "UPDATE shipments SET status=?,substatus=?,last_event_at=?,revision=revision+1,qa_status=CASE WHEN direction='reverse' AND ?='delivered' THEN 'pending' ELSE qa_status END WHERE id=?",
      ).run(status, effectiveSubstatus, occurred, status, id);
    if (applied || (disposition === "no_progress" && status === s.status))
      db.prepare("UPDATE shipments SET last_scan_at=MAX(last_scan_at,?) WHERE id=?").run(occurred, id);
    audit(db, user, id, "tracking_replayed", `${eventKey} (${effectiveSubstatus}): ${disposition}`);
    const exceptionKind =
      effectiveSubstatus === "pickup_exception" || effectiveSubstatus === "pickup_cancelled"
        ? "npr"
        : effectiveSubstatus === "delivery_exception" || effectiveSubstatus === "lost_or_damaged"
          ? "ndr"
          : s.status === "info_received"
            ? "npr"
            : "ndr";
    if (
      applied &&
      status === "exception" &&
      !db
        .prepare(
          "SELECT id FROM exception_cases WHERE shipment_id=? AND kind=? AND status<>'resolved'",
        )
        .get(id, exceptionKind)
    ) {
      const caseId = randomUUID();
      db.prepare(
        "INSERT INTO exception_cases(id,shipment_id,kind,reason,created_at) VALUES (?,?,?,?,?)",
      ).run(
        caseId,
        id,
        exceptionKind,
        reason || note || "Simulated tracking exception",
        now,
      );
      db.prepare(
        "INSERT INTO exception_history(case_id,user_id,action,note,created_at) VALUES (?,?,'opened',?,?)",
      ).run(
        caseId,
        user.id,
        "Created by local tracking replay: " + eventKey,
        now,
      );
    }
    return {
      applied,
      disposition,
      substatus: effectiveSubstatus,
      message: applied
        ? "Tracking updated."
        : "Event retained without changing current status: " + disposition,
    };
  });
}
export function reviewReturn(db: DatabaseSync, user: User, input: unknown) {
  staff(user);
  const v = record(input),
    id = text(v.id, "Shipment ID"),
    decision = text(v.decision, "QA decision", 20),
    note = multilineText(v.note, "QA note", 500);
  if (!["accepted", "rejected"].includes(decision))
    throw new InputError("Choose accepted or rejected.");
  return transaction(db, () => {
    const s = getShipment(db, user, id);
    simulatorOnly(s);
    if (
      s.direction !== "reverse" ||
      s.status !== "delivered" ||
      s.qa_status !== "pending"
    )
      throw new InputError(
        "QA requires a received return awaiting review.",
        409,
      );
    if (s.revision !== Number(v.revision))
      throw new InputError("Return changed. Reload before review.", 409);
    db.prepare(
      "UPDATE shipments SET qa_status=?,qa_note=?,revision=revision+1 WHERE id=?",
    ).run(decision, note, id);
    audit(db, user, id, "return_qa_" + decision, note);
    return { id };
  });
}
export async function uploadProof(
  db: DatabaseSync,
  user: User,
  input: unknown,
  recheck?: () => Promise<void>,
) {
  writable(user);
  const v = record(input),
    id = text(v.id, "Shipment ID"),
    filename = text(v.filename, "Filename", 120),
    encoded = text(v.content, "Image data", 1_400_000);
  const initial = getShipment(db, user, id);
  simulatorOnly(initial);
  if (initial.status !== "delivered")
    throw new InputError(
      "POD can be uploaded only for delivered shipments.",
      409,
    );
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded))
    throw new InputError("Invalid image encoding.");
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length > 1_000_000)
    throw new InputError("POD file must be at most 1 MB.", 413);
  const { default: sharp } = await import("sharp");
  let content: Buffer;
  try {
    const image = sharp(bytes, {
      limitInputPixels: 16_000_000,
      failOn: "warning",
    });
    const metadata = await image.metadata();
    if (!["jpeg", "png"].includes(metadata.format || ""))
      throw new Error("type");
    content = await image.rotate().png().toBuffer();
  } catch {
    throw new InputError(
      "Upload a valid PNG or JPEG image, up to 16 megapixels.",
    );
  }
  if (recheck) await recheck();
  if (content.length > 2_000_000)
    throw new InputError("Decoded proof exceeds 2 MB. Resize the image.", 413);
  return transaction(db, () => {
    const s = getShipment(db, user, id);
    if (s.status !== "delivered")
      throw new InputError("Shipment is not delivered.", 409);
    const hash = createHash("sha256").update(content).digest("hex"),
      existing = db
        .prepare(
          "SELECT id FROM delivery_proofs WHERE shipment_id=? AND sha256=?",
        )
        .get(id, hash);
    if (existing)
      return {
        id: String(existing.id),
        message: "This proof is already uploaded.",
      };
    const count = Number(
      db
        .prepare("SELECT count(*) n FROM delivery_proofs WHERE shipment_id=?")
        .get(id)!.n,
    );
    if (count >= 10)
      throw new InputError(
        "At most ten proof versions are supported per shipment.",
      );
    const proofId = randomUUID();
    db.prepare(
      "INSERT INTO delivery_proofs(id,shipment_id,uploaded_by,filename,content,sha256,created_at) VALUES (?,?,?,?,?,?,?)",
    ).run(proofId, id, user.id, filename, content, hash, Date.now());
    audit(db, user, id, "pod_uploaded", proofId);
    return { id: proofId, message: "Proof uploaded for manual review." };
  });
}
export function getProof(db: DatabaseSync, user: User, id: string) {
  const proof = db.prepare("SELECT * FROM delivery_proofs WHERE id=?").get(id);
  if (!proof) throw new InputError("Proof not found.", 404);
  getShipment(db, user, String(proof.shipment_id));
  return proof;
}
export function reviewProof(db: DatabaseSync, user: User, input: unknown) {
  staff(user);
  const v = record(input),
    id = text(v.id, "Proof ID"),
    decision = text(v.decision, "Decision", 20),
    note = multilineText(v.note, "Review note", 500);
  if (!["verified", "rejected"].includes(decision))
    throw new InputError("Choose verified or rejected.");
  return transaction(db, () => {
    const proof = getProof(db, user, id);
    if (proof.status !== "pending" || proof.revision !== Number(v.revision))
      throw new InputError(
        "Proof changed or was already reviewed. Reload.",
        409,
      );
    db.prepare(
      "UPDATE delivery_proofs SET status=?,reviewed_by=?,reviewed_at=?,review_note=?,revision=revision+1 WHERE id=?",
    ).run(decision, user.id, Date.now(), note, id);
    audit(db, user, String(proof.shipment_id), "pod_" + decision, note);
    return { id };
  });
}
export function listShipmentNotes(db: DatabaseSync, user: User, id: string) {
  getShipment(db, user, id);
  return db
    .prepare(
      `SELECT n.id, n.shipment_id, n.note, n.created_at, u.name AS author_name, u.role AS author_role
       FROM shipment_notes n JOIN users u ON u.id=n.user_id
       WHERE n.shipment_id=?
       ORDER BY n.created_at DESC, n.id DESC
       LIMIT 100`,
    )
    .all(id)
    .map((r) => ({ ...r })) as {
    id: string;
    shipment_id: string;
    note: string;
    created_at: number;
    author_name: string;
    author_role: string;
  }[];
}

export function addShipmentNote(db: DatabaseSync, user: User, input: unknown) {
  writable(user);
  const v = record(input);
  const shipmentId = text(v.shipment_id, "Shipment ID");
  const note = multilineText(v.note, "Shipment note", 500);
  return transaction(db, () => {
    const s = getShipment(db, user, shipmentId);
    const id = randomUUID();
    const now = Date.now();
    db.prepare(
      "INSERT INTO shipment_notes(id,shipment_id,user_id,note,created_at) VALUES (?,?,?,?,?)",
    ).run(id, s.id, user.id, note, now);
    audit(db, user, s.id, "note_added", note.slice(0, 120));
    return {
      id,
      shipment_id: s.id,
      note,
      created_at: now,
      author_name: user.name,
      author_role: user.role,
      message: "Shipment note saved.",
    };
  });
}

export function shipmentDetail(db: DatabaseSync, user: User, id: string) {
  const shipment = getShipment(db, user, id);
  const events = db
    .prepare(
      "SELECT id,event_key,status,substatus,source_status,location,reason,note,source_type,occurred_at,received_at,applied,disposition FROM tracking_events WHERE shipment_id=? ORDER BY occurred_at DESC,id DESC",
    )
    .all(id)
    .map((r) => ({ ...r }));
  const proofs = db
    .prepare(
      "SELECT id,filename,status,created_at,review_note,revision FROM delivery_proofs WHERE shipment_id=? ORDER BY created_at DESC",
    )
    .all(id)
    .map((r) => ({ ...r }));
  const history = db
    .prepare(
      "SELECT a.action,a.note,a.created_at,u.name actor FROM shipment_audit a JOIN users u ON u.id=a.user_id WHERE a.shipment_id=? ORDER BY a.id DESC",
    )
    .all(id)
    .map((r) => ({ ...r }));
  const notes = listShipmentNotes(db, user, id);
  const tags = db
    .prepare(
      "SELECT tag FROM order_tags WHERE order_id=? ORDER BY lower(tag)",
    )
    .all(shipment.order_id)
    .map((r) => String(r.tag));
  const activeManifest = db
    .prepare(
      `SELECT m.id, m.manifest_no, m.status, m.pickup_date, m.revision
       FROM manifest_shipments ms JOIN manifests m ON m.id=ms.manifest_id
       WHERE ms.shipment_id=? AND ms.active=1 LIMIT 1`,
    )
    .get(id) as
    | { id: string; manifest_no: string; status: string; pickup_date: string; revision: number }
    | undefined;
  const activePickup = db
    .prepare(
      `SELECT p.id, p.pickup_ref, p.status, p.pickup_date, p.window_start, p.window_end
       FROM pickup_requests p
       WHERE EXISTS(SELECT 1 FROM json_each(p.shipment_ids_json) WHERE value=?)
       ORDER BY p.created_at DESC LIMIT 1`,
    )
    .get(id) as
    | {
        id: string;
        pickup_ref: string;
        status: string;
        pickup_date: string;
        window_start: string;
        window_end: string;
      }
    | undefined;
  return {
    shipment,
    weights: shipment.snapshot?.order?.packages?.length ? packageWeights(shipment.snapshot.order.packages) : null,
    attempts: Number(db.prepare(`SELECT ${SHIPMENT_ATTEMPTS_SQL} attempts FROM shipments s WHERE s.id=?`).get(id)?.attempts ?? 0),
    events,
    proofs,
    history,
    notes,
    tags,
    activeManifest: activeManifest || null,
    activePickup: activePickup || null,
  };
}
export function expiredUnusedQuotesReport(
  db: DatabaseSync,
  options?: { now?: number; graceMs?: number },
) {
  const now = options?.now ?? Date.now();
  const graceMs = Math.max(0, Math.floor(options?.graceMs ?? 0));
  const cutoff = now - graceMs;
  const row = db
    .prepare(
      `SELECT count(*) AS count,
              MIN(q.expires_at) AS oldest_expires_at,
              COALESCE(SUM(length(q.snapshot)), 0) AS snapshot_chars
       FROM shipping_quotes q
       WHERE q.expires_at <= ?
         AND q.id NOT IN (SELECT quote_id FROM booking_attempts)`,
    )
    .get(cutoff) as {
    count: number;
    oldest_expires_at: number | null;
    snapshot_chars: number;
  };
  const oldest = row.oldest_expires_at != null ? Number(row.oldest_expires_at) : null;
  return {
    expired_unreferenced_count: Number(row.count),
    oldest_expires_at: oldest,
    oldest_age_ms: oldest != null ? Math.max(0, now - oldest) : 0,
    snapshot_chars: Number(row.snapshot_chars),
    cutoff,
    deletion_enabled: false as const,
  };
}

// Bounded quote maintenance defaults to dry-run. Production deletion remains
// disabled until Avon approves a retention grace period.
export function pruneExpiredUnusedQuotes(
  db: DatabaseSync,
  options?: { now?: number; graceMs?: number; limit?: number; dryRun?: boolean },
) {
  const now = options?.now ?? Date.now();
  const graceMs = Math.max(0, Math.floor(options?.graceMs ?? 24 * 3600_000));
  const limit = Math.max(1, Math.min(5000, Math.floor(options?.limit ?? 500)));
  const dryRun = options?.dryRun !== false;
  // Only exercise deletion in disposable in-memory rehearsals until retention is approved.
  if (!dryRun && db.location() !== null)
    throw new InputError("Quote deletion is disabled for persistent databases.", 403);
  const cutoff = now - graceMs;
  const selectCandidates = () =>
    db
      .prepare(
        `SELECT q.id FROM shipping_quotes q
         WHERE q.expires_at <= ?
           AND q.id NOT IN (SELECT quote_id FROM booking_attempts)
         ORDER BY q.expires_at ASC, q.id ASC
         LIMIT ?`,
      )
      .all(cutoff, limit)
      .map((r) => String(r.id));

  if (dryRun) {
    const report = expiredUnusedQuotesReport(db, { now, graceMs });
    return {
      dry_run: true,
      eligible_count: report.expired_unreferenced_count,
      batch_count: selectCandidates().length,
      deleted_count: 0,
      remaining_count: report.expired_unreferenced_count,
    };
  }
  return transaction(db, () => {
    const before = expiredUnusedQuotesReport(db, { now, graceMs }).expired_unreferenced_count;
    const ids = selectCandidates();
    // Recheck expiry and absence of ANY referencing booking attempt inside the write transaction.
    const del = db.prepare(
      `DELETE FROM shipping_quotes
       WHERE id = ?
         AND expires_at <= ?
         AND NOT EXISTS (SELECT 1 FROM booking_attempts b WHERE b.quote_id = shipping_quotes.id)`,
    );
    let deleted = 0;
    for (const id of ids) {
      deleted += Number(del.run(id, cutoff).changes);
    }
    const remaining = expiredUnusedQuotesReport(db, { now, graceMs }).expired_unreferenced_count;
    return {
      dry_run: false,
      eligible_count: before,
      batch_count: ids.length,
      deleted_count: deleted,
      remaining_count: remaining,
    };
  });
}

export type ShipmentTabCounts = {
  all: number;
  in_process: number;
  info_received: number;
  in_transit: number;
  out_for_delivery: number;
  exception: number;
  delivered: number;
  rto: number;
  cancelled: number;
};

export type AwbBulkSummary = {
  requested: number;
  unique_count: number;
  matched_tokens: string[];
  unmatched: string[];
  duplicates: string[];
  invalid: string[];
  ambiguous: { token: string; customers: string[]; count: number }[];
  truncated: boolean;
};

const SHIPMENT_ORDER_SOURCE_SQL = `CASE
  WHEN o.synthetic=1 THEN 'sample'
  WHEN COALESCE(json_extract(o.details,'$.order_source'),'')<>'' THEN json_extract(o.details,'$.order_source')
  WHEN EXISTS(SELECT 1 FROM channel_events ce WHERE ce.order_id=o.id) THEN 'channel'
  WHEN EXISTS(SELECT 1 FROM order_links ol WHERE ol.target_id=o.id) THEN 'transform'
  ELSE 'manual'
END`;

const SHIPMENT_ATTEMPTS_SQL = `MAX((SELECT count(*) FROM tracking_events te WHERE te.shipment_id=s.id AND te.applied=1 AND te.status='out_for_delivery'), CASE WHEN EXISTS(SELECT 1 FROM tracking_events te WHERE te.shipment_id=s.id AND te.applied=1 AND (te.status='delivered' OR te.substatus='delivery_exception')) THEN 1 ELSE 0 END)`;

const SHIPMENT_SUBSTATUS_SQL = `COALESCE(NULLIF(s.substatus,''), (SELECT COALESCE(NULLIF(te.substatus,''), te.note) FROM tracking_events te WHERE te.shipment_id=s.id AND te.applied=1 ORDER BY te.occurred_at DESC, te.id DESC LIMIT 1), '')`;

const SHIPMENT_LAST_NOTE_SQL = `COALESCE((SELECT te.note FROM tracking_events te WHERE te.shipment_id=s.id AND te.applied=1 ORDER BY te.occurred_at DESC, te.id DESC LIMIT 1), '')`;

const SHIPMENT_MANIFEST_STATUS_SQL = `COALESCE(
  (SELECT m.status FROM manifest_shipments ms JOIN manifests m ON m.id=ms.manifest_id WHERE ms.shipment_id=s.id AND ms.active=1 LIMIT 1),
  (SELECT CASE WHEN EXISTS(SELECT 1 FROM manifest_shipments ms2 JOIN manifests m2 ON m2.id=ms2.manifest_id WHERE ms2.shipment_id=s.id AND m2.status='voided') THEN 'voided' ELSE 'unmanifested' END)
)`;

const SHIPMENT_LABEL_STATUS_SQL = `CASE
  WHEN s.mode<>'simulator' OR COALESCE(s.awb,'')='' THEN 'unavailable'
  WHEN (SELECT count(*) FROM shipment_documents d WHERE d.shipment_id=s.id AND d.doc_type='label') > 1 THEN 'reprinted'
  WHEN EXISTS(SELECT 1 FROM shipment_documents d WHERE d.shipment_id=s.id AND d.doc_type='label') THEN 'generated'
  ELSE 'not_generated'
END`;

const SHIPMENT_PICKUP_STATUS_SQL = `COALESCE(
  (SELECT p.status FROM pickup_requests p WHERE EXISTS(SELECT 1 FROM json_each(p.shipment_ids_json) WHERE value=s.id) ORDER BY p.created_at DESC LIMIT 1),
  'none'
)`;

const SHIPMENT_EFF_WH_SQL = `COALESCE(NULLIF(s.effective_warehouse_id,''), o.warehouse_id)`;

export function listShipments(
  db: DatabaseSync,
  user: User,
  params: URLSearchParams,
  direction = "forward",
  options?: { eligibleForReturn?: boolean },
) {
  const baseWhere = ["s.direction=?"],
    baseValues: SQLInputValue[] = [direction];
  if (options?.eligibleForReturn) {
    baseWhere.push(
      "s.mode='simulator' AND s.status='delivered' AND NOT EXISTS (SELECT 1 FROM shipments r WHERE r.parent_id=s.id AND r.status<>'cancelled')",
    );
  }
  if (user.customer_id) {
    baseWhere.push("o.customer_id=?");
    baseValues.push(user.customer_id);
  } else {
    const customerFilter = (params.get("customer") || "").trim();
    if (customerFilter) {
      baseWhere.push("o.customer_id=?");
      baseValues.push(customerFilter);
    }
  }
  const warehouseFilter = (params.get("warehouse") || "").trim();
  if (warehouseFilter) {
    baseWhere.push(`(${SHIPMENT_EFF_WH_SQL})=?`);
    baseValues.push(warehouseFilter);
  }
  const serviceFilter = (params.get("service") || "").trim();
  if (serviceFilter) {
    baseWhere.push("s.service LIKE ? ESCAPE '\\'");
    baseValues.push(
      "%" + serviceFilter.slice(0, 80).replace(/[\\%_]/g, (c) => "\\" + c) + "%",
    );
  }
  const tripFilter = (params.get("trip") || "").trim();
  if (tripFilter) {
    baseWhere.push(
      "EXISTS(SELECT 1 FROM trip_orders to2 JOIN trips tr ON tr.id=to2.trip_id WHERE to2.order_id=o.id AND (tr.id=? OR lower(tr.code)=lower(?)))",
    );
    baseValues.push(tripFilter, tripFilter);
  }
  for (const [key, column] of [
    ["carrier", "s.carrier"],
    ["qa", "s.qa_status"],
    ["mode", "s.mode"],
    ["payment", "o.payment_mode"],
  ]) {
    const val = (params.get(key) || "").trim();
    if (val) {
      if (key === "payment" && !["prepaid", "cod"].includes(val))
        throw new InputError("Invalid payment mode filter.");
      if (key === "mode" && val === "external") {
        // Handled separately via external shipments list below; simulator/fixture table returns 0.
        baseWhere.push("1=0");
        continue;
      }
      baseWhere.push(`${column}=?`);
      baseValues.push(val);
    }
  }
  const sourceFilter = (params.get("source") || "").trim().toLowerCase();
  if (sourceFilter) {
    if (!["manual", "import", "channel", "transform", "sample"].includes(sourceFilter))
      throw new InputError("Invalid order source filter.");
    baseWhere.push(`(${SHIPMENT_ORDER_SOURCE_SQL})=?`);
    baseValues.push(sourceFilter);
  }
  const q = (params.get("q") || "").trim();
  if (q) {
    baseWhere.push(
      "(s.awb LIKE ? ESCAPE '\\' OR o.reference LIKE ? ESCAPE '\\' OR o.parcel_reference LIKE ? ESCAPE '\\' OR o.customer LIKE ? ESCAPE '\\')",
    );
    const match =
      "%" +
      q.slice(0, 100).replace(/[\\%_]/g, (c) => "\\" + c) +
      "%";
    baseValues.push(match, match, match, match);
  }
  const substatus = (params.get("substatus") || "").trim().slice(0, 100);
  if (substatus) {
    const esc = "%" + substatus.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
    baseWhere.push(
      `((${SHIPMENT_SUBSTATUS_SQL}) LIKE ? ESCAPE '\\' OR (${SHIPMENT_LAST_NOTE_SQL}) LIKE ? ESCAPE '\\')`,
    );
    baseValues.push(esc, esc);
  }
  const tag = (params.get("tag") || "").trim().slice(0, 32);
  if (tag) {
    baseWhere.push(
      "EXISTS(SELECT 1 FROM order_tags ot WHERE ot.order_id=o.id AND lower(ot.tag)=lower(?))",
    );
    baseValues.push(tag);
  }
  const attemptsRaw = (params.get("attempts") || "").trim();
  if (attemptsRaw) {
    const minAttempts = Number(attemptsRaw);
    if (!Number.isInteger(minAttempts) || minAttempts < 0 || minAttempts > 20)
      throw new InputError("Delivery attempts filter must be 0–20.");
    baseWhere.push(`${SHIPMENT_ATTEMPTS_SQL}>=?`);
    baseValues.push(minAttempts);
  }
  const labelStatus = (params.get("label_status") || "").trim();
  if (labelStatus) {
    if (labelStatus === "available") {
      baseWhere.push("s.mode='simulator' AND COALESCE(s.awb,'')<>''");
    } else if (["not_generated", "generated", "reprinted", "unavailable"].includes(labelStatus)) {
      baseWhere.push(`(${SHIPMENT_LABEL_STATUS_SQL})=?`);
      baseValues.push(labelStatus);
    } else {
      throw new InputError("Invalid label status filter.");
    }
  }
  const manifestStatus = (params.get("manifest_status") || "").trim();
  if (manifestStatus) {
    if (manifestStatus === "manifested") {
      baseWhere.push(`(${SHIPMENT_MANIFEST_STATUS_SQL}) IN ('draft','finalized')`);
    } else if (["unmanifested", "draft", "finalized", "voided"].includes(manifestStatus)) {
      baseWhere.push(`(${SHIPMENT_MANIFEST_STATUS_SQL})=?`);
      baseValues.push(manifestStatus);
    } else {
      throw new InputError("Invalid manifest status filter.");
    }
  }
  const pickupStatus = (params.get("pickup_status") || "").trim();
  if (pickupStatus) {
    if (
      [
        "none",
        "draft",
        "requested",
        "simulated_accepted",
        "simulated_rejected",
        "rescheduled",
        "cancelled",
        "missed",
        "collected",
      ].includes(pickupStatus)
    ) {
      baseWhere.push(`(${SHIPMENT_PICKUP_STATUS_SQL})=?`);
      baseValues.push(pickupStatus);
    } else {
      throw new InputError("Invalid pickup status filter.");
    }
  }

  const from = params.get("from") ? date(params.get("from"), "from") : "";
  const to = params.get("to") ? date(params.get("to"), "to") : "";
  for (const [bound, op] of [
    [from, ">="],
    [to, "<="],
  ])
    if (bound) {
      baseWhere.push(`s.created_date${op}?`);
      baseValues.push(bound);
    }
  if (from && to && from > to)
    throw new InputError("Start date must not follow end date.");

  const etaFrom = params.get("eta_from")
    ? date(params.get("eta_from"), "Expected delivery start")
    : "";
  const etaTo = params.get("eta_to")
    ? date(params.get("eta_to"), "Expected delivery end")
    : "";
  if (etaFrom && etaTo && etaFrom > etaTo)
    throw new InputError("Expected delivery start must not follow end date.");
  if (etaFrom) {
    baseWhere.push(
      "s.expected_delivery_at>0 AND date(s.expected_delivery_at/1000,'unixepoch')>=?",
    );
    baseValues.push(etaFrom);
  }
  if (etaTo) {
    baseWhere.push(
      "s.expected_delivery_at>0 AND date(s.expected_delivery_at/1000,'unixepoch')<=?",
    );
    baseValues.push(etaTo);
  }

  let awbSummary: AwbBulkSummary | null = null;
  const rawAwbs = (params.get("awbs") || "").trim();
  if (rawAwbs) {
    const parsed = parseIdentifierList(rawAwbs, 500);
    const matchedTokens = new Set<string>();
    const ambiguousMap = new Map<string, Set<string>>();
    if (parsed.unique.length > 0) {
      const lowerTokens = parsed.unique.map((t) => t.toLowerCase());
      const placeholders = lowerTokens.map(() => "?").join(",");
      const found = db
        .prepare(
          `SELECT s.id, s.awb, o.customer
           FROM shipments s JOIN orders o ON o.id=s.order_id
           WHERE s.direction=? AND lower(COALESCE(s.awb,'')) IN (${placeholders})
           ${user.customer_id ? "AND o.customer_id=?" : ""}`,
        )
        .all(
          direction,
          ...lowerTokens,
          ...(user.customer_id ? [user.customer_id] : []),
        ) as { id: string; awb: string; customer: string }[];
      const matchedIds: string[] = [];
      for (const row of found) {
        matchedIds.push(row.id);
        const awbLow = (row.awb || "").toLowerCase();
        for (const tok of parsed.unique) {
          if (tok.toLowerCase() === awbLow) {
            matchedTokens.add(tok);
            if (!user.customer_id) {
              const set = ambiguousMap.get(tok) || new Set<string>();
              set.add(row.customer);
              ambiguousMap.set(tok, set);
            }
          }
        }
      }
      if (matchedIds.length > 0) {
        const idPlaceholders = matchedIds.map(() => "?").join(",");
        baseWhere.push(`s.id IN (${idPlaceholders})`);
        baseValues.push(...matchedIds);
      } else {
        baseWhere.push("1=0");
      }
    } else {
      baseWhere.push("1=0");
    }
    const ambiguous = [...ambiguousMap.entries()]
      .filter(([, set]) => set.size > 1)
      .map(([token, set]) => ({
        token,
        customers: [...set].sort(),
        count: set.size,
      }));
    awbSummary = {
      requested: parsed.tokens.length,
      unique_count: parsed.unique.length,
      matched_tokens: parsed.unique.filter((t) => matchedTokens.has(t)),
      unmatched: parsed.unique.filter((t) => !matchedTokens.has(t)),
      duplicates: parsed.duplicates,
      invalid: parsed.invalid,
      ambiguous,
      truncated: parsed.truncated,
    };
  }

  const baseClause = baseWhere.join(" AND ");
  const tabRow = db
    .prepare(
      `SELECT count(*) AS all_count,
              sum(CASE WHEN s.status IN ('info_received','in_transit','out_for_delivery','exception') THEN 1 ELSE 0 END) AS in_process_count,
              sum(CASE WHEN s.status='info_received' THEN 1 ELSE 0 END) AS info_received_count,
              sum(CASE WHEN s.status='in_transit' THEN 1 ELSE 0 END) AS in_transit_count,
              sum(CASE WHEN s.status='out_for_delivery' THEN 1 ELSE 0 END) AS out_for_delivery_count,
              sum(CASE WHEN s.status='exception' THEN 1 ELSE 0 END) AS exception_count,
              sum(CASE WHEN s.status='delivered' THEN 1 ELSE 0 END) AS delivered_count,
              sum(CASE WHEN s.status='rto' THEN 1 ELSE 0 END) AS rto_count,
              sum(CASE WHEN s.status='cancelled' THEN 1 ELSE 0 END) AS cancelled_count
       FROM shipments s JOIN orders o ON o.id=s.order_id WHERE ${baseClause}`,
    )
    .get(...baseValues) as Record<string, number | null>;
  const tabCounts: ShipmentTabCounts = {
    all: Number(tabRow?.all_count || 0),
    in_process: Number(tabRow?.in_process_count || 0),
    info_received: Number(tabRow?.info_received_count || 0),
    in_transit: Number(tabRow?.in_transit_count || 0),
    out_for_delivery: Number(tabRow?.out_for_delivery_count || 0),
    exception: Number(tabRow?.exception_count || 0),
    delivered: Number(tabRow?.delivered_count || 0),
    rto: Number(tabRow?.rto_count || 0),
    cancelled: Number(tabRow?.cancelled_count || 0),
  };

  const where = [...baseWhere];
  const values = [...baseValues];
  const statusFilter = (params.get("status") || "").trim();
  if (statusFilter) {
    if (statusFilter === "in_process") {
      where.push(
        "s.status IN ('info_received','in_transit','out_for_delivery','exception')",
      );
    } else if (
      [
        "info_received",
        "in_transit",
        "out_for_delivery",
        "delivered",
        "exception",
        "rto",
        "cancelled",
      ].includes(statusFilter)
    ) {
      where.push("s.status=?");
      values.push(statusFilter);
    } else {
      throw new InputError("Invalid shipment status filter.");
    }
  }

  const clause = where.join(" AND ");
  const total = Number(
      db
        .prepare(
          `SELECT count(*) n FROM shipments s JOIN orders o ON o.id=s.order_id WHERE ${clause}`,
        )
        .get(...values)!.n,
    ),
    pages = Math.max(1, Math.ceil(total / 20)),
    page = Math.min(
      pages,
      Math.max(1, Math.floor(Number(params.get("page")) || 1)),
    );
  const tagStmt = db.prepare(
    "SELECT tag FROM order_tags WHERE order_id=? ORDER BY lower(tag)",
  );
  const rows = db
    .prepare(
      `SELECT s.id,s.order_id,s.awb,s.status,s.carrier,s.service,s.mode,s.direction,s.created_date,s.price_paise,s.qa_status,s.expected_delivery_at,s.revision,
              o.reference,o.parcel_reference,o.customer,o.customer_id,o.payment_mode,
              (${SHIPMENT_EFF_WH_SQL}) AS effective_warehouse_id,
              (SELECT w.name FROM warehouses w WHERE w.id=(${SHIPMENT_EFF_WH_SQL})) AS effective_warehouse_name,
              (${SHIPMENT_ORDER_SOURCE_SQL}) AS order_source,
              (${SHIPMENT_ATTEMPTS_SQL}) AS attempts,
              (${SHIPMENT_SUBSTATUS_SQL}) AS substatus,
              (${SHIPMENT_LABEL_STATUS_SQL}) AS label_status,
              (${SHIPMENT_MANIFEST_STATUS_SQL}) AS manifest_status,
              (SELECT m.id FROM manifest_shipments ms JOIN manifests m ON m.id=ms.manifest_id WHERE ms.shipment_id=s.id AND ms.active=1 LIMIT 1) AS manifest_id,
              (SELECT m.manifest_no FROM manifest_shipments ms JOIN manifests m ON m.id=ms.manifest_id WHERE ms.shipment_id=s.id AND ms.active=1 LIMIT 1) AS manifest_no,
              (${SHIPMENT_PICKUP_STATUS_SQL}) AS pickup_status,
              (SELECT p.pickup_ref FROM pickup_requests p WHERE EXISTS(SELECT 1 FROM json_each(p.shipment_ids_json) WHERE value=s.id) ORDER BY p.created_at DESC LIMIT 1) AS pickup_ref
       FROM shipments s JOIN orders o ON o.id=s.order_id
       WHERE ${clause}
       ORDER BY s.created_date DESC,s.created_at DESC,s.id DESC
       LIMIT 20 OFFSET ?`,
    )
    .all(...values, (page - 1) * 20)
    .map((r) => ({
      id: String(r.id),
      order_id: String(r.order_id),
      awb: r.awb ? String(r.awb) : null,
      status: String(r.status),
      carrier: String(r.carrier),
      service: String(r.service),
      mode: String(r.mode),
      direction: String(r.direction),
      created_date: String(r.created_date),
      price_paise: Number(r.price_paise),
      qa_status: String(r.qa_status),
      expected_delivery_at: Number(r.expected_delivery_at || 0),
      revision: Number(r.revision || 1),
      reference: String(r.reference),
      parcel_reference: String(r.parcel_reference || ""),
      customer: String(r.customer),
      customer_id: r.customer_id ? String(r.customer_id) : null,
      effective_warehouse_id: r.effective_warehouse_id ? String(r.effective_warehouse_id) : "",
      effective_warehouse_name: r.effective_warehouse_name ? String(r.effective_warehouse_name) : "",
      payment_mode: String(r.payment_mode),
      order_source: String(r.order_source || "manual"),
      attempts: Number(r.attempts || 0),
      substatus: String(r.substatus || ""),
      label_status: String(r.label_status || "unavailable"),
      manifest_status: String(r.manifest_status || "unmanifested"),
      manifest_id: r.manifest_id ? String(r.manifest_id) : null,
      manifest_no: r.manifest_no ? String(r.manifest_no) : null,
      pickup_status: String(r.pickup_status || "none"),
      pickup_ref: r.pickup_ref ? String(r.pickup_ref) : null,
      tags: tagStmt.all(String(r.order_id)).map((t) => String(t.tag)),
    }));
  return { rows, total, page, pages, tabCounts, awbSummary };
}
