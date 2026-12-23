"use client";
import { shipmentLabel } from "@/lib/shipment-display";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { LoadingState } from "./workspace-state";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  MessageSquare,
  Package,
  Printer,
  RefreshCw,
  Route,
  X,
} from "lucide-react";
import type { Shipment } from "@/lib/shipping";
import { formatINR, simulationNotice, trackingSubstatusLabel } from "@/lib/shipping-format";
import { Badge } from "./ui";
import { operation } from "./operations-forms";
import { TrackingProgress } from "./tracking-progress";

type DrawerEvent = {
  id: number;
  event_key: string;
  status: string;
  substatus?: string;
  source_status?: string;
  location: string;
  reason?: string;
  note: string;
  source_type?: string;
  occurred_at: number;
  received_at: number;
  applied: number;
  disposition: string;
};

type DrawerNote = {
  id: string;
  shipment_id: string;
  note: string;
  created_at: number;
  author_name: string;
  author_role: string;
};

type DrawerPayload = {
  shipment: Shipment & { expected_delivery_at?: number };
  events: DrawerEvent[];
  notes: DrawerNote[];
  tags: string[];
  openCases: {
    id: string;
    kind: string;
    status: string;
    reason: string;
    follow_up_date: string;
  }[];
  existingReturn: { id: string; awb: string | null; status: string } | null;
  activeManifest?: {
    id: string;
    manifest_no: string;
    status: string;
    pickup_date: string;
  } | null;
  activePickup?: {
    id: string;
    pickup_ref: string;
    status: string;
    pickup_date: string;
  } | null;
  effectiveInvoices?: {
    invoice_number: string;
    invoice_date: string;
    amount: string;
    currency: string;
    ewaybill_no?: string;
    amended: boolean;
    amendment_version: number;
  }[];
};

