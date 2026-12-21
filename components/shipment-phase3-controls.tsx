"use client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Copy, FileEdit, FileText, Printer } from "lucide-react";
import type {
  EffectiveInvoice,
  EwaybillAmendment,
  ShipmentDocumentRecord,
} from "@/lib/warehouse-docs";
import { businessDate } from "@/lib/order-format";
import { operation } from "./operations-forms";

export function CloneShipmentButton({
  shipmentId,
  disabled,
}: {
  shipmentId: string;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function handleClone() {
    setBusy(true);
    setError("");
    try {
      const res = await operation<{ order_id: string; message: string }>(
        "shipment_clone",
        { shipment_id: shipmentId, auto_reference: true },
      );
      router.push(`/orders/${res.order_id}/edit`);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div style={{ display: "inline-flex", flexDirection: "column", gap: "0.25rem" }}>
      <button
        type="button"
        className="button button-secondary"
        disabled={busy || disabled}
        onClick={() => void handleClone()}
      >
        <Copy size={14} aria-hidden="true" />
        {busy ? "Cloning…" : "Clone to draft"}
      </button>
      {error && (
        <small role="alert" className="export-error">
          {error}
        </small>
      )}
    </div>
  );
}

export function RecordPrintButton({
  shipmentId,
  docType,
  labelSize = "a4",
  label = "Print / Save PDF",
}: {
  shipmentId: string;
  docType: "label" | "invoice_summary";
  labelSize?: string;
  label?: string;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");

  async function handlePrint(action: "generated" | "download_initiated" | "reprint_requested") {
    setBusy(true);
    setNotice("");
    try {
      const res = await operation<{ message: string }>("document_event", {
        shipment_id: shipmentId,
        doc_type: docType,
        action,
        label_size: labelSize,
      });
      setNotice(res.message);
      router.refresh();
      window.print();
    } catch (err) {
      setNotice((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="op-actions no-print">
      <button
        type="button"
        className="button"
        disabled={busy}
        onClick={() => void handlePrint("generated")}
      >
        <Printer size={14} aria-hidden="true" /> {busy ? "Recording…" : label}
      </button>
      <button
        type="button"
        className="button button-secondary"
        disabled={busy}
        onClick={() => void handlePrint("reprint_requested")}
      >
        Record reprint
      </button>
      {notice && (
        <small role="status" className="muted">
          {notice}
        </small>
      )}
    </div>
  );
}

export function EwaybillAmendmentPanel({
  shipmentId,
  shipmentRevision,
  canAmend,
  invoices,
  amendments,
}: {
  shipmentId: string;
  shipmentRevision: number;
  canAmend: boolean;
  invoices: EffectiveInvoice[];
  amendments: EwaybillAmendment[];
}) {
  const router = useRouter();
  const [invoiceNumber, setInvoiceNumber] = useState(
    invoices[0]?.invoice_number || "",
  );
  const [ewbNo, setEwbNo] = useState("");
  const [ewbDate, setEwbDate] = useState(businessDate());
  const [expiryDate, setExpiryDate] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await operation<{ message: string }>("ewaybill_amend", {
        shipment_id: shipmentId,
        shipment_revision: shipmentRevision,
        invoice_number: invoiceNumber,
        ewaybill_no: ewbNo,
        ewaybill_date: ewbDate,
        expiry_date: expiryDate || undefined,
        reason,
      });
      setMessage(res.message);
      setEwbNo("");
      setReason("");
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card op-panel" id="ewaybill" aria-label="Invoices and e-waybill amendments">
      <h2>
        <FileEdit size={16} aria-hidden="true" /> Invoices &amp; local e-waybill amendments ({invoices.length})
      </h2>
      <p className="muted">
        Original booking snapshot invoices remain immutable. Local amendments
        are stored with version history and are not GST portal or carrier
        submissions.
      </p>

      <div className="table-scroll" role="region" aria-label="Shipment invoices" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th>Invoice #</th>
              <th>Date</th>
              <th>Value</th>
              <th>Effective E-Waybill</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {invoices.map((inv) => (
              <tr key={inv.invoice_number}>
                <td><strong>{inv.invoice_number}</strong></td>
                <td>{inv.invoice_date}</td>
                <td>{inv.currency} {inv.amount}</td>
                <td>
                  {inv.ewaybill_no
                    ? `${inv.ewaybill_no} (${inv.ewaybill_date || "—"})`
                    : "None"}
                  {inv.amendment_expiry_date && (
                    <small className="sample-label">
                      Expires {inv.amendment_expiry_date}
                    </small>
                  )}
                </td>
                <td>
                  <span className="pill-subtle">
                    {inv.amended
                      ? `Local amendment v${inv.amendment_version}`
                      : "Original snapshot"}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {canAmend && invoices.length > 0 && (
        <form onSubmit={handleSubmit} className="drawer-section-stack" style={{ marginTop: "0.75rem" }}>
          <div className="op-grid">
            <label className="op-field">
              Target invoice *
              <select
                value={invoiceNumber}
                onChange={(e) => setInvoiceNumber(e.target.value)}
              >
                {invoices.map((inv) => (
                  <option key={inv.invoice_number} value={inv.invoice_number}>
                    {inv.invoice_number} ({inv.currency} {inv.amount})
                  </option>
                ))}
              </select>
            </label>
            <label className="op-field">
              Revised e-waybill number *
              <input
                required
                maxLength={40}
                placeholder="e.g. EWB-331002991"
                value={ewbNo}
                onChange={(e) => setEwbNo(e.target.value)}
              />
            </label>
            <label className="op-field">
              E-waybill date *
              <input
                type="date"
                required
                value={ewbDate}
                onChange={(e) => setEwbDate(e.target.value)}
              />
            </label>
            <label className="op-field">
              Expiry date (optional)
              <input
                type="date"
                value={expiryDate}
                onChange={(e) => setExpiryDate(e.target.value)}
              />
            </label>
          </div>
          <label className="op-field">
            Amendment reason *
            <input
              required
              maxLength={250}
              placeholder="e.g. Extended validity due to route delay"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          {error && <p role="alert" className="export-error">{error}</p>}
          {message && <p role="status" className="op-message">{message}</p>}
          <button className="button button-secondary" disabled={busy}>
            {busy ? "Recording…" : "Record local e-waybill amendment"}
          </button>
        </form>
      )}

      {amendments.length > 0 && (
        <details className="filter-panel" style={{ marginTop: "0.75rem" }}>
          <summary>Amendment version history ({amendments.length})</summary>
          <ul>
            {amendments.map((a) => (
              <li key={a.id}>
                <strong>{a.invoice_number} v{a.version}</strong> ({a.status.replaceAll("_", " ")}):{" "}
                {a.previous_ewaybill_no || "none"} → <strong>{a.ewaybill_no}</strong> ({a.ewaybill_date}) ·{" "}
                {a.reason} · {a.amended_by_name}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

export function DeclarationPanel({
  shipmentId,
  editable,
  declarations,
}: {
  shipmentId: string;
  editable: boolean;
  declarations: ShipmentDocumentRecord[];
}) {
  const router = useRouter();
  const [purpose, setPurpose] = useState("sale");
  const [description, setDescription] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function handlePrepare(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await operation<{ message: string }>("declaration_create", {
        shipment_id: shipmentId,
        purpose,
        description,
        notes,
      });
      setMessage(res.message);
      setNotes("");
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card op-panel" id="declaration" aria-label="Shipment declarations">
      <div className="trips-header">
        <h2>
          <FileText size={16} aria-hidden="true" /> Shipment declaration ({declarations.length})
        </h2>
        <Link
          className="button button-secondary"
          href={`/shipments/${shipmentId}/documents?type=declaration`}
        >
          Print declaration draft
        </Link>
      </div>
      <p className="muted">
        Local draft declarations only — never claim customs, legal, government,
        or carrier approval.
      </p>
      {editable && (
        <form onSubmit={handlePrepare} className="drawer-section-stack">
          <div className="op-grid">
            <label className="op-field">
              Purpose
              <select value={purpose} onChange={(e) => setPurpose(e.target.value)}>
                <option value="sale">Commercial sale</option>
                <option value="sample">Sample</option>
                <option value="return">Return / repair</option>
                <option value="gift">Non-commercial / gift</option>
              </select>
            </label>
            <label className="op-field">
              Contents description (defaults to items)
              <input
                maxLength={250}
                placeholder="Optional override description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
          </div>
          <label className="op-field">
            Declaration notes
            <input
              maxLength={300}
              placeholder="Optional non-hazardous / packing note"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>
          {error && <p role="alert" className="export-error">{error}</p>}
          {message && <p role="status" className="op-message">{message}</p>}
          <button className="button button-secondary" disabled={busy}>
            {busy ? "Preparing…" : "Prepare versioned declaration draft"}
          </button>
        </form>
      )}
      {declarations.length > 0 && (
        <ul>
          {declarations.map((d) => (
            <li key={d.id}>
              <strong>{d.ref_code} (v{d.version})</strong> · {String(d.payload.purpose || "")} ·{" "}
              {d.created_by_name} ·{" "}
              {new Date(d.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
