import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { User } from "./auth-core.ts";
import {
  InputError,
  changeOrder,
  getOrder,
  moneyTotal,
  record,
  saveOrder,
  text,
  validateOrder,
  writable,
  type OrderData,
} from "./orders.ts";
import {
  bookShipment,
  pendingBookingForOrder,
  quoteShipment,
  reconcileBooking,
  requireSimulator,
} from "./shipping.ts";
import {
  evaluateAllocation,
  type AllocationPreview,
  type CarrierStrategy,
} from "./allocation.ts";
import { getPackage, getAddress, addressToSnapshot } from "./catalogs.ts";
import { packageWeights } from "./order-format.ts";
import { getTrip } from "./trips.ts";

export type ComposerCardEligibility =
  | "ready"
  | "held"
  | "pending_booking"
  | "already_booked"
  | "cancelled"
  | "invalid"
  | "missing";

export type ComposerCard = {
  order_id: string;
  reference: string;
  parcel_reference: string;
  customer_id: string | null;
  customer: string;
  status: string;
  revision: number;
  eligibility: ComposerCardEligibility;
  eligibility_reason: string;
  details: OrderData | null;
  amount_paise: number;
  payment_mode: string;
  actual_kg: number;
  chargeable_kg: number;
  package_count: number;
  pending_booking: {
    booking_ref: string;
    request_key: string;
    carrier: string;
    service: string;
    price_paise: number;
    created_at: number;
  } | null;
  existing_shipment_id: string | null;
};

export function inspectOrderForComposer(
  db: DatabaseSync,
  user: User,
  orderId: string,
): ComposerCard {
  let order;
  try {
    order = getOrder(db, user, orderId);
  } catch {
    return {
      order_id: orderId,
      reference: orderId,
      parcel_reference: "",
      customer_id: null,
      customer: "",
      status: "missing",
      revision: 0,
      eligibility: "missing",
      eligibility_reason:
        "Order not found in current customer scope or was deleted.",
      details: null,
      amount_paise: 0,
      payment_mode: "prepaid",
      actual_kg: 0,
      chargeable_kg: 0,
      package_count: 0,
      pending_booking: null,
      existing_shipment_id: null,
    };
  }

  const pending = pendingBookingForOrder(db, user, order.id);
  const existingShp = db
    .prepare(
      "SELECT id FROM shipments WHERE order_id=? AND direction='forward' AND status<>'cancelled' LIMIT 1",
    )
    .get(order.id) as { id: string } | undefined;

  const details =
    order.details && Object.keys(order.details).length > 0
      ? (order.details as OrderData)
      : null;
  const weights = details?.packages?.length
    ? packageWeights(details.packages)
    : { actualKg: 0, volumetricKg: 0, chargeableKg: 0 };

  let eligibility: ComposerCardEligibility = "ready";
  let reason = "Ready for quoting and simulated booking.";

  if (existingShp) {
    eligibility = "already_booked";
    reason = "An active forward shipment already exists for this order.";
  } else if (pending) {
    eligibility = "pending_booking";
    reason = `Pending booking attempt (${pending.booking_ref}). Refresh status before booking again.`;
  } else if (order.status === "cancelled") {
    eligibility = "cancelled";
    reason = "Cancelled orders cannot be booked.";
  } else if (order.status === "shipped") {
    eligibility = "already_booked";
    reason = "Order is already marked shipped.";
  } else if (order.status === "unprocessed") {
    eligibility = "held";
    reason =
      "Order is held (unprocessed). Explicitly release to Ready before booking.";
  } else {
    try {
      validateOrder(db, user, order.details);
    } catch (err) {
      eligibility = "invalid";
      reason =
        err instanceof InputError
          ? err.message
          : "Order details are incomplete or invalid.";
    }
  }

  return {
    order_id: order.id,
    reference: order.reference,
    parcel_reference: order.parcel_reference || "",
    customer_id: order.customer_id,
    customer: order.customer,
    status: order.status,
    revision: order.revision,
    eligibility,
    eligibility_reason: reason,
    details,
    amount_paise: order.amount_paise,
    payment_mode: order.payment_mode,
    actual_kg: weights.actualKg,
    chargeable_kg: weights.chargeableKg,
    package_count: details?.packages?.length || 0,
    pending_booking: pending,
    existing_shipment_id: existingShp?.id || null,
  };
}

