"use client";
import { shipmentLabel } from "@/lib/shipment-display";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Badge } from "./ui";
import { operation } from "./operations-forms";
import { GenerateWaybillButton } from "./shipping-controls";
import { TripsPanel } from "./trips-panel";
import type { MergeReviewResult, TripSummary } from "@/lib/trips";

export type OrderRow = {
  id: string;
  reference: string;
  parcel_reference: string;
  customer: string;
  destination: string;
  status: string;
  payment_mode: string;
  amount_paise: number;
  created_date: string;
  warehouse: string;
  revision: number;
  synthetic: number;
  customer_id: string | null;
  shipment_id: string | null;
  awb: string | null;
  shipment_status: string | null;
  shipment_carrier: string | null;
  shipment_substatus: string | null;
  shipment_mode: string | null;
  pickup_status: string | null;
  order_source?: string;
  tags?: string[];
  trips?: { id: string; code: string; name: string; status: string }[];
};

type SelectedEntry = {
  id: string;
  reference: string;
  revision: number;
  status: string;
  incompleteSample: boolean;
};

function selectionEntry(row: OrderRow): SelectedEntry {
  return {
    id: row.id,
    reference: row.reference,
    revision: row.revision,
    status: row.status,
    incompleteSample: Boolean(row.synthetic && !row.customer_id),
  };
}

type Result = { id: string; status: string; message: string };

const MAX_CROSS_PAGE_SELECTION = 200;

const ORDER_COLUMNS = [
  ["parcel_reference", "Parcel Ref"],
  ["awb", "Tracking No / Waybill"],
  ["customer", "Customer"],
  ["destination", "Destination"],
  ["warehouse", "Pickup"],
  ["payment_mode", "Payment"],
  ["amount_paise", "Value"],
  ["source", "Source"],
  ["trips", "Trips"],
  ["tags", "Tags"],
  ["created_date", "Created (IST)"],
] as const;

function selectionStorageKey(userId: string, scopeCustomer: string) {
  return `avon_order_sel:${userId}:${scopeCustomer}`;
}

function batchContractStorageKey(userId: string, scopeCustomer: string) {
  return `avon_phase2_batch_contract:${userId}:${scopeCustomer}`;
}

const defaultHiddenColumns: string[] = [];

