import { storedPhone } from "./locations.ts";
import { randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { User } from "./auth-core.ts";
import {
  InputError,
  date,
  moneyTotal,
  multilineText,
  record,
  text,
  transaction,
  writable,
} from "./orders.ts";
import { getShipment, replayTracking, type Shipment } from "./shipping.ts";
import {
  effectiveShipmentWarehouseId,
  effectiveShipmentInvoices,
} from "./warehouse-docs.ts";
import { businessDate, packageWeights } from "./order-format.ts";
import {
  evaluateTrackingTransition,
  type ManifestStatus,
  type PickupStatus,
  type TrackingStatus,
  type TrackingSubstatus,
} from "./shipping-format.ts";

export type ManifestSummary = {
  id: string;
  manifest_no: string;
  customer_id: string;
  customer_name: string;
  warehouse_id: string;
  warehouse_name: string;
  warehouse_code: string;
  carrier: string;
  pickup_date: string;
  direction: "forward" | "reverse";
  status: ManifestStatus;
  replaces_id: string | null;
  replaced_by_id: string | null;
  shipment_count: number;
  parcel_count: number;
  total_weight_kg: number;
  cod_paise: number;
  notes: string;
  revision: number;
  created_by: string;
  created_by_name: string;
  finalized_at: number | null;
  voided_at: number | null;
  created_at: number;
  updated_at: number;
};

export type ManifestMember = {
  shipment_id: string;
  awb: string;
  order_reference: string;
  parcel_reference: string;
  status: string;
  payment_mode: string;
  cod_paise: number;
  parcel_count: number;
  weight_kg: number;
  active: number;
  added_at: number;
  removed_at: number | null;
};

export type ManifestDetail = ManifestSummary & {
  members: ManifestMember[];
  history: {
    id: number;
    action: string;
    note: string;
    user_name: string;
    created_at: number;
  }[];
  snapshot: Record<string, unknown>;
};

export type PickupRequestRecord = {
  id: string;
  pickup_ref: string;
  request_key: string;
  customer_id: string;
  customer_name: string;
  warehouse_id: string;
  warehouse_name: string;
  manifest_id: string | null;
  manifest_no: string | null;
  carrier: string;
  pickup_date: string;
  window_start: string;
  window_end: string;
  contact_name: string;
  contact_phone: string;
  parcel_count: number;
  total_weight_kg: number;
  notes: string;
  status: PickupStatus;
  shipment_ids: string[];
  npr_case_ids: string[];
  revision: number;
  created_by: string;
  created_by_name: string;
  created_at: number;
  updated_at: number;
  history: {
    id: number;
    action: string;
    status: string;
    note: string;
    user_name: string;
    created_at: number;
  }[];
};

function genCode(prefix: string) {
  const stamp = businessDate().replaceAll("-", "");
  return `${prefix}-${stamp}-${randomBytes(3).toString("hex").toUpperCase()}`;
}

function shipmentCustomerId(db: DatabaseSync, s: Shipment): string {
  const snapCust = s.snapshot?.order?.customer_id;
  if (typeof snapCust === "string" && snapCust.trim()) return snapCust.trim();
  const row = db
    .prepare("SELECT customer_id FROM orders WHERE id=?")
    .get(s.order_id) as { customer_id?: string | null } | undefined;
  if (!row?.customer_id)
    throw new InputError("Shipment has no customer owner.", 409);
  return String(row.customer_id);
}

function shipmentTotals(s: Shipment) {
  const pkgs = s.snapshot?.order?.packages || [];
  const weights = packageWeights(pkgs);
  const codPaise =
    s.snapshot?.order?.payment_mode === "cod"
      ? s.snapshot.order.cod_amount
        ? moneyTotal(s.snapshot.order.cod_amount, "COD amount")
        : s.snapshot.total_paise
      : 0;
  return {
    parcel_count: Math.max(1, pkgs.length),
    weight_kg: weights.actualKg,
    cod_paise: codPaise,
  };
}

function awaitingPickup(s: Shipment) {
  return s.status === "info_received" ||
      (s.status === "exception" && ["pickup_cancelled", "pickup_exception"].includes(s.substatus || ""));
}

function requireAwaitingPickup(s: Shipment) {
  if (awaitingPickup(s)) return;
  throw new InputError("This operation is available only before pickup.", 409);
}

function validateManifestCandidate(
  db: DatabaseSync,
  s: Shipment,
  expected: {
    customer_id: string;
    warehouse_id: string;
    carrier: string;
    direction: string;
  },
) {
  if (s.mode !== "simulator" || !s.awb) {
    throw new InputError(
      `Shipment ${s.awb || s.reference} cannot be manifested (only confirmed simulator shipments are eligible; external tracking-only records and fixtures are excluded).`,
      400,
    );
  }
  if (s.status === "cancelled") {
    throw new InputError(`Cancelled shipment ${s.awb} cannot be manifested.`, 400);
  }
  if (["delivered", "rto"].includes(s.status)) {
    throw new InputError(`Completed shipment ${s.awb} (${s.status}) cannot be manifested.`, 400);
  }
  requireAwaitingPickup(s);
  if (s.direction !== expected.direction) {
    throw new InputError(`Shipment ${s.awb} direction does not match manifest direction.`, 400);
  }
  const custId = shipmentCustomerId(db, s);
  if (custId !== expected.customer_id) {
    throw new InputError(`Shipment ${s.awb} belongs to a different customer.`, 400);
  }
  const effWh = effectiveShipmentWarehouseId(db, s);
  if (effWh !== expected.warehouse_id) {
    throw new InputError(
      `Shipment ${s.awb} effective booked pickup warehouse differs from this manifest's warehouse.`,
      400,
    );
  }
  if (s.carrier !== expected.carrier) {
    throw new InputError(
      `Shipment ${s.awb} carrier (${s.carrier}) does not match manifest carrier (${expected.carrier}).`,
      400,
    );
  }
}

function formatManifestSummary(r: Record<string, unknown>): ManifestSummary {
  return {
    id: String(r.id),
    manifest_no: String(r.manifest_no),
    customer_id: String(r.customer_id),
    customer_name: String(r.customer_name || ""),
    warehouse_id: String(r.warehouse_id),
    warehouse_name: String(r.warehouse_name || ""),
    warehouse_code: String(r.warehouse_code || ""),
    carrier: String(r.carrier),
    pickup_date: String(r.pickup_date),
    direction: String(r.direction) as "forward" | "reverse",
    status: String(r.status) as ManifestStatus,
    replaces_id: r.replaces_id ? String(r.replaces_id) : null,
    replaced_by_id: r.replaced_by_id ? String(r.replaced_by_id) : null,
    shipment_count: Number(r.shipment_count || 0),
    parcel_count: Number(r.parcel_count || 0),
    total_weight_kg: Number(r.total_weight_kg || 0),
    cod_paise: Number(r.cod_paise || 0),
    notes: String(r.notes || ""),
    revision: Number(r.revision || 1),
    created_by: String(r.created_by),
    created_by_name: String(r.created_by_name || ""),
    finalized_at: r.finalized_at ? Number(r.finalized_at) : null,
    voided_at: r.voided_at ? Number(r.voided_at) : null,
    created_at: Number(r.created_at),
    updated_at: Number(r.updated_at),
  };
}

// ---------- AUDIT ID 34B: MANIFEST MANAGEMENT ----------

export function listManifests(
  db: DatabaseSync,
  user: User,
  filters?: { status?: string; warehouse_id?: string; carrier?: string; customer_id?: string },
): ManifestSummary[] {
  const where: string[] = [];
  const vals: SQLInputValue[] = [];
  if (user.customer_id) {
    where.push("m.customer_id=?");
    vals.push(user.customer_id);
  } else if (filters?.customer_id) {
    where.push("m.customer_id=?");
    vals.push(filters.customer_id);
  }
  if (filters?.status) {
    where.push("m.status=?");
    vals.push(filters.status);
  }
  if (filters?.warehouse_id) {
    where.push("m.warehouse_id=?");
    vals.push(filters.warehouse_id);
  }
  if (filters?.carrier) {
    where.push("m.carrier=?");
    vals.push(filters.carrier);
  }
  const clause = where.length ? "WHERE " + where.join(" AND ") : "";
  return db
    .prepare(
      `SELECT m.*, c.name AS customer_name, w.name AS warehouse_name, w.code AS warehouse_code, u.name AS created_by_name
       FROM manifests m
       LEFT JOIN customers c ON c.id=m.customer_id
       LEFT JOIN warehouses w ON w.id=m.warehouse_id
       LEFT JOIN users u ON u.id=m.created_by
       ${clause}
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT 100`,
    )
    .all(...vals)
    .map((r) => formatManifestSummary(r as Record<string, unknown>));
}

export function getManifest(
  db: DatabaseSync,
  user: User,
  id: string,
): ManifestDetail {
  const row = db
    .prepare(
      `SELECT m.*, c.name AS customer_name, w.name AS warehouse_name, w.code AS warehouse_code, u.name AS created_by_name
       FROM manifests m
       LEFT JOIN customers c ON c.id=m.customer_id
       LEFT JOIN warehouses w ON w.id=m.warehouse_id
       LEFT JOIN users u ON u.id=m.created_by
       WHERE m.id=? ${user.customer_id ? "AND m.customer_id=?" : ""}`,
    )
    .get(id, ...(user.customer_id ? [user.customer_id] : [])) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw new InputError("Manifest not found.", 404);
  const summary = formatManifestSummary(row);

  const members = db
    .prepare(
      `SELECT ms.shipment_id, ms.active, ms.added_at, ms.removed_at,
              s.awb, s.status, s.snapshot, o.reference, o.parcel_reference, o.payment_mode
       FROM manifest_shipments ms
       JOIN shipments s ON s.id=ms.shipment_id
       JOIN orders o ON o.id=s.order_id
       WHERE ms.manifest_id=?
       ORDER BY ms.added_at ASC, ms.id ASC`,
    )
    .all(summary.id)
    .map((m) => {
      const snap = JSON.parse(String(m.snapshot || "{}"));
      const pkgs = snap.order?.packages || [];
      const w = packageWeights(pkgs);
      const codPaise =
        String(m.payment_mode) === "cod"
          ? snap.order?.cod_amount
            ? moneyTotal(snap.order.cod_amount, "COD")
            : Number(snap.total_paise || 0)
          : 0;
      return {
        shipment_id: String(m.shipment_id),
        awb: String(m.awb || ""),
        order_reference: String(snap.reference || m.reference || ""),
        parcel_reference: String(snap.parcel_reference || m.parcel_reference || ""),
        status: String(m.status),
        payment_mode: String(m.payment_mode),
        cod_paise: codPaise,
        parcel_count: Math.max(1, pkgs.length),
        weight_kg: w.actualKg,
        active: Number(m.active),
        added_at: Number(m.added_at),
        removed_at: m.removed_at ? Number(m.removed_at) : null,
      };
    });

  const history = db
    .prepare(
      `SELECT h.id, h.action, h.note, h.created_at, u.name AS user_name
       FROM manifest_history h
       LEFT JOIN users u ON u.id=h.user_id
       WHERE h.manifest_id=?
       ORDER BY h.created_at DESC, h.id DESC`,
    )
    .all(summary.id)
    .map((h) => ({
      id: Number(h.id),
      action: String(h.action),
      note: String(h.note || ""),
      user_name: String(h.user_name || ""),
      created_at: Number(h.created_at),
    }));

  return {
    ...summary,
    members,
    history,
    snapshot: JSON.parse(String(row.snapshot_json || "{}")),
  };
}

export function createManifest(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  if (!Array.isArray(v.shipment_ids) || !v.shipment_ids.length || v.shipment_ids.length > 200) {
    throw new InputError("Select 1–200 eligible shipments for a manifest.");
  }
  const uniqueIds = [...new Set(v.shipment_ids.map((x) => text(x, "Shipment ID", 80)))];
  const pickupDate = v.pickup_date ? date(v.pickup_date, "Pickup date") : businessDate();
  const notes = multilineText(v.notes ?? "", "Manifest notes", 300, false);
  const finalizeNow = v.finalize === true;

  return transaction(db, () => {
    const shipments = uniqueIds.map((id) => getShipment(db, user, id));
    const first = shipments[0];
    const customerId = shipmentCustomerId(db, first);
    const warehouseId = effectiveShipmentWarehouseId(db, first);
    const carrier = first.carrier;
    const direction = first.direction;

    const wh = db
      .prepare("SELECT id, name, code, details, active FROM warehouses WHERE id=? AND customer_id=?")
      .get(warehouseId, customerId) as
      | { id: string; name: string; code: string; details: string; active: number }
      | undefined;
    if (!wh) throw new InputError("Effective pickup warehouse was not found.", 404);

    let parcelCount = 0;
    let totalWeightKg = 0;
    let codPaise = 0;
    for (const s of shipments) {
      validateManifestCandidate(db, s, {
        customer_id: customerId,
        warehouse_id: warehouseId,
        carrier,
        direction,
      });
      const existingActive = db
        .prepare(
          `SELECT m.manifest_no FROM manifest_shipments ms
           JOIN manifests m ON m.id=ms.manifest_id
           WHERE ms.shipment_id=? AND ms.active=1 LIMIT 1`,
        )
        .get(s.id) as { manifest_no: string } | undefined;
      if (existingActive) {
        throw new InputError(
          `Shipment ${s.awb} already belongs to active manifest ${existingActive.manifest_no}. Void or replace that manifest first.`,
          409,
        );
      }
      const t = shipmentTotals(s);
      parcelCount += t.parcel_count;
      totalWeightKg += t.weight_kg;
      codPaise += t.cod_paise;
    }

    const id = randomUUID();
    const manifestNo = genCode("MNF");
    const now = Date.now();
    const snapshot = {
      manifest_no: manifestNo,
      pickup_date: pickupDate,
      carrier,
      direction,
      warehouse: { id: wh.id, name: wh.name, code: wh.code, details: JSON.parse(wh.details) },
      prepared_by: user.name,
      shipments: shipments.map((s) => ({
        shipment_id: s.id,
        awb: s.awb,
        reference: s.snapshot.reference,
        parcel_reference: s.snapshot.parcel_reference,
        payment_mode: s.snapshot.order.payment_mode,
        ...shipmentTotals(s),
        invoices: effectiveShipmentInvoices(db, user, s.id).map((inv) => inv.invoice_number),
      })),
      disclaimer:
        "LOCAL HANDOVER MANIFEST (SIMULATED) — NOT CONFIRMED BY AN INTEGRATED CARRIER.",
    };

    db.prepare(
      `INSERT INTO manifests(
         id,manifest_no,customer_id,warehouse_id,carrier,pickup_date,direction,status,
         shipment_count,parcel_count,total_weight_kg,cod_paise,notes,snapshot_json,
         revision,created_by,finalized_at,created_at,updated_at
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?,?,?)`,
    ).run(
      id,
      manifestNo,
      customerId,
      warehouseId,
      carrier,
      pickupDate,
      direction,
      finalizeNow ? "finalized" : "draft",
      shipments.length,
      parcelCount,
      Number(totalWeightKg.toFixed(3)),
      codPaise,
      notes,
      JSON.stringify(snapshot),
      user.id,
      finalizeNow ? now : null,
      now,
      now,
    );

    const insMember = db.prepare(
      "INSERT INTO manifest_shipments(id,manifest_id,shipment_id,active,added_at) VALUES (?,?,?,1,?)",
    );
    try {
      for (const s of shipments) {
        insMember.run(randomUUID(), id, s.id, now);
      }
    } catch (err) {
      if (String(err).includes("UNIQUE")) {
        throw new InputError(
          "Concurrent manifest conflict: one or more shipments were added to another active manifest.",
          409,
        );
      }
      throw err;
    }

    db.prepare(
      "INSERT INTO manifest_history(manifest_id,user_id,action,note,created_at) VALUES (?,?,?,?,?)",
    ).run(
      id,
      user.id,
      finalizeNow ? "created_and_finalized" : "draft_created",
      `${shipments.length} shipment(s), ${parcelCount} parcel(s), ${totalWeightKg.toFixed(3)} kg`,
      now,
    );

    if (finalizeNow) {
      db.prepare(
        `INSERT INTO shipment_documents(
           id,customer_id,doc_type,shipment_id,ref_code,version,action,payload_json,created_by,created_at
         ) VALUES (?,?,'manifest',NULL,?,1,'generated',?,?,?)`,
      ).run(randomUUID(), customerId, manifestNo, JSON.stringify(snapshot), user.id, now);
    }

    return {
      id,
      manifest: getManifest(db, user, id),
      message: finalizeNow
        ? `Manifest ${manifestNo} finalized with ${shipments.length} shipment(s).`
        : `Draft manifest ${manifestNo} saved with ${shipments.length} shipment(s).`,
    };
  });
}

export function finalizeManifest(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  const id = text(v.id, "Manifest ID");
  const expectedRevision = Number(v.revision);

  return transaction(db, () => {
    const m = getManifest(db, user, id);
    if (m.status !== "draft") {
      throw new InputError(`Only draft manifests can be finalized (current status: ${m.status}).`, 409);
    }
    if (Number.isFinite(expectedRevision) && expectedRevision !== m.revision) {
      throw new InputError("Manifest changed. Reload before finalizing.", 409);
    }
    const activeMembers = m.members.filter((x) => x.active === 1);
    if (!activeMembers.length) {
      throw new InputError("Manifest contains no active shipments.", 400);
    }

    let parcelCount = 0;
    let totalWeightKg = 0;
    let codPaise = 0;
    const shipments: Shipment[] = [];
    for (const mem of activeMembers) {
      const s = getShipment(db, user, mem.shipment_id);
      validateManifestCandidate(db, s, {
        customer_id: m.customer_id,
        warehouse_id: m.warehouse_id,
        carrier: m.carrier,
        direction: m.direction,
      });
      const t = shipmentTotals(s);
      parcelCount += t.parcel_count;
      totalWeightKg += t.weight_kg;
      codPaise += t.cod_paise;
      shipments.push(s);
    }

    const now = Date.now();
    const nextSnapshot = {
      ...m.snapshot,
      finalized_at: now,
      finalized_by: user.name,
      shipments: shipments.map((s) => ({
        shipment_id: s.id,
        awb: s.awb,
        reference: s.snapshot.reference,
        parcel_reference: s.snapshot.parcel_reference,
        payment_mode: s.snapshot.order.payment_mode,
        ...shipmentTotals(s),
        invoices: effectiveShipmentInvoices(db, user, s.id).map((inv) => inv.invoice_number),
      })),
    };

    db.prepare(
      `UPDATE manifests
       SET status='finalized',shipment_count=?,parcel_count=?,total_weight_kg=?,cod_paise=?,
           snapshot_json=?,finalized_at=?,revision=revision+1,updated_at=?
       WHERE id=?`,
    ).run(
      shipments.length,
      parcelCount,
      Number(totalWeightKg.toFixed(3)),
      codPaise,
      JSON.stringify(nextSnapshot),
      now,
      now,
      m.id,
    );

    db.prepare(
      "INSERT INTO manifest_history(manifest_id,user_id,action,note,created_at) VALUES (?,?,?,?,?)",
    ).run(
      m.id,
      user.id,
      "finalized",
      `Frozen ${shipments.length} shipment(s), ${parcelCount} parcel(s)`,
      now,
    );

    db.prepare(
      `INSERT INTO shipment_documents(
         id,customer_id,doc_type,shipment_id,ref_code,version,action,payload_json,created_by,created_at
       ) VALUES (?,?,'manifest',NULL,?,1,'generated',?,?,?)`,
    ).run(randomUUID(), m.customer_id, m.manifest_no, JSON.stringify(nextSnapshot), user.id, now);

    return {
      id: m.id,
      manifest: getManifest(db, user, m.id),
      message: `Manifest ${m.manifest_no} finalized and frozen.`,
    };
  });
}

export function reprintManifest(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  const id = text(v.id, "Manifest ID");
  return transaction(db, () => {
    const m = getManifest(db, user, id);
    if (m.status === "draft") {
      throw new InputError("Finalize a manifest before recording an official reprint.", 400);
    }
    const prior = Number(
      (
        db
          .prepare(
            "SELECT count(*) n FROM shipment_documents WHERE doc_type='manifest' AND ref_code=?",
          )
          .get(m.manifest_no) as { n: number }
      ).n || 0,
    );
    const version = prior + 1;
    const now = Date.now();
    db.prepare(
      `INSERT INTO shipment_documents(
         id,customer_id,doc_type,shipment_id,ref_code,version,action,payload_json,created_by,created_at
       ) VALUES (?,?,'manifest',NULL,?,?,'reprint_requested',?,?,?)`,
    ).run(
      randomUUID(),
      m.customer_id,
      m.manifest_no,
      version,
      JSON.stringify({ manifest_id: m.id, manifest_no: m.manifest_no, status: m.status }),
      user.id,
      now,
    );
    db.prepare(
      "INSERT INTO manifest_history(manifest_id,user_id,action,note,created_at) VALUES (?,?,?,?,?)",
    ).run(m.id, user.id, "reprint_requested", `Reprint v${version}`, now);
    return {
      manifest: getManifest(db, user, m.id),
      version,
      message: `Reprint v${version} recorded for manifest ${m.manifest_no}. No duplicate manifest created.`,
    };
  });
}

export function voidManifest(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  const id = text(v.id, "Manifest ID");
  const reason = multilineText(v.reason, "Void reason", 250);
  const expectedRevision = Number(v.revision);

  return transaction(db, () => {
    const m = getManifest(db, user, id);
    if (!["draft", "finalized"].includes(m.status)) {
      throw new InputError(`Manifest ${m.manifest_no} is already ${m.status}.`, 409);
    }
    if (Number.isFinite(expectedRevision) && expectedRevision !== m.revision) {
      throw new InputError("Manifest changed. Reload before voiding.", 409);
    }
    const activePickup = db
      .prepare(
        `SELECT pickup_ref FROM pickup_requests
         WHERE manifest_id=? AND status IN ('requested','simulated_accepted','rescheduled') LIMIT 1`,
      )
      .get(m.id) as { pickup_ref: string } | undefined;
    if (activePickup) {
      throw new InputError(
        `Cancel active pickup request ${activePickup.pickup_ref} before voiding manifest ${m.manifest_no}.`,
        409,
      );
    }

    const now = Date.now();
    db.prepare(
      "UPDATE manifests SET status='voided',voided_at=?,revision=revision+1,updated_at=? WHERE id=?",
    ).run(now, now, m.id);
    db.prepare(
      "UPDATE manifest_shipments SET active=0,removed_at=? WHERE manifest_id=? AND active=1",
    ).run(now, m.id);
    db.prepare(
      "INSERT INTO manifest_history(manifest_id,user_id,action,note,created_at) VALUES (?,?,?,?,?)",
    ).run(m.id, user.id, "voided", reason, now);

    return {
      id: m.id,
      manifest: getManifest(db, user, m.id),
      message: `Manifest ${m.manifest_no} voided. Historical evidence preserved and eligible shipments released.`,
    };
  });
}

export function replaceManifest(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  const id = text(v.id, "Manifest ID");
  const reason = multilineText(v.reason, "Replacement reason", 250);
  const expectedRevision = Number(v.revision);
  const excludeIds = new Set(
    Array.isArray(v.exclude_shipment_ids)
      ? v.exclude_shipment_ids.map((x) => text(x, "Excluded shipment", 80))
      : [],
  );
  const addIds = Array.isArray(v.add_shipment_ids)
    ? v.add_shipment_ids.map((x) => text(x, "Added shipment", 80))
    : [];

  return transaction(db, () => {
    const old = getManifest(db, user, id);
    if (old.status !== "finalized") {
      throw new InputError("Only finalized manifests can be superseded by a replacement.", 409);
    }
    if (Number.isFinite(expectedRevision) && expectedRevision !== old.revision) {
      throw new InputError("Manifest changed. Reload before replacing.", 409);
    }
    const activePickup = db
      .prepare(
        `SELECT pickup_ref FROM pickup_requests
         WHERE manifest_id=? AND status IN ('requested','simulated_accepted','rescheduled') LIMIT 1`,
      )
      .get(old.id) as { pickup_ref: string } | undefined;
    if (activePickup) {
      throw new InputError(
        `Cancel active pickup request ${activePickup.pickup_ref} before replacing manifest ${old.manifest_no}.`,
        409,
      );
    }

    const keptIds = old.members
      .filter((m) => m.active === 1 && !excludeIds.has(m.shipment_id) && m.status !== "cancelled")
      .map((m) => m.shipment_id);
    const nextIds = [...new Set([...keptIds, ...addIds])];
    if (!nextIds.length) {
      throw new InputError(
        "No eligible shipments remain for a replacement manifest. Void the manifest instead.",
        400,
      );
    }

    const now = Date.now();
    // Release old active memberships atomically before creating the replacement!
    db.prepare(
      "UPDATE manifest_shipments SET active=0,removed_at=? WHERE manifest_id=? AND active=1",
    ).run(now, old.id);

    const created = createManifest(db, user, {
      shipment_ids: nextIds,
      pickup_date: v.pickup_date || old.pickup_date,
      notes: `Replaces ${old.manifest_no}: ${reason}`.slice(0, 300),
      finalize: v.finalize !== false,
    });

    db.prepare(
      "UPDATE manifests SET status='superseded',replaced_by_id=?,revision=revision+1,updated_at=? WHERE id=?",
    ).run(created.id, now, old.id);
    db.prepare("UPDATE manifests SET replaces_id=? WHERE id=?").run(old.id, created.id);
    db.prepare(
      "INSERT INTO manifest_history(manifest_id,user_id,action,note,created_at) VALUES (?,?,?,?,?)",
    ).run(
      old.id,
      user.id,
      "superseded",
      `Superseded by ${created.manifest.manifest_no}: ${reason}`,
      now,
    );
    db.prepare(
      "INSERT INTO manifest_history(manifest_id,user_id,action,note,created_at) VALUES (?,?,?,?,?)",
    ).run(
      created.id,
      user.id,
      "replaces_manifest",
      `Replaces ${old.manifest_no} (${excludeIds.size} excluded)`,
      now,
    );

    return {
      old_id: old.id,
      new_id: created.id,
      manifest: getManifest(db, user, created.id),
      message: `Manifest ${old.manifest_no} superseded by ${created.manifest.manifest_no}. Original manifest preserved.`,
    };
  });
}

// ---------- AUDIT ID 35: LOCAL PICKUP SCHEDULING LIFECYCLE ----------

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function formatPickupRow(
  db: DatabaseSync,
  r: Record<string, unknown>,
): PickupRequestRecord {
  const history = db
    .prepare(
      `SELECT h.id, h.action, h.status, h.note, h.created_at, u.name AS user_name
       FROM pickup_request_history h
       LEFT JOIN users u ON u.id=h.user_id
       WHERE h.pickup_request_id=?
       ORDER BY h.created_at DESC, h.id DESC`,
    )
    .all(String(r.id))
    .map((h) => ({
      id: Number(h.id),
      action: String(h.action),
      status: String(h.status),
      note: String(h.note || ""),
      user_name: String(h.user_name || ""),
      created_at: Number(h.created_at),
    }));

  return {
    id: String(r.id),
    pickup_ref: String(r.pickup_ref),
    request_key: String(r.request_key),
    customer_id: String(r.customer_id),
    customer_name: String(r.customer_name || ""),
    warehouse_id: String(r.warehouse_id),
    warehouse_name: String(r.warehouse_name || ""),
    manifest_id: r.manifest_id ? String(r.manifest_id) : null,
    manifest_no: r.manifest_no ? String(r.manifest_no) : null,
    carrier: String(r.carrier),
    pickup_date: String(r.pickup_date),
    window_start: String(r.window_start),
    window_end: String(r.window_end),
    contact_name: String(r.contact_name),
    contact_phone: String(r.contact_phone),
    parcel_count: Number(r.parcel_count),
    total_weight_kg: Number(r.total_weight_kg),
    notes: String(r.notes || ""),
    status: String(r.status) as PickupStatus,
    shipment_ids: JSON.parse(String(r.shipment_ids_json || "[]")),
    npr_case_ids: JSON.parse(String(r.npr_case_ids_json || "[]")),
    revision: Number(r.revision || 1),
    created_by: String(r.created_by),
    created_by_name: String(r.created_by_name || ""),
    created_at: Number(r.created_at),
    updated_at: Number(r.updated_at),
    history,
  };
}

export function listPickupRequests(
  db: DatabaseSync,
  user: User,
  filters?: { status?: string; warehouse_id?: string },
): PickupRequestRecord[] {
  const where: string[] = [];
  const vals: SQLInputValue[] = [];
  if (user.customer_id) {
    where.push("p.customer_id=?");
    vals.push(user.customer_id);
  }
  if (filters?.status) {
    where.push("p.status=?");
    vals.push(filters.status);
  }
  if (filters?.warehouse_id) {
    where.push("p.warehouse_id=?");
    vals.push(filters.warehouse_id);
  }
  const clause = where.length ? "WHERE " + where.join(" AND ") : "";
  return db
    .prepare(
      `SELECT p.*, c.name AS customer_name, w.name AS warehouse_name, m.manifest_no, u.name AS created_by_name
       FROM pickup_requests p
       LEFT JOIN customers c ON c.id=p.customer_id
       LEFT JOIN warehouses w ON w.id=p.warehouse_id
       LEFT JOIN manifests m ON m.id=p.manifest_id
       LEFT JOIN users u ON u.id=p.created_by
       ${clause}
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT 100`,
    )
    .all(...vals)
    .map((r) => formatPickupRow(db, r as Record<string, unknown>));
}

export function getPickupRequest(
  db: DatabaseSync,
  user: User,
  id: string,
): PickupRequestRecord {
  const row = db
    .prepare(
      `SELECT p.*, c.name AS customer_name, w.name AS warehouse_name, m.manifest_no, u.name AS created_by_name
       FROM pickup_requests p
       LEFT JOIN customers c ON c.id=p.customer_id
       LEFT JOIN warehouses w ON w.id=p.warehouse_id
       LEFT JOIN manifests m ON m.id=p.manifest_id
       LEFT JOIN users u ON u.id=p.created_by
       WHERE p.id=? ${user.customer_id ? "AND p.customer_id=?" : ""}`,
    )
    .get(id, ...(user.customer_id ? [user.customer_id] : [])) as
    | Record<string, unknown>
    | undefined;
  if (!row) throw new InputError("Pickup request not found.", 404);
  return formatPickupRow(db, row);
}

export function createPickupRequest(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  const requestKey = text(
    v.request_key ?? `pku_${randomUUID().replaceAll("-", "").slice(0, 20)}`,
    "Request key",
    80,
  );
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(requestKey)) {
    throw new InputError("Request key must be 8–80 safe characters.");
  }

  return transaction(db, () => {
    // Idempotent replay check: repeated submission/browser refresh returns the existing request.
    const existing = db
      .prepare("SELECT id FROM pickup_requests WHERE created_by=? AND request_key=?")
      .get(user.id, requestKey) as { id: string } | undefined;
    if (existing) {
      return {
        id: existing.id,
        replayed: true,
        pickup: getPickupRequest(db, user, existing.id),
        message: "Existing pickup request returned (duplicate submission prevented).",
      };
    }

    const pickupDate = date(v.pickup_date ?? businessDate(), "Pickup date");
    const today = businessDate();
    if (pickupDate < today) {
      throw new InputError(`Pickup date cannot be in the past (today IST: ${today}).`);
    }
    const windowStart = text(v.window_start ?? "10:00", "Window start", 5);
    const windowEnd = text(v.window_end ?? "17:00", "Window end", 5);
    if (!TIME_RE.test(windowStart) || !TIME_RE.test(windowEnd) || windowStart >= windowEnd) {
      throw new InputError("Pickup window must use valid HH:MM times with start before end.");
    }
    const notes = multilineText(v.notes ?? "", "Pickup notes", 300, false);
    const submitNow = v.submit !== false;

    const manifestId = text(v.manifest_id ?? "", "Manifest", 80, false) || null;
    let customerId = "";
    let warehouseId = "";
    let carrier = "";
    let shipmentIds: string[] = [];
    let parcelCount = 0;
    let totalWeightKg = 0;

    if (manifestId) {
      const m = getManifest(db, user, manifestId);
      if (m.status !== "finalized") {
        throw new InputError("Finalize the manifest before scheduling a courier pickup.", 409);
      }
      const conflict = db
        .prepare(
          `SELECT pickup_ref FROM pickup_requests
           WHERE manifest_id=? AND status IN ('draft','requested','simulated_accepted','rescheduled') LIMIT 1`,
        )
        .get(m.id) as { pickup_ref: string } | undefined;
      if (conflict) {
        throw new InputError(
          `An active pickup request (${conflict.pickup_ref}) already exists for manifest ${m.manifest_no}.`,
          409,
        );
      }
      customerId = m.customer_id;
      warehouseId = m.warehouse_id;
      carrier = m.carrier;
      shipmentIds = m.members.filter((x) => x.active === 1).map((x) => x.shipment_id);
      for (const sid of shipmentIds) requireAwaitingPickup(getShipment(db, user, sid));
      parcelCount = m.parcel_count;
      totalWeightKg = m.total_weight_kg;
    } else {
      if (!Array.isArray(v.shipment_ids) || !v.shipment_ids.length || v.shipment_ids.length > 200) {
        throw new InputError("Select a finalized manifest or 1–200 eligible shipments for pickup.");
      }
      const ids = [...new Set(v.shipment_ids.map((x) => text(x, "Shipment ID", 80)))];
      const shipments = ids.map((sid) => getShipment(db, user, sid));
      customerId = shipmentCustomerId(db, shipments[0]);
      warehouseId = effectiveShipmentWarehouseId(db, shipments[0]);
      carrier = shipments[0].carrier;
      for (const s of shipments) {
        validateManifestCandidate(db, s, {
          customer_id: customerId,
          warehouse_id: warehouseId,
          carrier,
          direction: shipments[0].direction,
        });
        const t = shipmentTotals(s);
        parcelCount += t.parcel_count;
        totalWeightKg += t.weight_kg;
      }
      shipmentIds = ids;
    }

    // Prevent conflicting active pickup request covering any of the same shipments
    // across BOTH manifest-backed and direct-shipment pickup requests.
    const activePickups = db
      .prepare(
        `SELECT pickup_ref, shipment_ids_json FROM pickup_requests
         WHERE customer_id=? AND status IN ('draft','requested','simulated_accepted','rescheduled')`,
      )
      .all(customerId) as { pickup_ref: string; shipment_ids_json: string }[];
    for (const ap of activePickups) {
      const covered = new Set(JSON.parse(ap.shipment_ids_json) as string[]);
      const overlap = shipmentIds.find((sid) => covered.has(sid));
      if (overlap) {
        throw new InputError(
          `Shipment is already covered by active pickup request ${ap.pickup_ref}.`,
          409,
        );
      }
    }

    const wh = db
      .prepare("SELECT id, name, details, active FROM warehouses WHERE id=? AND customer_id=?")
      .get(warehouseId, customerId) as
      | { id: string; name: string; details: string; active: number }
      | undefined;
    if (!wh || !wh.active) {
      throw new InputError("Effective pickup warehouse is inactive or missing.", 409);
    }
    const whDetails = JSON.parse(wh.details) as { name?: string; phone?: string };
    const contactName = text(
      v.contact_name ?? whDetails.name ?? "",
      "Pickup contact name",
      80,
    );
    const contactPhone = text(
      v.contact_phone ?? storedPhone(whDetails.phone ?? ""),
      "Pickup contact phone",
      16,
    );
    if (!/^[0-9]{10}$/.test(contactPhone))
      throw new InputError("Pickup contact phone must contain exactly 10 digits.");

    const id = randomUUID();
    const pickupRef = genCode("PKU");
    const now = Date.now();
    const initialStatus: PickupStatus = submitNow ? "requested" : "draft";

    try {
      db.prepare(
        `INSERT INTO pickup_requests(
           id,pickup_ref,request_key,customer_id,warehouse_id,manifest_id,carrier,
           pickup_date,window_start,window_end,contact_name,contact_phone,
           parcel_count,total_weight_kg,notes,status,shipment_ids_json,npr_case_ids_json,
           revision,created_by,created_at,updated_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'[]',1,?,?,?)`,
      ).run(
        id,
        pickupRef,
        requestKey,
        customerId,
        warehouseId,
        manifestId,
        carrier,
        pickupDate,
        windowStart,
        windowEnd,
        contactName,
        contactPhone,
        Math.max(1, parcelCount),
        Number(totalWeightKg.toFixed(3)),
        notes,
        initialStatus,
        JSON.stringify(shipmentIds),
        user.id,
        now,
        now,
      );
    } catch (err) {
      if (String(err).includes("UNIQUE")) {
        throw new InputError(
          "An active pickup request already exists for this manifest or request key.",
          409,
        );
      }
      throw err;
    }

    db.prepare(
      "INSERT INTO pickup_request_history(pickup_request_id,user_id,action,status,note,created_at) VALUES (?,?,?,?,?,?)",
    ).run(
      id,
      user.id,
      submitNow ? "requested" : "draft_created",
      initialStatus,
      `${pickupDate} ${windowStart}–${windowEnd} IST (${shipmentIds.length} shipment(s), ${parcelCount} parcel(s))`,
      now,
    );

    // Note: submitting a pickup request NEVER marks shipments collected!
    return {
      id,
      replayed: false,
      pickup: getPickupRequest(db, user, id),
      message: submitNow
        ? `Local pickup request ${pickupRef} submitted (awaiting simulated acknowledgement; parcels not yet collected).`
        : `Pickup draft ${pickupRef} saved.`,
    };
  });
}