export function loadComposerBatch(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  const actualScope = user.customer_id ?? "workspace";

  // Validate Phase 1 batch selection contract when supplied from browser storage.
  if (v.from_contract === true) {
    if (Number(v.version) !== 1)
      throw new InputError(
        "Unsupported batch selection contract version. Re-select orders from the Orders worklist.",
        409,
      );
    const suppliedScope = text(v.scope_customer, "Contract scope", 120);
    if (suppliedScope !== actualScope)
      throw new InputError(
        "Active customer context changed since this batch was prepared. Discarded stale selection.",
        409,
      );
  }

  let rawIds: string[] = [];
  if (typeof v.trip_id === "string" && v.trip_id.trim()) {
    const trip = getTrip(db, user, v.trip_id.trim());
    rawIds = db
      .prepare("SELECT order_id FROM trip_orders WHERE trip_id=? ORDER BY added_at DESC")
      .all(trip.id)
      .map((r) => String(r.order_id));
  } else if (typeof v.query === "string" && v.query.trim()) {
    const q = `%${v.query.trim().toLowerCase()}%`;
    const statusFilter =
      v.status === "new" || v.status === "unprocessed" ? v.status : null;
    rawIds = db
      .prepare(
        `SELECT id FROM orders
         WHERE status IN (${statusFilter ? "?" : "'new','unprocessed'"})
         ${user.customer_id ? "AND customer_id=?" : ""}
         AND (lower(reference) LIKE ? OR lower(customer) LIKE ? OR lower(destination) LIKE ?)
         ORDER BY creation_seq DESC LIMIT 50`,
      )
      .all(
        ...(statusFilter ? [statusFilter] : []),
        ...(user.customer_id ? [user.customer_id] : []),
        q,
        q,
        q,
      )
      .map((r) => String(r.id));
  } else if (Array.isArray(v.order_ids)) {
    rawIds = v.order_ids.map((id) => text(id, "Order ID", 80));
  } else {
    throw new InputError("Supply order_ids, a search query, or a trip_id to load into the composer.");
  }

  if (rawIds.length > 200)
    throw new InputError("Load at most 200 orders into one composer batch.");

  const dedupedIds: string[] = [];
  const duplicates: string[] = [];
  const seen = new Set<string>();
  for (const id of rawIds) {
    if (seen.has(id)) {
      duplicates.push(id);
      continue;
    }
    seen.add(id);
    dedupedIds.push(id);
  }

  const cards = dedupedIds.map((id) => inspectOrderForComposer(db, user, id));
  const summary = {
    total: cards.length,
    ready: cards.filter((c) => c.eligibility === "ready").length,
    held: cards.filter((c) => c.eligibility === "held").length,
    invalid: cards.filter((c) => c.eligibility === "invalid").length,
    pending: cards.filter((c) => c.eligibility === "pending_booking").length,
    excluded: cards.filter((c) =>
      ["already_booked", "cancelled", "missing"].includes(c.eligibility),
    ).length,
    duplicates_removed: duplicates.length,
  };

  return {
    scope_customer: actualScope,
    cards,
    summary,
  };
}

export function releaseHeldOrders(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  const reason = text(v.reason ?? "Released from held queue for shipment preparation", "Release reason", 250);
  if (!Array.isArray(v.orders) || !v.orders.length || v.orders.length > 100)
    throw new InputError("Select 1–100 held orders to release.");
  const results = v.orders.map((raw) => {
    let id = "Invalid";
    try {
      const item = record(raw);
      id = text(item.id, "Order ID");
      const order = getOrder(db, user, id);
      if (order.status !== "unprocessed")
        throw new InputError(`Order ${order.reference} is "${order.status}", not held/unprocessed.`, 409);
      changeOrder(db, user, id, "ready", Number(item.revision), reason);
      return {
        id,
        status: "released",
        card: inspectOrderForComposer(db, user, id),
        message: `${order.reference} marked ready (new).`,
      };
    } catch (err) {
      if (!(err instanceof InputError)) throw err;
      return { id, status: "error", card: null, message: err.message };
    }
  });
  return {
    results,
    message: `Released ${results.filter((r) => r.status === "released").length} of ${results.length} held orders.`,
  };
}

