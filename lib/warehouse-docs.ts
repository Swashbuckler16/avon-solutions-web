import { randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { User } from "./auth-core.ts";
import {
  InputError,
  date,
  getOrder,
  money,
  moneyTotal,
  multilineText,
  record,
  saveOrder,
  text,
  transaction,
  writable,
  type Address,
  type OrderData,
  type OrderInvoice,
} from "./orders.ts";
import { getShipment, type Shipment } from "./shipping.ts";
import { businessDate, csv, packageWeights } from "./order-format.ts";
import { getTrip } from "./trips.ts";

export type EwaybillAmendment = {
  id: string;
  shipment_id: string;
  invoice_number: string;
  version: number;
  previous_ewaybill_no: string;
  previous_ewaybill_date: string;
  ewaybill_no: string;
  ewaybill_date: string;
  expiry_date: string;
  reason: string;
  status: "local_recorded" | "superseded";
  amended_by: string;
  amended_by_name?: string;
  created_at: number;
};

export type EffectiveInvoice = OrderInvoice & {
  amended: boolean;
  amendment_version: number;
  amendment_status: "original_snapshot" | "local_recorded";
  amendment_reason?: string;
  amendment_expiry_date?: string;
  amended_at?: number;
};

export type ShipmentDocumentRecord = {
  id: string;
  customer_id: string;
  doc_type:
    | "label"
    | "batch_label"
    | "invoice_summary"
    | "batch_invoice"
    | "declaration"
    | "pick_list"
    | "manifest";
  shipment_id: string | null;
  ref_code: string;
  version: number;
  action: "generated" | "download_initiated" | "reprint_requested";
  payload: Record<string, unknown>;
  created_by: string;
  created_by_name?: string;
  created_at: number;
};

export type PickListConsolidatedRow = {
  sku: string;
  product_name: string;
  hsn: string;
  total_qty: number;
  order_references: string[];
  shipment_awbs: string[];
  package_refs: string[];
};

export type PickListOrderRow = {
  order_id: string;
  order_reference: string;
  shipment_id: string | null;
  awb: string;
  parcel_reference: string;
  warehouse_id: string;
  warehouse_name: string;
  customer_name: string;
  notes: string;
  items: {
    sku: string;
    name: string;
    hsn: string;
    quantity: number;
    weight: string;
  }[];
};

export type PickListExceptionRow = {
  order_reference: string;
  shipment_awb: string;
  item_name: string;
  sku: string;
  issue: string;
};

export type PickListResult = {
  document_id: string;
  ref_code: string;
  generated_at: number;
  customer_id: string;
  customer_name: string;
  warehouse_id: string;
  warehouse_name: string;
  warehouse_code: string;
  order_count: number;
  shipment_count: number;
  total_units: number;
  consolidated: PickListConsolidatedRow[];
  order_wise: PickListOrderRow[];
  exceptions: PickListExceptionRow[];
  csv_content: string;
  disclaimer: string;
};

function shortDocCode(prefix: string) {
  const stamp = businessDate().replaceAll("-", "");
  return `${prefix}-${stamp}-${randomBytes(3).toString("hex").toUpperCase()}`;
}

/**
 * Always resolves the effective booked pickup warehouse for a shipment.
 * Never falls back to a stale order-level warehouse when the immutable
 * booking snapshot recorded a rule-allocated warehouse.
 */
export function effectiveShipmentWarehouseId(
  db: DatabaseSync,
  shipment: Shipment,
): string {
  const snapWh = shipment.snapshot?.order?.warehouse_id;
  if (typeof snapWh === "string" && snapWh.trim()) return snapWh.trim();
  const row = db
    .prepare(
      `SELECT COALESCE(NULLIF(s.effective_warehouse_id,''), o.warehouse_id) AS wh
       FROM shipments s JOIN orders o ON o.id=s.order_id WHERE s.id=?`,
    )
    .get(shipment.id) as { wh?: string } | undefined;
  return row?.wh ? String(row.wh) : "";
}

function shipmentCustomerId(db: DatabaseSync, shipment: Shipment): string {
  const snapCust = shipment.snapshot?.order?.customer_id;
  if (typeof snapCust === "string" && snapCust.trim()) return snapCust.trim();
  const row = db
    .prepare("SELECT customer_id FROM orders WHERE id=?")
    .get(shipment.order_id) as { customer_id?: string | null } | undefined;
  if (!row?.customer_id)
    throw new InputError("Shipment is not linked to an active customer.", 409);
  return String(row.customer_id);
}

// ---------- AUDIT ID 29: CLONE SHIPMENT ----------

export function buildClonedShipmentDraft(
  db: DatabaseSync,
  user: User,
  shipmentId: string,
) {
  const s = getShipment(db, user, shipmentId);
  if (s.mode !== "simulator")
    throw new InputError("Historical fixtures cannot be cloned into operational drafts.", 400);

  const snap = s.snapshot;
  const origOrder = snap.order;
  const customerId = shipmentCustomerId(db, s);
  const effectiveWhId = effectiveShipmentWarehouseId(db, s);

  const cust = db
    .prepare("SELECT id, name, active FROM customers WHERE id=?")
    .get(customerId) as { id: string; name: string; active: number } | undefined;
  const warnings: string[] = [];
  if (!cust || !cust.active)
    warnings.push("Original customer is inactive; select an active customer before saving.");

  const wh = db
    .prepare("SELECT id, name, active FROM warehouses WHERE id=? AND customer_id=?")
    .get(effectiveWhId, customerId) as
    | { id: string; name: string; active: number }
    | undefined;
  let warehouseId = effectiveWhId;
  if (!wh || !wh.active) {
    warnings.push(
      "Original booked pickup warehouse is inactive; choose an active pickup location before saving.",
    );
    warehouseId = "";
  }

  let rtoAddressId = origOrder.rto_address_id || "";
  if (rtoAddressId) {
    const rtoRow = db
      .prepare("SELECT id, active FROM address_book WHERE id=? AND customer_id=?")
      .get(rtoAddressId, customerId) as { id: string; active: number } | undefined;
    if (!rtoRow || !rtoRow.active) {
      warnings.push("Original saved RTO address is inactive; review RTO address before saving.");
      rtoAddressId = "";
    }
  }

  let deliveryAddressId = origOrder.delivery_address_id || "";
  if (deliveryAddressId) {
    const delRow = db
      .prepare("SELECT id, active FROM address_book WHERE id=? AND customer_id=?")
      .get(deliveryAddressId, customerId) as { id: string; active: number } | undefined;
    if (!delRow || !delRow.active) {
      deliveryAddressId = "";
    }
  }

  const packages = (origOrder.packages || []).map((p) => {
    const copy = { ...p };
    if (copy.package_id) {
      const pkg = db
        .prepare("SELECT id, active FROM package_catalog WHERE id=? AND customer_id=?")
        .get(copy.package_id, customerId) as { id: string; active: number } | undefined;
      if (!pkg || !pkg.active) {
        delete copy.package_id;
        warnings.push("Original package profile is inactive; dimensions kept as custom values.");
      }
    }
    return copy;
  });

  // Explicitly strip AWB, e-waybill, booking receipt, request key, scans, manifest & POD.
  const today = businessDate();
  const baseInvoices: OrderInvoice[] =
    origOrder.invoices && origOrder.invoices.length > 0
      ? origOrder.invoices.map((inv) => ({
          invoice_number: inv.invoice_number,
          invoice_date: today,
          amount: inv.amount,
          amount_paise: inv.amount_paise,
          currency: inv.currency || "INR",
          ...(inv.reference_note ? { reference_note: inv.reference_note } : {}),
        }))
      : [
          {
            invoice_number: origOrder.invoice_number || "",
            invoice_date: today,
            amount: (snap.total_paise / 100).toFixed(2),
            amount_paise: snap.total_paise,
            currency: "INR",
          },
        ];

  const draft: Partial<OrderData> & {
    source_shipment_id: string;
    source_awb: string | null;
  } = {
    source_shipment_id: s.id,
    source_awb: s.awb,
    customer_id: customerId,
    warehouse_id: warehouseId,
    reference: "",
    parcel_reference: "",
    payment_mode: origOrder.payment_mode,
    ...(origOrder.cod_amount ? { cod_amount: origOrder.cod_amount } : {}),
    shipment_type: origOrder.shipment_type || "parcel",
    store_name: origOrder.store_name || "",
    carrier: origOrder.carrier || "No preference",
    recipient: { ...snap.recipient },
    ...(origOrder.seller_override ? { seller_override: { ...origOrder.seller_override } } : {}),
    ...(deliveryAddressId ? { delivery_address_id: deliveryAddressId } : {}),
    ...(rtoAddressId ? { rto_address_id: rtoAddressId } : {}),
    ...(snap.rto && origOrder.rto_address ? { rto_address: { ...snap.rto } } : {}),
    ...(origOrder.shipping ? { shipping: { ...origOrder.shipping } } : {}),
    items: (origOrder.items || []).map((i) => ({ ...i })),
    packages,
    invoices: baseInvoices,
    invoice_number: baseInvoices[0]?.invoice_number || "",
    invoice_date: today,
    notes: origOrder.notes || "",
    // Explicitly cleared:
    external_awb: "",
    ewaybill_no: "",
    ewaybill_date: "",
  };

  return {
    source_shipment_id: s.id,
    source_order_id: s.order_id,
    source_reference: snap.reference,
    draft,
    warnings,
    stripped_fields: [
      "Original AWB",
      "Booking receipt & request key",
      "Tracking scans",
      "Manifest membership",
      "Pickup acknowledgement",
      "E-waybill identifiers",
      "Delivery proof",
    ],
  };
}

export function cloneShipmentToDraftOrder(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  const shipmentId = text(v.shipment_id, "Shipment ID");
  const prepared = buildClonedShipmentDraft(db, user, shipmentId);

  const overrideWh = text(v.warehouse_id ?? "", "Pickup warehouse", 80, false);
  const overrideRef = text(v.reference ?? "", "New order reference", 60, false);
  const overrideInv = text(v.invoice_number ?? "", "Invoice number", 60, false);
  const autoRef = v.auto_reference === true || !overrideRef;

  const finalWh = overrideWh || prepared.draft.warehouse_id || "";
  if (!finalWh) {
    throw new InputError(
      "Original pickup warehouse is inactive. Choose an active pickup warehouse for the cloned draft.",
    );
  }

  const invoices = (prepared.draft.invoices || []).map((inv, idx) => ({
    ...inv,
    invoice_number:
      idx === 0 && overrideInv
        ? overrideInv
        : inv.invoice_number || `INV-CLN-${randomBytes(2).toString("hex").toUpperCase()}`,
    ewaybill_no: "",
    ewaybill_date: "",
  }));

  const newOrderId = saveOrder(db, user, {
    ...prepared.draft,
    warehouse_id: finalWh,
    reference: overrideRef,
    auto_reference: autoRef,
    parcel_reference: "",
    external_awb: "",
    ewaybill_no: "",
    ewaybill_date: "",
    invoices,
    invoice_number: invoices[0].invoice_number,
    invoice_date: invoices[0].invoice_date,
    order_source: "manual",
  });

  const created = getOrder(db, user, newOrderId);
  db.prepare(
    "INSERT INTO shipment_audit(shipment_id,user_id,action,note,created_at) VALUES (?,?,?,?,?)",
  ).run(
    shipmentId,
    user.id,
    "cloned_to_draft",
    `Cloned to unbooked draft order ${created.reference} (${created.id})`,
    Date.now(),
  );

  return {
    order_id: created.id,
    reference: created.reference,
    parcel_reference: created.parcel_reference,
    source_shipment_id: shipmentId,
    warnings: prepared.warnings,
    stripped_fields: prepared.stripped_fields,
    message: `Cloned shipment into unbooked draft order ${created.reference}. Review and quote before booking.`,
  };
}

// ---------- AUDIT ID 30: POST-BOOKING E-WAYBILL AMENDMENTS ----------

export function listEwaybillAmendments(
  db: DatabaseSync,
  user: User,
  shipmentId: string,
): EwaybillAmendment[] {
  getShipment(db, user, shipmentId);
  return db
    .prepare(
      `SELECT e.*, u.name AS amended_by_name
       FROM ewaybill_amendments e
       LEFT JOIN users u ON u.id = e.amended_by
       WHERE e.shipment_id = ?
       ORDER BY e.invoice_number ASC, e.version DESC`,
    )
    .all(shipmentId)
    .map((r) => ({
      id: String(r.id),
      shipment_id: String(r.shipment_id),
      invoice_number: String(r.invoice_number),
      version: Number(r.version),
      previous_ewaybill_no: String(r.previous_ewaybill_no || ""),
      previous_ewaybill_date: String(r.previous_ewaybill_date || ""),
      ewaybill_no: String(r.ewaybill_no),
      ewaybill_date: String(r.ewaybill_date),
      expiry_date: String(r.expiry_date || ""),
      reason: String(r.reason),
      status: String(r.status) as "local_recorded" | "superseded",
      amended_by: String(r.amended_by),
      amended_by_name: r.amended_by_name ? String(r.amended_by_name) : undefined,
      created_at: Number(r.created_at),
    }));
}

export function effectiveShipmentInvoices(
  db: DatabaseSync,
  user: User,
  shipmentId: string,
): EffectiveInvoice[] {
  const s = getShipment(db, user, shipmentId);
  const snapOrder = s.snapshot.order;
  const baseInvoices: OrderInvoice[] =
    snapOrder?.invoices && snapOrder.invoices.length > 0
      ? snapOrder.invoices
      : snapOrder
        ? [
            {
              invoice_number: snapOrder.invoice_number || "—",
              invoice_date: snapOrder.invoice_date || s.created_date,
              amount: (s.snapshot.total_paise / 100).toFixed(2),
              amount_paise: s.snapshot.total_paise,
              currency: "INR",
              ...(snapOrder.ewaybill_no ? { ewaybill_no: snapOrder.ewaybill_no } : {}),
              ...(snapOrder.ewaybill_date ? { ewaybill_date: snapOrder.ewaybill_date } : {}),
            },
          ]
        : [];

  const amendments = listEwaybillAmendments(db, user, shipmentId);
  const latestByInvoice = new Map<string, EwaybillAmendment>();
  for (const a of amendments) {
    const key = a.invoice_number.toLowerCase();
    if (a.status === "local_recorded" && !latestByInvoice.has(key)) {
      latestByInvoice.set(key, a);
    }
  }

  return baseInvoices.map((inv) => {
    const latest = latestByInvoice.get(inv.invoice_number.toLowerCase());
    if (!latest) {
      return {
        ...inv,
        amended: false,
        amendment_version: 0,
        amendment_status: "original_snapshot",
      };
    }
    return {
      ...inv,
      ewaybill_no: latest.ewaybill_no,
      ewaybill_date: latest.ewaybill_date,
      amended: true,
      amendment_version: latest.version,
      amendment_status: "local_recorded",
      amendment_reason: latest.reason,
      amendment_expiry_date: latest.expiry_date || undefined,
      amended_at: latest.created_at,
    };
  });
}

export function amendEwaybill(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  const shipmentId = text(v.shipment_id, "Shipment ID");
  const invoiceNumber = text(v.invoice_number, "Invoice number", 60);
  const ewaybillNo = text(v.ewaybill_no, "Revised e-waybill number", 40);
  if (!/^[A-Za-z0-9_-]{4,40}$/.test(ewaybillNo)) {
    throw new InputError(
      "E-waybill number must be 4–40 letters, digits, _ or -.",
    );
  }
  const ewaybillDate = date(v.ewaybill_date, "E-waybill date");
  const expiryDate = v.expiry_date
    ? date(v.expiry_date, "E-waybill expiry date")
    : "";
  if (expiryDate && expiryDate < ewaybillDate) {
    throw new InputError("E-waybill expiry date cannot precede the e-waybill date.");
  }
  const reason = multilineText(v.reason, "Amendment reason", 250);
  const expectedRevision = Number(v.shipment_revision);

  return transaction(db, () => {
    const s = getShipment(db, user, shipmentId);
    if (s.mode !== "simulator")
      throw new InputError("E-waybill amendments apply only to operational shipments.", 400);
    if (["cancelled", "delivered", "rto"].includes(s.status)) {
      throw new InputError(
        `Cannot amend e-waybill on a ${s.status} shipment.`,
        409,
      );
    }
    if (Number.isFinite(expectedRevision) && expectedRevision !== s.revision) {
      throw new InputError(
        "Shipment changed concurrently. Reload before recording an e-waybill amendment.",
        409,
      );
    }

    const effective = effectiveShipmentInvoices(db, user, shipmentId);
    const target = effective.find(
      (inv) => inv.invoice_number.toLowerCase() === invoiceNumber.toLowerCase(),
    );
    if (!target) {
      throw new InputError(
        `Invoice "${invoiceNumber}" was not found on this shipment snapshot.`,
        404,
      );
    }
    if (
      (target.ewaybill_no || "").toLowerCase() === ewaybillNo.toLowerCase() &&
      (target.ewaybill_date || "") === ewaybillDate &&
      (target.amendment_expiry_date || "") === expiryDate
    ) {
      throw new InputError(
        "Revised e-waybill details match the current effective version.",
        400,
      );
    }

    const prevVersionRow = db
      .prepare(
        `SELECT MAX(version) AS v FROM ewaybill_amendments
         WHERE shipment_id=? AND lower(invoice_number)=lower(?)`,
      )
      .get(shipmentId, target.invoice_number) as { v: number | null } | undefined;
    const nextVersion = Number(prevVersionRow?.v || 0) + 1;
    const now = Date.now();
    const id = randomUUID();

    // Mark any prior local_recorded amendment for this invoice superseded.
    db.prepare(
      `UPDATE ewaybill_amendments SET status='superseded'
       WHERE shipment_id=? AND lower(invoice_number)=lower(?) AND status='local_recorded'`,
    ).run(shipmentId, target.invoice_number);

    db.prepare(
      `INSERT INTO ewaybill_amendments(
         id,shipment_id,invoice_number,version,previous_ewaybill_no,previous_ewaybill_date,
         ewaybill_no,ewaybill_date,expiry_date,reason,status,amended_by,created_at
       ) VALUES (?,?,?,?,?,?,?,?,?,?,'local_recorded',?,?)`,
    ).run(
      id,
      shipmentId,
      target.invoice_number,
      nextVersion,
      target.ewaybill_no || "",
      target.ewaybill_date || "",
      ewaybillNo,
      ewaybillDate,
      expiryDate,
      reason,
      user.id,
      now,
    );

    // Bump shipment revision (never modifying the immutable snapshot column!).
    db.prepare(
      "UPDATE shipments SET revision=revision+1 WHERE id=?",
    ).run(shipmentId);

    db.prepare(
      "INSERT INTO shipment_audit(shipment_id,user_id,action,note,created_at) VALUES (?,?,?,?,?)",
    ).run(
      shipmentId,
      user.id,
      "ewaybill_amended",
      `Local amendment v${nextVersion} for ${target.invoice_number}: ${ewaybillNo} (${reason})`,
      now,
    );

    return {
      id,
      version: nextVersion,
      status: "local_recorded" as const,
      shipment_revision: s.revision + 1,
      effective_invoices: effectiveShipmentInvoices(db, user, shipmentId),
      amendments: listEwaybillAmendments(db, user, shipmentId),
      message: `Local e-waybill amendment v${nextVersion} recorded for invoice ${target.invoice_number}. Original booking snapshot preserved (not carrier or GST submitted).`,
    };
  });
}

// ---------- AUDIT IDs 32, 33, 34A: DOCUMENT HISTORY, BATCH DOCS & DECLARATIONS ----------

export function listDocumentHistory(
  db: DatabaseSync,
  user: User,
  options?: { shipment_id?: string; doc_type?: string; limit?: number },
): ShipmentDocumentRecord[] {
  const where: string[] = [];
  const values: SQLInputValue[] = [];
  if (user.customer_id) {
    where.push("d.customer_id = ?");
    values.push(user.customer_id);
  }
  if (options?.shipment_id) {
    getShipment(db, user, options.shipment_id);
    where.push("d.shipment_id = ?");
    values.push(options.shipment_id);
  }
  if (options?.doc_type) {
    where.push("d.doc_type = ?");
    values.push(options.doc_type);
    if (options.doc_type === "declaration")
      where.push("json_extract(d.payload_json, '$.declaration_date') IS NOT NULL");
  }
  const limit = Math.min(100, Math.max(1, options?.limit ?? 50));
  const clause = where.length ? "WHERE " + where.join(" AND ") : "";
  return db
    .prepare(
      `SELECT d.*, u.name AS created_by_name
       FROM shipment_documents d
       LEFT JOIN users u ON u.id = d.created_by
       ${clause}
       ORDER BY d.created_at DESC, d.version DESC, d.id DESC
       LIMIT ?`,
    )
    .all(...values, limit)
    .map((r) => ({
      id: String(r.id),
      customer_id: String(r.customer_id),
      doc_type: String(r.doc_type) as ShipmentDocumentRecord["doc_type"],
      shipment_id: r.shipment_id ? String(r.shipment_id) : null,
      ref_code: String(r.ref_code),
      version: Number(r.version),
      action: String(r.action) as ShipmentDocumentRecord["action"],
      payload: JSON.parse(String(r.payload_json || "{}")),
      created_by: String(r.created_by),
      created_by_name: r.created_by_name ? String(r.created_by_name) : undefined,
      created_at: Number(r.created_at),
    }));
}

export function recordDocumentEvent(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  const docType = text(v.doc_type, "Document type", 30) as ShipmentDocumentRecord["doc_type"];
  if (
    ![
      "label",
      "batch_label",
      "invoice_summary",
      "batch_invoice",
      "declaration",
      "pick_list",
      "manifest",
    ].includes(docType)
  ) {
    throw new InputError("Unsupported document type.");
  }
  const actionRaw = text(v.action ?? "generated", "Document action", 30);
  if (!["generated", "download_initiated", "reprint_requested"].includes(actionRaw)) {
    throw new InputError("Document action must be generated, download_initiated or reprint_requested.");
  }
  const action = actionRaw as ShipmentDocumentRecord["action"];
  const labelSize = text(v.label_size ?? "a4", "Label size", 20, false) || "a4";

  return transaction(db, () => {
    const shipmentIds: string[] = [];
    if (typeof v.shipment_id === "string" && v.shipment_id.trim()) {
      shipmentIds.push(v.shipment_id.trim());
    } else if (Array.isArray(v.shipment_ids)) {
      for (const raw of v.shipment_ids) {
        shipmentIds.push(text(raw, "Shipment ID", 80));
      }
    }
    if (!shipmentIds.length || shipmentIds.length > 100) {
      throw new InputError("Specify 1–100 shipments for document generation.");
    }
    const uniqueIds = [...new Set(shipmentIds)];
    const shipments = uniqueIds.map((id) => getShipment(db, user, id));
    for (const s of shipments) {
      if (s.mode !== "simulator" || !s.awb) {
        throw new InputError(
          `Shipment ${s.awb || s.reference} is not eligible for simulated Cloudhandz documents (fixtures and external tracking-only records cannot generate simulated labels).`,
          400,
        );
      }
    }

    const customerIds = [...new Set(shipments.map((s) => shipmentCustomerId(db, s)))];
    if (customerIds.length > 1 && user.customer_id) {
      throw new InputError("Cross-customer document access is blocked.", 403);
    }

    const now = Date.now();
    const batchRef = shortDocCode(
      docType.includes("label") ? "LBL" : docType.includes("invoice") ? "INV" : "DOC",
    );
    const createdRecords: { id: string; shipment_id: string; version: number; action: string }[] = [];

    for (const s of shipments) {
      const custId = shipmentCustomerId(db, s);
      const targetType: ShipmentDocumentRecord["doc_type"] =
        docType === "batch_label"
          ? "label"
          : docType === "batch_invoice"
            ? "invoice_summary"
            : docType;
      const priorCount = Number(
        (
          db
            .prepare(
              "SELECT count(*) n FROM shipment_documents WHERE shipment_id=? AND doc_type=?",
            )
            .get(s.id, targetType) as { n: number }
        ).n || 0,
      );
      const effectiveAction: ShipmentDocumentRecord["action"] =
        action === "generated" && priorCount > 0 ? "reprint_requested" : action;
      const version = priorCount + 1;
      const docId = randomUUID();
      const invoices = effectiveShipmentInvoices(db, user, s.id);
      const payload = {
        awb: s.awb,
        reference: s.reference,
        carrier: s.carrier,
        service: s.service,
        label_size: labelSize,
        effective_warehouse_id: effectiveShipmentWarehouseId(db, s),
        batch_ref: uniqueIds.length > 1 ? batchRef : undefined,
        invoices: targetType === "invoice_summary" ? invoices : undefined,
        simulated: true,
        disclaimer:
          targetType === "label"
            ? "SIMULATED — NOT VALID FOR ACTUAL CARRIER DISPATCH"
            : "Local operational summary — not a legally issued tax invoice.",
      };
      db.prepare(
        `INSERT INTO shipment_documents(
           id,customer_id,doc_type,shipment_id,ref_code,version,action,payload_json,created_by,created_at
         ) VALUES (?,?,?,?,?,?,?,?,?,?)`,
      ).run(
        docId,
        custId,
        targetType,
        s.id,
        uniqueIds.length > 1 ? batchRef : `${targetType.toUpperCase().slice(0, 3)}-${s.awb}`,
        version,
        effectiveAction,
        JSON.stringify(payload),
        user.id,
        now,
      );
      db.prepare(
        "INSERT INTO shipment_audit(shipment_id,user_id,action,note,created_at) VALUES (?,?,?,?,?)",
      ).run(
        s.id,
        user.id,
        `doc_${targetType}_${effectiveAction}`,
        `v${version} (${labelSize})`,
        now,
      );
      createdRecords.push({
        id: docId,
        shipment_id: s.id,
        version,
        action: effectiveAction,
      });
    }

    return {
      ref_code: batchRef,
      records: createdRecords,
      message: `Recorded ${createdRecords.length} ${docType.replaceAll("_", " ")} event(s). Browser print/save does not confirm physical printer output.`,
    };
  });
}

export function createDeclaration(
  db: DatabaseSync,
  user: User,
  input: unknown,
) {
  writable(user);
  const v = record(input);
  const shipmentId = text(v.shipment_id, "Shipment ID");
  const purpose = text(v.purpose ?? "", "Shipment purpose", 40, false);
  const description = multilineText(v.description ?? "", "Product description", 300, false);
  const notes = multilineText(v.notes ?? "", "Declaration notes", 400, false);
  const declaredDate = v.declaration_date
    ? date(v.declaration_date, "Declaration date")
    : businessDate();

  return transaction(db, () => {
    const s = getShipment(db, user, shipmentId);
    if (s.mode !== "simulator" || !s.awb) {
      throw new InputError("Declarations require an operational Cloudhandz shipment.", 400);
    }
    const custId = shipmentCustomerId(db, s);
    const snap = s.snapshot;
    const invoices = effectiveShipmentInvoices(db, user, s.id);
    const totalQty = (snap.order.items || []).reduce((sum, it) => sum + it.quantity, 0);
    if (totalQty <= 0) {
      throw new InputError("Shipment has no product quantities for declaration.", 400);
    }
    const currency =
      invoices[0]?.currency || snap.order.shipping?.currency || "INR";
    const declaredValue =
      snap.order.shipping?.declared_value && Number(snap.order.shipping.declared_value) > 0
        ? snap.order.shipping.declared_value
        : (snap.total_paise / 100).toFixed(2);
    const resolvedDesc =
      description ||
      snap.order.shipping?.description ||
      snap.order.items.map((it) => `${it.name} (x${it.quantity})`).join(", ");
    if (!resolvedDesc.trim()) {
      throw new InputError("Enter a product description for the shipment declaration.");
    }
    const resolvedPurpose = purpose || snap.order.shipping?.purpose || "sale";

    const priorVersion = Number(
      (
        db
          .prepare(
            "SELECT MAX(version) AS v FROM shipment_documents WHERE shipment_id=? AND doc_type='declaration'",
          )
          .get(s.id) as { v: number | null }
      ).v || 0,
    );
    const version = priorVersion + 1;
    const refCode = shortDocCode("DEC");
    const docId = randomUUID();
    const now = Date.now();
    const weights = packageWeights(snap.order.packages || []);

    const payload = {
      ref_code: refCode,
      version,
      declaration_date: declaredDate,
      shipment_id: s.id,
      awb: s.awb,
      reference: snap.reference,
      parcel_reference: snap.parcel_reference,
      carrier: s.carrier,
      service: s.service,
      effective_warehouse_id: effectiveShipmentWarehouseId(db, s),
      sender: snap.pickup,
      receiver: snap.recipient,
      rto: snap.rto || snap.pickup,
      product_description: resolvedDesc,
      purpose: resolvedPurpose,
      total_quantity: totalQty,
      declared_value: declaredValue,
      currency,
      package_count: snap.order.packages.length,
      actual_kg: weights.actualKg,
      chargeable_kg: weights.chargeableKg,
      invoices: invoices.map((inv) => ({
        invoice_number: inv.invoice_number,
        invoice_date: inv.invoice_date,
        amount: inv.amount,
        currency: inv.currency,
        ewaybill_no: inv.ewaybill_no || "",
      })),
      notes,
      signed: false,
      disclaimer:
        "LOCAL DRAFT / SIMULATED DECLARATION — NOT LEGALLY, CUSTOMS, GOVERNMENT OR CARRIER APPROVED.",
    };

    db.prepare(
      `INSERT INTO shipment_documents(
         id,customer_id,doc_type,shipment_id,ref_code,version,action,payload_json,created_by,created_at
       ) VALUES (?,?,'declaration',?,?,?,'generated',?,?,?)`,
    ).run(
      docId,
      custId,
      s.id,
      refCode,
      version,
      JSON.stringify(payload),
      user.id,
      now,
    );

    db.prepare(
      "INSERT INTO shipment_audit(shipment_id,user_id,action,note,created_at) VALUES (?,?,?,?,?)",
    ).run(
      s.id,
      user.id,
      "declaration_prepared",
      `${refCode} v${version} (${resolvedPurpose})`,
      now,
    );

    return {
      id: docId,
      ref_code: refCode,
      version,
      payload,
      message: `Draft shipment declaration ${refCode} (v${version}) prepared. Unsigned local draft only.`,
    };
  });
}

export function batchDocumentsData(
  db: DatabaseSync,
  user: User,
  shipmentIds: string[],
) {
  const uniqueIds = [...new Set(shipmentIds.map((x) => x.trim()).filter(Boolean))].slice(0, 100);
  const eligible: {
    shipment: Shipment;
    effectiveWarehouseId: string;
    invoices: EffectiveInvoice[];
    latestDeclaration: ShipmentDocumentRecord | null;
  }[] = [];
  const skipped: { id: string; reason: string }[] = [];

  for (const id of uniqueIds) {
    try {
      const s = getShipment(db, user, id);
      if (s.mode !== "simulator" || !s.awb) {
        skipped.push({
          id,
          reason: "Not an operational simulator shipment (fixtures and external AWBs excluded).",
        });
        continue;
      }
      const invoices = effectiveShipmentInvoices(db, user, s.id);
      const decls = listDocumentHistory(db, user, {
        shipment_id: s.id,
        doc_type: "declaration",
        limit: 1,
      });
      eligible.push({
        shipment: s,
        effectiveWarehouseId: effectiveShipmentWarehouseId(db, s),
        invoices,
        latestDeclaration: decls[0] || null,
      });
    } catch (err) {
      skipped.push({
        id,
        reason: err instanceof InputError ? err.message : "Shipment unavailable.",
      });
    }
  }
  return { eligible, skipped };
}

// ---------- AUDIT ID 31: WAREHOUSE PICK LISTS ----------

export function generatePickList(
  db: DatabaseSync,
  user: User,
  input: unknown,
): PickListResult {
  writable(user);
  const v = record(input);

  const shipmentIdsInput = Array.isArray(v.shipment_ids)
    ? [...new Set(v.shipment_ids.map((x) => text(x, "Shipment ID", 80)))]
    : [];
  const orderIdsInput = Array.isArray(v.order_ids)
    ? [...new Set(v.order_ids.map((x) => text(x, "Order ID", 80)))]
    : [];
  const tripId = text(v.trip_id ?? "", "Trip ID", 80, false);
  const filterWarehouseId = text(v.warehouse_id ?? "", "Warehouse", 80, false);
  const filterCustomerId = text(v.customer_id ?? "", "Customer", 80, false);
  const fromDate = v.from ? date(v.from, "From date") : "";
  const toDate = v.to ? date(v.to, "To date") : "";
  if (fromDate && toDate && fromDate > toDate) {
    throw new InputError("Start date cannot follow end date.");
  }

  return transaction(db, () => {
    const entries: {
      order_id: string;
      order_reference: string;
      shipment_id: string | null;
      awb: string;
      parcel_reference: string;
      customer_id: string;
      customer_name: string;
      warehouse_id: string;
      notes: string;
      items: OrderData["items"];
    }[] = [];

    const seenOrderIds = new Set<string>();

    // 1. Collect from explicit shipment IDs (always uses EFFECTIVE BOOKED WAREHOUSE from snapshot!)
    for (const sid of shipmentIdsInput) {
      const s = getShipment(db, user, sid);
      if (s.mode !== "simulator")
        throw new InputError(`Shipment ${s.reference} is a historical fixture and cannot enter a pick list.`, 400);
      if (s.status === "cancelled")
        throw new InputError(`Cancelled shipment ${s.awb || s.reference} cannot enter a pick list.`, 400);
      const custId = shipmentCustomerId(db, s);
      const effWh = effectiveShipmentWarehouseId(db, s);
      if (filterWarehouseId && effWh !== filterWarehouseId)
        throw new InputError(`Shipment ${s.awb || s.reference} belongs to a different effective pickup warehouse.`, 400);
      if (filterCustomerId && custId !== filterCustomerId)
        throw new InputError(`Shipment ${s.awb || s.reference} belongs to a different customer.`, 400);
      if (seenOrderIds.has(s.order_id)) continue;
      seenOrderIds.add(s.order_id);
      entries.push({
        order_id: s.order_id,
        order_reference: s.snapshot.reference || s.reference,
        shipment_id: s.id,
        awb: s.awb || "",
        parcel_reference: s.snapshot.parcel_reference || "",
        customer_id: custId,
        customer_name: s.snapshot.customer || s.customer,
        warehouse_id: effWh,
        notes: s.snapshot.order?.notes || "",
        items: s.snapshot.order?.items || [],
      });
    }

    // 2. Collect from trip or order IDs (excludes cancelled orders; uses booked snapshot if already shipped!)
    const candidateOrderIds = [...orderIdsInput];
    if (tripId) {
      const trip = getTrip(db, user, tripId);
      const tripOrders = db
        .prepare("SELECT order_id FROM trip_orders WHERE trip_id=? ORDER BY added_at ASC")
        .all(trip.id)
        .map((r) => String(r.order_id));
      if (!tripOrders.length) {
        throw new InputError(
          `Selected trip ${trip.code} has no orders to include in a pick list.`,
          400,
        );
      }
      for (const oid of tripOrders) candidateOrderIds.push(oid);
    }

    // 3. If no explicit IDs/trip supplied, select by warehouse + customer + date filters
    if (!shipmentIdsInput.length && !candidateOrderIds.length) {
      if (!filterWarehouseId) {
        throw new InputError("Select orders, shipments, a trip, or a pickup warehouse to generate a pick list.");
      }
      const wConds = [
        "o.status IN ('new','shipped')",
        "NOT EXISTS (SELECT 1 FROM shipments sf WHERE sf.order_id=o.id AND sf.direction='forward' AND sf.status<>'cancelled' AND sf.mode='fixture')",
      ];
      const wVals: SQLInputValue[] = [];
      if (user.customer_id) {
        wConds.push("o.customer_id=?");
        wVals.push(user.customer_id);
      } else if (filterCustomerId) {
        wConds.push("o.customer_id=?");
        wVals.push(filterCustomerId);
      }
      if (fromDate) {
        wConds.push("o.created_date>=?");
        wVals.push(fromDate);
      }
      if (toDate) {
        wConds.push("o.created_date<=?");
        wVals.push(toDate);
      }
      // Match effective warehouse: booked shipment's effective_warehouse_id OR unbooked order's warehouse_id.
      wConds.push(
        `COALESCE(
          (SELECT COALESCE(NULLIF(s.effective_warehouse_id,''), o.warehouse_id)
           FROM shipments s WHERE s.order_id=o.id AND s.direction='forward' AND s.status<>'cancelled' LIMIT 1),
          o.warehouse_id
        ) = ?`,
      );
      wVals.push(filterWarehouseId);
      const matched = db
        .prepare(
          `SELECT o.id FROM orders o WHERE ${wConds.join(" AND ")} ORDER BY o.creation_seq DESC LIMIT 201`,
        )
        .all(...wVals)
        .map((r) => String(r.id));
      if (matched.length > 200) {
        throw new InputError(
          "More than 200 matching orders found for this warehouse filter. Narrow the date range or customer filter to avoid an incomplete pick list.",
          400,
        );
      }
      for (const oid of matched) candidateOrderIds.push(oid);
    }

    for (const oid of new Set(candidateOrderIds)) {
      if (seenOrderIds.has(oid)) continue;
      const o = getOrder(db, user, oid);
      if (o.status === "cancelled") continue; // exclude cancelled / replaced split-merge source orders!
      if (o.status === "unprocessed") continue; // held orders not eligible for warehouse pick!
      if (!o.customer_id) continue;
      const activeFixture = db
        .prepare(
          "SELECT 1 FROM shipments WHERE order_id=? AND direction='forward' AND status<>'cancelled' AND mode='fixture' LIMIT 1",
        )
        .get(o.id);
      if (activeFixture) continue; // exclude historical fixture shipments consistently
      const activeShp = db
        .prepare(
          "SELECT id FROM shipments WHERE order_id=? AND direction='forward' AND status<>'cancelled' AND mode='simulator' LIMIT 1",
        )
        .get(o.id) as { id: string } | undefined;
      if (activeShp) {
        const s = getShipment(db, user, activeShp.id);
        const effWh = effectiveShipmentWarehouseId(db, s);
        if (filterWarehouseId && effWh !== filterWarehouseId) continue;
        if (filterCustomerId && o.customer_id !== filterCustomerId) continue;
        seenOrderIds.add(o.id);
        entries.push({
          order_id: o.id,
          order_reference: s.snapshot.reference || o.reference,
          shipment_id: s.id,
          awb: s.awb || "",
          parcel_reference: s.snapshot.parcel_reference || o.parcel_reference || "",
          customer_id: o.customer_id,
          customer_name: o.customer,
          warehouse_id: effWh,
          notes: s.snapshot.order?.notes || "",
          items: s.snapshot.order?.items || [],
        });
      } else {
        if (filterWarehouseId && o.warehouse_id !== filterWarehouseId) continue;
        if (filterCustomerId && o.customer_id !== filterCustomerId) continue;
        seenOrderIds.add(o.id);
        entries.push({
          order_id: o.id,
          order_reference: o.reference,
          shipment_id: null,
          awb: "",
          parcel_reference: o.parcel_reference || "",
          customer_id: o.customer_id,
          customer_name: o.customer,
          warehouse_id: o.warehouse_id,
          notes: o.details?.notes || "",
          items: o.details?.items || [],
        });
      }
    }

    if (!entries.length) {
      throw new InputError(
        "No eligible ready or active booked records matched for this pick list (cancelled and held orders are excluded).",
        400,
      );
    }

    const distinctCustomers = [...new Set(entries.map((e) => e.customer_id))];
    if (distinctCustomers.length > 1) {
      throw new InputError(
        "Cannot mix unrelated customers in a single pick list. Select one customer or filter by customer.",
        400,
      );
    }
    const distinctWarehouses = [...new Set(entries.map((e) => e.warehouse_id))];
    if (distinctWarehouses.length > 1) {
      throw new InputError(
        "Selected records span multiple effective pickup warehouses. Filter by a single pickup warehouse.",
        400,
      );
    }

    const customerId = distinctCustomers[0];
    const warehouseId = distinctWarehouses[0];
    const whRow = db
      .prepare("SELECT id, name, code FROM warehouses WHERE id=?")
      .get(warehouseId) as { id: string; name: string; code: string } | undefined;
    const warehouseName = whRow ? whRow.name : warehouseId;
    const warehouseCode = whRow ? whRow.code : "";
    const customerName = entries[0].customer_name;

    const consolidatedMap = new Map<
      string,
      {
        sku: string;
        product_name: string;
        hsn: string;
        total_qty: number;
        orders: Set<string>;
        awbs: Set<string>;
        parcels: Set<string>;
      }
    >();
    const exceptions: PickListExceptionRow[] = [];
    const orderWise: PickListOrderRow[] = [];
    let totalUnits = 0;

    for (const e of entries) {
      if (!e.items.length) {
        exceptions.push({
          order_reference: e.order_reference,
          shipment_awb: e.awb,
          item_name: "(no line items)",
          sku: "",
          issue: "Order contains no product line items.",
        });
      }
      orderWise.push({
        order_id: e.order_id,
        order_reference: e.order_reference,
        shipment_id: e.shipment_id,
        awb: e.awb,
        parcel_reference: e.parcel_reference,
        warehouse_id: e.warehouse_id,
        warehouse_name: warehouseName,
        customer_name: e.customer_name,
        notes: e.notes,
        items: e.items.map((it) => ({
          sku: it.sku || "",
          name: it.name,
          hsn: it.hsn || "",
          quantity: it.quantity,
          weight: it.weight || "",
        })),
      });

      for (const it of e.items) {
        totalUnits += it.quantity;
        const cleanSku = (it.sku || "").trim();
        const cleanName = (it.name || "").trim();
        const cleanHsn = (it.hsn || "").trim();
        if (!cleanSku) {
          exceptions.push({
            order_reference: e.order_reference,
            shipment_awb: e.awb,
            item_name: cleanName,
            sku: "",
            issue: "Missing SKU — grouped separately by product name to prevent incorrect aggregation.",
          });
        }
        if (!cleanHsn) {
          exceptions.push({
            order_reference: e.order_reference,
            shipment_awb: e.awb,
            item_name: cleanName,
            sku: cleanSku,
            issue: "Missing HSN code.",
          });
        }
        // Key includes normalized SKU + normalized product name + HSN so distinct products never merge silently.
        const key = `${cleanSku.toLowerCase()}||${cleanName.toLowerCase()}||${cleanHsn}`;
        const bucket = consolidatedMap.get(key) || {
          sku: cleanSku || "(NO-SKU)",
          product_name: cleanName,
          hsn: cleanHsn,
          total_qty: 0,
          orders: new Set<string>(),
          awbs: new Set<string>(),
          parcels: new Set<string>(),
        };
        bucket.total_qty += it.quantity;
        bucket.orders.add(e.order_reference);
        if (e.awb) bucket.awbs.add(e.awb);
        if (e.parcel_reference) bucket.parcels.add(e.parcel_reference);
        consolidatedMap.set(key, bucket);
      }
    }

    const consolidated: PickListConsolidatedRow[] = [...consolidatedMap.values()]
      .sort((a, b) => a.sku.localeCompare(b.sku) || a.product_name.localeCompare(b.product_name))
      .map((b) => ({
        sku: b.sku,
        product_name: b.product_name,
        hsn: b.hsn,
        total_qty: b.total_qty,
        order_references: [...b.orders].sort(),
        shipment_awbs: [...b.awbs].sort(),
        package_refs: [...b.parcels].sort(),
      }));

    const csvContent = csv([
      ["SKU", "Product Name", "HSN", "Required Qty", "Order References", "AWBs", "Parcel Refs"],
      ...consolidated.map((c) => [
        c.sku,
        c.product_name,
        c.hsn,
        c.total_qty,
        c.order_references.join(" | "),
        c.shipment_awbs.join(" | "),
        c.package_refs.join(" | "),
      ]),
    ]);

    const refCode = shortDocCode("PKL");
    const docId = randomUUID();
    const now = Date.now();
    const disclaimer =
      "Warehouse pick list only — does NOT confirm live stock or inventory availability.";

    const result: PickListResult = {
      document_id: docId,
      ref_code: refCode,
      generated_at: now,
      customer_id: customerId,
      customer_name: customerName,
      warehouse_id: warehouseId,
      warehouse_name: warehouseName,
      warehouse_code: warehouseCode,
      order_count: entries.length,
      shipment_count: entries.filter((e) => e.shipment_id).length,
      total_units: totalUnits,
      consolidated,
      order_wise: orderWise,
      exceptions,
      csv_content: csvContent,
      disclaimer,
    };

    db.prepare(
      `INSERT INTO shipment_documents(
         id,customer_id,doc_type,shipment_id,ref_code,version,action,payload_json,created_by,created_at
       ) VALUES (?,?,'pick_list',NULL,?,1,'generated',?,?,?)`,
    ).run(
      docId,
      customerId,
      refCode,
      JSON.stringify({
        ref_code: refCode,
        warehouse_id: warehouseId,
        warehouse_name: warehouseName,
        order_count: result.order_count,
        shipment_count: result.shipment_count,
        total_units: result.total_units,
        sku_count: consolidated.length,
        exception_count: exceptions.length,
        order_ids: entries.map((e) => e.order_id),
        disclaimer,
      }),
      user.id,
      now,
    );

    return result;
  });
}

// Re-export helpers for invoice subtotal integrity checks
export function sumEffectiveInvoicePaise(invoices: EffectiveInvoice[]): number {
  return invoices.reduce(
    (sum, inv) => sum + (inv.amount_paise ?? moneyTotal(inv.amount, "Invoice value")),
    0,
  );
}
export function lineItemTotalPaise(items: OrderData["items"]): number {
  return items.reduce((sum, it) => sum + money(it.price) * it.quantity, 0);
}
