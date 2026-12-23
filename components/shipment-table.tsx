"use client";
import { shipmentLabel } from "@/lib/shipment-display";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, MoreHorizontal, Printer, FileText } from "lucide-react";
import { formatINR, trackingSubstatusLabel } from "@/lib/shipping-format";
import { Badge } from "./ui";
import { ShipmentDrawer } from "./shipment-drawer";
import { operation } from "./operations-forms";

export type ShipmentWorklistRow = {
  id: string;
  order_id: string;
  awb: string | null;
  status: string;
  carrier: string;
  service: string;
  mode: string;
  direction: string;
  created_date: string;
  price_paise: number;
  qa_status: string;
  expected_delivery_at: number;
  revision?: number;
  reference: string;
  parcel_reference: string;
  customer: string;
  customer_id?: string | null;
  effective_warehouse_id?: string;
  effective_warehouse_name?: string;
  payment_mode: string;
  order_source: string;
  attempts: number;
  substatus: string;
  label_status: string;
  manifest_status: string;
  manifest_id?: string | null;
  manifest_no?: string | null;
  pickup_status?: string;
  pickup_ref?: string | null;
  tags: string[];
};

const SHIPMENT_COLUMNS = [
  ["customer", "Customer"],
  ["warehouse", "Effective pickup"],
  ["carrier", "Carrier / service"],
  ["status", "Status"],
  ["substatus", "Tracking scan"],
  ["payment_mode", "Payment"],
  ["source", "Source"],
  ["expected_delivery", "Expected delivery (IST)"],
  ["attempts", "Attempts"],
  ["label_status", "Label"],
  ["manifest_status", "Manifest"],
  ["pickup_status", "Pickup"],
  ["tags", "Tags"],
  ["created_date", "Created (IST)"],
  ["charge", "Charge / QA"],
] as const;

const LABEL_STATE_TEXT: Record<string, string> = {
  not_generated: "Ready (not printed)",
  generated: "Generated",
  reprinted: "Reprinted",
  available: "Waybill ready",
  unavailable: "Unavailable",
};

const MANIFEST_STATE_TEXT: Record<string, string> = {
  unmanifested: "Unmanifested",
  draft: "Draft manifest",
  finalized: "Manifested",
  voided: "Voided",
};