export function composerBulkUpdate(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  if (!Array.isArray(v.orders) || !v.orders.length || v.orders.length > 100)
    throw new InputError("Select 1–100 draft cards to update.");
  const patch = record(v.patch);
  const warehouseId = text(patch.warehouse_id ?? "", "Pickup warehouse", 80, false);
  const rtoAddressId = text(patch.rto_address_id ?? "", "RTO address", 80, false);
  const packageId = text(patch.package_id ?? "", "Package profile", 80, false);
  const carrier = text(patch.carrier ?? "", "Preferred carrier", 40, false);
  const paymentMode = text(patch.payment_mode ?? "", "Payment mode", 10, false);

  if (!warehouseId && !rtoAddressId && !packageId && !carrier && !paymentMode)
    throw new InputError("Choose at least one field to apply in bulk update.");

  const results = v.orders.map((raw) => {
    let id = "Invalid";
    try {
      const item = record(raw);
      id = text(item.id, "Order ID");
      const order = getOrder(db, user, id);
      const d = order.details as OrderData;
      if (!d || !d.customer_id)
        throw new InputError("Complete order details before bulk updating.");

      const next: OrderData = { ...d };
      if (warehouseId) next.warehouse_id = warehouseId;
      if (rtoAddressId) {
        const savedRto = getAddress(db, user, rtoAddressId);
        if (savedRto.customer_id !== d.customer_id || !savedRto.active)
          throw new InputError("Selected RTO address is inactive or belongs to another customer.");
        next.rto_address_id = savedRto.id;
        next.rto_address = addressToSnapshot(savedRto);
      }
      if (packageId) {
        const pkg = getPackage(db, user, packageId);
        if (pkg.customer_id !== d.customer_id || !pkg.active)
          throw new InputError("Selected package profile is inactive or belongs to another customer.");
        next.packages = d.packages.map((p) => {
          const { tare_kg: _oldTare, ...rest } = p;
          return {
            ...rest,
            length: String(pkg.length_cm),
            width: String(pkg.width_cm),
            height: String(pkg.height_cm),
            box_type: pkg.name,
            package_id: pkg.id,
            ...(pkg.tare_kg > 0 && Number(p.weight) > pkg.tare_kg
              ? { tare_kg: String(pkg.tare_kg) }
              : {}),
          };
        });
      }
      if (carrier) next.carrier = carrier;
      if (paymentMode) {
        if (paymentMode !== "prepaid" && paymentMode !== "cod")
          throw new InputError("Payment mode must be prepaid or cod.");
        next.payment_mode = paymentMode;
        if (paymentMode === "prepaid") delete next.cod_amount;
      }

      saveOrder(db, user, { ...next, revision: Number(item.revision) }, order.id);
      return {
        id: order.id,
        reference: order.reference,
        status: "updated",
        card: inspectOrderForComposer(db, user, order.id),
        message: "Updated draft.",
      };
    } catch (err) {
      if (!(err instanceof InputError)) throw err;
      return { id, reference: id, status: "error", card: null, message: err.message };
    }
  });
  return {
    results,
    message: `Updated ${results.filter((r) => r.status === "updated").length} of ${results.length} shipment cards.`,
  };
}