export function ShipmentDrawer({
  shipmentId,
  index,
  total,
  editable,
  initialTab = "details",
  onClose,
  onPrev,
  onNext,
}: {
  shipmentId: string;
  index: number;
  total: number;
  editable: boolean;
  initialTab?: "details" | "tracking" | "notes";
  onClose: () => void;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
}) {
  const [tab, setTab] = useState<"details" | "tracking" | "notes">(initialTab);
  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);
  const [data, setData] = useState<DrawerPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [noteInput, setNoteInput] = useState("");
  const [noteBusy, setNoteBusy] = useState(false);
  const [noteError, setNoteError] = useState("");
  const [noteStatus, setNoteStatus] = useState("");
  const [reloadTick, setReloadTick] = useState(0);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const drawerRef = useRef<HTMLElement>(null);
  const activeIdRef = useRef(shipmentId);
  activeIdRef.current = shipmentId;

  useEffect(() => {
    const previousFocus = document.activeElement as HTMLElement | null;
    closeBtnRef.current?.focus();
    const controls = () =>
      Array.from(
        drawerRef.current?.querySelectorAll<HTMLElement>(
          "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex='-1'])",
        ) || [],
      ).filter((el) => el.getClientRects().length > 0);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (event.key === "Tab") {
        const items = controls();
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previousFocus?.focus();
    };
  }, [onClose]);

  useEffect(() => {
    setNoteInput("");
    setNoteError("");
    setNoteStatus("");
    setNoteBusy(false);
  }, [shipmentId]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    fetch(`/api/shipments/${encodeURIComponent(shipmentId)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Unable to load shipment.");
        setData(json as DrawerPayload);
      })
      .catch((err) => {
        if ((err as Error).name === "AbortError") return;
        setData(null);
        setError((err as Error).message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [shipmentId, reloadTick]);

  async function handleAddNote(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = noteInput.trim();
    if (!trimmed) return;
    const submittedId = shipmentId;
    setNoteBusy(true);
    setNoteError("");
    setNoteStatus("");
    try {
      const created = await operation<DrawerNote & { message: string }>(
        "shipment_note_add",
        {
          shipment_id: submittedId,
          note: trimmed,
        },
      );
      if (activeIdRef.current !== submittedId) return;
      setData((prev) =>
        prev && prev.shipment.id === submittedId
          ? {
              ...prev,
              notes: [
                {
                  id: created.id,
                  shipment_id: created.shipment_id,
                  note: created.note,
                  created_at: created.created_at,
                  author_name: created.author_name,
                  author_role: created.author_role,
                },
                ...prev.notes,
              ],
            }
          : prev,
      );
      setNoteInput("");
      setNoteStatus("Note saved.");
    } catch (err) {
      if (activeIdRef.current !== submittedId) return;
      setNoteError((err as Error).message);
    } finally {
      if (activeIdRef.current === submittedId) setNoteBusy(false);
    }
  }

  const s = data?.shipment;

  return (
    <div className="drawer-backdrop" role="presentation">
      <button
        type="button"
        className="drawer-scrim"
        tabIndex={-1}
        aria-label="Close shipment drawer"
        onClick={onClose}
      />
      <aside
        ref={drawerRef}
        className="shipment-drawer"
        role="dialog"
        aria-modal="true"
        aria-label="Shipment detail drawer"
      >
        <header className="drawer-header">
          <div className="drawer-title-block">
            <span className="eyebrow">
              SHIPMENT INSPECTOR · {index + 1} OF {total}
            </span>
            <h2>{s ? s.awb || s.reference : "Loading shipment…"}</h2>
            {s && (
              <div className="drawer-subtitle">
                <Badge status={s.status} label={shipmentLabel({
                  status: s.status, substatus: s.substatus, mode: s.mode,
                  pickup_status: data?.activePickup?.status,
                })} />
                <span>
                  {s.carrier} · {s.service || "Historical sample"}
                </span>
                <span className="pill-subtle">
                  {s.mode === "simulator" ? "Local simulator" : "Historical sample"}
                </span>
              </div>
            )}
          </div>
          <div className="drawer-controls">
            <button
              type="button"
              className="button button-secondary drawer-nav-btn"
              disabled={!onPrev}
              aria-label="Previous shipment"
              onClick={() => onPrev?.()}
            >
              <ChevronLeft size={16} aria-hidden="true" />
              <span>Prev</span>
            </button>
            <button
              type="button"
              className="button button-secondary drawer-nav-btn"
              disabled={!onNext}
              aria-label="Next shipment"
              onClick={() => onNext?.()}
            >
              <span>Next</span>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
            <button
              ref={closeBtnRef}
              type="button"
              className="icon-button"
              aria-label="Close shipment drawer"
              onClick={onClose}
            >
              <X size={18} />
            </button>
          </div>
        </header>

        <div className="drawer-tabs" role="tablist" aria-label="Shipment sections">
          <button
            type="button"
            role="tab"
            id="drawer-tab-details"
            aria-selected={tab === "details"}
            aria-controls="drawer-panel-details"
            className={`drawer-tab ${tab === "details" ? "is-active" : ""}`}
            onClick={() => setTab("details")}
          >
            <Package size={15} aria-hidden="true" />
            Details
          </button>
          <button
            type="button"
            role="tab"
            id="drawer-tab-tracking"
            aria-selected={tab === "tracking"}
            aria-controls="drawer-panel-tracking"
            className={`drawer-tab ${tab === "tracking" ? "is-active" : ""}`}
            onClick={() => setTab("tracking")}
          >
            <Route size={15} aria-hidden="true" />
            Tracking {data ? `(${data.events.length})` : ""}
          </button>
          <button
            type="button"
            role="tab"
            id="drawer-tab-notes"
            aria-selected={tab === "notes"}
            aria-controls="drawer-panel-notes"
            className={`drawer-tab ${tab === "notes" ? "is-active" : ""}`}
            onClick={() => setTab("notes")}
          >
            <MessageSquare size={15} aria-hidden="true" />
            Notes {data ? `(${data.notes.length})` : ""}
          </button>
        </div>

        <div className="drawer-body">
          {loading && (
            <div className="drawer-state">
              <LoadingState>Loading shipment details…</LoadingState>
            </div>
          )}

          {!loading && error && (
            <div className="drawer-state" role="alert">
              <p className="export-error">{error}</p>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setReloadTick((t) => t + 1)}
              >
                <RefreshCw size={14} aria-hidden="true" /> Retry
              </button>
            </div>
          )}

          {!loading && data && s && tab === "details" && (
            <div
              id="drawer-panel-details"
              role="tabpanel"
              aria-labelledby="drawer-tab-details"
              className="drawer-section-stack"
            >
              <p className="notice">
                {s.mode === "simulator"
                  ? simulationNotice
                  : "Historical sample. Operational documents and carrier tracking are unavailable."}
              </p>

              <div className="drawer-doc-actions">
                <Link
                  href={`/shipments/${s.id}`}
                  className="button button-secondary"
                >
                  <ExternalLink size={14} aria-hidden="true" /> Open full page
                </Link>
                {s.mode === "simulator" && (
                  <>
                    <Link
                      href={`/shipments/${s.id}/documents?type=waybill`}
                      className="button"
                    >
                      <Printer size={14} aria-hidden="true" /> Simulated waybill
                    </Link>
                    <Link
                      href={`/shipments/${s.id}/documents?type=invoice`}
                      className="button button-secondary"
                    >
                      <FileText size={14} aria-hidden="true" /> Invoice summary
                    </Link>
                  </>
                )}
              </div>

              <section className="drawer-card">
                <h3>References & summary</h3>
                <dl className="op-details">
                  <div>
                    <dt>AWB / tracking</dt>
                    <dd>{s.awb || "Not generated"}</dd>
                  </div>
                  <div>
                    <dt>Order reference</dt>
                    <dd>
                      <Link href={`/orders/${s.order_id}`} className="text-link">
                        {s.reference}
                      </Link>
                    </dd>
                  </div>
                  {s.snapshot.parcel_reference && (
                    <div>
                      <dt>Parcel reference</dt>
                      <dd>{s.snapshot.parcel_reference}</dd>
                    </div>
                  )}
                  <div>
                    <dt>Customer</dt>
                    <dd>{s.customer}</dd>
                  </div>
                  <div>
                    <dt>Confirmed simulated charge</dt>
                    <dd>{formatINR(s.price_paise)}</dd>
                  </div>
                  <div>
                    <dt>Created (IST)</dt>
                    <dd>{s.created_date}</dd>
                  </div>
                  <div>
                    <dt>Expected delivery</dt>
                    <dd>
                      {s.expected_delivery_at
                        ? new Date(s.expected_delivery_at).toLocaleDateString(
                            "en-IN",
                            {
                              day: "2-digit",
                              month: "short",
                              year: "numeric",
                              timeZone: "Asia/Kolkata",
                            },
                          ) + " (IST)"
                        : "Not scheduled"}
                    </dd>
                  </div>
                  <div>
                    <dt>Handover manifest</dt>
                    <dd>{data.activeManifest ? <Link className="text-link" href={`/warehouse/manifests/${data.activeManifest.id}`}>{data.activeManifest.manifest_no} ({data.activeManifest.status})</Link> : "Unmanifested"}</dd>
                  </div>
                </dl>
                {data.tags.length > 0 && (
                  <div className="tag-list">
                    {data.tags.map((tag) => (
                      <span key={tag} className="pill-subtle">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}
              </section>

              {s.mode === "simulator" && s.snapshot.pickup && s.snapshot.recipient && (
                <section className="drawer-card">
                  <h3>Sender, receiver & return address</h3>
                  <div className="drawer-address-grid">
                    <div>
                      <h4>Sender (pickup)</h4>
                      <address>
                        <strong>{s.snapshot.pickup.name}</strong>
                        <br />
                        {s.snapshot.pickup.address}
                        <br />
                        {s.snapshot.pickup.city}, {s.snapshot.pickup.state}{" "}
                        {s.snapshot.pickup.pincode}
                        <br />
                        {s.snapshot.pickup.phone}
                      </address>
                    </div>
                    <div>
                      <h4>Receiver (delivery)</h4>
                      <address>
                        <strong>{s.snapshot.recipient.name}</strong>
                        <br />
                        {s.snapshot.recipient.address}
                        <br />
                        {s.snapshot.recipient.city}, {s.snapshot.recipient.state}{" "}
                        {s.snapshot.recipient.pincode}
                        <br />
                        {s.snapshot.recipient.phone}
                      </address>
                    </div>
                    <div>
                      <h4>Return / RTO address</h4>
                      <address>
                        <strong>{(s.snapshot.rto || s.snapshot.pickup).name}</strong>
                        <br />
                        {(s.snapshot.rto || s.snapshot.pickup).address}
                        <br />
                        {(s.snapshot.rto || s.snapshot.pickup).city},{" "}
                        {(s.snapshot.rto || s.snapshot.pickup).state}{" "}
                        {(s.snapshot.rto || s.snapshot.pickup).pincode}
                      </address>
                      {!s.snapshot.rto && (
                        <small className="muted">
                          Uses pickup snapshot (no separate RTO address selected).
                        </small>
                      )}
                    </div>
                  </div>
                </section>
              )}

              {s.mode === "simulator" && s.snapshot.order && (
                <section className="drawer-card">
                  <h3>Invoice & packages</h3>
                  <dl className="op-details">
                    <div>
                      <dt>Invoice number</dt>
                      <dd>{s.snapshot.order.invoice_number}</dd>
                    </div>
                    <div>
                      <dt>Invoice date</dt>
                      <dd>{s.snapshot.order.invoice_date}</dd>
                    </div>
                    <div>
                      <dt>Payment mode</dt>
                      <dd>{s.snapshot.order.payment_mode.toUpperCase()}</dd>
                    </div>
                    <div>
                      <dt>Order value</dt>
                      <dd>{formatINR(s.snapshot.total_paise)}</dd>
                    </div>
                    {s.snapshot.order.ewaybill_no && (
                      <div>
                        <dt>E-waybill</dt>
                        <dd>{s.snapshot.order.ewaybill_no}</dd>
                      </div>
                    )}
                  </dl>
                  <h4>
                    Packages ({s.snapshot.order.packages?.length || 0})
                  </h4>
                  <ul className="drawer-plain-list">
                    {(s.snapshot.order.packages || []).map((p, idx) => (
                      <li key={idx}>
                        Box {idx + 1}: {p.weight} kg · {p.length} × {p.width} ×{" "}
                        {p.height} cm
                        {p.box_no ? ` · Case ${p.box_no}` : ""}
                      </li>
                    ))}
                  </ul>
                  <h4>Items ({s.snapshot.order.items?.length || 0})</h4>
                  <ul className="drawer-plain-list">
                    {(s.snapshot.order.items || []).map((item, idx) => (
                      <li key={idx}>
                        {item.name}
                        {item.sku ? ` (${item.sku})` : ""} × {item.quantity} · ₹
                        {item.price}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {data.openCases.length > 0 && (
                <section className="drawer-card">
                  <h3>Exception cases ({data.openCases.length})</h3>
                  <ul className="drawer-plain-list">
                    {data.openCases.map((c) => (
                      <li key={c.id}>
                        <strong>{c.kind.toUpperCase()}</strong> ·{" "}
                        <Badge status={c.status} /> · {c.reason}
                      </li>
                    ))}
                  </ul>
                  <Link href="/exceptions" className="text-link">
                    Open Exceptions desk →
                  </Link>
                </section>
              )}
            </div>
          )}

          {!loading && data && s && tab === "tracking" && (
            <div
              id="drawer-panel-tracking"
              role="tabpanel"
              aria-labelledby="drawer-tab-tracking"
              className="drawer-section-stack"
            >
              <TrackingProgress
                status={s.status}
                substatus={s.substatus}
                mode={s.mode}
                pickup_status={data.activePickup?.status}
                direction={s.direction}
                events={data.events}
              />
              {data.activeManifest && (
                <p className="field-help">
                  Manifest:{" "}
                  <Link className="text-link" href={`/warehouse/manifests/${data.activeManifest.id}`}>
                    {data.activeManifest.manifest_no} ({data.activeManifest.status})
                  </Link>
                  {data.activePickup && (
                    <> · Pickup {data.activePickup.pickup_ref} ({data.activePickup.status.replaceAll("_", " ")})</>
                  )}
                </p>
              )}

              {data.events.length === 0 ? (
                <p className="muted">
                  No tracking scans recorded for this shipment.
                </p>
              ) : (
                <ol className="event-list">
                  {data.events.map((ev) => (
                    <li key={ev.id}>
                      <Badge status={ev.status} label={trackingSubstatusLabel(ev.substatus || "", ev.status)} />{" "}
                      <strong>{ev.location || "Local hub"}</strong>
                      <time>
                        Occurred{" "}
                        {new Date(Number(ev.occurred_at)).toLocaleString(
                          "en-IN",
                          { timeZone: "Asia/Kolkata" },
                        )}{" "}
                        IST
                      </time>
                      <time>
                        Received{" "}
                        {new Date(Number(ev.received_at)).toLocaleString(
                          "en-IN",
                          { timeZone: "Asia/Kolkata" },
                        )}{" "}
                        IST
                      </time>
                      <p>{ev.note}</p>
                      <small>
                        {ev.event_key} · {ev.disposition}
                      </small>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}

          {!loading && data && s && tab === "notes" && (
            <div
              id="drawer-panel-notes"
              role="tabpanel"
              aria-labelledby="drawer-tab-notes"
              className="drawer-section-stack"
            >
              {editable ? (
                <form className="drawer-note-form" onSubmit={handleAddNote}>
                  <label className="op-field">
                    <span>Add internal shipment note *</span>
                    <textarea
                      required
                      rows={3}
                      maxLength={500}
                      placeholder="Record dispatch coordination, handover detail, or follow-up note…"
                      value={noteInput}
                      disabled={noteBusy}
                      onChange={(e) => setNoteInput(e.target.value)}
                    />
                  </label>
                  <div className="op-actions">
                    <button className="button" disabled={noteBusy}>
                      {noteBusy ? "Saving…" : "Save note"}
                    </button>
                    {noteStatus && (
                      <span className="muted" role="status">
                        {noteStatus}
                      </span>
                    )}
                  </div>
                  {noteError && (
                    <p role="alert" className="export-error">
                      {noteError}
                    </p>
                  )}
                </form>
              ) : (
                <p className="muted">
                  Read-only accounts can inspect shipment notes but cannot add
                  new entries.
                </p>
              )}

              {data.notes.length === 0 ? (
                <p className="muted">No internal notes on this shipment yet.</p>
              ) : (
                <ul className="drawer-notes-list">
                  {data.notes.map((item) => (
                    <li key={item.id} className="drawer-note-card">
                      <p>{item.note}</p>
                      <small className="muted">
                        {item.author_name} ({item.author_role}) ·{" "}
                        {new Date(item.created_at).toLocaleString("en-IN", {
                          timeZone: "Asia/Kolkata",
                        })}{" "}
                        IST
                      </small>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