export function ShipmentTable({
  rows,
  direction,
  editable,
  initialHiddenColumns = [],
}: {
  rows: ShipmentWorklistRow[];
  direction: "forward" | "reverse";
  editable: boolean;
  initialHiddenColumns?: string[];
}) {
  const router = useRouter();
  const [hidden, setHidden] = useState<string[]>(initialHiddenColumns);
  const [columnBusy, setColumnBusy] = useState(false);
  const [columnNotice, setColumnNotice] = useState("");
  const [columnError, setColumnError] = useState("");
  const [drawerIndex, setDrawerIndex] = useState<number | null>(null);
  const [drawerInitialTab, setDrawerInitialTab] = useState<"details" | "tracking" | "notes">("details");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState("");
  const [actionErr, setActionErr] = useState("");

  useEffect(() => {
    setHidden(initialHiddenColumns);
  }, [initialHiddenColumns]);

  useEffect(() => {
    if (drawerIndex !== null && drawerIndex >= rows.length) {
      setDrawerIndex(null);
    }
    setSelectedIds((prev) => prev.filter((id) => rows.some((r) => r.id === id)));
  }, [rows, drawerIndex]);

  async function toggleColumn(key: string) {
    if (columnBusy) return;
    const nextHidden = hidden.includes(key)
      ? hidden.filter((x) => x !== key)
      : [...hidden, key];
    const visibleCount = SHIPMENT_COLUMNS.length - nextHidden.length;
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
          screen: "shipments",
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

  async function cloneFromRow(shipmentId: string) {
    setActionBusy(true);
    setActionErr("");
    setActionMsg("");
    try {
      const res = await operation<{ order_id: string; message: string }>(
        "shipment_clone",
        { shipment_id: shipmentId, auto_reference: true },
      );
      setActionMsg(res.message);
      router.push(`/orders/${res.order_id}/edit`);
      router.refresh();
    } catch (err) {
      setActionErr((err as Error).message);
      setActionBusy(false);
    }
  }

  async function cancelFromRow(row: ShipmentWorklistRow) {
    setActionBusy(true);
    setActionErr("");
    setActionMsg("");
    try {
      const res = await operation<{ message: string }>("shipping_cancel", {
        id: row.id,
        revision: row.revision ?? 1,
        note: "Cancelled from shipment worklist action menu",
        mode: "simulator",
      });
      setActionMsg(res.message);
      router.refresh();
    } catch (err) {
      setActionErr((err as Error).message);
    } finally {
      setActionBusy(false);
    }
  }

  const eligibleBatchIds = selectedIds.filter((id) => {
    const r = rows.find((x) => x.id === id);
    return r && r.mode === "simulator" && Boolean(r.awb);
  });

  const activeShipment =
    drawerIndex !== null && rows[drawerIndex] ? rows[drawerIndex] : null;

  return (
    <>
      <div className="list-tools">
        <details className="column-chooser">
          <summary>
            Visible columns ({SHIPMENT_COLUMNS.length - hidden.length}/
            {SHIPMENT_COLUMNS.length})
          </summary>
          <div className="column-options">
            {SHIPMENT_COLUMNS.map(([key, label]) => (
              <label key={key}>
                <input
                  type="checkbox"
                  disabled={columnBusy}
                  checked={!hidden.includes(key)}
                  onChange={() => void toggleColumn(key)}
                />
                {key === "charge"
                  ? direction === "reverse"
                    ? "Quality check"
                    : "Test charge"
                  : label}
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

        {selectedIds.length > 0 ? (
          <div className="op-actions" role="region" aria-label="Selected shipment batch actions">
            <strong>{selectedIds.length} selected</strong>
            {eligibleBatchIds.length > 0 && (
              <>
                <Link
                  className="button button-secondary"
                  href={`/shipments/documents/batch?ids=${encodeURIComponent(eligibleBatchIds.join(","))}&type=label`}
                >
                  <Printer size={14} aria-hidden="true" /> Batch labels ({eligibleBatchIds.length})
                </Link>
                <Link
                  className="button button-secondary"
                  href={`/shipments/documents/batch?ids=${encodeURIComponent(eligibleBatchIds.join(","))}&type=invoice`}
                >
                  <FileText size={14} aria-hidden="true" /> Batch invoices
                </Link>
              </>
            )}
            <Link className="button button-secondary" href="/warehouse?tab=manifests">
              Warehouse handover
            </Link>
            <button
              type="button"
              className="text-link"
              onClick={() => setSelectedIds([])}
            >
              Clear
            </button>
          </div>
        ) : (
          <span className="muted">
            Click any AWB to open the quick inspector drawer without leaving this
            queue.
          </span>
        )}
      </div>

      {actionErr && (
        <p role="alert" className="export-error">
          {actionErr}
        </p>
      )}
      {actionMsg && (
        <p role="status" className="op-message">
          {actionMsg}
        </p>
      )}

      <div className="table-scroll shipment-scroll" role="region" aria-label="Shipment columns" tabIndex={0}>
        <table>
          <caption className="sr-only">
            {direction === "reverse" ? "Return" : "Shipment"} worklist
          </caption>
          <thead>
            <tr>
              <th>
                <input
                  type="checkbox"
                  aria-label="Select all shipments on page"
                  checked={rows.length > 0 && selectedIds.length === rows.length}
                  onChange={() =>
                    setSelectedIds(
                      selectedIds.length === rows.length
                        ? []
                        : rows.map((r) => r.id),
                    )
                  }
                />
              </th>
              <th>Waybill / reference</th>
              <th>Actions</th>
              {SHIPMENT_COLUMNS.filter(([key]) => !hidden.includes(key)).map(
                ([key, label]) => (
                  <th key={key}>
                    {key === "charge"
                      ? direction === "reverse"
                        ? "Quality check"
                        : "Test charge"
                      : label}
                  </th>
                ),
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, idx) => {
              const isSim = r.mode === "simulator" && Boolean(r.awb);
              const canAmendEwb =
                editable && isSim && !["cancelled", "delivered", "rto"].includes(r.status);
              const canCancel =
                editable &&
                isSim &&
                r.status === "info_received" &&
                r.manifest_status !== "finalized";
              const canManifest =
                editable &&
                isSim &&
                !["cancelled", "delivered", "rto"].includes(r.status);

              return (
                <tr key={r.id}>
                  <td>
                    <input
                      type="checkbox"
                      aria-label={`Select shipment ${r.awb || r.reference}`}
                      checked={selectedIds.includes(r.id)}
                      onChange={() =>
                        setSelectedIds((prev) =>
                          prev.includes(r.id)
                            ? prev.filter((x) => x !== r.id)
                            : [...prev, r.id],
                        )
                      }
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="order-reference drawer-trigger-btn"
                      onClick={() => setDrawerIndex(idx)}
                    >
                      {r.awb || r.reference}
                    </button>
                    <small className="sample-label">
                      {r.reference} ·{" "}
                      {r.mode === "fixture" ? "Historical sample" : "Simulator"}
                    </small>
                  </td>
                  <td>
                    <div className="row-inline-actions">
                      <button
                        type="button"
                        className="text-link"
                        aria-label={`Inspect ${r.awb || r.reference} in drawer`}
                        onClick={() => {
                          setDrawerInitialTab("details");
                          setDrawerIndex(idx);
                        }}
                      >
                        <Eye size={14} aria-hidden="true" /> Inspect
                      </button>
                      <details className="row-action-menu">
                        <summary
                          className="text-link"
                          aria-label={`More actions for ${r.awb || r.reference}`}
                        >
                          <MoreHorizontal size={15} aria-hidden="true" /> Actions
                        </summary>
                        <div className="row-action-popover" role="menu">
                          <Link role="menuitem" href={`/shipments/${r.id}`}>
                            1. View shipment
                          </Link>
                          {editable && isSim ? (
                            <button
                              type="button"
                              role="menuitem"
                              disabled={actionBusy}
                              onClick={() => void cloneFromRow(r.id)}
                            >
                              2. Clone shipment to draft
                            </button>
                          ) : (
                            <span className="menu-disabled" title="Requires operator permission on a simulator shipment">
                              2. Clone shipment (unavailable)
                            </span>
                          )}
                          {isSim ? (
                            <>
                              <Link
                                role="menuitem"
                                href={`/shipments/${r.id}/documents?type=waybill`}
                              >
                                3. Generate / print label
                              </Link>
                              <Link
                                role="menuitem"
                                href={`/shipments/${r.id}/documents?type=invoice`}
                              >
                                4. Invoice summary
                              </Link>
                              <Link
                                role="menuitem"
                                href={`/shipments/${r.id}/documents?type=declaration`}
                              >
                                5. Prepare declaration
                              </Link>
                            </>
                          ) : (
                            <span className="menu-disabled" title="Simulated documents unavailable for historical samples">
                              3–5. Documents (unavailable)
                            </span>
                          )}
                          {r.manifest_id ? (
                            <Link
                              role="menuitem"
                              href={`/warehouse/manifests/${r.manifest_id}`}
                            >
                              6. View manifest ({r.manifest_no})
                            </Link>
                          ) : canManifest ? (
                            <Link role="menuitem" href="/warehouse?tab=manifests">
                              6. Create manifest
                            </Link>
                          ) : (
                            <span className="menu-disabled" title="Shipment not eligible for active manifest">
                              6. Manifest (ineligible)
                            </span>
                          )}
                          {canAmendEwb ? (
                            <Link role="menuitem" href={`/shipments/${r.id}#ewaybill`}>
                              7. Update e-waybill
                            </Link>
                          ) : (
                            <span className="menu-disabled" title="E-waybill amendments require an active operational shipment">
                              7. Update e-waybill (unavailable)
                            </span>
                          )}
                          {canManifest ? (
                            <Link role="menuitem" href="/warehouse?tab=pickups">
                              8. Schedule pickup
                            </Link>
                          ) : (
                            <span className="menu-disabled" title="Pickup scheduling requires an active pre-delivery shipment">
                              8. Schedule pickup (unavailable)
                            </span>
                          )}
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setDrawerInitialTab("tracking");
                              setDrawerIndex(idx);
                            }}
                          >
                            9. View tracking history
                          </button>
                          {canCancel ? (
                            <button
                              type="button"
                              role="menuitem"
                              disabled={actionBusy}
                              onClick={() => void cancelFromRow(r)}
                            >
                              10. Cancel shipment
                            </button>
                          ) : (
                            <span
                              className="menu-disabled"
                              title={
                                r.manifest_status === "finalized"
                                  ? "Void or replace finalized manifest before cancelling"
                                  : "Cancellation allowed only before pickup for simulator shipments"
                              }
                            >
                              10. Cancel (ineligible)
                            </span>
                          )}
                        </div>
                      </details>
                    </div>
                  </td>
                  {SHIPMENT_COLUMNS.filter(([key]) => !hidden.includes(key)).map(
                    ([key]) => (
                      <td key={key}>
                        {key === "customer" ? (
                          r.customer
                        ) : key === "warehouse" ? (
                          r.effective_warehouse_name || (
                            <span className="muted">Unknown</span>
                          )
                        ) : key === "carrier" ? (
                          <>
                            {r.carrier}
                            <small className="sample-label">{r.service}</small>
                          </>
                        ) : key === "status" ? (
                          <Badge status={r.status} label={shipmentLabel(r)} />
                        ) : key === "substatus" ? (
                          r.substatus ? (
                            <span className="substatus-text">
                              {trackingSubstatusLabel(r.substatus, r.status)}
                            </span>
                          ) : (
                            <span className="muted">—</span>
                          )
                        ) : key === "payment_mode" ? (
                          r.payment_mode.toUpperCase()
                        ) : key === "source" ? (
                          <span className="pill-subtle">{r.order_source}</span>
                        ) : key === "expected_delivery" ? (
                          r.expected_delivery_at ? (
                            new Date(r.expected_delivery_at).toLocaleDateString(
                              "en-IN",
                              {
                                day: "2-digit",
                                month: "short",
                                timeZone: "Asia/Kolkata",
                              },
                            )
                          ) : (
                            <span className="muted">Unknown</span>
                          )
                        ) : key === "attempts" ? (
                          r.attempts
                        ) : key === "label_status" ? (
                          <span className="pill-subtle">
                            {LABEL_STATE_TEXT[r.label_status] || r.label_status}
                          </span>
                        ) : key === "manifest_status" ? (
                          r.manifest_id && r.manifest_no ? (
                            <Link
                              className="text-link"
                              href={`/warehouse/manifests/${r.manifest_id}`}
                            >
                              {r.manifest_no} ({r.manifest_status})
                            </Link>
                          ) : (
                            <span className="pill-subtle">
                              {MANIFEST_STATE_TEXT[r.manifest_status] ||
                                r.manifest_status}
                            </span>
                          )
                        ) : key === "pickup_status" ? (
                          r.pickup_status && r.pickup_status !== "none" ? (
                            <span className="pill-subtle">
                              {r.pickup_status.replaceAll("_", " ")}
                              {r.pickup_ref ? ` · ${r.pickup_ref}` : ""}
                            </span>
                          ) : (
                            <span className="muted">Not scheduled</span>
                          )
                        ) : key === "tags" ? (
                          r.tags.length > 0 ? (
                            <div className="tag-list">
                              {r.tags.map((t) => (
                                <span key={t} className="pill-subtle">
                                  {t}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="muted">—</span>
                          )
                        ) : key === "created_date" ? (
                          r.created_date
                        ) : direction === "reverse" ? (
                          r.qa_status
                        ) : (
                          formatINR(Number(r.price_paise))
                        )}
                      </td>
                    ),
                  )}
                </tr>
              );
            })}
            {!rows.length && (
              <tr>
                <td colSpan={SHIPMENT_COLUMNS.length + 3}>
                  <div className="empty-state">
                    <h3>No shipments match</h3>
                    <p>Adjust filters or start from an eligible order.</p>
                    <Link className="button button-secondary" href={direction === "reverse" ? "/returns" : "/shipments"}>Clear filters</Link>
                    {editable && <Link className="button" href={direction === "reverse" ? "/returns/new" : "/shipments/new"}>
                      {direction === "reverse" ? "Create return" : "Create shipment"}
                    </Link>}
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {activeShipment && drawerIndex !== null && (
        <ShipmentDrawer
          shipmentId={activeShipment.id}
          index={drawerIndex}
          total={rows.length}
          editable={editable}
          initialTab={drawerInitialTab}
          onClose={() => setDrawerIndex(null)}
          onPrev={
            drawerIndex > 0
              ? () => setDrawerIndex((i) => (i !== null && i > 0 ? i - 1 : i))
              : null
          }
          onNext={
            drawerIndex < rows.length - 1
              ? () =>
                  setDrawerIndex((i) =>
                    i !== null && i < rows.length - 1 ? i + 1 : i,
                  )
              : null
          }
        />
      )}
    </>
  );
}
