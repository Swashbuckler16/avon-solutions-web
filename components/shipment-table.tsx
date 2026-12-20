"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { Eye } from "lucide-react";
import { formatINR } from "@/lib/shipping-format";
import { Badge } from "./ui";
import { ShipmentDrawer } from "./shipment-drawer";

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
  reference: string;
  parcel_reference: string;
  customer: string;
  payment_mode: string;
  order_source: string;
  attempts: number;
  substatus: string;
  label_status: string;
  manifest_status: string;
  tags: string[];
};

const SHIPMENT_COLUMNS = [
  ["customer", "Customer"],
  ["carrier", "Carrier / service"],
  ["status", "Status"],
  ["substatus", "Substatus"],
  ["payment_mode", "Payment"],
  ["source", "Source"],
  ["expected_delivery", "Expected delivery"],
  ["attempts", "Attempts"],
  ["label_status", "Label"],
  ["manifest_status", "Manifest"],
  ["tags", "Tags"],
  ["created_date", "Created (UTC)"],
  ["charge", "Charge / QA"],
] as const;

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
  const [hidden, setHidden] = useState<string[]>(initialHiddenColumns);
  const [columnBusy, setColumnBusy] = useState(false);
  const [columnNotice, setColumnNotice] = useState("");
  const [columnError, setColumnError] = useState("");
  const [drawerIndex, setDrawerIndex] = useState<number | null>(null);

  useEffect(() => {
    setHidden(initialHiddenColumns);
  }, [initialHiddenColumns]);

  // If pagination/filter changed and drawerIndex is out of range, close cleanly.
  useEffect(() => {
    if (drawerIndex !== null && drawerIndex >= rows.length) {
      setDrawerIndex(null);
    }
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
        <span className="muted">
          Click any AWB to open the quick inspector drawer without leaving this
          queue.
        </span>
      </div>

      <div className="table-scroll">
        <table>
          <caption className="sr-only">
            {direction === "reverse" ? "Return" : "Shipment"} worklist
          </caption>
          <thead>
            <tr>
              <th>Waybill / reference</th>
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
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, idx) => (
              <tr key={r.id}>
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
                    {r.mode === "fixture" ? "Historical fixture" : "Simulator"}
                  </small>
                </td>
                {SHIPMENT_COLUMNS.filter(([key]) => !hidden.includes(key)).map(
                  ([key]) => (
                    <td key={key}>
                      {key === "customer" ? (
                        r.customer
                      ) : key === "carrier" ? (
                        <>
                          {r.carrier}
                          <small className="sample-label">{r.service}</small>
                        </>
                      ) : key === "status" ? (
                        <Badge status={r.status} />
                      ) : key === "substatus" ? (
                        r.substatus ? (
                          <span className="substatus-text">{r.substatus}</span>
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
                              timeZone: "UTC",
                            },
                          )
                        ) : (
                          <span className="muted">—</span>
                        )
                      ) : key === "attempts" ? (
                        r.attempts
                      ) : key === "label_status" ? (
                        <span className="pill-subtle">
                          {r.label_status === "available"
                            ? "Waybill ready"
                            : "Unavailable"}
                        </span>
                      ) : key === "manifest_status" ? (
                        <span className="muted">Unmanifested (Phase 3)</span>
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
                <td>
                  <div className="row-inline-actions">
                    <button
                      type="button"
                      className="text-link"
                      aria-label={`Inspect ${r.awb || r.reference} in drawer`}
                      onClick={() => setDrawerIndex(idx)}
                    >
                      <Eye size={14} aria-hidden="true" /> Inspect
                    </button>
                    <Link className="text-link" href={`/shipments/${r.id}`}>
                      Full page
                    </Link>
                  </div>
                </td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={SHIPMENT_COLUMNS.length + 2}>
                  <div className="empty-state">
                    <h3>No shipments match</h3>
                    <p>
                      Create a shipment from a ready order or adjust the
                      filters.
                    </p>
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
