import { randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { User } from "./auth-core.ts";
import {
  InputError,
  getOrder,
  multilineText,
  record,
  requireNoPendingBooking,
  text,
  transaction,
  writable,
  type OrderData,
} from "./orders.ts";
import { businessDate } from "./order-format.ts";

export type ParsedIdentifierList = {
  tokens: string[];
  unique: string[];
  duplicates: string[];
  invalid: string[];
  truncated: boolean;
};

const SAFE_ID_RE = /^[\w.-]{1,60}$/;

export function parseIdentifierList(
  raw: string,
  maxUnique = 500,
): ParsedIdentifierList {
  const pieces = raw
    .split(/[\r\n,;\t\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const unique: string[] = [];
  const duplicates: string[] = [];
  const invalid: string[] = [];
  let truncated = false;
  for (const piece of pieces) {
    if (!SAFE_ID_RE.test(piece)) {
      if (invalid.length < 100) invalid.push(piece.slice(0, 60));
      continue;
    }
    const lower = piece.toLowerCase();
    if (seen.has(lower)) {
      if (duplicates.length < 100) duplicates.push(piece);
      continue;
    }
    if (unique.length >= maxUnique) {
      truncated = true;
      continue;
    }
    seen.add(lower);
    unique.push(piece);
  }
  return { tokens: pieces, unique, duplicates, invalid, truncated };
}

export type TripSummary = {
  id: string;
  customer_id: string;
  customer_name: string;
  code: string;
  name: string;
  status: "open" | "closed" | "archived";
  notes: string;
  created_by: string;
  created_at: number;
  updated_at: number;
  revision: number;
  total_orders: number;
  ready_orders: number;
  held_orders: number;
  shipped_orders: number;
  cancelled_orders: number;
};

export type TripMemberRow = {
  order_id: string;
  reference: string;
  parcel_reference: string;
  destination: string;
  status: string;
  payment_mode: string;
  amount_paise: number;
  added_at: number;
};

export type TripHistoryRow = {
  id: number;
  action: string;
  note: string;
  user_name: string;
  created_at: number;
};

function generateTripCode(db: DatabaseSync, customerId: string): string {
  const stamp = businessDate().replaceAll("-", "");
  const check = db.prepare(
    "SELECT id FROM trips WHERE customer_id=? AND lower(code)=lower(?)",
  );
  for (let i = 0; i < 16; i++) {
    const code = `TRP-${stamp}-${randomBytes(2).toString("hex").toUpperCase()}`;
    if (!check.get(customerId, code)) return code;
  }
  throw new InputError("Unable to allocate a unique Trip ID right now.", 500);
}

function recordTripHistory(
  db: DatabaseSync,
  tripId: string,
  user: User,
  action: string,
  note = "",
) {
  db.prepare(
    "INSERT INTO trip_history(trip_id,user_id,action,note,created_at) VALUES (?,?,?,?,?)",
  ).run(tripId, user.id, action, note, Date.now());
}

export function getTrip(
  db: DatabaseSync,
  user: User,
  tripId: string,
): TripSummary {
  const row = db
    .prepare(
      `SELECT t.*, c.name AS customer_name,
        (SELECT count(*) FROM trip_orders m WHERE m.trip_id=t.id) AS total_orders,
        (SELECT count(*) FROM trip_orders m JOIN orders o ON o.id=m.order_id WHERE m.trip_id=t.id AND o.status='new') AS ready_orders,
        (SELECT count(*) FROM trip_orders m JOIN orders o ON o.id=m.order_id WHERE m.trip_id=t.id AND o.status='unprocessed') AS held_orders,
        (SELECT count(*) FROM trip_orders m JOIN orders o ON o.id=m.order_id WHERE m.trip_id=t.id AND o.status='shipped') AS shipped_orders,
        (SELECT count(*) FROM trip_orders m JOIN orders o ON o.id=m.order_id WHERE m.trip_id=t.id AND o.status='cancelled') AS cancelled_orders
       FROM trips t JOIN customers c ON c.id=t.customer_id
       WHERE t.id=? ${user.customer_id ? "AND t.customer_id=?" : ""}`,
    )
    .get(tripId, ...(user.customer_id ? [user.customer_id] : []));
  if (!row) throw new InputError("Trip not found.", 404);
  return { ...row } as unknown as TripSummary;
}

export function listTrips(
  db: DatabaseSync,
  user: User,
  options?: { status?: string; customer_id?: string; limit?: number },
): TripSummary[] {
  const clauses = ["1=1"];
  const values: SQLInputValue[] = [];
  if (user.customer_id) {
    clauses.push("t.customer_id=?");
    values.push(user.customer_id);
  } else if (options?.customer_id) {
    clauses.push("t.customer_id=?");
    values.push(options.customer_id);
  }
  if (options?.status && ["open", "closed", "archived"].includes(options.status)) {
    clauses.push("t.status=?");
    values.push(options.status);
  }
  const limit = Math.max(1, Math.min(200, Math.floor(options?.limit ?? 100)));
  return db
    .prepare(
      `SELECT t.*, c.name AS customer_name,
        (SELECT count(*) FROM trip_orders m WHERE m.trip_id=t.id) AS total_orders,
        (SELECT count(*) FROM trip_orders m JOIN orders o ON o.id=m.order_id WHERE m.trip_id=t.id AND o.status='new') AS ready_orders,
        (SELECT count(*) FROM trip_orders m JOIN orders o ON o.id=m.order_id WHERE m.trip_id=t.id AND o.status='unprocessed') AS held_orders,
        (SELECT count(*) FROM trip_orders m JOIN orders o ON o.id=m.order_id WHERE m.trip_id=t.id AND o.status='shipped') AS shipped_orders,
        (SELECT count(*) FROM trip_orders m JOIN orders o ON o.id=m.order_id WHERE m.trip_id=t.id AND o.status='cancelled') AS cancelled_orders
       FROM trips t JOIN customers c ON c.id=t.customer_id
       WHERE ${clauses.join(" AND ")}
       ORDER BY t.status='open' DESC, t.updated_at DESC, t.id DESC
       LIMIT ?`,
    )
    .all(...values, limit)
    .map((r) => ({ ...r })) as unknown as TripSummary[];
}

export function tripDetail(db: DatabaseSync, user: User, tripId: string) {
  const trip = getTrip(db, user, tripId);
  const members = db
    .prepare(
      `SELECT m.order_id, o.reference, o.parcel_reference, o.destination, o.status, o.payment_mode, o.amount_paise, m.added_at
       FROM trip_orders m JOIN orders o ON o.id=m.order_id
       WHERE m.trip_id=?
       ORDER BY m.added_at DESC, o.reference ASC`,
    )
    .all(tripId)
    .map((r) => ({ ...r })) as unknown as TripMemberRow[];
  const history = db
    .prepare(
      `SELECT h.id, h.action, h.note, u.name AS user_name, h.created_at
       FROM trip_history h JOIN users u ON u.id=h.user_id
       WHERE h.trip_id=?
       ORDER BY h.id DESC LIMIT 50`,
    )
    .all(tripId)
    .map((r) => ({ ...r })) as unknown as TripHistoryRow[];
  return { trip, members, history };
}

export function createTrip(db: DatabaseSync, user: User, input: unknown) {
  writable(user);
  const v = record(input);
  const customerId = user.customer_id
    ? user.customer_id
    : text(v.customer_id, "Customer");
  if (user.customer_id && v.customer_id && String(v.customer_id) !== user.customer_id)
    throw new InputError("Customer not found.", 404);
  const name = text(v.name, "Trip name", 80);
  const requestedCode = text(v.code ?? "", "Trip ID", 40, false).toUpperCase();
  if (requestedCode && !/^[A-Z0-9._-]{3,40}$/.test(requestedCode))
    throw new InputError(
      "Trip ID must be 3–40 letters, digits, ., _ or -.",
    );
  const notes = multilineText(v.notes ?? "", "Notes", 300, false);
  const orderIds = Array.isArray(v.order_ids)
    ? v.order_ids.map((o) => text(o, "Order ID", 80))
    : [];
  if (orderIds.length > 200)
    throw new InputError("Add at most 200 orders to a trip at once.");

  return transaction(db, () => {
    if (
      !db
        .prepare("SELECT id FROM customers WHERE id=? AND active=1")
        .get(customerId)
    )
      throw new InputError("Choose an active customer.");
    const code = requestedCode || generateTripCode(db, customerId);
    if (
      db
        .prepare(
          "SELECT id FROM trips WHERE customer_id=? AND lower(code)=lower(?)",
        )
        .get(customerId, code)
    )
      throw new InputError(
        "That Trip ID already exists for this customer.",
        409,
      );
    const id = randomUUID();
    const now = Date.now();
    db.prepare(
      "INSERT INTO trips(id,customer_id,code,name,status,notes,created_by,created_at,updated_at) VALUES (?,?,?,?,'open',?,?,?,?)",
    ).run(id, customerId, code, name, notes, user.id, now, now);
    recordTripHistory(db, id, user, "created", `${code} · ${name}`);
    const membershipResults = orderIds.length
      ? applyTripMembers(db, user, id, customerId, orderIds)
      : [];
    return {
      id,
      code,
      trip: getTrip(db, user, id),
      results: membershipResults,
      message: `Trip ${code} created.`,
    };
  });
}

type MembershipOutcome = {
  order_id: string;
  reference: string;
  status: "added" | "already_in_trip" | "rejected";
  message: string;
};

function applyTripMembers(
  db: DatabaseSync,
  user: User,
  tripId: string,
  customerId: string,
  orderIds: string[],
): MembershipOutcome[] {
  const outcomes: MembershipOutcome[] = [];
  const seen = new Set<string>();
  const now = Date.now();
  let addedCount = 0;

  for (const orderId of orderIds) {
    if (seen.has(orderId)) continue;
    seen.add(orderId);
    let order;
    try {
      order = getOrder(db, user, orderId);
    } catch {
      outcomes.push({
        order_id: orderId,
        reference: orderId,
        status: "rejected",
        message: "Order not found in the active scope.",
      });
      continue;
    }
    if (order.customer_id !== customerId) {
      outcomes.push({
        order_id: order.id,
        reference: order.reference,
        status: "rejected",
        message: "Order belongs to a different customer than this trip.",
      });
      continue;
    }
    if (order.status === "cancelled") {
      outcomes.push({
        order_id: order.id,
        reference: order.reference,
        status: "rejected",
        message: "Cancelled orders cannot join a trip.",
      });
      continue;
    }
    if (order.status === "shipped") {
      outcomes.push({
        order_id: order.id,
        reference: order.reference,
        status: "rejected",
        message: "Already-shipped orders cannot join a new trip.",
      });
      continue;
    }
    const existing = db
      .prepare("SELECT 1 FROM trip_orders WHERE trip_id=? AND order_id=?")
      .get(tripId, order.id);
    if (existing) {
      outcomes.push({
        order_id: order.id,
        reference: order.reference,
        status: "already_in_trip",
        message: "Already assigned to this trip.",
      });
      continue;
    }
    db.prepare(
      "INSERT INTO trip_orders(trip_id,order_id,added_by,added_at) VALUES (?,?,?,?)",
    ).run(tripId, order.id, user.id, now);
    addedCount++;
    outcomes.push({
      order_id: order.id,
      reference: order.reference,
      status: "added",
      message:
        order.status === "unprocessed"
          ? "Added to trip (held/unprocessed — mark ready before booking)."
          : "Added to trip.",
    });
  }
  if (addedCount > 0) {
    db.prepare(
      "UPDATE trips SET updated_at=?, revision=revision+1 WHERE id=?",
    ).run(now, tripId);
    recordTripHistory(
      db,
      tripId,
      user,
      "orders_added",
      `Added ${addedCount} order${addedCount === 1 ? "" : "s"}.`,
    );
  }
  return outcomes;
}

export function addOrdersToTrip(db: DatabaseSync, user: User, input: unknown) {
  writable(user);
  const v = record(input);
  const tripId = text(v.trip_id, "Trip");
  if (!Array.isArray(v.order_ids) || !v.order_ids.length || v.order_ids.length > 200)
    throw new InputError("Select 1–200 orders to assign to a trip.");
  const orderIds = v.order_ids.map((o) => text(o, "Order ID", 80));
  return transaction(db, () => {
    const trip = getTrip(db, user, tripId);
    if (trip.status !== "open")
      throw new InputError(
        "Only open trips accept new orders. Reopen the trip first.",
        409,
      );
    const results = applyTripMembers(db, user, trip.id, trip.customer_id, orderIds);
    return {
      trip: getTrip(db, user, trip.id),
      results,
      message: `Processed ${results.length} order${results.length === 1 ? "" : "s"} for ${trip.code}.`,
    };
  });
}

export function removeOrderFromTrip(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  const tripId = text(v.trip_id, "Trip");
  const orderId = text(v.order_id, "Order");
  return transaction(db, () => {
    const trip = getTrip(db, user, tripId);
    if (trip.status !== "open")
      throw new InputError("Reopen the trip before removing orders.", 409);
    const order = getOrder(db, user, orderId);
    const removed = db
      .prepare("DELETE FROM trip_orders WHERE trip_id=? AND order_id=?")
      .run(trip.id, order.id);
    if (!removed.changes)
      throw new InputError("Order is not assigned to this trip.", 404);
    db.prepare(
      "UPDATE trips SET updated_at=?, revision=revision+1 WHERE id=?",
    ).run(Date.now(), trip.id);
    recordTripHistory(
      db,
      trip.id,
      user,
      "order_removed",
      `Removed ${order.reference}.`,
    );
    return {
      trip: getTrip(db, user, trip.id),
      message: `Removed ${order.reference} from ${trip.code}.`,
    };
  });
}

export function updateTripStatus(db: DatabaseSync, user: User, input: unknown) {
  writable(user);
  const v = record(input);
  const tripId = text(v.trip_id, "Trip");
  const status = text(v.status, "Trip status", 20);
  if (!["open", "closed", "archived"].includes(status))
    throw new InputError("Choose open, closed, or archived.");
  const note = multilineText(v.note ?? "", "Note", 250, false);
  return transaction(db, () => {
    const trip = getTrip(db, user, tripId);
    if (v.revision !== undefined && Number(v.revision) !== trip.revision)
      throw new InputError("Trip changed. Reload before updating.", 409);
    const now = Date.now();
    db.prepare(
      "UPDATE trips SET status=?, updated_at=?, revision=revision+1 WHERE id=?",
    ).run(status, now, trip.id);
    recordTripHistory(
      db,
      trip.id,
      user,
      `status_${status}`,
      note || `Marked ${status}.`,
    );
    return {
      trip: getTrip(db, user, trip.id),
      message: `Trip ${trip.code} marked ${status}.`,
    };
  });
}

const TAG_RE = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,31}$/;

export function bulkTagOrders(db: DatabaseSync, user: User, input: unknown) {
  writable(user);
  const v = record(input);
  const mode = text(v.mode ?? "add", "Tag action", 10);
  if (mode !== "add" && mode !== "remove")
    throw new InputError("Choose add or remove.");
  const tag = text(v.tag, "Tag", 32);
  if (!TAG_RE.test(tag))
    throw new InputError(
      "Tags must start with a letter or digit and use at most 32 letters, digits, spaces, _, . or -.",
    );
  if (!Array.isArray(v.order_ids) || !v.order_ids.length || v.order_ids.length > 200)
    throw new InputError("Select 1–200 orders.");
  const orderIds = v.order_ids.map((o) => text(o, "Order ID", 80));
  return transaction(db, () => {
    const now = Date.now();
    const results: { order_id: string; reference: string; status: string; message: string }[] = [];
    for (const orderId of new Set(orderIds)) {
      let order;
      try {
        order = getOrder(db, user, orderId);
      } catch {
        results.push({
          order_id: orderId,
          reference: orderId,
          status: "error",
          message: "Order not found.",
        });
        continue;
      }
      if (mode === "add") {
        const count = Number(
          db
            .prepare("SELECT count(*) n FROM order_tags WHERE order_id=?")
            .get(order.id)?.n || 0,
        );
        const already = db
          .prepare(
            "SELECT tag FROM order_tags WHERE order_id=? AND lower(tag)=lower(?)",
          )
          .get(order.id, tag);
        if (already) {
          results.push({
            order_id: order.id,
            reference: order.reference,
            status: "saved",
            message: `Already tagged "${String(already.tag)}".`,
          });
          continue;
        }
        if (count >= 10) {
          results.push({
            order_id: order.id,
            reference: order.reference,
            status: "error",
            message: "At most 10 tags per order are supported.",
          });
          continue;
        }
        db.prepare(
          "INSERT INTO order_tags(order_id,tag,created_by,created_at) VALUES (?,?,?,?)",
        ).run(order.id, tag, user.id, now);
        results.push({
          order_id: order.id,
          reference: order.reference,
          status: "saved",
          message: `Tagged "${tag}".`,
        });
      } else {
        const deleted = db
          .prepare(
            "DELETE FROM order_tags WHERE order_id=? AND lower(tag)=lower(?)",
          )
          .run(order.id, tag);
        results.push({
          order_id: order.id,
          reference: order.reference,
          status: "saved",
          message: deleted.changes
            ? `Removed tag "${tag}".`
            : `Tag "${tag}" was not present.`,
        });
      }
    }
    return {
      tag,
      mode,
      results,
      message: `${mode === "add" ? "Applied" : "Removed"} tag "${tag}" across ${results.length} order${results.length === 1 ? "" : "s"}.`,
    };
  });
}

export type MergeReviewResult = {
  eligible_groups: {
    key: string;
    customer_id: string;
    recipient_name: string;
    destination: string;
    payment_mode: string;
    orders: { id: string; reference: string; revision: number }[];
  }[];
  ineligible: {
    id: string;
    reference: string;
    reason: string;
  }[];
  summary: string;
};

export function previewMergeCandidates(
  db: DatabaseSync,
  user: User,
  input: unknown,
): MergeReviewResult {
  const v = record(input);
  if (!Array.isArray(v.order_ids) || v.order_ids.length < 2 || v.order_ids.length > 200)
    throw new InputError("Select 2–200 orders to review merge candidates.");
  const orderIds = [...new Set(v.order_ids.map((id) => text(id, "Order ID", 80)))];
  const groups = new Map<
    string,
    {
      customer_id: string;
      recipient_name: string;
      destination: string;
      payment_mode: string;
      orders: { id: string; reference: string; revision: number }[];
    }
  >();
  const ineligible: { id: string; reference: string; reason: string }[] = [];

  for (const id of orderIds) {
    let order;
    try {
      order = getOrder(db, user, id);
    } catch {
      ineligible.push({
        id,
        reference: id,
        reason: "Order not found in current customer scope.",
      });
      continue;
    }
    try {
      requireNoPendingBooking(db, order.id);
    } catch (error) {
      ineligible.push({
        id: order.id,
        reference: order.reference,
        reason: (error as Error).message,
      });
      continue;
    }
    if (
      !["new", "unprocessed"].includes(order.status) ||
      db
        .prepare(
          "SELECT id FROM shipments WHERE order_id=? AND status<>'cancelled' LIMIT 1",
        )
        .get(order.id)
    ) {
      ineligible.push({
        id: order.id,
        reference: order.reference,
        reason: `Status "${order.status}" or active shipment cannot be merged.`,
      });
      continue;
    }
    const d = order.details as OrderData;
    if (!d?.recipient || !d?.customer_id || !d?.warehouse_id) {
      ineligible.push({
        id: order.id,
        reference: order.reference,
        reason: "Order is missing complete recipient or pickup details.",
      });
      continue;
    }
    const shipping = d.shipping || {
      country: "IN",
      currency: "INR",
      purpose: "sale",
      incoterm: "DAP",
      appointment_date: "",
      appointment_time: "",
      timezone: "Asia/Kolkata",
    };
    const primaryCurrency =
      (Array.isArray(d.invoices) && d.invoices[0]?.currency) ||
      shipping.currency ||
      "INR";
    const key = JSON.stringify([
      d.customer_id,
      d.warehouse_id,
      d.recipient,
      d.rto_address_id,
      d.rto_address,
      d.seller_override,
      d.payment_mode,
      d.shipment_type || "parcel",
      d.carrier,
      d.store_name || "",
      d.external_awb || "",
      d.ewaybill_no || "",
      d.ewaybill_date || "",
      primaryCurrency,
      shipping.country,
      shipping.currency,
      shipping.purpose,
      shipping.incoterm,
      shipping.appointment_date,
      shipping.appointment_time,
      shipping.timezone,
    ]);
    const existing = groups.get(key);
    if (existing) {
      existing.orders.push({
        id: order.id,
        reference: order.reference,
        revision: order.revision,
      });
    } else {
      groups.set(key, {
        customer_id: d.customer_id,
        recipient_name: d.recipient.name,
        destination: d.recipient.city,
        payment_mode: d.payment_mode,
        orders: [{ id: order.id, reference: order.reference, revision: order.revision }],
      });
    }
  }

  const eligible_groups: MergeReviewResult["eligible_groups"] = [];
  for (const [key, group] of groups.entries()) {
    if (group.orders.length >= 2) {
      eligible_groups.push({ key, ...group });
    } else {
      const solo = group.orders[0];
      ineligible.push({
        id: solo.id,
        reference: solo.reference,
        reason:
          "No matching partner in selection (merge requires same customer, pickup warehouse, recipient, return address, seller, payment, invoice currency, carrier, store, shipping terms, and non-conflicting AWB/e-waybill).",
      });
    }
  }

  return {
    eligible_groups,
    ineligible,
    summary: eligible_groups.length
      ? `${eligible_groups.length} eligible merge group${eligible_groups.length === 1 ? "" : "s"} found; ${ineligible.length} order${ineligible.length === 1 ? "" : "s"} cannot merge.`
      : `No compatible merge pairs found among ${orderIds.length} selected orders.`,
  };
}