const ALLOWED_PICKUP_TRANSITIONS: Record<PickupStatus, PickupStatus[]> = {
  draft: ["requested", "cancelled"],
  requested: ["simulated_accepted", "simulated_rejected", "rescheduled", "cancelled"],
  simulated_accepted: ["rescheduled", "cancelled", "missed", "collected"],
  simulated_rejected: ["rescheduled", "cancelled"],
  rescheduled: ["requested", "simulated_accepted", "simulated_rejected", "cancelled", "missed", "collected"],
  cancelled: [],
  missed: ["rescheduled", "cancelled"],
  collected: [],
};

export function transitionPickupRequest(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  const id = text(v.id, "Pickup request ID");
  const nextStatus = text(v.status, "Target pickup status", 30) as PickupStatus;
  const note = multilineText(v.note ?? "", "Note / reason", 250, false);
  const expectedRevision = Number(v.revision);

  if (!(nextStatus in ALLOWED_PICKUP_TRANSITIONS)) {
    throw new InputError("Unsupported pickup status.");
  }

  return transaction(db, () => {
    const p = getPickupRequest(db, user, id);
    if (Number.isFinite(expectedRevision) && expectedRevision !== p.revision) {
      throw new InputError("Pickup request changed. Reload before updating.", 409);
    }
    if (!ALLOWED_PICKUP_TRANSITIONS[p.status].includes(nextStatus)) {
      throw new InputError(
        `Cannot transition pickup ${p.pickup_ref} from ${p.status} to ${nextStatus}.`,
        409,
      );
    }
    if (
      ["simulated_rejected", "cancelled", "missed"].includes(nextStatus) &&
      !note
    ) {
      throw new InputError(`Enter a reason before marking pickup as ${nextStatus}.`);
    }

    let pickupDate = p.pickup_date;
    let windowStart = p.window_start;
    let windowEnd = p.window_end;
    if (nextStatus === "rescheduled") {
      pickupDate = date(v.pickup_date ?? p.pickup_date, "New pickup date");
      const today = businessDate();
      if (pickupDate < today) {
        throw new InputError(`Rescheduled pickup date cannot be before ${today}.`);
      }
      windowStart = text(v.window_start ?? p.window_start, "Window start", 5);
      windowEnd = text(v.window_end ?? p.window_end, "Window end", 5);
      if (!TIME_RE.test(windowStart) || !TIME_RE.test(windowEnd) || windowStart >= windowEnd) {
        throw new InputError("Rescheduled pickup window must use valid HH:MM times with start before end.");
      }
    }

    const now = Date.now();
    const nprCaseIds = [...p.npr_case_ids];

    // Revalidate manifest state and active-pickup exclusivity when activating/rescheduling.
    if (nextStatus === "requested" || nextStatus === "rescheduled") {
      if (p.manifest_id) {
        const m = getManifest(db, user, p.manifest_id);
        if (m.status !== "finalized") {
          throw new InputError(
            `Manifest ${m.manifest_no} is ${m.status}. Only pickups for finalized manifests can be ${nextStatus}.`,
            409,
          );
        }
        const manifestConflict = db
          .prepare(
            `SELECT pickup_ref FROM pickup_requests
             WHERE manifest_id=? AND id<>? AND status IN ('draft','requested','simulated_accepted','rescheduled')
             LIMIT 1`,
          )
          .get(m.id, p.id) as { pickup_ref: string } | undefined;
        if (manifestConflict) {
          throw new InputError(
            `Another active pickup request (${manifestConflict.pickup_ref}) already exists for manifest ${m.manifest_no}.`,
            409,
          );
        }
      }
      const otherActive = db
        .prepare(
          `SELECT pickup_ref, shipment_ids_json FROM pickup_requests
           WHERE customer_id=? AND id<>? AND status IN ('draft','requested','simulated_accepted','rescheduled')`,
        )
        .all(p.customer_id, p.id) as { pickup_ref: string; shipment_ids_json: string }[];
      for (const ap of otherActive) {
        const covered = new Set(JSON.parse(ap.shipment_ids_json) as string[]);
        const overlap = p.shipment_ids.find((sid) => covered.has(sid));
        if (overlap) {
          throw new InputError(
            `Shipment is already covered by another active pickup request (${ap.pickup_ref}).`,
            409,
          );
        }
      }
    }

    if (["requested", "rescheduled"].includes(nextStatus)) {
      for (const sid of p.shipment_ids) requireAwaitingPickup(getShipment(db, user, sid));
    }

    const recordPickupMilestone = (
      s: Shipment,
      eventKey: string,
      nextPrimary: TrackingStatus,
      nextSubstatus: TrackingSubstatus,
      sourceStatus: string,
      reason: string,
      eventNote: string,
    ) => {
      const existingEv = db
        .prepare("SELECT 1 FROM tracking_events WHERE shipment_id=? AND event_key=?")
        .get(s.id, eventKey);
      if (existingEv) return;
      const lastNonExRow = db
        .prepare(
          `SELECT substatus, status FROM tracking_events
           WHERE shipment_id=? AND applied=1 AND status<>'exception'
           ORDER BY occurred_at DESC, id DESC LIMIT 1`,
        )
        .get(s.id) as { substatus?: string; status?: string } | undefined;
      const milestoneSub =
        s.status === "exception"
          ? String(lastNonExRow?.substatus || lastNonExRow?.status || "info_received")
          : String(s.substatus || s.status);
      const eventTime = Math.max(now, s.last_event_at + 1000);
      const disposition = evaluateTrackingTransition({
        currentStatus: s.status,
        currentSubstatus: String(s.substatus || s.status),
        lastAppliedMilestoneSubstatus: milestoneSub,
        lastEventAt: s.last_event_at,
        occurredAt: eventTime,
        nextPrimary,
        nextSubstatus,
      });
      const applied = disposition === "applied";
      db.prepare(
        `INSERT INTO tracking_events(
           shipment_id,event_key,status,substatus,source_status,location,reason,note,source_type,
           occurred_at,received_at,applied,disposition,raw
         ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        s.id,
        eventKey,
        nextPrimary,
        nextSubstatus,
        sourceStatus,
        s.snapshot.pickup.city || "",
        reason,
        eventNote,
        "pickup_lifecycle",
        eventTime,
        now,
        applied ? 1 : 0,
        disposition,
        JSON.stringify({
          source: "pickup_lifecycle",
          pickup_ref: p.pickup_ref,
          status: nextPrimary,
          substatus: nextSubstatus,
          note: eventNote,
        }),
      );
      if (applied) {
        db.prepare(
          "UPDATE shipments SET status=?,substatus=?,last_event_at=?,last_scan_at=MAX(last_scan_at,?),revision=revision+1 WHERE id=?",
        ).run(nextPrimary, nextSubstatus, eventTime, eventTime, s.id);
      } else if (disposition === "no_progress" && nextPrimary === s.status) {
        db.prepare(
          "UPDATE shipments SET last_scan_at=MAX(last_scan_at,?) WHERE id=?",
        ).run(eventTime, s.id);
      }
    };

    // Missed pickup -> link to existing NPR workflow without creating duplicate NPR cases!
    if (nextStatus === "missed") {
      const waiting = p.shipment_ids.map((sid) => getShipment(db, user, sid)).filter(awaitingPickup);
      if (!waiting.length) throw new InputError("No shipments remain before pickup.", 409);
      for (const s of waiting) {
        const existingOpen = db
          .prepare(
            "SELECT id FROM exception_cases WHERE shipment_id=? AND kind='npr' AND status<>'resolved' LIMIT 1",
          )
          .get(s.id) as { id: string } | undefined;
        if (existingOpen) {
          if (!nprCaseIds.includes(existingOpen.id)) nprCaseIds.push(existingOpen.id);
        } else {
          const caseId = randomUUID();
          db.prepare(
            "INSERT INTO exception_cases(id,shipment_id,kind,reason,created_at) VALUES (?,?,'npr',?,?)",
          ).run(caseId, s.id, `Missed pickup (${p.pickup_ref}): ${note}`, now);
          db.prepare(
            "INSERT INTO exception_history(case_id,user_id,action,note,created_at) VALUES (?,?,'opened',?,?)",
          ).run(caseId, user.id, `Triggered by missed pickup ${p.pickup_ref}: ${note}`, now);
          nprCaseIds.push(caseId);
        }
        // Record pickup_exception tracking milestone only if shipment has not already been picked up.
        if (s.status === "info_received") {
          recordPickupMilestone(
            s,
            `pickup_missed_${p.pickup_ref}_${p.revision}`,
            "exception",
            "pickup_exception",
            "PICKUP_MISSED",
            note,
            `Missed pickup ${p.pickup_ref}: ${note}`,
          );
        }
      }
    }

    // Simulated acknowledgement records pickup_registered substatus without regressing later milestones or marking collected.
    if (nextStatus === "simulated_accepted") {
      for (const sid of p.shipment_ids) {
        const s = getShipment(db, user, sid);
        if (["delivered", "rto", "cancelled"].includes(s.status)) continue;
        recordPickupMilestone(
          s,
          `pickup_ack_${p.pickup_ref}_${p.revision}`,
          "info_received",
          "pickup_registered",
          "SIMULATED_PICKUP_ACK",
          "",
          `Simulated pickup acknowledged (${p.pickup_ref}: ${pickupDate} ${windowStart}–${windowEnd})`,
        );
      }
    }

    // Explicit collection records picked_up tracking scan advancing shipment to in_transit without regressing advanced milestones.
    if (nextStatus === "collected") {
      for (const sid of p.shipment_ids) {
        const s = getShipment(db, user, sid);
        if (["delivered", "rto", "cancelled"].includes(s.status)) continue;
        recordPickupMilestone(
          s,
          `pickup_collected_${p.pickup_ref}_${p.revision}`,
          "in_transit",
          "picked_up",
          "MANUAL_PICKUP_COLLECTED",
          "",
          note || `Collected under simulated pickup ${p.pickup_ref}`,
        );
      }
    }

    db.prepare(
      `UPDATE pickup_requests
       SET status=?,pickup_date=?,window_start=?,window_end=?,npr_case_ids_json=?,revision=revision+1,updated_at=?
       WHERE id=?`,
    ).run(
      nextStatus,
      pickupDate,
      windowStart,
      windowEnd,
      JSON.stringify(nprCaseIds),
      now,
      p.id,
    );

    db.prepare(
      "INSERT INTO pickup_request_history(pickup_request_id,user_id,action,status,note,created_at) VALUES (?,?,?,?,?,?)",
    ).run(
      p.id,
      user.id,
      nextStatus,
      nextStatus,
      nextStatus === "rescheduled"
        ? `Rescheduled to ${pickupDate} ${windowStart}–${windowEnd} IST${note ? ` (${note})` : ""}`
        : note || `Transitioned to ${nextStatus}`,
      now,
    );

    return {
      id: p.id,
      pickup: getPickupRequest(db, user, p.id),
      npr_case_ids: nprCaseIds,
      message:
        nextStatus === "missed"
          ? `Pickup ${p.pickup_ref} marked missed. Linked ${nprCaseIds.length} NPR case(s) without duplicates.`
          : nextStatus === "collected"
            ? `Pickup ${p.pickup_ref} marked collected and shipments advanced to Picked Up.`
            : `Pickup ${p.pickup_ref} updated to ${nextStatus.replaceAll("_", " ")}.`,
    };
  });
}

// Unused import guard for type-only references
export type _ReplayRef = typeof replayTracking;