export function OrderList({
  rows,
  editable,
  userId,
  scopeCustomer,
  scopeLabel,
  page = 1,
  pages = 1,
  total,
  initialHiddenColumns = defaultHiddenColumns,
  trips = [],
  customers = [],
  activeCustomerId = null,
  activeTripId = "",
}: {
  rows: OrderRow[];
  editable: boolean;
  userId: string;
  scopeCustomer: string;
  scopeLabel?: string;
  page?: number;
  pages?: number;
  total?: number;
  initialHiddenColumns?: string[];
  trips?: TripSummary[];
  customers?: { id: string; name: string }[];
  activeCustomerId?: string | null;
  activeTripId?: string;
}) {
  const router = useRouter();
  const storageKey = selectionStorageKey(userId, scopeCustomer);
  const [selectionMap, setSelectionMap] = useState<
    Record<string, SelectedEntry>
  >({});
  const selectionHydrated = useRef(false);
  const [hidden, setHidden] = useState<string[]>(initialHiddenColumns);
  const waybillDialog = useRef<HTMLDialogElement>(null);
  const [waybill, setWaybill] = useState<{ id: string; reference: string; awb: string } | null>(null);
  useEffect(() => {
    if (waybill) waybillDialog.current?.showModal();
  }, [waybill]);
  const [columnBusy, setColumnBusy] = useState(false);
  const [columnNotice, setColumnNotice] = useState("");
  const [columnError, setColumnError] = useState("");
  const [action, setAction] = useState("hold");
  const [note, setNote] = useState("");
  const [targetTripId, setTargetTripId] = useState(
    () => trips.find((t) => t.status === "open")?.id || "",
  );
  const [tagInput, setTagInput] = useState("");
  const [tagMode, setTagMode] = useState<"add" | "remove">("add");
  const [results, setResults] = useState<Result[]>([]);
  const [mergeReview, setMergeReview] = useState<MergeReviewResult | null>(null);
  const [batchNotice, setBatchNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  // Hydrate cross-page selection on the client after SSR to avoid hydration mismatch.
  useEffect(() => {
    selectionHydrated.current = false;
    if (typeof window === "undefined") return;
    try {
      const prefix = `avon_order_sel:${userId}:`;
      for (let i = window.sessionStorage.length - 1; i >= 0; i--) {
        const key = window.sessionStorage.key(i);
        if (key && key.startsWith(prefix) && key !== storageKey) {
          window.sessionStorage.removeItem(key);
        }
      }
      const raw = window.sessionStorage.getItem(storageKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          // Old selections lack eligibility metadata and must be reselected.
          const entries = Object.entries(parsed as Record<string, SelectedEntry>);
          setSelectionMap(Object.fromEntries(entries.filter(
            ([id, entry]) => entry?.id === id && entry.incompleteSample === false,
          )));
        }
      }
    } catch {
      // Ignore storage errors in restricted browsers.
    } finally {
      selectionHydrated.current = true;
    }
  }, [storageKey, userId]);

  // Synchronize fresh revisions for any selected rows visible on the current page.
  useEffect(() => {
    setSelectionMap((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const row of rows) {
        const existing = next[row.id];
        if (
          existing &&
          (existing.incompleteSample !== Boolean(row.synthetic && !row.customer_id) ||
            existing.revision !== row.revision ||
            existing.status !== row.status ||
            existing.reference !== row.reference)
        ) {
          if (row.synthetic && !row.customer_id) delete next[row.id];
          else next[row.id] = selectionEntry(row);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [rows]);

  // Persist cross-page selection scoped strictly to (userId, scopeCustomer).
  useEffect(() => {
    if (typeof window === "undefined" || !selectionHydrated.current) return;
    try {
      if (Object.keys(selectionMap).length === 0) {
        window.sessionStorage.removeItem(storageKey);
      } else {
        window.sessionStorage.setItem(storageKey, JSON.stringify(selectionMap));
      }
    } catch {
      // Ignore storage quota errors in restricted browsers.
    }
  }, [selectionMap, storageKey]);

  useEffect(() => {
    setHidden(initialHiddenColumns);
  }, [initialHiddenColumns]);

  const selectedEntries = useMemo(
    () => Object.values(selectionMap),
    [selectionMap],
  );
  const selectedIds = useMemo(
    () => selectedEntries.map((e) => e.id),
    [selectedEntries],
  );
  const selectable = rows.filter(row => !row.synthetic || row.customer_id);
  const visibleSelectedCount = useMemo(
    () => rows.filter((r) => selectionMap[r.id]?.incompleteSample === false).length,
    [rows, selectionMap],
  );
  const openTrips = useMemo(
    () => trips.filter((t) => t.status === "open"),
    [trips],
  );
  useEffect(() => {
    setTargetTripId((current) =>
      openTrips.some((t) => t.id === current)
        ? current
        : openTrips[0]?.id || "",
    );
  }, [openTrips]);
  const confirmationKey = JSON.stringify([
    action,
    note,
    selectedEntries.map((e) => [e.id, e.revision]),
  ]);

  function toggleRow(row: OrderRow) {
    setError("");
    setSelectionMap((prev) => {
      if (prev[row.id]) {
        const next = { ...prev };
        delete next[row.id];
        return next;
      }
      if (Object.keys(prev).length >= MAX_CROSS_PAGE_SELECTION) {
        setError(
          `Selection is capped at ${MAX_CROSS_PAGE_SELECTION} orders across pages.`,
        );
        return prev;
      }
      return {
        ...prev,
        [row.id]: selectionEntry(row),
      };
    });
  }

  function toggleVisiblePage(checked: boolean) {
    setError("");
    setSelectionMap((prev) => {
      const next = { ...prev };
      if (!checked) {
        for (const row of rows) delete next[row.id];
        return next;
      }
      for (const row of rows) {
        if (row.synthetic && !row.customer_id) continue;
        if (!next[row.id]) {
          if (Object.keys(next).length >= MAX_CROSS_PAGE_SELECTION) {
            setError(
              `Selection is capped at ${MAX_CROSS_PAGE_SELECTION} orders across pages.`,
            );
            break;
          }
          next[row.id] = selectionEntry(row);
        }
      }
      return next;
    });
  }

  function clearSelection() {
    setSelectionMap({});
    setMergeReview(null);
    setBatchNotice("");
  }

  async function toggleColumn(key: string) {
    if (columnBusy) return;
    const nextHidden = hidden.includes(key)
      ? hidden.filter((x) => x !== key)
      : [...hidden, key];
    const visibleCount = ORDER_COLUMNS.length - nextHidden.length;
    if (visibleCount < 2) {
      setColumnError("Keep at least two optional columns visible.");
      return;
    }
    const previous = hidden;
    setHidden(nextHidden);
    setColumnBusy(true);
    setColumnError("");
    setColumnNotice("");
    try {
      const response = await fetch("/api/workspace", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          kind: "table_columns",
          screen: "orders",
          hidden: nextHidden,
        }),
      });
      const payload = await response.json();
      if (!response.ok) {
        setHidden(previous);
        setColumnError(payload.error || "Unable to save column preferences.");
      } else {
        setColumnNotice("Column preferences saved.");
      }
    } catch {
      setHidden(previous);
      setColumnError("Network error while saving column preferences.");
    } finally {
      setColumnBusy(false);
    }
  }

  async function handleBulkStatus(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedEntries.length) return;
    setBusy(true);
    setError("");
    setMergeReview(null);
    const allResults: Result[] = [];
    const completedIds = new Set<string>();
    try {
      for (let i = 0; i < selectedEntries.length; i += 100) {
        const slice = selectedEntries.slice(i, i + 100);
        const batchRes = await operation<Result[]>("bulk", {
          action,
          note,
          orders: slice.map((entry) => ({
            id: entry.id,
            revision: entry.revision,
          })),
        });
        allResults.push(...batchRes);
        for (const r of batchRes) {
          if (r.status === "saved") completedIds.add(r.id);
        }
      }
      setResults(allResults);
      clearSelection();
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
      if (allResults.length > 0) {
        setResults(allResults);
        setSelectionMap((prev) => {
          const next = { ...prev };
          for (const id of completedIds) delete next[id];
          return next;
        });
        router.refresh();
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleAssignToTrip(e: React.FormEvent) {
    e.preventDefault();
    if (!targetTripId || !selectedIds.length) return;
    setBusy(true);
    setError("");
    try {
      const res = await operation<{
        message: string;
        results: {
          order_id: string;
          reference: string;
          status: string;
          message: string;
        }[];
      }>("trip_add_orders", {
        trip_id: targetTripId,
        order_ids: selectedIds,
      });
      setResults(
        res.results.map((r) => ({
          id: r.reference || r.order_id,
          status: r.status,
          message: r.message,
        })),
      );
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleBulkTag(e: React.FormEvent) {
    e.preventDefault();
    if (!tagInput.trim() || !selectedIds.length) return;
    setBusy(true);
    setError("");
    try {
      const res = await operation<{
        message: string;
        results: {
          order_id: string;
          reference: string;
          status: string;
          message: string;
        }[];
      }>("order_tags_bulk", {
        mode: tagMode,
        tag: tagInput.trim(),
        order_ids: selectedIds,
      });
      setResults(
        res.results.map((r) => ({
          id: r.reference || r.order_id,
          status: r.status,
          message: r.message,
        })),
      );
      setTagInput("");
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleMergePreview() {
    if (selectedIds.length < 2) {
      setError("Select at least two orders to review merge candidates.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const preview = await operation<MergeReviewResult>("merge_preview", {
        order_ids: selectedIds,
      });
      setMergeReview(preview);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function handlePrepareBatchShipping() {
    if (!selectedEntries.length) return;
    const contract = {
      version: 1,
      scope_customer: scopeCustomer,
      prepared_at: new Date().toISOString(),
      order_ids: selectedEntries.map((e) => e.id),
      references: selectedEntries.map((e) => e.reference),
      ready_count: selectedEntries.filter((e) => e.status === "new").length,
      held_count: selectedEntries.filter((e) => e.status === "unprocessed")
        .length,
      non_bookable_count: selectedEntries.filter(
        (e) => !["new", "unprocessed"].includes(e.status),
      ).length,
    };
    try {
      window.sessionStorage.setItem(
        batchContractStorageKey(userId, scopeCustomer),
        JSON.stringify(contract),
      );
    } catch {
      setBatchNotice("Could not prepare these orders. Allow session storage or free up browser space and try again.");
      return;
    }
    setBatchNotice(
      `Opening shipment creation for ${contract.order_ids.length} selected orders…`,
    );
    router.push("/shipments/new?batch=1");
  }

  return (
    <>
      <dialog
        ref={waybillDialog}
        className="dialog waybill-confirmation"
        aria-labelledby="waybill-title"
        onClose={() => setWaybill(null)}
      >
        {waybill && (
          <>
            <div className="dialog-header">
              <span className="eyebrow">Simulated booking</span>
              <button type="button" className="text-link" onClick={() => waybillDialog.current?.close()}>
                Close
              </button>
            </div>
            <h2 id="waybill-title">Waybill ready</h2>
            <p>Order {waybill.reference}</p>
            <p>AWB <strong>{waybill.awb}</strong></p>
            <p className="muted">No real pickup or charge. This label is for testing only.</p>
            <div className="op-actions">
              <Link className="button" href={`/shipments/${waybill.id}/documents?type=waybill`}>
                View &amp; print waybill
              </Link>
              <Link className="button button-secondary" href={`/shipments/${waybill.id}`}>
                Open shipment
              </Link>
            </div>
          </>
        )}
      </dialog>
      <div className="list-tools">
        <details className="column-chooser">
          <summary>
            Visible columns ({ORDER_COLUMNS.length - hidden.length}/
            {ORDER_COLUMNS.length})
          </summary>
          <div className="column-options">
            {ORDER_COLUMNS.map(([key, label]) => (
              <label key={key}>
                <input
                  type="checkbox"
                  disabled={columnBusy}
                  checked={!hidden.includes(key)}
                  onChange={() => void toggleColumn(key)}
                />
                {label}
              </label>
            ))}
          </div>
          {columnNotice && (
            <small className="muted" role="status">
              {columnNotice}
            </small>
          )}
          {columnError && (
            <small className="export-error" role="alert">
              {columnError}
            </small>
          )}
        </details>
        <div className="select-scope-actions">
          <span>
            <strong>{selectedEntries.length}</strong> selected across pages (
            {visibleSelectedCount} on page {page} of {pages}
            {total !== undefined ? ` · ${total} matching` : ""})
            {scopeLabel ? ` · Scope: ${scopeLabel}` : ""}
          </span>
          {editable && selectedEntries.length > 0 && (
            <button
              type="button"
              className="text-link"
              disabled={busy}
              onClick={clearSelection}
            >
              Clear all ({selectedEntries.length})
            </button>
          )}
        </div>
      </div>

      {editable && selectedEntries.length > 0 && (
        <div className="selection-workbench" role="region" aria-label="Selected orders actions">
          <form className="bulk-bar" onSubmit={handleBulkStatus}>
            <label>
              Status action
              <select
                aria-label="Bulk action"
                value={action}
                onChange={(e) => setAction(e.target.value)}
              >
                <option value="hold">Mark unprocessed</option>
                <option value="ready">Mark ready (new)</option>
                <option value="cancel">Cancel orders</option>
              </select>
            </label>
            <label>
              Reason
              <input
                required
                maxLength={250}
                placeholder="Reason for status change"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            <label className="check-label">
              <input required type="checkbox" key={confirmationKey} />
              Confirm for {selectedEntries.length} selected order
              {selectedEntries.length === 1 ? "" : "s"}
              {scopeLabel ? ` (${scopeLabel})` : ""}
            </label>
            <button className="button" disabled={busy}>
              {busy ? "Applying…" : "Apply status"}
            </button>
          </form>

          <div className="selection-secondary-bar">
            {openTrips.length > 0 && (
              <form className="inline-tool-form" onSubmit={handleAssignToTrip}>
                <label>
                  <span className="sr-only">Assign to trip</span>
                  <select
                    aria-label="Choose open trip"
                    value={targetTripId}
                    onChange={(e) => setTargetTripId(e.target.value)}
                  >
                    {openTrips.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.code} · {t.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button className="button button-secondary" disabled={busy}>
                  Add to trip
                </button>
              </form>
            )}

            <form className="inline-tool-form" onSubmit={handleBulkTag}>
              <label>
                <span className="sr-only">Tag action</span>
                <select
                  aria-label="Tag mode"
                  value={tagMode}
                  onChange={(e) =>
                    setTagMode(e.target.value === "remove" ? "remove" : "add")
                  }
                >
                  <option value="add">Add tag</option>
                  <option value="remove">Remove tag</option>
                </select>
              </label>
              <label>
                <span className="sr-only">Tag label</span>
                <input
                  required
                  maxLength={32}
                  placeholder="e.g. Priority"
                  value={tagInput}
                  onChange={(e) => setTagInput(e.target.value)}
                />
              </label>
              <button className="button button-secondary" disabled={busy}>
                Apply tag
              </button>
            </form>

            <button
              type="button"
              className="button button-secondary"
              disabled={busy || selectedEntries.length < 2}
              onClick={() => void handleMergePreview()}
            >
              Review merge candidates
            </button>

            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={handlePrepareBatchShipping}
            >
              Create shipments ({selectedEntries.length})
            </button>
          </div>
        </div>
      )}

      {error && (
        <p role="alert" className="export-error">
          {error}
        </p>
      )}

      {batchNotice && (
        <div className="op-message" role="status">
          <p>{batchNotice}</p>
          <Link href="/dispatch" className="text-link">
            Open Dispatch planning →
          </Link>
        </div>
      )}

      {mergeReview && (
        <div className="op-message merge-review-box" role="status">
          <div className="merge-review-head">
            <h3>Merge candidate review</h3>
            <button
              type="button"
              className="text-link"
              onClick={() => setMergeReview(null)}
            >
              Dismiss
            </button>
          </div>
          <p>{mergeReview.summary}</p>
          {mergeReview.eligible_groups.length > 0 && (
            <div className="merge-groups">
              <h4>Eligible merge groups</h4>
              <ul>
                {mergeReview.eligible_groups.map((g, idx) => (
                  <li key={idx}>
                    <strong>
                      {g.recipient_name} ({g.destination} · {g.payment_mode})
                    </strong>
                    : {g.orders.map((o) => o.reference).join(", ")}{" "}
                    <Link href="/dispatch" className="text-link">
                      Merge in Dispatch planning →
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {mergeReview.ineligible.length > 0 && (
            <div className="merge-ineligible">
              <h4>Per-row exclusions ({mergeReview.ineligible.length})</h4>
              <ul>
                {mergeReview.ineligible.map((row) => (
                  <li key={row.id}>
                    <strong>{row.reference}</strong>: {row.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {results.length > 0 && (
        <div className="op-message" role="status">
          <div className="merge-review-head">
            <h3>Per-row action results ({results.length})</h3>
            <button
              type="button"
              className="text-link"
              onClick={() => setResults([])}
            >
              Dismiss
            </button>
          </div>
          <ul>
            {results.map((r, i) => (
              <li key={`${r.id}-${i}`}>
                <strong>
                  {rows.find((o) => o.id === r.id)?.reference || r.id}
                </strong>
                : {r.message}
              </li>
            ))}
          </ul>
        </div>
      )}

      {editable && selectable.length < rows.length && (
        <p className="notice">Historical samples lack booking details and cannot be selected. Complete a new or held sample to enable booking.</p>
      )}
      <div className="table-scroll">
        <table>
          <caption className="sr-only">
            Orders worklist. Selection persists across pages for the current
            customer scope.
          </caption>
          <thead>
            <tr>
              {editable && (
                <th>
                  <input
                    aria-label={`Select all ${selectable.length} eligible orders on page ${page}`}
                    type="checkbox"
                    disabled={busy || !selectable.length}
                    checked={
                      !!selectable.length && visibleSelectedCount === selectable.length
                    }
                    onChange={(e) => toggleVisiblePage(e.target.checked)}
                  />
                </th>
              )}
              <th>Reference</th>
              <th>Status</th>
              {ORDER_COLUMNS.filter(([key]) => !hidden.includes(key)).map(
                ([key, label]) => (
                  <th key={key}>{label}</th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                {editable && (
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Select ${row.reference}`}
                      disabled={busy || Boolean(row.synthetic && !row.customer_id)}
                      title={row.synthetic && !row.customer_id ? "Historical sample without booking details" : undefined}
                      checked={Boolean(selectionMap[row.id]) && !(row.synthetic && !row.customer_id)}
                      onChange={() => toggleRow(row)}
                    />
                  </td>
                )}
                <td>
                  <Link className="order-reference" href={`/orders/${row.id}`}>
                    {row.reference}
                  </Link>
                  {!!row.synthetic && (
                    <small className="sample-label">{row.customer_id ? "Sample" : "Historical sample"}</small>
                  )}
                </td>
                <td>
                  {row.status === "shipped" && row.shipment_status ? (
                    <Badge status={row.shipment_status} label={shipmentLabel({
                      status: row.shipment_status,
                      substatus: row.shipment_substatus,
                      mode: row.shipment_mode,
                      pickup_status: row.pickup_status,
                    })} />
                  ) : (
                    <Badge status={row.status} />
                  )}
                </td>
                {ORDER_COLUMNS.filter(([key]) => !hidden.includes(key)).map(
                  ([key]) => (
                    <td key={key}>
                      {key === "amount_paise" ? (
                        (row[key] / 100).toLocaleString("en-IN", {
                          style: "currency",
                          currency: "INR",
                        })
                      ) : key === "parcel_reference" ? (
                        row.parcel_reference || <span className="muted">—</span>
                      ) : key === "source" ? (
                        <span className="pill-subtle">
                          {row.order_source || "manual"}
                        </span>
                      ) : key === "trips" ? (
                        row.trips && row.trips.length > 0 ? (
                          <div className="tag-list">
                            {row.trips.map((t) => (
                              <Link
                                key={t.id}
                                href={`/orders?trip=${t.id}`}
                                className="pill-link"
                              >
                                {t.code}
                              </Link>
                            ))}
                          </div>
                        ) : (
                          <span className="muted">—</span>
                        )
                      ) : key === "tags" ? (
                        row.tags && row.tags.length > 0 ? (
                          <div className="tag-list">
                            {row.tags.map((tag) => (
                              <Link
                                key={tag}
                                href={`/orders?tag=${encodeURIComponent(tag)}`}
                                className="pill-subtle"
                              >
                                {tag}
                              </Link>
                            ))}
                          </div>
                        ) : (
                          <span className="muted">—</span>
                        )
                      ) : key === "awb" ? (
                        row.shipment_id && row.awb ? (
                          <span className="tracking-cell">
                            <Link
                              className="order-reference"
                              href={`/shipments/${row.shipment_id}`}
                            >
                              {row.awb}
                            </Link>
                            <Link
                              className="text-link waybill-link"
                              href={`/shipments/${row.shipment_id}/documents?type=waybill`}
                            >
                              Waybill
                            </Link>
                          </span>
                        ) : row.awb ? (
                          <span>{row.awb}</span>
                        ) : row.synthetic && !row.customer_id ? (
                          editable && ["new", "unprocessed"].includes(row.status) ? (
                            <Link className="text-link" href={`/orders/${row.id}/edit`}>
                              Complete order details
                            </Link>
                          ) : (
                            <span className="muted">Historical waybill unavailable</span>
                          )
                        ) : editable && row.status === "new" ? (
                          <GenerateWaybillButton
                            orderId={row.id}
                            compact
                            onReady={(id, awb) => setWaybill({ id, awb, reference: row.reference })}
                          />
                        ) : (
                          <span className="muted">Not generated</span>
                        )
                      ) : (
                        row[key]
                      )}
                    </td>
                  ),
                )}
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={ORDER_COLUMNS.length + 3}>
                  <div className="empty-state">
                    <h3>No orders match</h3>
                    <p>Adjust your filters or create an order.</p>
                    <Link className="button button-secondary" href="/orders">Clear filters</Link>
                    {editable && <Link className="button" href="/orders/new">Create order</Link>}
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <TripsPanel
        trips={trips}
        customers={customers}
        activeCustomerId={activeCustomerId}
        activeTripId={activeTripId}
        editable={editable}
        selectedOrderIds={selectedIds}
        onClearSelection={clearSelection}
      />
    </>
  );
}

export function OrderAction({
  id,
  revision,
}: {
  id: string;
  revision: number;
}) {
  const [failed, setFailed] = useState(false);
  const router = useRouter(),
    [action, setAction] = useState("hold"),
    [note, setNote] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <form
      className="op-panel card"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setFailed(false);
        setMessage("");
        try {
          const result = await operation<Result[]>("bulk", {
            action,
            note,
            orders: [{ id, revision }],
          });
          setFailed(result[0].status !== "saved");
          setMessage(result[0].message);
          router.refresh();
        } catch (error) {
          setFailed(true);
          setMessage((error as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>Order action</h2>
      <label className="op-field">
        Action
        <select value={action} onChange={(e) => setAction(e.target.value)}>
          <option value="hold">Mark unprocessed</option>
          <option value="ready">Mark ready (new)</option>
          <option value="cancel">Cancel order</option>
        </select>
      </label>
      <label className="op-field">
        Reason *
        <input
          required
          maxLength={250}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <label className="check-label">
        <input key={action} type="checkbox" required />
        Confirm this change
      </label>
      <button className="button" disabled={busy}>
        Apply action
      </button>
      {message && <p role={failed ? "alert" : "status"} className={failed ? "alert alert-error" : "alert alert-success"}>{message}</p>}
    </form>
  );
}
