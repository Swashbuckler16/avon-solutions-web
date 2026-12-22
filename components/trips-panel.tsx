"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FolderKanban, Plus, RefreshCw, X } from "lucide-react";
import type { TripSummary, TripMemberRow, TripHistoryRow } from "@/lib/trips";
import { operation } from "./operations-forms";
import { Badge } from "./ui";

type CustomerOption = { id: string; name: string };
type TripDetailPayload = {
  trip: TripSummary;
  members: TripMemberRow[];
  history: TripHistoryRow[];
};

export function TripsPanel({
  trips,
  customers,
  activeCustomerId,
  activeTripId,
  editable,
  selectedOrderIds,
  onClearSelection,
}: {
  trips: TripSummary[];
  customers: CustomerOption[];
  activeCustomerId: string | null;
  activeTripId: string;
  editable: boolean;
  selectedOrderIds: string[];
  onClearSelection?: () => void;
}) {
  const router = useRouter();
  const [createOpen, setCreateOpen] = useState(false);
  const [customerId, setCustomerId] = useState(
    activeCustomerId || customers[0]?.id || "",
  );
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [notes, setNotes] = useState("");
  const [includeSelected, setIncludeSelected] = useState(true);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [inspectId, setInspectId] = useState<string | null>(null);
  const [showAllTrips, setShowAllTrips] = useState(false);
  const [detail, setDetail] = useState<TripDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const activeInspectRef = useRef<string | null>(null);
  const detailSeqRef = useRef(0);

  function closeInspect() {
    activeInspectRef.current = null;
    detailSeqRef.current++;
    setInspectId(null);
    setDetail(null);
    setDetailLoading(false);
    setDetailError("");
  }

  async function loadTripDetail(id: string) {
    const seq = ++detailSeqRef.current;
    activeInspectRef.current = id;
    setInspectId(id);
    setDetailLoading(true);
    setDetailError("");
    try {
      const response = await fetch(`/api/trips/${encodeURIComponent(id)}`, {
        cache: "no-store",
      });
      const json = await response.json();
      if (detailSeqRef.current !== seq || activeInspectRef.current !== id) return;
      if (!response.ok) throw new Error(json.error || "Unable to load trip.");
      setDetail(json as TripDetailPayload);
    } catch (err) {
      if (detailSeqRef.current !== seq || activeInspectRef.current !== id) return;
      setDetail(null);
      setDetailError((err as Error).message);
    } finally {
      if (detailSeqRef.current === seq && activeInspectRef.current === id) {
        setDetailLoading(false);
      }
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const result = await operation<{
        id: string;
        code: string;
        message: string;
        results: { reference: string; status: string; message: string }[];
      }>("trip_create", {
        customer_id: activeCustomerId || customerId,
        code,
        name,
        notes,
        order_ids: includeSelected ? selectedOrderIds : [],
      });
      const rejected = result.results.filter((r) => r.status === "rejected");
      const added = result.results.filter((r) => r.status === "added");
      setMessage(
        `${result.message}${added.length ? ` Added ${added.length} order(s).` : ""}${rejected.length ? ` ${rejected.length} skipped (${rejected.map((r) => `${r.reference}: ${r.message}`).join("; ")}).` : ""}`,
      );
      setCode("");
      setName("");
      setNotes("");
      setCreateOpen(false);
      if (includeSelected && added.length && onClearSelection) {
        onClearSelection();
      }
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleStatusChange(
    trip: TripSummary,
    nextStatus: "open" | "closed" | "archived",
  ) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await operation<{ message: string }>("trip_status", {
        trip_id: trip.id,
        status: nextStatus,
        revision: trip.revision,
      });
      setMessage(res.message);
      router.refresh();
      if (activeInspectRef.current === trip.id) await loadTripDetail(trip.id);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveMember(tripId: string, orderId: string) {
    setBusy(true);
    setError("");
    try {
      const res = await operation<{ message: string }>("trip_remove_order", {
        trip_id: tripId,
        order_id: orderId,
      });
      setMessage(res.message);
      router.refresh();
      if (activeInspectRef.current === tripId) await loadTripDetail(tripId);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="trips-panel" aria-label="Trip management">
      <div className="trips-header">
        <div>
          <h3>
            <FolderKanban size={16} aria-hidden="true" /> Customer dispatch trips{" "}
            <span className="count-pill">{trips.length}</span>
          </h3>
          <p className="muted">
            Group customer orders into dispatch runs. Trips are planning batches,
            separate from carrier handover manifests (Phase 3).
          </p>
        </div>
        {editable && (
          <button
            type="button"
            className="button button-secondary"
            aria-expanded={createOpen}
            onClick={() => {
              setCreateOpen((open) => !open);
              setError("");
            }}
          >
            <Plus size={15} aria-hidden="true" />
            {createOpen ? "Close trip form" : "New trip"}
          </button>
        )}
      </div>

      {createOpen && editable && (
        <form className="trip-create-form" onSubmit={handleCreate}>
          {!activeCustomerId && (
            <label className="op-field">
              <span>Customer *</span>
              <select
                required
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label className="op-field">
            <span>Trip name *</span>
            <input
              required
              maxLength={80}
              placeholder="e.g. Morning Mumbai Dispatch"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="op-field">
            <span>Trip ID (optional, auto-generated if blank)</span>
            <input
              maxLength={40}
              placeholder="e.g. TRP-MUM-01"
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
          <label className="op-field">
            <span>Notes</span>
            <input
              maxLength={300}
              placeholder="Optional dispatch notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </label>
          {selectedOrderIds.length > 0 && (
            <label className="check-label">
              <input
                type="checkbox"
                checked={includeSelected}
                onChange={(e) => setIncludeSelected(e.target.checked)}
              />
              Assign {selectedOrderIds.length} selected order
              {selectedOrderIds.length === 1 ? "" : "s"} to this trip
            </label>
          )}
          <div className="op-actions">
            <button className="button" disabled={busy}>
              {busy ? "Creating…" : "Create trip"}
            </button>
          </div>
        </form>
      )}

      {error && (
        <p role="alert" className="export-error">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="op-message">
          {message}
        </p>
      )}

      {trips.length === 0 ? (
        <p className="muted">
          No customer trips yet. Create a trip to group orders for bulk lookup
          and dispatch planning.
        </p>
      ) : (
        <>
          <div className="trips-grid">
            {(showAllTrips ? trips : trips.slice(0, 12)).map((trip) => {
            const isFiltered = activeTripId === trip.id;
            return (
              <article
                key={trip.id}
                className={`trip-card ${isFiltered ? "is-active" : ""}`}
              >
                <div className="trip-card-top">
                  <div>
                    <Link
                      href={isFiltered ? "/orders" : `/orders?trip=${trip.id}`}
                      className="order-reference"
                    >
                      {trip.code}
                    </Link>
                    <strong>{trip.name}</strong>
                    {!activeCustomerId && (
                      <small className="muted">{trip.customer_name}</small>
                    )}
                  </div>
                  <Badge status={trip.status} />
                </div>
                <div className="trip-counts">
                  <span>{trip.total_orders} orders</span>
                  <span>{trip.ready_orders} ready</span>
                  {trip.held_orders > 0 && <span>{trip.held_orders} held</span>}
                  {trip.shipped_orders > 0 && (
                    <span>{trip.shipped_orders} with shipments</span>
                  )}
                  {trip.cancelled_orders > 0 && (
                    <span>{trip.cancelled_orders} cancelled</span>
                  )}
                </div>
                <div className="trip-card-actions">
                  <Link
                    href={isFiltered ? "/orders" : `/orders?trip=${trip.id}`}
                    className="text-link"
                  >
                    {isFiltered ? "Clear filter" : "Filter orders"}
                  </Link>
                  {editable && trip.total_orders > 0 && (
                    <Link
                      href={`/shipments/new?trip=${trip.id}`}
                      className="text-link"
                    >
                      Ship in Composer
                    </Link>
                  )}
                  <button
                    type="button"
                    className="text-link"
                    onClick={() => void loadTripDetail(trip.id)}
                  >
                    Members & history
                  </button>
                  {editable && trip.status === "open" && (
                    <button
                      type="button"
                      className="text-link"
                      disabled={busy}
                      onClick={() => void handleStatusChange(trip, "closed")}
                    >
                      Close
                    </button>
                  )}
                  {editable && trip.status !== "open" && (
                    <button
                      type="button"
                      className="text-link"
                      disabled={busy}
                      onClick={() => void handleStatusChange(trip, "open")}
                    >
                      Reopen
                    </button>
                  )}
                </div>
              </article>
            );
          })}
          </div>
          {trips.length > 12 && (
            <div>
              <button
                type="button"
                className="text-link"
                onClick={() => setShowAllTrips((all) => !all)}
              >
                {showAllTrips
                  ? "Show fewer trips"
                  : `Show all ${trips.length} trips`}
              </button>
            </div>
          )}
        </>
      )}

      {inspectId && (
        <div
          className="trip-detail-box"
          role="region"
          aria-label="Trip membership and history"
        >
          <div className="trip-detail-head">
            <div>
              <h4>
                {detail
                  ? `${detail.trip.code} · ${detail.trip.name}`
                  : "Trip details"}
              </h4>
              {detail?.trip.notes && (
                <p className="muted">{detail.trip.notes}</p>
              )}
            </div>
            <div className="op-actions">
              <button
                type="button"
                className="icon-button"
                aria-label="Refresh trip details"
                onClick={() => void loadTripDetail(inspectId)}
              >
                <RefreshCw size={15} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="Close trip details"
                onClick={closeInspect}
              >
                <X size={16} />
              </button>
            </div>
          </div>
          {detailLoading && <p className="muted">Loading trip membership…</p>}
          {detailError && (
            <p role="alert" className="export-error">
              {detailError}
            </p>
          )}
          {detail && (
            <div className="trip-detail-grid">
              <div>
                <h5>Assigned orders ({detail.members.length})</h5>
                {detail.members.length === 0 ? (
                  <p className="muted">No orders assigned to this trip yet.</p>
                ) : (
                  <ul className="trip-member-list">
                    {detail.members.map((m) => (
                      <li key={m.order_id}>
                        <span>
                          <Link
                            href={`/orders/${m.order_id}`}
                            className="order-reference"
                          >
                            {m.reference}
                          </Link>{" "}
                          <Badge status={m.status} />{" "}
                          <small className="muted">{m.destination}</small>
                        </span>
                        {editable && detail.trip.status === "open" && (
                          <button
                            type="button"
                            className="text-link"
                            disabled={busy}
                            onClick={() =>
                              void handleRemoveMember(detail.trip.id, m.order_id)
                            }
                          >
                            Remove
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <h5>Audit history ({detail.history.length})</h5>
                <ul className="trip-history-list">
                  {detail.history.map((h) => (
                    <li key={h.id}>
                      <strong>{h.action.replaceAll("_", " ")}</strong>{" "}
                      <span>{h.note}</span>
                      <small className="muted">
                        {" "}
                        · {h.user_name} ·{" "}
                        {new Date(h.created_at).toLocaleString("en-IN", {
                          timeZone: "Asia/Kolkata",
                        })}{" "}
                        IST
                      </small>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
