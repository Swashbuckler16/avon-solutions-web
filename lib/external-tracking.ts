import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { User } from "./auth-core.ts";
import {
  InputError,
  date,
  getOrder,
  multilineText,
  record,
  text,
  transaction,
  writable,
} from "./orders.ts";
import { parseTrackingTimestamp } from "./shipping.ts";
import {
  evaluateTrackingTransition,
  resolveTrackingMilestone,
  type TrackingStatus,
} from "./shipping-format.ts";
import { businessDate } from "./order-format.ts";

export type ExternalShipment = {
  id: string;
  customer_id: string;
  customer_name: string;
  order_id: string | null;
  awb: string;
  carrier: string;
  account_ref: string;
  service: string;
  vendor_description: string;
  order_reference: string;
  shipment_date: string;
  status: TrackingStatus | "cancelled";
  substatus: string;
  recipient: {
    name?: string;
    phone?: string;
    city?: string;
    state?: string;
    pincode?: string;
  };
  pickup: {
    name?: string;
    city?: string;
    state?: string;
    pincode?: string;
  };
  metadata: Record<string, string>;
  expected_delivery_at: number;
  last_event_at: number;
  last_scan_at: number;
  revision: number;
  created_by: string;
  created_at: number;
  applied_events?: { status: string; substatus?: string; applied: number }[];
};

export type ExternalTrackingEvent = {
  id: number;
  external_shipment_id: string;
  event_key: string;
  status: string;
  substatus: string;
  source_status: string;
  location: string;
  reason: string;
  note: string;
  source_type: string;
  occurred_at: number;
  received_at: number;
  applied: number;
  disposition: string;
};

const AWB_RE = /^[A-Za-z0-9._-]{3,80}$/;

function resolveCustomerForEnrollment(
  db: DatabaseSync,
  user: User,
  rawCustomerId: unknown,
): { id: string; name: string } {
  const cid = user.customer_id
    ? user.customer_id
    : text(rawCustomerId, "Customer", 80);
  if (user.customer_id && rawCustomerId && String(rawCustomerId).trim() !== user.customer_id) {
    throw new InputError("Customer-scoped users can enroll AWBs only for their own customer.", 403);
  }
  const row = db
    .prepare("SELECT id, name, active FROM customers WHERE id=?")
    .get(cid) as { id: string; name: string; active: number } | undefined;
  if (!row || !row.active) {
    throw new InputError("Active customer not found.", 404);
  }
  return { id: row.id, name: row.name };
}

function formatExternalRow(r: Record<string, unknown>): ExternalShipment {
  return {
    id: String(r.id),
    customer_id: String(r.customer_id),
    customer_name: String(r.customer_name || ""),
    order_id: r.order_id ? String(r.order_id) : null,
    awb: String(r.awb),
    carrier: String(r.carrier),
    account_ref: String(r.account_ref || ""),
    service: String(r.service || ""),
    vendor_description: String(r.vendor_description || ""),
    order_reference: String(r.order_reference || ""),
    shipment_date: String(r.shipment_date),
    status: String(r.status) as ExternalShipment["status"],
    substatus: String(r.substatus || r.status),
    recipient: JSON.parse(String(r.recipient_json || "{}")),
    pickup: JSON.parse(String(r.pickup_json || "{}")),
    metadata: JSON.parse(String(r.metadata_json || "{}")),
    expected_delivery_at: Number(r.expected_delivery_at || 0),
    last_event_at: Number(r.last_event_at || 0),
    last_scan_at: Number(r.last_scan_at || 0),
    revision: Number(r.revision || 1),
    created_by: String(r.created_by),
    created_at: Number(r.created_at),
  };
}

