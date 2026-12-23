"use client";
import { OperationNotice } from "./operation-notice";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ClipboardList,
  Download,
  FileCheck2,
  Printer,
  RefreshCw,
  Truck,
} from "lucide-react";
import type {
  ManifestSummary,
  PickupRequestRecord,
} from "@/lib/handover";
import type { PickListResult, ShipmentDocumentRecord } from "@/lib/warehouse-docs";
import type { Customer, Warehouse } from "@/lib/orders";
import type { TripSummary } from "@/lib/trips";
import { businessDate, customerLabel } from "@/lib/order-format";
import { formatINR, simulationNotice } from "@/lib/shipping-format";
import { operation } from "./operations-forms";
import { Badge } from "./ui";

export type EligibleHandoverShipment = {
  id: string;
  awb: string;
  reference: string;
  carrier: string;
  service: string;
  customer_id: string;
  customer: string;
  effective_warehouse_id: string;
  effective_warehouse_name: string;
  payment_mode: string;
  status: string;
  manifest_status: string;
  created_date: string;
};

export function WarehouseWorkbench({
  initialTab = "picklists",
  editable,
  customers,
  warehouses,
  trips,
  shipments,
  manifests,
  pickups,
  pickListHistory,
}: {
  initialTab?: "picklists" | "manifests" | "pickups";
  editable: boolean;
  customers: Customer[];
  warehouses: Warehouse[];
  trips: TripSummary[];
  shipments: EligibleHandoverShipment[];
  manifests: ManifestSummary[];
  pickups: PickupRequestRecord[];
  pickListHistory: ShipmentDocumentRecord[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"picklists" | "manifests" | "pickups">(initialTab);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [statusMsg, setStatusMsg] = useState("");

  // --- Tab 1: Pick List state ---
  const [pickWarehouseId, setPickWarehouseId] = useState("");
  const [pickCustomerId, setPickCustomerId] = useState("");
  const [pickTripId, setPickTripId] = useState("");
  const [pickFrom, setPickFrom] = useState("");
  const [pickTo, setPickTo] = useState("");
  const [pickSelectedShipments, setPickSelectedShipments] = useState<string[]>([]);
  const [pickShipSearch, setPickShipSearch] = useState("");
  const [pickResult, setPickResult] = useState<PickListResult | null>(null);

  // --- Tab 2: Manifest state ---
  const [mnfWarehouseId, setMnfWarehouseId] = useState("");
  const [mnfCarrier, setMnfCarrier] = useState("");
  const [mnfCustomerId, setMnfCustomerId] = useState("");
  const [mnfPickupDate, setMnfPickupDate] = useState(businessDate());
  const [mnfNotes, setMnfNotes] = useState("");
  const [mnfSelected, setMnfSelected] = useState<string[]>([]);
  const [voidReasons, setVoidReasons] = useState<Record<string, string>>({});

  // --- Tab 3: Pickup state ---
  const [pkuManifestId, setPkuManifestId] = useState("");
  const [pkuDate, setPkuDate] = useState(businessDate());
  const [pkuStart, setPkuStart] = useState("10:00");
  const [pkuEnd, setPkuEnd] = useState("17:00");
  const [pkuContactName, setPkuContactName] = useState("");
  const [pkuContactPhone, setPkuContactPhone] = useState("");
  const [pkuNotes, setPkuNotes] = useState("");
  const [pkuRequestKey, setPkuRequestKey] = useState(
    () => `pku_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
  );
  const [pkuActionNotes, setPkuActionNotes] = useState<Record<string, string>>({});
  const [pkuReschedDate, setPkuReschedDate] = useState<Record<string, string>>({});

  const unmanifestedShipments = shipments.filter((s) => {
    if (s.manifest_status === "draft" || s.manifest_status === "finalized") return false;
    if (mnfWarehouseId && s.effective_warehouse_id !== mnfWarehouseId) return false;
    if (mnfCarrier && s.carrier !== mnfCarrier) return false;
    if (mnfCustomerId && s.customer_id !== mnfCustomerId) return false;
    return true;
  });

  const finalizedManifests = manifests.filter((m) => m.status === "finalized");
  const distinctCarriers = [...new Set(shipments.map((s) => s.carrier))].sort();

  async function runGeneratePickList(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setStatusMsg("");
    try {
      const payload: Record<string, unknown> = {
        warehouse_id: pickWarehouseId || undefined,
        customer_id: pickCustomerId || undefined,
        from: pickFrom || undefined,
        to: pickTo || undefined,
      };
      if (pickSelectedShipments.length > 0) {
        payload.shipment_ids = pickSelectedShipments;
      } else if (pickTripId) {
        payload.trip_id = pickTripId;
      }
      const res = await operation<PickListResult>("pick_list_generate", payload);
      setPickResult(res);
      setStatusMsg(
        `Pick list ${res.ref_code} generated for ${res.warehouse_name}: ${res.order_count} order(s), ${res.total_units} unit(s), ${res.consolidated.length} SKU group(s).`,
      );
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function downloadPickCsv() {
    if (!pickResult) return;
    const blob = new Blob([pickResult.csv_content], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${pickResult.ref_code}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function runCreateManifest(finalize: boolean) {
    if (!mnfSelected.length) {
      setError("Select at least one eligible unmanifested shipment.");
      return;
    }
    setBusy(true);
    setError("");
    setStatusMsg("");
    try {
      const res = await operation<{ message: string; id: string }>(
        "manifest_create",
        {
          shipment_ids: mnfSelected,
          pickup_date: mnfPickupDate,
          notes: mnfNotes,
          finalize,
        },
      );
      setMnfSelected([]);
      setMnfNotes("");
      setStatusMsg(res.message);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function runManifestAction(
    action: "manifest_finalize" | "manifest_reprint" | "manifest_void" | "manifest_replace",
    manifest: ManifestSummary,
  ) {
    if (action === "manifest_void" &&
        !window.confirm(`Void manifest ${manifest.manifest_no}? This removes it from active handovers.`)) return;
    if (action === "manifest_replace" &&
        !window.confirm(`Replace manifest ${manifest.manifest_no}? Use the replacement for future handovers.`)) return;
    setBusy(true);
    setError("");
    setStatusMsg("");
    try {
      const reason = (voidReasons[manifest.id] || "").trim();
      const res = await operation<{ message: string }>(action, {
        id: manifest.id,
        revision: manifest.revision,
        reason: reason || undefined,
      });
      setStatusMsg(res.message);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function runCreatePickup(e: React.FormEvent) {
    e.preventDefault();
    if (!pkuManifestId) {
      setError("Choose a finalized manifest to schedule a simulated pickup.");
      return;
    }
    setBusy(true);
    setError("");
    setStatusMsg("");
    try {
      const res = await operation<{ message: string; replayed: boolean }>(
        "pickup_create",
        {
          request_key: pkuRequestKey,
          manifest_id: pkuManifestId,
          pickup_date: pkuDate,
          window_start: pkuStart,
          window_end: pkuEnd,
          contact_name: pkuContactName || undefined,
          contact_phone: pkuContactPhone || undefined,
          notes: pkuNotes,
          submit: true,
        },
      );
      setStatusMsg(res.message);
      setPkuManifestId("");
      setPkuNotes("");
      setPkuRequestKey(
        `pku_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      );
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function runPickupTransition(
    pickup: PickupRequestRecord,
    nextStatus: string,
  ) {
    if (nextStatus === "cancelled" &&
        !window.confirm(`Cancel pickup ${pickup.pickup_ref}? This ends the simulated pickup request.`)) return;
    if (nextStatus === "missed" &&
        !window.confirm(`Record pickup ${pickup.pickup_ref} as missed and open a pickup exception?`)) return;
    setBusy(true);
    setError("");
    setStatusMsg("");
    try {
      const note = (pkuActionNotes[pickup.id] || "").trim();
      const res = await operation<{ message: string }>("pickup_transition", {
        id: pickup.id,
        revision: pickup.revision,
        status: nextStatus,
        note: note || undefined,
        pickup_date:
          nextStatus === "rescheduled"
            ? pkuReschedDate[pickup.id] || pickup.pickup_date
            : undefined,
      });
      setStatusMsg(res.message);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="drawer-section-stack">
      <p className="notice">{simulationNotice}</p>

      <div className="mode-switch-bar" role="tablist" aria-label="Warehouse handover modules">
        <button
          type="button"
          role="tab"
          aria-selected={tab === "picklists"}
          className={`mode-pill ${tab === "picklists" ? "active" : ""}`}
          onClick={() => {
            setTab("picklists");
            setError("");
            setStatusMsg("");
          }}
        >
          <ClipboardList size={15} aria-hidden="true" /> 1. Pick Lists ({pickListHistory.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "manifests"}
          className={`mode-pill ${tab === "manifests" ? "active" : ""}`}
          onClick={() => {
            setTab("manifests");
            setError("");
            setStatusMsg("");
          }}
        >
          <FileCheck2 size={15} aria-hidden="true" /> 2. Handover Manifests ({manifests.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "pickups"}
          className={`mode-pill ${tab === "pickups" ? "active" : ""}`}
          onClick={() => {
            setTab("pickups");
            setError("");
            setStatusMsg("");
          }}
        >
          <Truck size={15} aria-hidden="true" /> 3. Pickup Scheduling ({pickups.length})
        </button>
      </div>

      <OperationNotice message={error} tone="error" />
      <OperationNotice message={statusMsg} />

      {/* TAB 1: WAREHOUSE PICK LISTS (AUDIT ID 31) */}
      {tab === "picklists" && (
        <section className="card op-panel" aria-label="Warehouse pick lists">
          <h2>Generate pickup-scoped warehouse pick list</h2>
          <p className="muted">
            Uses each booked shipment&apos;s effective pickup warehouse snapshot.
            Cancelled and held orders are excluded automatically. Pick lists do
            not represent live stock confirmation.
          </p>

          {editable ? (
            <form onSubmit={runGeneratePickList} className="drawer-section-stack">
              <div className="op-grid three">
                <label className="op-field">
                  Effective pickup warehouse
                  <select
                    value={pickWarehouseId}
                    onChange={(e) => setPickWarehouseId(e.target.value)}
                  >
                    <option value="">Infer from selection / trip</option>
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} · {w.code}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="op-field">
                  Customer
                  <select
                    value={pickCustomerId}
                    onChange={(e) => setPickCustomerId(e.target.value)}
                  >
                    <option value="">Infer from selection</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {customerLabel(c)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="op-field">
                  From customer trip (optional)
                  <select
                    value={pickTripId}
                    onChange={(e) => setPickTripId(e.target.value)}
                  >
                    <option value="">Use warehouse/date or selected shipments</option>
                    {trips.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.code} · {t.name} ({t.total_orders} orders)
                      </option>
                    ))}
                  </select>
                </label>
                <label className="op-field">
                  From date (optional)
                  <input
                    type="date"
                    value={pickFrom}
                    onChange={(e) => setPickFrom(e.target.value)}
                  />
                </label>
                <label className="op-field">
                  To date (optional)
                  <input
                    type="date"
                    value={pickTo}
                    onChange={(e) => setPickTo(e.target.value)}
                  />
                </label>
              </div>

              {shipments.length > 0 && (
                <details className="filter-panel">
                  <summary>
                    Or select specific active shipments ({pickSelectedShipments.length} selected · {shipments.length} loaded)
                  </summary>
                  <div style={{ margin: "0.5rem 0" }}>
                    <input
                      type="search"
                      placeholder="Filter loaded shipments by AWB, order ref, customer or carrier…"
                      value={pickShipSearch}
                      onChange={(e) => setPickShipSearch(e.target.value)}
                    />
                  </div>
                  <div className="table-scroll">
                    <table>
                      <thead>
                        <tr>
                          <th>Pick</th>
                          <th>AWB / Ref</th>
                          <th>Customer</th>
                          <th>Effective pickup</th>
                          <th>Carrier</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shipments
                          .filter((s) => {
                            if (!pickShipSearch.trim()) return true;
                            const q = pickShipSearch.trim().toLowerCase();
                            return (
                              s.awb.toLowerCase().includes(q) ||
                              s.reference.toLowerCase().includes(q) ||
                              s.customer.toLowerCase().includes(q) ||
                              s.carrier.toLowerCase().includes(q)
                            );
                          })
                          .map((s) => (
                          <tr key={s.id}>
                            <td>
                              <input
                                type="checkbox"
                                aria-label={`Include ${s.awb} in pick list`}
                                checked={pickSelectedShipments.includes(s.id)}
                                onChange={() =>
                                  setPickSelectedShipments((prev) =>
                                    prev.includes(s.id)
                                      ? prev.filter((x) => x !== s.id)
                                      : [...prev, s.id],
                                  )
                                }
                              />
                            </td>
                            <td>
                              <strong>{s.awb}</strong> · {s.reference}
                            </td>
                            <td>{s.customer}</td>
                            <td>{s.effective_warehouse_name || s.effective_warehouse_id}</td>
                            <td>{s.carrier}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </details>
              )}

              <div className="op-actions">
                <button className="button" disabled={busy}>
                  {busy ? "Generating…" : "Generate pick list"}
                </button>
              </div>
            </form>
          ) : (
            <p className="muted">Read-only viewer access. Pick lists cannot be generated.</p>
          )}

          {pickResult && (
            <div className="print-sheet" style={{ marginTop: "1rem" }}>
              <div className="print-warning">{pickResult.disclaimer}</div>
              <div className="trips-header no-print">
                <div>
                  <h3>
                    Pick List {pickResult.ref_code} · {pickResult.warehouse_name} ({pickResult.warehouse_code})
                  </h3>
                  <p className="muted">
                    Customer: {pickResult.customer_name} · {pickResult.order_count} order(s) ·{" "}
                    {pickResult.shipment_count} booked shipment(s) · {pickResult.total_units} total unit(s)
                  </p>
                </div>
                <div className="op-actions">
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => window.print()}
                  >
                    <Printer size={14} aria-hidden="true" /> Print / Save PDF
                  </button>
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={downloadPickCsv}
                  >
                    <Download size={14} aria-hidden="true" /> Download CSV
                  </button>
                </div>
              </div>

              <h4>A. Consolidated SKU Picking Table ({pickResult.consolidated.length})</h4>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>SKU</th>
                      <th>Product Name</th>
                      <th>HSN</th>
                      <th>Required Qty</th>
                      <th>Order Refs</th>
                      <th>AWBs</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pickResult.consolidated.map((row, idx) => (
                      <tr key={idx}>
                        <td><code>{row.sku}</code></td>
                        <td>{row.product_name}</td>
                        <td>{row.hsn || "—"}</td>
                        <td><strong>{row.total_qty}</strong></td>
                        <td>{row.order_references.join(", ")}</td>
                        <td>{row.shipment_awbs.join(", ") || "Unbooked"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <h4>B. Order-Wise Picking Breakdown ({pickResult.order_wise.length})</h4>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Order Ref</th>
                      <th>AWB / Parcel Ref</th>
                      <th>Items</th>
                      <th>Notes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pickResult.order_wise.map((o) => (
                      <tr key={o.order_id}>
                        <td><strong>{o.order_reference}</strong></td>
                        <td>{o.awb || "Unbooked"}{o.parcel_reference ? ` · ${o.parcel_reference}` : ""}</td>
                        <td>
                          {o.items.map((it, i) => (
                            <div key={i}>
                              {it.sku || "(No SKU)"} · {it.name} × <strong>{it.quantity}</strong>
                            </div>
                          ))}
                        </td>
                        <td>{o.notes || "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {pickResult.exceptions.length > 0 && (
                <>
                  <h4>C. Missing / Incomplete Product Data Exceptions ({pickResult.exceptions.length})</h4>
                  <ul className="export-error">
                    {pickResult.exceptions.map((ex, i) => (
                      <li key={i}>
                        <strong>{ex.order_reference}</strong> ({ex.item_name}): {ex.issue}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </div>
          )}

          {pickListHistory.length > 0 && (
            <details className="filter-panel" style={{ marginTop: "1rem" }}>
              <summary>Recent pick list generation history ({pickListHistory.length})</summary>
              <ul>
                {pickListHistory.map((h) => (
                  <li key={h.id}>
                    <strong>{h.ref_code}</strong> · {String(h.payload.warehouse_name || "")} ·{" "}
                    {String(h.payload.order_count || 0)} orders · {String(h.payload.total_units || 0)} units ·{" "}
                    {h.created_by_name} ·{" "}
                    {new Date(h.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} IST
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {/* TAB 2: HANDOVER MANIFESTS (AUDIT ID 34B) */}
      {tab === "manifests" && (
        <div className="drawer-section-stack">
          {editable && (
            <section className="card op-panel" aria-label="Create handover manifest">
              <h2>Create handover manifest</h2>
              <p className="muted">
                Group confirmed unmanifested simulator shipments sharing the same
                customer, effective pickup warehouse, and carrier. A shipment can
                belong to at most one active manifest.
              </p>

              <div className="op-grid three">
                <label className="op-field">
                  Filter warehouse
                  <select
                    value={mnfWarehouseId}
                    onChange={(e) => {
                      setMnfWarehouseId(e.target.value);
                      setMnfSelected([]);
                    }}
                  >
                    <option value="">All warehouses</option>
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} · {w.code}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="op-field">
                  Filter carrier
                  <select
                    value={mnfCarrier}
                    onChange={(e) => {
                      setMnfCarrier(e.target.value);
                      setMnfSelected([]);
                    }}
                  >
                    <option value="">All carriers</option>
                    {distinctCarriers.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="op-field">
                  Filter customer
                  <select
                    value={mnfCustomerId}
                    onChange={(e) => {
                      setMnfCustomerId(e.target.value);
                      setMnfSelected([]);
                    }}
                  >
                    <option value="">All customers</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {customerLabel(c)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="op-field">
                  Pickup date (IST)
                  <input
                    type="date"
                    value={mnfPickupDate}
                    onChange={(e) => setMnfPickupDate(e.target.value)}
                  />
                </label>
                <label className="op-field">
                  Handover notes
                  <input
                    value={mnfNotes}
                    maxLength={250}
                    placeholder="Bay / gate instructions"
                    onChange={(e) => setMnfNotes(e.target.value)}
                  />
                </label>
              </div>

              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Select</th>
                      <th>AWB</th>
                      <th>Order Ref</th>
                      <th>Customer</th>
                      <th>Effective Pickup</th>
                      <th>Carrier</th>
                      <th>Payment</th>
                    </tr>
                  </thead>
                  <tbody>
                    {unmanifestedShipments.map((s) => (
                      <tr key={s.id}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Select ${s.awb} for manifest`}
                            checked={mnfSelected.includes(s.id)}
                            onChange={() =>
                              setMnfSelected((prev) =>
                                prev.includes(s.id)
                                  ? prev.filter((x) => x !== s.id)
                                  : [...prev, s.id],
                              )
                            }
                          />
                        </td>
                        <td><strong>{s.awb}</strong></td>
                        <td>{s.reference}</td>
                        <td>{s.customer}</td>
                        <td>{s.effective_warehouse_name || s.effective_warehouse_id}</td>
                        <td>{s.carrier}</td>
                        <td>{s.payment_mode.toUpperCase()}</td>
                      </tr>
                    ))}
                    {unmanifestedShipments.length === 0 && (
                      <tr>
                        <td colSpan={7} className="muted">
                          No unmanifested eligible simulator shipments match these filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              <div className="op-actions">
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={busy || mnfSelected.length === 0}
                  onClick={() => void runCreateManifest(false)}
                >
                  Save draft manifest ({mnfSelected.length})
                </button>
                <button
                  type="button"
                  className="button"
                  disabled={busy || mnfSelected.length === 0}
                  onClick={() => void runCreateManifest(true)}
                >
                  Create &amp; finalize manifest ({mnfSelected.length})
                </button>
              </div>
            </section>
          )}

          <section className="card op-panel" aria-label="Manifest ledger">
            <h2>Handover manifests ({manifests.length})</h2>
            <div className="trips-grid">
              {manifests.map((m) => (
                <article key={m.id} className="trip-card">
                  <div className="trip-card-top">
                    <div>
                      <strong>{m.manifest_no}</strong> · {m.carrier}
                      <div className="muted">
                        {m.customer_name} · {m.warehouse_name} ({m.warehouse_code}) · Pickup {m.pickup_date}
                      </div>
                    </div>
                    <Badge status={m.status} />
                  </div>
                  <p className="muted">
                    {m.shipment_count} shipment(s) · {m.parcel_count} parcel(s) ·{" "}
                    {m.total_weight_kg.toFixed(3)} kg · COD {formatINR(m.cod_paise)}
                    {m.replaces_id ? " · Replacement manifest" : ""}
                    {m.replaced_by_id ? " · Superseded" : ""}
                  </p>
                  <div className="op-actions">
                    <Link
                      className="button button-secondary"
                      href={`/warehouse/manifests/${m.id}`}
                    >
                      View &amp; print manifest
                    </Link>
                    {editable && m.status === "draft" && (
                      <button
                        type="button"
                        className="button"
                        disabled={busy}
                        onClick={() => void runManifestAction("manifest_finalize", m)}
                      >
                        Finalize &amp; freeze
                      </button>
                    )}
                    {editable && m.status === "finalized" && (
                      <button
                        type="button"
                        className="button button-secondary"
                        disabled={busy}
                        onClick={() => void runManifestAction("manifest_reprint", m)}
                      >
                        Record reprint
                      </button>
                    )}
                  </div>
                  {editable && (m.status === "draft" || m.status === "finalized") && (
                    <div className="order-filters" style={{ marginTop: "0.5rem" }}>
                      <input
                        placeholder="Reason to void or replace"
                        value={voidReasons[m.id] || ""}
                        onChange={(e) =>
                          setVoidReasons((prev) => ({ ...prev, [m.id]: e.target.value }))
                        }
                      />
                      <button
                        type="button"
                        className="button button-secondary"
                        disabled={busy || !(voidReasons[m.id] || "").trim()}
                        onClick={() => void runManifestAction("manifest_void", m)}
                      >
                        Void manifest
                      </button>
                      {m.status === "finalized" && (
                        <button
                          type="button"
                          className="button button-secondary"
                          disabled={busy || !(voidReasons[m.id] || "").trim()}
                          onClick={() => void runManifestAction("manifest_replace", m)}
                        >
                          Supersede &amp; replace
                        </button>
                      )}
                    </div>
                  )}
                </article>
              ))}
              {manifests.length === 0 && (
                <p className="muted">No handover manifests created yet.</p>
              )}
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: SIMULATED PICKUP SCHEDULING (AUDIT ID 35) */}
      {tab === "pickups" && (
        <div className="drawer-section-stack">
          {editable && (
            <section className="card op-panel" aria-label="Schedule local pickup">
              <h2>Schedule local courier pickup (Simulated)</h2>
              <p className="muted">
                Pickup scheduling requests courier collection from your pickup
                warehouse (distinct from recipient appointment delivery).
                Submitting a request never marks parcels collected automatically.
              </p>
              <form onSubmit={runCreatePickup} className="drawer-section-stack">
                <div className="op-grid three">
                  <label className="op-field">
                    Finalized manifest *
                    <select
                      required
                      value={pkuManifestId}
                      onChange={(e) => setPkuManifestId(e.target.value)}
                    >
                      <option value="">Choose finalized manifest…</option>
                      {finalizedManifests.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.manifest_no} · {m.carrier} · {m.warehouse_name} ({m.shipment_count} shipments)
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="op-field">
                    Pickup date (IST) *
                    <input
                      type="date"
                      required
                      value={pkuDate}
                      onChange={(e) => setPkuDate(e.target.value)}
                    />
                  </label>
                  <label className="op-field">
                    Window start *
                    <input
                      type="time"
                      required
                      value={pkuStart}
                      onChange={(e) => setPkuStart(e.target.value)}
                    />
                  </label>
                  <label className="op-field">
                    Window end *
                    <input
                      type="time"
                      required
                      value={pkuEnd}
                      onChange={(e) => setPkuEnd(e.target.value)}
                    />
                  </label>
                  <label className="op-field">
                    Warehouse contact name (optional — defaults to warehouse)
                    <input
                      maxLength={80}
                      value={pkuContactName}
                      onChange={(e) => setPkuContactName(e.target.value)}
                    />
                  </label>
                  <label className="op-field">
                    Warehouse contact phone (optional)
                    <input
                      maxLength={16}
                      value={pkuContactPhone}
                      onChange={(e) => setPkuContactPhone(e.target.value)}
                    />
                  </label>
                </div>
                <label className="op-field">
                  Pickup notes
                  <input
                    maxLength={250}
                    placeholder="Dock number, security desk instructions"
                    value={pkuNotes}
                    onChange={(e) => setPkuNotes(e.target.value)}
                  />
                </label>
                <div className="op-actions">
                  <button className="button" disabled={busy || !pkuManifestId}>
                    {busy ? "Submitting…" : "Submit local pickup request"}
                  </button>
                </div>
              </form>
            </section>
          )}

          <section className="card op-panel" aria-label="Pickup request history">
            <h2>Pickup requests ({pickups.length})</h2>
            <div className="trips-grid">
              {pickups.map((p) => (
                <article key={p.id} className="trip-card">
                  <div className="trip-card-top">
                    <div>
                      <strong>{p.pickup_ref}</strong> · {p.carrier}
                      <div className="muted">
                        {p.customer_name} · {p.warehouse_name}
                        {p.manifest_no ? ` · Manifest ${p.manifest_no}` : ""}
                      </div>
                    </div>
                    <Badge status={p.status} />
                  </div>
                  <p className="muted">
                    {p.pickup_date} · {p.window_start}–{p.window_end} IST · {p.parcel_count} parcel(s) ·{" "}
                    {p.total_weight_kg.toFixed(3)} kg · Contact {p.contact_name} ({p.contact_phone})
                  </p>
                  {p.npr_case_ids.length > 0 && (
                    <p className="field-help">
                      Linked NPR exception case(s): {p.npr_case_ids.length} ·{" "}
                      <Link className="text-link" href="/exceptions?queue=npr">
                        Open NPR queue →
                      </Link>
                    </p>
                  )}

                  {editable && !["cancelled", "collected"].includes(p.status) && (
                    <div className="drawer-section-stack" style={{ marginTop: "0.5rem" }}>
                      <div className="order-filters">
                        <input
                          placeholder="Reason / note (required for reject, cancel, missed)"
                          value={pkuActionNotes[p.id] || ""}
                          onChange={(e) =>
                            setPkuActionNotes((prev) => ({ ...prev, [p.id]: e.target.value }))
                          }
                        />
                        <input
                          type="date"
                          aria-label={`Reschedule date for ${p.pickup_ref}`}
                          value={pkuReschedDate[p.id] || p.pickup_date}
                          onChange={(e) =>
                            setPkuReschedDate((prev) => ({ ...prev, [p.id]: e.target.value }))
                          }
                        />
                      </div>
                      <div className="op-actions">
                        {p.status === "draft" && (
                          <button
                            type="button"
                            className="button"
                            disabled={busy}
                            onClick={() => void runPickupTransition(p, "requested")}
                          >
                            Submit pickup request
                          </button>
                        )}
                        {(p.status === "requested" || p.status === "rescheduled") && (
                          <>
                            <button
                              type="button"
                              className="button"
                              disabled={busy}
                              onClick={() => void runPickupTransition(p, "simulated_accepted")}
                            >
                              Simulate Accepted
                            </button>
                            <button
                              type="button"
                              className="button button-secondary"
                              disabled={busy}
                              onClick={() => void runPickupTransition(p, "simulated_rejected")}
                            >
                              Simulate Rejected
                            </button>
                          </>
                        )}
                        {(p.status === "simulated_accepted" || p.status === "rescheduled") && (
                          <>
                            <button
                              type="button"
                              className="button"
                              disabled={busy}
                              onClick={() => void runPickupTransition(p, "collected")}
                            >
                              Mark Collected (Picked Up)
                            </button>
                            <button
                              type="button"
                              className="button button-secondary"
                              disabled={busy}
                              onClick={() => void runPickupTransition(p, "missed")}
                            >
                              Record Missed Pickup (NPR)
                            </button>
                          </>
                        )}
                        {p.status !== "draft" && (
                          <button
                            type="button"
                            className="button button-secondary"
                            disabled={busy}
                            onClick={() => void runPickupTransition(p, "rescheduled")}
                          >
                            <RefreshCw size={13} aria-hidden="true" /> Reschedule
                          </button>
                        )}
                        <button
                          type="button"
                          className="button button-secondary"
                          disabled={busy}
                          onClick={() => void runPickupTransition(p, "cancelled")}
                        >
                          Cancel pickup
                        </button>
                      </div>
                    </div>
                  )}

                  <details className="filter-panel" style={{ marginTop: "0.5rem" }}>
                    <summary>History ({p.history.length})</summary>
                    <ul>
                      {p.history.map((h) => (
                        <li key={h.id}>
                          <strong>{h.status.replaceAll("_", " ")}</strong> · {h.note} · {h.user_name}
                        </li>
                      ))}
                    </ul>
                  </details>
                </article>
              ))}
              {pickups.length === 0 && (
                <p className="muted">No local pickup requests scheduled yet.</p>
              )}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
