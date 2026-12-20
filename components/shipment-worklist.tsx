import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { listShipments } from "@/lib/shipping";
import { tableColumnPreferences } from "@/lib/workspace";
import { InputError } from "@/lib/orders";
import { PageHeading } from "./ui";
import { ShipmentTable } from "./shipment-table";
import { simulationNotice, simulatorCarriers } from "@/lib/shipping-format";

const SHIPMENT_ADV_KEYS = [
  "payment",
  "source",
  "eta_from",
  "eta_to",
  "substatus",
  "attempts",
  "tag",
  "label_status",
  "manifest_status",
] as const;

export async function ShipmentWorklist({
  params,
  direction,
}: {
  params: Record<string, string | string[] | undefined>;
  direction: "forward" | "reverse";
}) {
  const user = await requireUser(),
    db = getDb(),
    query = new URLSearchParams();
  for (const [key, value] of Object.entries(params))
    if (typeof value === "string" && value.trim() !== "") query.set(key, value);
  const path = direction === "reverse" ? "/returns" : "/shipments";

  let data;
  try {
    data = listShipments(db, user, query, direction);
  } catch (error) {
    if (error instanceof InputError)
      return (
        <p role="alert" className="notice">
          {error.message}{" "}
          <Link className="text-link" href={path}>
            Clear filters
          </Link>
        </p>
      );
    throw error;
  }

  const hiddenColumns = tableColumnPreferences(db, user, "shipments");
  const editable = user.role !== "viewer";
  const currentStatus = query.get("status") || "";

  const withOverrides = (
    changes: Record<string, string | null>,
    resetPage = true,
  ) => {
    const next = new URLSearchParams(query);
    for (const [k, v] of Object.entries(changes)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    if (resetPage) next.delete("page");
    const qs = next.toString();
    return qs ? `${path}?${qs}` : path;
  };

  const pageLink = (page: number) =>
    withOverrides({ page: String(page) }, false);

  const primaryTabs = [
    { key: "", label: "All", count: data.tabCounts.all },
    { key: "in_process", label: "In-process", count: data.tabCounts.in_process },
    { key: "delivered", label: "Delivered", count: data.tabCounts.delivered },
    { key: "rto", label: "RTO", count: data.tabCounts.rto },
    { key: "cancelled", label: "Cancelled", count: data.tabCounts.cancelled },
  ];

  const detailedTabs = [
    {
      key: "info_received",
      label: "Info received",
      count: data.tabCounts.info_received,
    },
    {
      key: "in_transit",
      label: "In transit",
      count: data.tabCounts.in_transit,
    },
    {
      key: "out_for_delivery",
      label: "Out for delivery",
      count: data.tabCounts.out_for_delivery,
    },
    {
      key: "exception",
      label: "Exception",
      count: data.tabCounts.exception,
    },
  ];

  const activeChips: { key: string; label: string; href: string }[] = [];
  const chipNames: Record<string, string> = {
    q: "Search",
    status: "Status",
    carrier: "Carrier",
    mode: "Data type",
    payment: "Payment",
    source: "Source",
    from: "From",
    to: "To",
    eta_from: "ETA from",
    eta_to: "ETA to",
    substatus: "Substatus",
    attempts: "Min attempts",
    tag: "Tag",
    label_status: "Label",
    manifest_status: "Manifest",
    qa: "QA",
    awbs: "AWB list",
  };
  for (const [key, label] of Object.entries(chipNames)) {
    const val = query.get(key);
    if (!val) continue;
    const display =
      key === "awbs"
        ? `${data.awbSummary?.unique_count ?? 0} pasted`
        : val.replaceAll("_", " ");
    activeChips.push({
      key,
      label: `${label}: ${display}`,
      href: withOverrides({ [key]: null }),
    });
  }

  const hasAdvOpen = SHIPMENT_ADV_KEYS.some((k) => query.has(k));
  const hasAwbOpen = query.has("awbs");
  const startIndex = data.total ? (data.page - 1) * 20 + 1 : 0;
  const endIndex = data.total ? Math.min(data.page * 20, data.total) : 0;

  return (
    <>
      <PageHeading
        eyebrow={
          direction === "reverse" ? "REVERSE LOGISTICS" : "SHIPPING OPERATIONS"
        }
        title={
          direction === "reverse"
            ? "Returns, without the runaround."
            : "Every shipment. Every milestone."
        }
        description={
          direction === "reverse"
            ? "Book full returns, follow reverse delivery and record quality checks."
            : "Filter lifecycle queues, inspect AWBs in the quick drawer, and track delivery milestones."
        }
      >
        <Link className="button button-secondary" href="/pod">
          Delivery proofs
        </Link>
        {editable && (
          <Link
            className="button"
            href={direction === "reverse" ? "/returns/new" : "/shipments/new"}
          >
            {direction === "reverse" ? "+ Create return" : "+ Create shipment"}
          </Link>
        )}
      </PageHeading>
      <p className="notice">{simulationNotice}</p>
      <section className="card">
        <nav className="status-tabs" aria-label="Shipment lifecycle queues">
          {primaryTabs.map((tab) => (
            <Link
              key={tab.key || "all"}
              href={withOverrides({ status: tab.key || null })}
              aria-current={currentStatus === tab.key ? "page" : undefined}
              className={currentStatus === tab.key ? "is-active" : ""}
            >
              <span>{tab.label}</span>
              <span className="tab-count">{tab.count}</span>
            </Link>
          ))}
        </nav>

        <nav
          className="substatus-tabs"
          aria-label="Detailed tracking status queues"
        >
          <span className="muted">Tracking milestones:</span>
          {detailedTabs.map((tab) => (
            <Link
              key={tab.key}
              href={withOverrides({ status: tab.key })}
              aria-current={currentStatus === tab.key ? "page" : undefined}
              className={`substatus-pill ${currentStatus === tab.key ? "is-active" : ""}`}
            >
              {tab.label} ({tab.count})
            </Link>
          ))}
        </nav>

        <form
          key={query.toString()}
          className="worklist-filter-shell"
          action={path}
        >
          <div className="order-filters">
            <label>
              Search
              <input
                name="q"
                placeholder="AWB, order, parcel ref or customer"
                defaultValue={query.get("q") || ""}
              />
            </label>
            <input type="hidden" name="status" value={currentStatus} />
            <label>
              Carrier
              <select
                name="carrier"
                defaultValue={query.get("carrier") || ""}
              >
                <option value="">All carriers</option>
                {simulatorCarriers.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
                <option value="Local simulator">Local simulator</option>
              </select>
            </label>
            <label>
              Data type
              <select name="mode" defaultValue={query.get("mode") || ""}>
                <option value="">All</option>
                <option value="simulator">Simulator bookings</option>
                <option value="fixture">Historical fixtures</option>
              </select>
            </label>
            <label>
              From (UTC)
              <input
                type="date"
                name="from"
                defaultValue={query.get("from") || ""}
              />
            </label>
            <label>
              To (UTC)
              <input
                type="date"
                name="to"
                defaultValue={query.get("to") || ""}
              />
            </label>
            {direction === "reverse" && (
              <label>
                Quality check
                <select name="qa" defaultValue={query.get("qa") || ""}>
                  <option value="">All QA states</option>
                  <option value="pending">Pending</option>
                  <option value="accepted">Accepted</option>
                  <option value="rejected">Rejected</option>
                </select>
              </label>
            )}
            <button className="button">Apply filters</button>
            <Link className="text-link" href={path}>
              Reset
            </Link>
          </div>

          <div className="filter-drawers-row">
            <details className="filter-panel" open={hasAdvOpen}>
              <summary>
                More filters{" "}
                {hasAdvOpen && <span className="count-pill">Active</span>}
              </summary>
              <div className="order-filters advanced-filters-grid">
                <label>
                  Payment mode
                  <select
                    name="payment"
                    defaultValue={query.get("payment") || ""}
                  >
                    <option value="">All payments</option>
                    <option value="prepaid">Prepaid</option>
                    <option value="cod">COD</option>
                  </select>
                </label>
                <label>
                  Order source
                  <select
                    name="source"
                    defaultValue={query.get("source") || ""}
                  >
                    <option value="">All sources</option>
                    <option value="manual">Manual</option>
                    <option value="import">Bulk import</option>
                    <option value="channel">Channel sync</option>
                    <option value="transform">Split / merge</option>
                    <option value="sample">Sample</option>
                  </select>
                </label>
                <label>
                  Expected delivery from
                  <input
                    type="date"
                    name="eta_from"
                    defaultValue={query.get("eta_from") || ""}
                  />
                </label>
                <label>
                  Expected delivery to
                  <input
                    type="date"
                    name="eta_to"
                    defaultValue={query.get("eta_to") || ""}
                  />
                </label>
                <label>
                  Tracking substatus
                  <input
                    name="substatus"
                    maxLength={100}
                    placeholder="Latest scan note or reason"
                    defaultValue={query.get("substatus") || ""}
                  />
                </label>
                <label>
                  Min delivery attempts
                  <select
                    name="attempts"
                    defaultValue={query.get("attempts") || ""}
                  >
                    <option value="">Any</option>
                    <option value="1">1+ attempts</option>
                    <option value="2">2+ attempts</option>
                    <option value="3">3+ attempts</option>
                  </select>
                </label>
                <label>
                  Tag
                  <input
                    name="tag"
                    maxLength={32}
                    placeholder="Exact order tag"
                    defaultValue={query.get("tag") || ""}
                  />
                </label>
                <label>
                  Label status
                  <select
                    name="label_status"
                    defaultValue={query.get("label_status") || ""}
                  >
                    <option value="">All</option>
                    <option value="available">Simulated waybill ready</option>
                    <option value="unavailable">Unavailable (fixture)</option>
                  </select>
                </label>
                <label>
                  Manifest status (Phase 3)
                  <select
                    name="manifest_status"
                    defaultValue={query.get("manifest_status") || ""}
                  >
                    <option value="">All</option>
                    <option value="unmanifested">
                      Unmanifested (pending Phase 3)
                    </option>
                    <option value="manifested">
                      Manifested (0 — arrives in Phase 3)
                    </option>
                  </select>
                </label>
              </div>
            </details>

            <details className="filter-panel" open={hasAwbOpen}>
              <summary>
                Multi-AWB search{" "}
                {data.awbSummary && (
                  <span className="count-pill">
                    {data.awbSummary.matched_tokens.length}/
                    {data.awbSummary.unique_count} matched
                  </span>
                )}
              </summary>
              <div className="bulk-search-grid">
                <label className="bulk-textarea-field">
                  Paste multiple AWB numbers (newline, comma, semicolon or space
                  separated · up to 500 unique)
                  <textarea
                    name="awbs"
                    rows={3}
                    maxLength={12000}
                    defaultValue={query.get("awbs") || ""}
                    placeholder={"BD-SIM-001\nDTDC-SIM-002"}
                  />
                </label>
                <div className="bulk-search-actions">
                  <button className="button">Search AWBs</button>
                  {query.has("awbs") && (
                    <Link
                      className="button button-secondary"
                      href={withOverrides({ awbs: null })}
                    >
                      Clear AWB list
                    </Link>
                  )}
                </div>
              </div>
            </details>
          </div>
        </form>

        {activeChips.length > 0 && (
          <div className="active-filters-bar" aria-label="Active filters">
            {activeChips.map((chip) => (
              <Link key={chip.key} href={chip.href} className="filter-chip">
                <span>{chip.label}</span>
                <span aria-hidden="true">×</span>
                <span className="sr-only">Remove {chip.label}</span>
              </Link>
            ))}
            <Link href={path} className="text-link">
              Reset all filters
            </Link>
          </div>
        )}

        {data.awbSummary && (
          <div
            className="bulk-diagnostics"
            role="status"
            aria-label="Multi-AWB search diagnostics"
          >
            <div className="bulk-diagnostics-summary">
              <strong>Multi-AWB search:</strong>{" "}
              <span>
                {data.awbSummary.matched_tokens.length} of{" "}
                {data.awbSummary.unique_count} unique AWBs matched ({data.total}{" "}
                shipment{data.total === 1 ? "" : "s"} in active scope)
              </span>
              {data.awbSummary.duplicates.length > 0 && (
                <span className="diag-badge">
                  {data.awbSummary.duplicates.length} duplicate
                </span>
              )}
              {data.awbSummary.invalid.length > 0 && (
                <span className="diag-badge is-warn">
                  {data.awbSummary.invalid.length} invalid
                </span>
              )}
              {data.awbSummary.unmatched.length > 0 && (
                <span className="diag-badge is-warn">
                  {data.awbSummary.unmatched.length} unmatched
                </span>
              )}
            </div>
            {(data.awbSummary.unmatched.length > 0 ||
              data.awbSummary.duplicates.length > 0 ||
              data.awbSummary.invalid.length > 0) && (
              <details className="bulk-diagnostics-details">
                <summary>Inspect unmatched, duplicate & invalid AWBs</summary>
                <div className="bulk-diagnostics-lists">
                  {data.awbSummary.unmatched.length > 0 && (
                    <div>
                      <strong>Unmatched in current scope:</strong>{" "}
                      <code>{data.awbSummary.unmatched.join(", ")}</code>
                    </div>
                  )}
                  {data.awbSummary.duplicates.length > 0 && (
                    <div>
                      <strong>Duplicate AWBs ignored:</strong>{" "}
                      <code>{data.awbSummary.duplicates.join(", ")}</code>
                    </div>
                  )}
                  {data.awbSummary.invalid.length > 0 && (
                    <div>
                      <strong>Invalid AWB format:</strong>{" "}
                      <code>{data.awbSummary.invalid.join(", ")}</code>
                    </div>
                  )}
                </div>
              </details>
            )}
          </div>
        )}

        <ShipmentTable
          rows={data.rows}
          direction={direction}
          editable={editable}
          initialHiddenColumns={hiddenColumns}
        />

        <div className="table-footer">
          <span className="queue-range">
            {data.total
              ? `Showing ${startIndex}–${endIndex} of ${data.total} results · Page ${data.page} of ${data.pages} · 20 per page`
              : `0 matching results · Page 1 of 1`}
          </span>
          <nav
            className="pagination"
            aria-label={
              direction === "reverse"
                ? "Returns pagination"
                : "Shipments pagination"
            }
          >
            {data.page > 1 && (
              <Link href={pageLink(data.page - 1)}>← Previous</Link>
            )}
            {data.page < data.pages && (
              <Link href={pageLink(data.page + 1)}>Next →</Link>
            )}
          </nav>
        </div>
      </section>
    </>
  );
}