export function composerQuoteBatch(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  requireSimulator(v);
  const mode = text(v.quote_mode ?? "rules", "Quote mode", 20);
  if (mode !== "rules" && mode !== "custom")
    throw new InputError("Quote mode must be rules or custom.");
  const strategyRaw = text(v.strategy ?? "", "Strategy", 20, false);
  const strategy = strategyRaw
    ? (strategyRaw as CarrierStrategy)
    : undefined;
  const manualCarrier = text(v.manual_carrier ?? "", "Carrier", 40, false);

  if (!Array.isArray(v.order_ids) || !v.order_ids.length || v.order_ids.length > 100)
    throw new InputError("Select 1–100 orders to quote.");

  let eligibleCount = 0;
  let heldCount = 0;
  let invalidCount = 0;
  let packageCount = 0;
  let totalActualKg = 0;
  let totalChargeableKg = 0;
  let estimatedPaise = 0;
  let codCount = 0;
  let codPaise = 0;
  const carrierSet = new Set<string>();
  const batchWarnings: string[] = [];

  const rows = v.order_ids.map((raw) => {
    const orderId = text(raw, "Order ID", 80);
    const card = inspectOrderForComposer(db, user, orderId);
    if (card.eligibility === "held") {
      heldCount++;
      return {
        order_id: orderId,
        reference: card.reference,
        eligibility: card.eligibility,
        status: "ineligible",
        message: card.eligibility_reason,
        request_key: null,
        allocation: null as AllocationPreview | null,
        selected_quote_id: null as string | null,
        quotes: [],
      };
    }
    if (card.eligibility !== "ready") {
      invalidCount++;
      return {
        order_id: orderId,
        reference: card.reference,
        eligibility: card.eligibility,
        status: "ineligible",
        message: card.eligibility_reason,
        request_key: null,
        allocation: null as AllocationPreview | null,
        selected_quote_id: null as string | null,
        quotes: [],
      };
    }

    try {
      const allocation = evaluateAllocation(db, user, orderId, {
        strategyOverride: mode === "custom" ? strategy || "cheapest" : strategy,
        manualCarrier: mode === "custom" && manualCarrier ? manualCarrier : undefined,
        includeQuotes: true,
      });
      const rec = allocation.proposed.recommended_quote;
      if (!rec || !rec.id) {
        invalidCount++;
        return {
          order_id: orderId,
          reference: card.reference,
          eligibility: "invalid" as const,
          status: "error",
          message:
            allocation.warnings[0] || "No available simulated service for this order.",
          request_key: null,
          allocation,
          selected_quote_id: null,
          quotes: allocation.all_quotes,
        };
      }
      const codVal =
        card.payment_mode === "cod"
          ? card.details?.cod_amount
            ? moneyTotal(card.details.cod_amount, "COD collection amount")
            : card.amount_paise
          : 0;
      eligibleCount++;
      packageCount += card.package_count;
      totalActualKg += card.actual_kg;
      totalChargeableKg += rec.chargeable_kg;
      estimatedPaise += rec.price_paise;
      carrierSet.add(rec.carrier);
      if (card.payment_mode === "cod") {
        codCount++;
        codPaise += codVal;
      }
      for (const w of allocation.warnings) batchWarnings.push(`${card.reference}: ${w}`);
      return {
        order_id: orderId,
        reference: card.reference,
        eligibility: "ready" as const,
        status: "quoted",
        message: allocation.stages.carrier.reason,
        request_key: `cmp_${randomUUID().replaceAll("-", "").slice(0, 20)}`,
        allocation,
        selected_quote_id: rec.id,
        quotes: allocation.all_quotes,
      };
    } catch (err) {
      invalidCount++;
      return {
        order_id: orderId,
        reference: card.reference,
        eligibility: "invalid" as const,
        status: "error",
        message: err instanceof InputError ? err.message : "Unable to quote order.",
        request_key: null,
        allocation: null,
        selected_quote_id: null,
        quotes: [],
      };
    }
  });

  return {
    rows,
    summary: {
      total_selected: v.order_ids.length,
      eligible_count: eligibleCount,
      held_count: heldCount,
      invalid_count: invalidCount,
      shipment_count: eligibleCount,
      package_count: packageCount,
      total_actual_kg: Number(totalActualKg.toFixed(3)),
      total_chargeable_kg: Number(totalChargeableKg.toFixed(2)),
      estimated_paise: estimatedPaise,
      cod_count: codCount,
      cod_paise: codPaise,
      carriers: [...carrierSet].sort(),
      warnings: batchWarnings,
    },
  };
}