export function listExternalShipments(
  db: DatabaseSync,
  user: User,
  filters?: {
    q?: string;
    carrier?: string;
    status?: string;
    substatus?: string;
    customer_id?: string;
    from?: string;
    to?: string;
    awbs?: string[];
  },
): ExternalShipment[] {
  const where: string[] = [];
  const vals: SQLInputValue[] = [];
  if (user.customer_id) {
    where.push("e.customer_id=?");
    vals.push(user.customer_id);
  } else if (filters?.customer_id) {
    where.push("e.customer_id=?");
    vals.push(filters.customer_id);
  }
  if (filters?.carrier) {
    where.push("lower(e.carrier)=lower(?)");
    vals.push(filters.carrier);
  }
  if (filters?.status === "in_process") {
    where.push("e.status IN ('info_received','in_transit','out_for_delivery','exception')");
  } else if (filters?.status) {
    where.push("e.status=?");
    vals.push(filters.status);
  }
  if (filters?.substatus) {
    where.push("lower(e.substatus)=lower(?)");
    vals.push(filters.substatus);
  }
  if (filters?.from) {
    where.push("e.shipment_date>=?");
    vals.push(filters.from);
  }
  if (filters?.to) {
    where.push("e.shipment_date<=?");
    vals.push(filters.to);
  }
  if (filters?.awbs && filters.awbs.length > 0) {
    const cleanAwbs = [...new Set(filters.awbs.map((x) => x.trim().toLowerCase()).filter(Boolean))].slice(0, 200);
    if (cleanAwbs.length > 0) {
      where.push(`lower(e.awb) IN (${cleanAwbs.map(() => "?").join(",")})`);
      vals.push(...cleanAwbs);
    }
  }
  if (filters?.q?.trim()) {
    const match =
      "%" +
      filters.q
        .trim()
        .slice(0, 100)
        .replace(/[\\%_]/g, (c) => "\\" + c) +
      "%";
    where.push(
      "(e.awb LIKE ? ESCAPE '\\' OR e.order_reference LIKE ? ESCAPE '\\' OR e.carrier LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\')",
    );
    vals.push(match, match, match, match);
  }
  const clause = where.length ? "WHERE " + where.join(" AND ") : "";
  const items = db
    .prepare(
      `SELECT e.*, c.name AS customer_name
       FROM external_shipments e
       LEFT JOIN customers c ON c.id=e.customer_id
       ${clause}
       ORDER BY e.created_at DESC, e.id DESC
       LIMIT 200`,
    )
    .all(...vals)
    .map((r) => formatExternalRow(r as Record<string, unknown>));

  if (items.length > 0) {
    const ids = items.map((x) => x.id);
    const evRows = db
      .prepare(
        `SELECT external_shipment_id, status, substatus, applied
         FROM external_tracking_events
         WHERE external_shipment_id IN (${ids.map(() => "?").join(",")}) AND applied=1
         ORDER BY occurred_at ASC, id ASC`,
      )
      .all(...ids) as {
      external_shipment_id: string;
      status: string;
      substatus: string;
      applied: number;
    }[];
    const byId = new Map<string, { status: string; substatus?: string; applied: number }[]>();
    for (const ev of evRows) {
      const list = byId.get(ev.external_shipment_id) || [];
      list.push({ status: ev.status, substatus: ev.substatus, applied: Number(ev.applied) });
      byId.set(ev.external_shipment_id, list);
    }
    for (const item of items) {
      item.applied_events = byId.get(item.id) || [];
    }
  }
  return items;
}

export function getExternalShipment(
  db: DatabaseSync,
  user: User,
  id: string,
): ExternalShipment {
  const row = db
    .prepare(
      `SELECT e.*, c.name AS customer_name
       FROM external_shipments e
       LEFT JOIN customers c ON c.id=e.customer_id
       WHERE e.id=? ${user.customer_id ? "AND e.customer_id=?" : ""}`,
    )
    .get(id, ...(user.customer_id ? [user.customer_id] : [])) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw new InputError("External tracking shipment not found.", 404);
  return formatExternalRow(row);
}

export function externalShipmentDetail(
  db: DatabaseSync,
  user: User,
  id: string,
) {
  const shipment = getExternalShipment(db, user, id);
  const events = db
    .prepare(
      `SELECT * FROM external_tracking_events
       WHERE external_shipment_id=?
       ORDER BY occurred_at DESC, id DESC`,
    )
    .all(shipment.id)
    .map((e) => ({
      id: Number(e.id),
      external_shipment_id: String(e.external_shipment_id),
      event_key: String(e.event_key),
      status: String(e.status),
      substatus: String(e.substatus || e.status),
      source_status: String(e.source_status || ""),
      location: String(e.location || ""),
      reason: String(e.reason || ""),
      note: String(e.note || ""),
      source_type: String(e.source_type || "manual"),
      occurred_at: Number(e.occurred_at),
      received_at: Number(e.received_at),
      applied: Number(e.applied),
      disposition: String(e.disposition),
    })) as ExternalTrackingEvent[];
  return { shipment, events };
}

