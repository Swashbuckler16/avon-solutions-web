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
  type OrderData,
  type Address,
} from "./orders.ts";
import type { Decision, Dispatch, OfflineProvider } from "./carrier-provider.ts";
import { simulatedServices, simulatorProvider } from "./carrier-simulator.ts";
import { manualServices } from "./rate-cards.ts";
import { trackingStatuses, type TrackingStatus } from "./shipping-format.ts";

export type ShippingSnapshot = {
  pricing_source?: string;
  order: OrderData;
  pickup_country?: string;
  recipient_country?: string;
  pickup: Address;
  recipient: Address;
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
) {
  writable(user);
  const v = record(input);
  requireSimulator(v);
  const orderId = text(v.order_id, "Order ID"),
    parentId = v.parent_id ? text(v.parent_id, "Parent shipment") : null;
  return transaction(db, () => {
    const order = eligibility(db, user, orderId, parentId);
    const original = parentId ? getShipment(db, user, parentId).snapshot : null;
    const { data, total } = validateOrder(db, user, original ? {
      ...original.order,
      warehouse_id: v.return_warehouse_id || original.order.warehouse_id,
    } : order.details);
    const warehouse = db
      .prepare("SELECT details,revision FROM warehouses WHERE id=?")
      .get(data.warehouse_id)!;
    let pickup = address(JSON.parse(String(warehouse.details))),
      recipient = data.recipient;
    if (parentId) {
      recipient = pickup;
      pickup = original!.recipient;
    }
    const snapshot: ShippingSnapshot = {
      order: {
        ...data,
        payment_mode: parentId ? "prepaid" : data.payment_mode,
      },
      pickup,
      recipient,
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
    `SELECT b.booking_ref, q.carrier, q.service, q.price_paise, b.created_at
     FROM booking_attempts b JOIN shipping_quotes q ON q.id=b.quote_id
     JOIN orders o ON o.id=b.order_id
     WHERE b.order_id=? AND b.outcome='pending' AND (? IS NULL OR o.customer_id=?)`,
  ).get(orderId, user.customer_id ?? null, user.customer_id ?? null);
  return row ? {
    booking_ref: String(row.booking_ref),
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
      "INSERT INTO shipments(id,order_id,status,carrier,created_date,synthetic,mode,direction,parent_id,awb,service,price_paise,snapshot,created_at,last_event_at) VALUES (?,?,'info_received',?,?,1,'simulator',?,?,?,?,?,?,?,?)",
    ).run(
      id,
      quote.order_id,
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
      "INSERT INTO tracking_events(shipment_id,event_key,status,location,note,occurred_at,received_at,applied,disposition,raw) VALUES (?,'booking','info_received',?,'Simulated booking accepted',?,?,1,'applied',?)",
    ).run(
      id,
      quote.snapshot.pickup.city,
      now,
      now,
      JSON.stringify({ source: "simulator", status: "info_received" }),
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
    const bookingData = quote.parent_id ? quote.snapshot.order : order.details;
    validateOrder(db, user, bookingData);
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
    const pickup = db.prepare("SELECT active, revision FROM warehouses WHERE id=?").get(order.warehouse_id);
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
    const now = Date.now();
    db.prepare(
      "UPDATE shipments SET status='cancelled',revision=revision+1,last_event_at=? WHERE id=?",
    ).run(now, id);
    db.prepare(
      "INSERT INTO tracking_events(shipment_id,event_key,status,location,note,occurred_at,received_at,applied,disposition,raw) VALUES (?,'cancellation','cancelled','',?,?,?,1,'applied',?)",
    ).run(
      id,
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
    status = text(v.status, "Status", 30) as TrackingStatus,
    location = text(v.location ?? "", "Location", 100, false),
    note = multilineText(v.note ?? "", "Note", 250, false);
  if (!(trackingStatuses as readonly string[]).includes(status))
    throw new InputError("Unknown tracking status.");
  const occurred = parseTrackingTimestamp(v.occurred_at, false);
  if (!Number.isFinite(occurred) || occurred > now + 300000)
    throw new InputError(
      "Event time must be valid and no more than five minutes in the future.",
    );
  const raw = JSON.stringify({
    status,
    location,
    note,
    occurred_at: new Date(occurred).toISOString(),
  });
  return transaction(db, () => {
    const s = getShipment(db, user, id);
    simulatorOnly(s);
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
    let disposition = "applied";
    const rank: Record<string, number> = {
      info_received: 0,
      in_transit: 1,
      out_for_delivery: 2,
      delivered: 3,
      rto: 3,
    };
    // Exceptions do not erase the last reached milestone. Lower recovery scans
    // remain in the timeline without moving the operational status backwards.
    const milestone = s.status === "exception"
      ? String(db.prepare(
          "SELECT status FROM tracking_events WHERE shipment_id=? AND applied=1 AND status<>'exception' ORDER BY occurred_at DESC,id DESC LIMIT 1",
        ).get(id)?.status || "info_received")
      : s.status;
    if (["delivered", "rto", "cancelled"].includes(s.status))
      disposition = "terminal_state";
    else if (occurred <= s.last_event_at) disposition = "out_of_order";
    else if (
      status === s.status ||
      (status !== "exception" && rank[status] < rank[milestone])
    )
      disposition = "no_progress";
    const applied = disposition === "applied";
    db.prepare(
      "INSERT INTO tracking_events(shipment_id,event_key,status,location,note,occurred_at,received_at,applied,disposition,raw) VALUES (?,?,?,?,?,?,?,?,?,?)",
    ).run(
      id,
      eventKey,
      status,
      location,
      note,
      occurred,
      now,
      applied ? 1 : 0,
      disposition,
      raw,
    );
    if (applied)
      db.prepare(
        "UPDATE shipments SET status=?,last_event_at=?,revision=revision+1,qa_status=CASE WHEN direction='reverse' AND ?='delivered' THEN 'pending' ELSE qa_status END WHERE id=?",
      ).run(status, occurred, status, id);
    if (applied || (disposition === "no_progress" && status === s.status))
      db.prepare("UPDATE shipments SET last_scan_at=MAX(last_scan_at,?) WHERE id=?").run(occurred, id);
    audit(db, user, id, "tracking_replayed", eventKey + ": " + disposition);
    if (
      applied &&
      status === "exception" &&
      !db
        .prepare(
          "SELECT id FROM exception_cases WHERE shipment_id=? AND status<>'resolved'",
        )
        .get(id)
    ) {
      const caseId = randomUUID();
      db.prepare(
        "INSERT INTO exception_cases(id,shipment_id,kind,reason,created_at) VALUES (?,?,?,?,?)",
      ).run(
        caseId,
        id,
        s.status === "info_received" ? "npr" : "ndr",
        note || "Simulated tracking exception",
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
export function shipmentDetail(db: DatabaseSync, user: User, id: string) {
  const shipment = getShipment(db, user, id);
  const events = db
    .prepare(
      "SELECT id,event_key,status,location,note,occurred_at,received_at,applied,disposition FROM tracking_events WHERE shipment_id=? ORDER BY occurred_at DESC,id DESC",
    )
    .all(id);
  const proofs = db
    .prepare(
      "SELECT id,filename,status,created_at,review_note,revision FROM delivery_proofs WHERE shipment_id=? ORDER BY created_at DESC",
    )
    .all(id);
  const history = db
    .prepare(
      "SELECT action,note,created_at FROM shipment_audit WHERE shipment_id=? ORDER BY id DESC",
    )
    .all(id);
  return { shipment, events, proofs, history };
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

export function listShipments(
  db: DatabaseSync,
  user: User,
  params: URLSearchParams,
  direction = "forward",
  options?: { eligibleForReturn?: boolean },
) {
  const where = ["s.direction=?"],
    values: SQLInputValue[] = [direction];
  if (options?.eligibleForReturn) {
    where.push(
      "s.mode='simulator' AND s.status='delivered' AND NOT EXISTS (SELECT 1 FROM shipments r WHERE r.parent_id=s.id AND r.status<>'cancelled')",
    );
  }
  if (user.customer_id) {
    where.push("o.customer_id=?");
    values.push(user.customer_id);
  }
  for (const [key, column] of [
    ["status", "s.status"],
    ["carrier", "s.carrier"],
    ["qa", "s.qa_status"],
    ["mode", "s.mode"],
  ]) {
    if (params.get(key)) {
      where.push(`${column}=?`);
      values.push(params.get(key)!);
    }
  }
  if (params.get("q")) {
    where.push(
      "(s.awb LIKE ? ESCAPE '\\' OR o.reference LIKE ? ESCAPE '\\' OR o.customer LIKE ? ESCAPE '\\')",
    );
    const match =
      "%" +
      params
        .get("q")!
        .slice(0, 100)
        .replace(/[\\%_]/g, (c) => "\\" + c) +
      "%";
    values.push(match, match, match);
  }
  const from = params.get("from") ? date(params.get("from"), "from") : "";
  const to = params.get("to") ? date(params.get("to"), "to") : "";
  for (const [bound, op] of [
    [from, ">="],
    [to, "<="],
  ])
    if (bound) {
      where.push(`s.created_date${op}?`);
      values.push(bound);
    }
  if (from && to && from > to)
    throw new InputError("Start date must not follow end date.");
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
  const rows = db
    .prepare(
      `SELECT s.id,s.awb,s.status,s.carrier,s.service,s.mode,s.direction,s.created_date,s.price_paise,s.qa_status,o.reference,o.customer FROM shipments s JOIN orders o ON o.id=s.order_id WHERE ${clause} ORDER BY s.created_date DESC,s.created_at DESC,s.id DESC LIMIT 20 OFFSET ?`,
    )
    .all(...values, (page - 1) * 20);
  return { rows, total, page, pages };
}