export function composerBookBatch(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  requireSimulator(v);
  if (!Array.isArray(v.rows) || !v.rows.length || v.rows.length > 100)
    throw new InputError("Confirm 1–100 prepared shipments.");

  const results = v.rows.map((raw, idx) => {
    let orderId = `Row ${idx + 1}`;
    let reference = orderId;
    let quoteId = "";
    let requestKey = "";
    try {
      const r = record(raw);
      orderId = text(r.order_id, "Order ID", 80);
      quoteId = text(r.quote_id, "Quote ID", 80);
      requestKey = text(r.request_key, "Request key", 80);
      const scenario = text(r.scenario ?? "success", "Simulation scenario", 40);
      const order = getOrder(db, user, orderId);
      reference = order.reference;
      const quoteRow = db
        .prepare("SELECT order_id FROM shipping_quotes WHERE id=?")
        .get(quoteId) as { order_id: string } | undefined;
      if (!quoteRow || quoteRow.order_id !== order.id)
        throw new InputError("Quote does not belong to this order.", 409);
      const booked = bookShipment(db, user, {
        quote_id: quoteId,
        request_key: requestKey,
        scenario,
        mode: "simulator",
      });
      return {
        order_id: orderId,
        reference,
        quote_id: quoteId,
        request_key: requestKey,
        status: booked.state,
        shipment_id: booked.id || null,
        booking_ref: booked.booking_ref || null,
        price_paise: booked.price_paise ?? null,
        message: booked.message,
      };
    } catch (err) {
      if (!(err instanceof InputError)) throw err;
      const msg = err.message;
      const isExpired = /expired/i.test(msg);
      const isIneligible = /ready|already exists|cancelled|pending/i.test(msg);
      return {
        order_id: orderId,
        reference,
        quote_id: quoteId,
        request_key: requestKey,
        status: isExpired ? "expired" : isIneligible ? "ineligible" : "error",
        shipment_id: null,
        booking_ref: null,
        price_paise: null,
        message: msg,
      };
    }
  });

  return {
    results,
    summary: {
      booked: results.filter((r) => r.status === "booked").length,
      unknown: results.filter((r) => r.status === "unknown").length,
      retryable: results.filter((r) => r.status === "retryable").length,
      expired: results.filter((r) => r.status === "expired").length,
      ineligible: results.filter((r) => r.status === "ineligible").length,
      error: results.filter((r) => r.status === "error").length,
    },
    message:
      "Simulated batch processed. Successful bookings are preserved; reconcile unknown outcomes and requote expired estimates before retrying.",
  };
}

export function composerReconcileRow(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  requireSimulator(v);
  return reconcileBooking(db, user, {
    ...(v.order_id ? { order_id: v.order_id } : {}),
    ...(v.request_key ? { request_key: v.request_key } : {}),
    mode: "simulator",
  });
}

// Re-quote one expired row cleanly so user reviews replacement price before confirming.
export function composerRequoteRow(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  requireSimulator(v);
  const orderId = text(v.order_id, "Order ID", 80);
  const qRes = quoteShipment(db, user, { order_id: orderId, mode: "simulator" });
  return {
    order_id: orderId,
    request_key: `cmp_${randomUUID().replaceAll("-", "").slice(0, 20)}`,
    quotes: qRes.quotes.map((q) => ({
      id: q.id,
      carrier: q.carrier,
      service: q.service,
      price_paise: q.price_paise,
      chargeable_kg: q.chargeable_kg,
      eta_days: q.eta_days,
      available: q.available,
      provenance: q.reason.startsWith("User-entered rate card")
        ? ("manual_rate_card" as const)
        : ("local_simulator" as const),
      reason: q.reason,
      expires_at: q.expires_at,
    })),
    message: "Fresh simulated estimate generated. Review the updated price before confirming.",
  };
}