/**
 * Audit ID 36: Single external tracking-only AWB enrollment.
 * Never creates a simulated booking, financial charge, booking receipt, or shipping label.
 */
export function enrollExternalTracking(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  const awb = text(v.awb, "Tracking number / AWB", 80);
  if (!AWB_RE.test(awb)) {
    throw new InputError(
      "Tracking number must be 3–80 letters, digits, ., _ or -.",
    );
  }
  const carrier = text(v.carrier, "Carrier", 60);
  const accountRef = text(v.account_ref ?? "", "Carrier account", 60, false);
  const service = text(v.service ?? "", "Service", 60, false);
  const vendorDescription = text(
    v.vendor_description ?? "",
    "Vendor description",
    120,
    false,
  );
  const shipmentDate = v.shipment_date
    ? date(v.shipment_date, "Shipment date")
    : businessDate();
  const orderIdRaw = text(v.order_id ?? "", "Order ID", 80, false);
  const orderRefRaw = text(v.order_reference ?? "", "Order reference", 60, false);

  const recipient = {
    name: text(v.recipient_name ?? "", "Recipient name", 80, false),
    phone: text(v.recipient_phone ?? "", "Recipient phone", 20, false),
    city: text(v.recipient_city ?? "", "Recipient city", 80, false),
    state: text(v.recipient_state ?? "", "Recipient state", 80, false),
    pincode: text(v.recipient_pincode ?? "", "Recipient postal code", 16, false),
  };
  const pickup = {
    name: text(v.pickup_name ?? "", "Pickup contact", 80, false),
    city: text(v.pickup_city ?? "", "Pickup city", 80, false),
    state: text(v.pickup_state ?? "", "Pickup state", 80, false),
    pincode: text(v.pickup_pincode ?? "", "Pickup postal code", 16, false),
  };
  const notes = multilineText(v.notes ?? "", "Metadata notes", 300, false);
  const metadata: Record<string, string> = notes ? { notes } : {};

  return transaction(db, () => {
    const customer = resolveCustomerForEnrollment(db, user, v.customer_id);
    let linkedOrderId: string | null = null;
    let resolvedOrderRef = orderRefRaw;

    if (orderIdRaw) {
      const ord = getOrder(db, user, orderIdRaw);
      if (ord.customer_id !== customer.id) {
        throw new InputError(
          "Linked order does not belong to the selected customer.",
          403,
        );
      }
      linkedOrderId = ord.id;
      resolvedOrderRef = resolvedOrderRef || ord.reference;
    }

    // Check duplicate enrollment within the same (customer, carrier, account, awb) identity scope.
    const existing = db
      .prepare(
        `SELECT id, order_reference, service FROM external_shipments
         WHERE customer_id=? AND lower(carrier)=lower(?) AND lower(account_ref)=lower(?) AND lower(awb)=lower(?)`,
      )
      .get(customer.id, carrier, accountRef, awb) as
      | { id: string; order_reference: string; service: string }
      | undefined;
    if (existing) {
      const samePayload =
        existing.order_reference.toLowerCase() === resolvedOrderRef.toLowerCase() &&
        existing.service.toLowerCase() === service.toLowerCase();
      return {
        id: existing.id,
        status: samePayload ? ("duplicate" as const) : ("conflict" as const),
        shipment: getExternalShipment(db, user, existing.id),
        message: samePayload
          ? `AWB ${awb} (${carrier}${accountRef ? ` / ${accountRef}` : ""}) is already enrolled for ${customer.name}. No duplicate created.`
          : `AWB ${awb} (${carrier}${accountRef ? ` / ${accountRef}` : ""}) is already enrolled with different details for ${customer.name}.`,
      };
    }

    // Also guard against colliding with an existing Cloudhandz simulator AWB on the exact same carrier + customer!
    const simCollision = db
      .prepare(
        `SELECT s.id, s.awb FROM shipments s JOIN orders o ON o.id=s.order_id
         WHERE lower(COALESCE(s.awb,''))=lower(?) AND lower(s.carrier)=lower(?) AND o.customer_id=? LIMIT 1`,
      )
      .get(awb, carrier, customer.id);
    if (simCollision) {
      throw new InputError(
        `AWB ${awb} already exists as a booked Cloudhandz shipment under ${carrier}. Use Update Tracking instead.`,
        409,
      );
    }

    const id = randomUUID();
    const now = Date.now();
    db.prepare(
      `INSERT INTO external_shipments(
         id,customer_id,order_id,awb,carrier,account_ref,service,vendor_description,
         order_reference,shipment_date,status,substatus,recipient_json,pickup_json,
         metadata_json,expected_delivery_at,last_event_at,last_scan_at,revision,created_by,created_at
       ) VALUES (?,?,?,?,?,?,?,?,?,?,'info_received','info_received',?,?,?,0,0,0,1,?,?)`,
    ).run(
      id,
      customer.id,
      linkedOrderId,
      awb,
      carrier,
      accountRef,
      service,
      vendorDescription,
      resolvedOrderRef,
      shipmentDate,
      JSON.stringify(recipient),
      JSON.stringify(pickup),
      JSON.stringify(metadata),
      user.id,
      now,
    );

    db.prepare(
      "INSERT INTO audit_events(user_id,action,created_at) VALUES (?,?,?)",
    ).run(user.id, `external_awb_enrolled:${id}`, now);

    return {
      id,
      status: "enrolled" as const,
      shipment: getExternalShipment(db, user, id),
      message: `Enrolled external tracking-only AWB ${awb} (${carrier}). No Cloudhandz booking, charge, or label created.`,
    };
  });
}

