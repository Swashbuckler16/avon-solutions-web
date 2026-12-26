"use client";
import { shippingLabel } from "@/lib/shipment-display";
import { OperationNotice } from "./operation-notice";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Download, Plus, RefreshCw, Upload } from "lucide-react";
import type { ExternalShipment } from "@/lib/external-tracking";
import type { Customer } from "@/lib/orders";
import { businessDate, customerLabel, isoWithZone } from "@/lib/order-format";
import {
  TRACKING_MILESTONES,
  simulatorCarriers,
  trackingSubstatusLabel,
  trackingSubstatuses,
} from "@/lib/shipping-format";
import { operation } from "./operations-forms";
import { Badge } from "./ui";
import { TrackingProgress } from "./tracking-progress";

type SimTrackingTarget = {
  id: string;
  awb: string;
  carrier: string;
  reference: string;
  customer: string;
  status: string;
  substatus: string;
};

type BulkEnrollResult = {
  results: {
    row: number;
    awb: string;
    id: string | null;
    status: string;
    message: string;
  }[];
  summary: {
    total: number;
    valid: number;
    saved: number;
    duplicate: number;
    conflict: number;
    error: number;
  };
  message: string;
};

type BulkTrackResult = {
  results: { id: string; status: string; message: string }[];
  message: string;
};

function parseCsvLines(raw: string): string[][] {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (!lines.length) return [];
  const delim = lines[0].includes("\t") ? "\t" : ",";
  return lines.map((line) => {
    if (delim === "\t") return line.split("\t").map((c) => c.trim());
    const cols: string[] = [];
    let cur = "";
    let q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) {
        if (ch === '"') {
          if (line[i + 1] === '"') {
            cur += '"';
            i++;
          } else q = false;
        } else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === ",") {
        cols.push(cur.trim());
        cur = "";
      } else cur += ch;
    }
    cols.push(cur.trim());
    return cols;
  });
}