/**
 * Audit ID 36B: Bulk external AWB enrollment with rolled-back savepoint preview and per-row reporting.
 */
export function bulkEnrollExternalTracking(
  db: DatabaseSync,
  user: User,
  input: unknown,
  commit = false,
) {
  writable(user);
  const v = record(input);
  if (!Array.isArray(v.rows) || !v.rows.length || v.rows.length > 500) {
    throw new InputError("Provide 1–500 external tracking rows.");
  }
  const rows = v.rows;
  const defaultCustomerId = text(v.customer_id ?? "", "Customer", 80, false);

  const runRows = () => {
    const results = rows.map((raw, idx) => {
      let label = `Row ${idx + 1}`;
      try {
        const r = record(raw);
        const awb = text(r.awb ?? "", "Tracking number", 80);
        label = awb;
        const res = enrollExternalTracking(db, user, {
          ...r,
          customer_id: r.customer_id || defaultCustomerId,
        });
        if (res.status === "conflict") {
          return {
            row: idx + 1,
            awb: label,
            id: res.id,
            status: "conflict" as const,
            message: res.message,
          };
        }
        if (res.status === "duplicate") {
          return {
            row: idx + 1,
            awb: label,
            id: res.id,
            status: "duplicate" as const,
            message: res.message,
          };
        }
        return {
          row: idx + 1,
          awb: label,
          id: res.id,
          status: commit ? ("saved" as const) : ("valid" as const),
          message: commit ? res.message : "Preview valid — ready to enroll.",
        };
      } catch (err) {
        if (!(err instanceof InputError)) throw err;
        return {
          row: idx + 1,
          awb: label,
          id: null,
          status: "error" as const,
          message: err.message,
        };
      }
    });

    return {
      results,
      summary: {
        total: results.length,
        valid: results.filter((r) => r.status === "valid").length,
        saved: results.filter((r) => r.status === "saved").length,
        duplicate: results.filter((r) => r.status === "duplicate").length,
        conflict: results.filter((r) => r.status === "conflict").length,
        error: results.filter((r) => r.status === "error").length,
      },
      message: commit
        ? "External tracking bulk enrollment finished."
        : "Preview only — no external AWBs enrolled yet.",
    };
  };

  if (commit) return runRows();
  db.exec("SAVEPOINT ext_enroll_preview");
  try {
    return runRows();
  } finally {
    db.exec("ROLLBACK TO ext_enroll_preview; RELEASE ext_enroll_preview");
  }
}

export { evaluateTrackingTransition };

/**
 * Audit ID 37 & 38: Manual or file-based tracking event replay on an external tracking-only shipment.
 */
export function replayExternalTracking(
  db: DatabaseSync,
  user: User,
  input: unknown,
  now = Date.now(),
) {
  writable(user);
  const v = record(input);
  const id = text(v.id, "External shipment ID", 80);
  const eventKey = text(v.event_key, "Event ID", 80);
  const rawStatus = text(v.status ?? v.substatus ?? "", "Status", 40);
  const rawSubstatus = text(v.substatus ?? "", "Substatus", 40, false);
  const resolved = resolveTrackingMilestone(rawStatus, rawSubstatus);
  if (!resolved) {
    throw new InputError(
      `Unsupported tracking status or substatus "${rawSubstatus || rawStatus}".`,
    );
  }
  const sourceStatus = text(v.source_status ?? "", "Source status", 80, false);
  const location = text(v.location ?? "", "Location", 100, false);
  const reason = text(v.reason ?? "", "Event reason", 160, false);
  const note = multilineText(v.note ?? "", "Remarks", 250, false);
  const sourceType = text(v.source_type ?? "manual", "Source type", 30, false) || "manual";
  const occurred = parseTrackingTimestamp(v.occurred_at, false);
  if (!Number.isFinite(occurred) || occurred > now + 300000) {
    throw new InputError(
      "Event time must be valid and no more than five minutes in the future.",
    );
  }

  const raw = JSON.stringify({
    status: resolved.primary,
    substatus: resolved.substatus,
    source_status: sourceStatus,
    location,
    reason,
    note,
    source_type: sourceType,
    occurred_at: new Date(occurred).toISOString(),
  });

  return transaction(db, () => {
    const s = getExternalShipment(db, user, id);
    const old = db
      .prepare(
        "SELECT raw, disposition FROM external_tracking_events WHERE external_shipment_id=? AND event_key=?",
      )
      .get(s.id, eventKey) as { raw: string; disposition: string } | undefined;
    if (old) {
      if (old.raw !== raw) {
        throw new InputError("Event ID already exists with different content.", 409);
      }
      return {
        applied: false,
        disposition: "duplicate",
        message: "Duplicate external tracking event ignored.",
      };
    }

    const lastNonExRow = db
      .prepare(
        `SELECT substatus, status FROM external_tracking_events
         WHERE external_shipment_id=? AND applied=1 AND status<>'exception'
         ORDER BY occurred_at DESC, id DESC LIMIT 1`,
      )
      .get(s.id) as { substatus?: string; status?: string } | undefined;
    const lastMilestone =
      s.status === "exception"
        ? String(lastNonExRow?.substatus || lastNonExRow?.status || "info_received")
        : s.substatus || s.status;

    const disposition = evaluateTrackingTransition({
      currentStatus: s.status,
      currentSubstatus: s.substatus,
      lastAppliedMilestoneSubstatus: lastMilestone,
      lastEventAt: s.last_event_at,
      occurredAt: occurred,
      nextPrimary: resolved.primary,
      nextSubstatus: resolved.substatus,
    });
    const applied = disposition === "applied";

    db.prepare(
      `INSERT INTO external_tracking_events(
         external_shipment_id,event_key,status,substatus,source_status,location,reason,note,source_type,
         occurred_at,received_at,applied,disposition,raw
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      s.id,
      eventKey,
      resolved.primary,
      resolved.substatus,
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

    if (applied) {
      db.prepare(
        `UPDATE external_shipments
         SET status=?,substatus=?,last_event_at=?,last_scan_at=MAX(last_scan_at,?),revision=revision+1
         WHERE id=?`,
      ).run(resolved.primary, resolved.substatus, occurred, occurred, s.id);
      if (resolved.primary === "exception") {
        const kind = resolved.substatus.startsWith("pickup_") ? "npr" : "ndr";
        const id = randomUUID();
        const created = db.prepare(
          "INSERT INTO exception_cases(id,external_id,kind,reason,created_at) VALUES (?,?,?,?,?) ON CONFLICT DO NOTHING",
        ).run(id,s.id,kind,reason || note || resolved.def.label,now);
        if (created.changes) db.prepare(
          "INSERT INTO exception_history(case_id,user_id,action,note,created_at) VALUES (?,?,'opened',?,?)",
        ).run(id,user.id,"Opened by external tracking update",now);
      }
    } else if (disposition === "no_progress" && resolved.primary === s.status) {
      db.prepare(
        "UPDATE external_shipments SET last_scan_at=MAX(last_scan_at,?) WHERE id=?",
      ).run(occurred, s.id);
    }

    return {
      applied,
      disposition,
      primary: resolved.primary,
      substatus: resolved.substatus,
      message: applied
        ? `Manual external tracking updated to ${resolved.def.label}.`
        : `External tracking event retained without changing current status: ${disposition}`,
    };
  });
}