export function TrackingWorkbench({
  initialTab = "upload",
  editable,
  isStaff,
  customers,
  externalShipments,
  simShipments,
}: {
  initialTab?: "upload" | "update";
  editable: boolean;
  isStaff: boolean;
  customers: Customer[];
  externalShipments: ExternalShipment[];
  simShipments: SimTrackingTarget[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"upload" | "update">(initialTab);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [statusMsg, setStatusMsg] = useState("");

  // --- Tab 1: Upload Tracking (External AWB Enrollment) ---
  const [singleEnroll, setSingleEnroll] = useState({
    customer_id: customers[0]?.id || "",
    awb: "",
    carrier: "Blue Dart",
    account_ref: "",
    order_reference: "",
    service: "",
    vendor_description: "",
    shipment_date: businessDate(),
    recipient_name: "",
    recipient_city: "",
    recipient_state: "",
    recipient_pincode: "",
    pickup_city: "",
    notes: "",
  });
  const [bulkCustomerId, setBulkCustomerId] = useState(customers[0]?.id || "");
  const [bulkEnrollText, setBulkEnrollText] = useState("");
  const [bulkEnrollRes, setBulkEnrollRes] = useState<BulkEnrollResult | null>(null);
  const [bulkEnrollSnapshot, setBulkEnrollSnapshot] = useState<{
    customer_id: string;
    rows: Record<string, string>[];
  } | null>(null);
  const enrollSeqRef = useRef(0);
  const [extSearch, setExtSearch] = useState("");

  // --- Tab 2: Update Tracking (Single + Bulk Scans) ---
  const [targetKind, setTargetKind] = useState<"external" | "simulator">(
    !isStaff || externalShipments.length > 0 ? "external" : "simulator",
  );
  const [targetId, setTargetId] = useState(
    !isStaff
      ? externalShipments[0]?.id || ""
      : externalShipments[0]?.id || simShipments[0]?.id || "",
  );
  const [scanEventKey, setScanEventKey] = useState(
    () => `scan_${Date.now().toString(36)}`,
  );
  const [scanSubstatus, setScanSubstatus] = useState("picked_up");
  const [scanSourceStatus, setScanSourceStatus] = useState("");
  const [scanLocation, setScanLocation] = useState("Mumbai Hub");
  const [scanReason, setScanReason] = useState("");
  const [scanNote, setScanNote] = useState("");
  const [scanTime, setScanTime] = useState(() => isoWithZone(Date.now()));
  const [bulkTrackText, setBulkTrackText] = useState("");
  const [bulkTrackRes, setBulkTrackRes] = useState<BulkTrackResult | null>(null);
  const [bulkTrackSnapshot, setBulkTrackSnapshot] = useState<Record<string, string>[] | null>(null);
  const trackSeqRef = useRef(0);

  useEffect(() => {
    const activeKind = !isStaff ? "external" : targetKind;
    if (activeKind !== targetKind) setTargetKind(activeKind);
    const list = activeKind === "external" ? externalShipments : simShipments;
    if (!list.length) {
      if (targetId) setTargetId("");
    } else if (!list.some((x) => x.id === targetId)) {
      setTargetId(list[0].id);
    }
  }, [isStaff, targetKind, targetId, externalShipments, simShipments]);

  const visibleExternal = externalShipments.filter((e) => {
    if (!extSearch.trim()) return true;
    const q = extSearch.trim().toLowerCase();
    return (
      e.awb.toLowerCase().includes(q) ||
      e.carrier.toLowerCase().includes(q) ||
      e.order_reference.toLowerCase().includes(q) ||
      e.customer_name.toLowerCase().includes(q)
    );
  });

  function downloadEnrollTemplate() {
    const content = [
      "awb,carrier,account_ref,order_reference,service,vendor_description,shipment_date,recipient_name,recipient_city,recipient_pincode",
      `EXT-BD-1001,Blue Dart,ACC-MUM,ORD-EXT-1,Apex,External warehouse dispatch,${businessDate()},Riya Shah,Mumbai,400001`,
      `EXT-DTDC-2002,DTDC,ACC-BLR,ORD-EXT-2,Surface,External partner parcel,${businessDate()},Dev Nair,Bengaluru,560001`,
    ].join("\r\n");
    const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "cloudhandz-upload-tracking-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function downloadUpdateTemplate() {
    const nowIso = isoWithZone(Date.now());
    const content = [
      "awb,carrier,account_ref,event_key,status,substatus,occurred_at,location,reason,note,customer_id",
      `EXT-BD-1001,Blue Dart,ACC-MUM,ev-pickup-1,in_transit,picked_up,${nowIso},Mumbai Hub,,Manual scan: collected by courier,`,
      `EXT-BD-1001,Blue Dart,ACC-MUM,ev-del-1,delivered,delivered,${nowIso},Mumbai,Signed by consignee,Manual delivery confirmation,`,
    ].join("\r\n");
    const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "cloudhandz-update-tracking-template.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleSingleEnroll(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setStatusMsg("");
    try {
      const res = await operation<{ message: string; status: string }>(
        "external_awb_enroll",
        singleEnroll,
      );
      setStatusMsg(res.message);
      if (res.status === "enrolled") {
        setSingleEnroll((f) => ({
          ...f,
          awb: "",
          order_reference: "",
          notes: "",
        }));
      }
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleBulkEnroll(commit: boolean) {
    let payload: { customer_id: string; rows: Record<string, string>[] };
    if (commit) {
      if (!bulkEnrollSnapshot) {
        setError("Preview the current rows before committing.");
        return;
      }
      payload = bulkEnrollSnapshot;
    } else {
      const grid = parseCsvLines(bulkEnrollText);
      if (!grid.length) {
        setError("Paste CSV/TSV rows to preview external AWB enrollment.");
        return;
      }
      const header = grid[0].map((h) => h.toLowerCase());
      const hasHeader = header[0] === "awb" || header[0] === "tracking_number";
      const dataRows = (hasHeader ? grid.slice(1) : grid).map((cols) => ({
        awb: cols[0] || "",
        carrier: cols[1] || "",
        account_ref: cols[2] || "",
        order_reference: cols[3] || "",
        service: cols[4] || "",
        vendor_description: cols[5] || "",
        shipment_date: cols[6] || "",
        recipient_name: cols[7] || "",
        recipient_city: cols[8] || "",
        recipient_pincode: cols[9] || "",
      }));
      payload = { customer_id: bulkCustomerId, rows: dataRows };
    }
    const seq = ++enrollSeqRef.current;
    setBusy(true);
    setError("");
    setStatusMsg("");
    try {
      const res = await operation<BulkEnrollResult>(
        commit ? "external_awb_bulk_commit" : "external_awb_bulk_preview",
        payload,
      );
      if (seq !== enrollSeqRef.current) return;
      setBulkEnrollRes(res);
      setBulkEnrollSnapshot(commit ? null : payload);
      setStatusMsg(res.message);
      if (commit) router.refresh();
    } catch (err) {
      if (seq !== enrollSeqRef.current) return;
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSingleScan(e: React.FormEvent) {
    e.preventDefault();
    if (!targetId) {
      setError("Select a shipment to update.");
      return;
    }
    setBusy(true);
    setError("");
    setStatusMsg("");
    try {
      const action =
        targetKind === "external" ? "external_tracking_replay" : "tracking_replay";
      const def =
        TRACKING_MILESTONES[scanSubstatus as keyof typeof TRACKING_MILESTONES];
      const res = await operation<{ message: string }>(action, {
        id: targetId,
        event_key: scanEventKey,
        status: def ? def.primary : scanSubstatus,
        substatus: scanSubstatus,
        source_status: scanSourceStatus,
        location: scanLocation,
        reason: scanReason,
        note: scanNote,
        source_type: "manual",
        occurred_at: scanTime,
      });
      setStatusMsg(res.message);
      setScanEventKey(`scan_${Date.now().toString(36)}`);
      setScanTime(isoWithZone(Date.now()));
      setScanNote("");
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleBulkTracking(commit: boolean) {
    let rows: Record<string, string>[];
    if (commit) {
      if (!bulkTrackSnapshot) {
        setError("Preview the current tracking rows before committing.");
        return;
      }
      rows = bulkTrackSnapshot;
    } else {
      const grid = parseCsvLines(bulkTrackText);
      if (!grid.length) {
        setError("Paste CSV/TSV tracking scan rows first.");
        return;
      }
      const header = grid[0].map((h) => h.toLowerCase().trim());
      const hasHeader = header[0] === "awb" || header[0] === "waybill";
      const hasAccountCol = hasHeader
        ? header.includes("account_ref")
        : (grid[0]?.length ?? 0) >= 10;
      rows = (hasHeader ? grid.slice(1) : grid).map((cols) =>
        hasAccountCol
          ? {
              awb: cols[0] || "",
              carrier: cols[1] || "",
              account_ref: cols[2] || "",
              event_key: cols[3] || "",
              status: cols[4] || "",
              substatus: cols[5] || "",
              occurred_at: cols[6] || "",
              location: cols[7] || "",
              reason: cols[8] || "",
              note: cols[9] || "",
              customer_id: cols[10] || "",
              source_type: "manual",
            }
          : {
              awb: cols[0] || "",
              carrier: cols[1] || "",
              account_ref: "",
              event_key: cols[2] || "",
              status: cols[3] || "",
              substatus: cols[4] || "",
              occurred_at: cols[5] || "",
              location: cols[6] || "",
              reason: cols[7] || "",
              note: cols[8] || "",
              customer_id: "",
              source_type: "manual",
            },
      );
    }
    const seq = ++trackSeqRef.current;
    setBusy(true);
    setError("");
    setStatusMsg("");
    try {
      const res = await operation<BulkTrackResult>(
        commit ? "tracking_import" : "tracking_preview",
        { rows },
      );
      if (seq !== trackSeqRef.current) return;
      setBulkTrackRes(res);
      setBulkTrackSnapshot(commit ? null : rows);
      setStatusMsg(res.message);
      if (commit) router.refresh();
    } catch (err) {
      if (seq !== trackSeqRef.current) return;
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="drawer-section-stack">
      <div className="mode-switch-bar" role="tablist" aria-label="Tracking workflows">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "upload"}
          className={`mode-pill ${tab === "upload" ? "active" : ""}`}
          onClick={() => {
            setTab("upload");
            setError("");
            setStatusMsg("");
          }}
        >
          <Upload size={15} aria-hidden="true" /> Upload Tracking (External AWBs · {externalShipments.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "update"}
          className={`mode-pill ${tab === "update" ? "active" : ""}`}
          onClick={() => {
            setTab("update");
            setError("");
            setStatusMsg("");
          }}
        >
          <RefreshCw size={15} aria-hidden="true" /> Update Tracking (Manual &amp; Bulk Scans)
        </button>
      </div>

      <OperationNotice message={error} tone="error" />
      <OperationNotice message={statusMsg} />

      {/* TAB 1: UPLOAD TRACKING (EXTERNAL AWB ENROLLMENT — AUDIT ID 36) */}
      {tab === "upload" && (
        <div className="drawer-section-stack">
          <p className="notice">
            <strong>Upload Tracking</strong> registers externally booked AWBs
            for tracking visibility only. It never creates a Cloudhandz booking,
            charge, receipt, waybill label, or manifest entry.
          </p>

          {editable && (
            <div className="op-directory">
              <form className="card op-panel" onSubmit={handleSingleEnroll}>
                <h2>
                  <Plus size={16} aria-hidden="true" /> Single external AWB enrollment
                </h2>
                <div className="op-grid">
                  <label className="op-field">
                    Customer *
                    <select
                      required
                      value={singleEnroll.customer_id}
                      onChange={(e) =>
                        setSingleEnroll({ ...singleEnroll, customer_id: e.target.value })
                      }
                    >
                      {customers.map((c) => (
                        <option key={c.id} value={c.id}>
                          {customerLabel(c)}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="op-field">
                    External Tracking No / AWB *
                    <input
                      required
                      maxLength={80}
                      placeholder="e.g. BD-EXT-778899"
                      value={singleEnroll.awb}
                      onChange={(e) =>
                        setSingleEnroll({ ...singleEnroll, awb: e.target.value })
                      }
                    />
                  </label>
                  <label className="op-field">
                    Carrier *
                    <input
                      required
                      list="carrier-suggestions"
                      maxLength={60}
                      value={singleEnroll.carrier}
                      onChange={(e) =>
                        setSingleEnroll({ ...singleEnroll, carrier: e.target.value })
                      }
                    />
                    <datalist id="carrier-suggestions">
                      {simulatorCarriers.map((c) => (
                        <option key={c} value={c} />
                      ))}
                    </datalist>
                  </label>
                  <label className="op-field">
                    Carrier account / scope (optional)
                    <input
                      maxLength={60}
                      placeholder="e.g. BOM405672"
                      value={singleEnroll.account_ref}
                      onChange={(e) =>
                        setSingleEnroll({ ...singleEnroll, account_ref: e.target.value })
                      }
                    />
                  </label>
                  <label className="op-field">
                    Order reference (optional)
                    <input
                      maxLength={60}
                      value={singleEnroll.order_reference}
                      onChange={(e) =>
                        setSingleEnroll({ ...singleEnroll, order_reference: e.target.value })
                      }
                    />
                  </label>
                  <label className="op-field">
                    Shipment date (IST)
                    <input
                      type="date"
                      value={singleEnroll.shipment_date}
                      onChange={(e) =>
                        setSingleEnroll({ ...singleEnroll, shipment_date: e.target.value })
                      }
                    />
                  </label>
                  <label className="op-field">
                    Service (optional)
                    <input
                      maxLength={60}
                      placeholder="e.g. Surface / Express"
                      value={singleEnroll.service}
                      onChange={(e) =>
                        setSingleEnroll({ ...singleEnroll, service: e.target.value })
                      }
                    />
                  </label>
                  <label className="op-field">
                    Vendor description (optional)
                    <input
                      maxLength={120}
                      value={singleEnroll.vendor_description}
                      onChange={(e) =>
                        setSingleEnroll({
                          ...singleEnroll,
                          vendor_description: e.target.value,
                        })
                      }
                    />
                  </label>
                  <label className="op-field">
                    Recipient name (optional)
                    <input
                      maxLength={80}
                      value={singleEnroll.recipient_name}
                      onChange={(e) =>
                        setSingleEnroll({ ...singleEnroll, recipient_name: e.target.value })
                      }
                    />
                  </label>
                  <label className="op-field">
                    Recipient city &amp; PIN (optional)
                    <input
                      maxLength={80}
                      placeholder="City"
                      value={singleEnroll.recipient_city}
                      onChange={(e) =>
                        setSingleEnroll({ ...singleEnroll, recipient_city: e.target.value })
                      }
                    />
                  </label>
                </div>
                <button className="button" disabled={busy}>
                  {busy ? "Enrolling…" : "Enroll external AWB"}
                </button>
              </form>

              <section className="card op-panel">
                <div className="trips-header">
                  <h2>Bulk external AWB upload</h2>
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={downloadEnrollTemplate}
                  >
                    <Download size={14} aria-hidden="true" /> Template CSV
                  </button>
                </div>
                <p className="muted">
                  Columns: <code>awb,carrier,account_ref,order_reference,service,vendor_description,shipment_date,recipient_name,recipient_city,recipient_pincode</code>
                </p>
                <label className="op-field">
                  Default customer
                  <select
                    value={bulkCustomerId}
                    onChange={(e) => {
                      enrollSeqRef.current += 1;
                      setBulkCustomerId(e.target.value);
                      setBulkEnrollRes(null);
                      setBulkEnrollSnapshot(null);
                    }}
                  >
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {customerLabel(c)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="op-field">
                  Paste CSV/TSV rows (up to 500)
                  <textarea
                    rows={5}
                    value={bulkEnrollText}
                    placeholder={`awb,carrier,account_ref,order_reference\nEXT-001,Blue Dart,ACC-1,ORD-1`}
                    onChange={(e) => {
                      enrollSeqRef.current += 1;
                      setBulkEnrollText(e.target.value);
                      setBulkEnrollRes(null);
                      setBulkEnrollSnapshot(null);
                    }}
                  />
                </label>
                <div className="op-actions">
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={busy}
                    onClick={() => void handleBulkEnroll(false)}
                  >
                    Preview enrollment
                  </button>
                  <button
                    type="button"
                    className="button"
                    disabled={busy || !bulkEnrollSnapshot}
                    onClick={() => void handleBulkEnroll(true)}
                  >
                    Commit valid rows
                  </button>
                </div>
                {bulkEnrollRes && (
                  <div className="op-message" role="status">
                    <strong>
                      {bulkEnrollRes.summary.total} rows ·{" "}
                      {bulkEnrollRes.summary.valid + bulkEnrollRes.summary.saved} ready/saved ·{" "}
                      {bulkEnrollRes.summary.duplicate} duplicate ·{" "}
                      {bulkEnrollRes.summary.conflict} conflict ·{" "}
                      {bulkEnrollRes.summary.error} error
                    </strong>
                    <ul>
                      {bulkEnrollRes.results.map((r) => (
                        <li key={`${r.row}-${r.awb}`}>
                          Row {r.row} ({r.awb}): <strong>{r.status}</strong> — {r.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>
            </div>
          )}

          <section className="card op-panel" aria-label="Enrolled external tracking-only shipments">
            <div className="trips-header">
              <h2>External tracking-only shipments ({visibleExternal.length})</h2>
              <input
                placeholder="Search AWB, carrier, order ref"
                value={extSearch}
                onChange={(e) => setExtSearch(e.target.value)}
              />
            </div>
            <div className="trips-grid">
              {visibleExternal.map((s) => (
                <article key={s.id} className="trip-card">
                  <div className="trip-card-top">
                    <div>
                      <strong>{s.awb}</strong>{" "}
                      <span className="pill-subtle">External tracking-only</span>
                      <div className="muted">
                        {shippingLabel(s.carrier)}
                        {s.account_ref ? ` (${s.account_ref})` : ""} · {s.customer_name}
                        {s.order_reference ? ` · Ref ${s.order_reference}` : ""}
                      </div>
                    </div>
                    <Badge status={s.status} />
                  </div>
                  <TrackingProgress
                    status={s.status}
                    substatus={s.substatus}
                    events={s.applied_events}
                  />
                  <small className="muted">
                    Enrolled {s.shipment_date} · No Cloudhandz booking, charge or label issued
                  </small>
                </article>
              ))}
              {visibleExternal.length === 0 && (
                <p className="muted">No external tracking-only AWBs enrolled yet.</p>
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: UPDATE TRACKING (MANUAL & BULK SCANS — AUDIT IDs 37 & 38) */}
      {tab === "update" && (
        <div className="drawer-section-stack">
          <p className="notice">
            <strong>Update Tracking</strong> records manual scan events on known
            shipments or enrolled external AWBs. Manual events are
            explicitly labelled as manual and never claimed as automated carrier
            callbacks.
          </p>

          {editable ? (
            <div className="op-directory">
              <form className="card op-panel" onSubmit={handleSingleScan}>
                <h2>Record single manual tracking scan</h2>
                <div className="op-grid">
                  <label className="op-field">
                    Shipment type
                    <select
                      value={targetKind}
                      onChange={(e) => {
                        const next = e.target.value as "external" | "simulator";
                        setTargetKind(next);
                        setTargetId(
                          next === "external"
                            ? externalShipments[0]?.id || ""
                            : simShipments[0]?.id || "",
                        );
                      }}
                    >
                      <option value="external">
                        External tracking-only ({externalShipments.length})
                      </option>
                      {isStaff && (
                        <option value="simulator">
                          Cloudhandz shipments ({simShipments.length})
                        </option>
                      )}
                    </select>
                  </label>
                  <label className="op-field">
                    Target shipment *
                    <select
                      required
                      value={targetId}
                      onChange={(e) => setTargetId(e.target.value)}
                    >
                      <option value="">Choose shipment…</option>
                      {targetKind === "external"
                        ? externalShipments.map((e) => (
                            <option key={e.id} value={e.id}>
                              {e.awb} · {shippingLabel(e.carrier)} · {e.customer_name} ({trackingSubstatusLabel(e.substatus, e.status)})
                            </option>
                          ))
                        : simShipments.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.awb} · {shippingLabel(s.carrier)} · {s.reference} ({trackingSubstatusLabel(s.substatus, s.status)})
                            </option>
                          ))}
                    </select>
                  </label>
                  <label className="op-field">
                    Milestone / Substatus *
                    <select
                      value={scanSubstatus}
                      onChange={(e) => setScanSubstatus(e.target.value)}
                    >
                      {trackingSubstatuses
                        .filter((s) => s !== "cancelled")
                        .map((sub) => (
                          <option key={sub} value={sub}>
                            {TRACKING_MILESTONES[sub].label} ({TRACKING_MILESTONES[sub].primary})
                          </option>
                        ))}
                    </select>
                  </label>
                  <label className="op-field">
                    Event ID (deduplication key) *
                    <input
                      required
                      maxLength={80}
                      value={scanEventKey}
                      onChange={(e) => setScanEventKey(e.target.value)}
                    />
                  </label>
                  <label className="op-field">
                    Occurred at (ISO with offset) *
                    <input
                      required
                      maxLength={40}
                      value={scanTime}
                      onChange={(e) => setScanTime(e.target.value)}
                    />
                  </label>
                  <label className="op-field">
                    Location *
                    <input
                      required
                      maxLength={100}
                      value={scanLocation}
                      onChange={(e) => setScanLocation(e.target.value)}
                    />
                  </label>
                  <label className="op-field">
                    Original carrier status code (optional)
                    <input
                      maxLength={80}
                      placeholder="e.g. OFD_01"
                      value={scanSourceStatus}
                      onChange={(e) => setScanSourceStatus(e.target.value)}
                    />
                  </label>
                  <label className="op-field">
                    Event reason (optional)
                    <input
                      maxLength={160}
                      placeholder="e.g. Consignee unavailable"
                      value={scanReason}
                      onChange={(e) => setScanReason(e.target.value)}
                    />
                  </label>
                </div>
                <label className="op-field">
                  Remarks
                  <input
                    maxLength={250}
                    value={scanNote}
                    onChange={(e) => setScanNote(e.target.value)}
                  />
                </label>
                <button className="button" disabled={busy || !targetId}>
                  {busy ? "Recording…" : "Record manual tracking event"}
                </button>
              </form>

              {isStaff && (
                <section className="card op-panel">
                  <div className="trips-header">
                    <h2>Bulk tracking scan import (Staff)</h2>
                    <button
                      type="button"
                      className="button button-secondary"
                      onClick={downloadUpdateTemplate}
                    >
                      <Download size={14} aria-hidden="true" /> Template CSV
                    </button>
                  </div>
                  <p className="muted">
                    Supports both shipments and external AWBs. Include{" "}
                    <code>carrier</code>, <code>account_ref</code>, and optional{" "}
                    <code>customer_id</code> when the same AWB exists across carriers,
                    accounts, or customers. Preview rolls back completely.
                  </p>
                  <label className="op-field">
                    Paste CSV/TSV rows (up to 1,000)
                    <textarea
                      rows={5}
                      value={bulkTrackText}
                      placeholder="awb,carrier,account_ref,event_key,status,substatus,occurred_at,location,reason,note,customer_id"
                      onChange={(e) => {
                        trackSeqRef.current += 1;
                        setBulkTrackText(e.target.value);
                        setBulkTrackRes(null);
                        setBulkTrackSnapshot(null);
                      }}
                    />
                  </label>
                  <div className="op-actions">
                    <button
                      type="button"
                      className="button button-secondary"
                      disabled={busy}
                      onClick={() => void handleBulkTracking(false)}
                    >
                      Preview scans
                    </button>
                    <button
                      type="button"
                      className="button"
                      disabled={busy || !bulkTrackSnapshot}
                      onClick={() => void handleBulkTracking(true)}
                    >
                      Commit valid scans
                    </button>
                  </div>
                  {bulkTrackRes && (
                    <div className="op-message" role="status">
                      <strong>{bulkTrackRes.message}</strong>
                      <ul>
                        {bulkTrackRes.results.map((r, i) => (
                          <li key={i}>
                            Row {i + 1} ({r.id}): <strong>{r.status}</strong> — {r.message}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>
              )}
            </div>
          ) : (
            <p className="muted">Read-only viewer access. Manual tracking updates are disabled.</p>
          )}
        </div>
      )}
    </div>
  );
}
