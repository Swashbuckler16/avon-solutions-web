import { WorklistShortcuts } from "@/components/worklist-shortcuts";
import { customerLabel } from "@/lib/order-format";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/auth-core";
import { getDb } from "@/lib/db";
import { listOrders, customers, warehouses, InputError } from "@/lib/orders";
import { listTrips } from "@/lib/trips";
import { tableColumnPreferences } from "@/lib/workspace";
import { PageHeading } from "@/components/ui";
import { OrderList, type OrderRow } from "@/components/order-list";
import { ExportAction } from "@/components/export-action";

const ADVANCED_FILTER_KEYS = [
  "source",
  "country",
  "destination",
  "state",
  "sender",
  "receiver",
  "sku",
  "store",
  "tag",
  "trip",
  "from_time",
  "to_time",
] as const;

export default async function Orders({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser(),
    db = getDb(),
    raw = await searchParams,
    params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw))
    if (typeof value === "string" && value.trim() !== "")
      params.set(key, value);

  let data;
  try {
    data = listOrders(db, user, params);
  } catch (error) {
    if (error instanceof InputError)
      return (
        <div role="alert" className="notice">
          {error.message}{" "}
          <Link className="text-link" href="/orders">
            Clear filters
          </Link>
        </div>
      );
    throw error;
  }

  const editable = can(user.role, "operate");
  const allCustomers = customers(db, user);
  const allWarehouses = warehouses(db, user);
  const allTrips = listTrips(db, user, {
    customer_id: user.customer_id || params.get("customer") || undefined,
  });
  const hiddenColumns = tableColumnPreferences(db, user, "orders");

  const activeCustomer = user.customer_id
    ? allCustomers.find((c) => c.id === user.customer_id)
    : undefined;
  const scopeLabel = activeCustomer
    ? activeCustomer.name
    : user.customer_id
      ? user.customer_id
      : "Workspace (all customers)";
  const scopeCustomer = user.customer_id ?? "workspace";

  const withOverrides = (
    changes: Record<string, string | null>,
    resetPage = true,
  ) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    if (resetPage) next.delete("page");
    const qs = next.toString();
    return qs ? `/orders?${qs}` : "/orders";
  };

  const pageLink = (page: number) =>
    withOverrides({ page: String(page) }, false);

  const currentStatus = params.get("status") || "";
  const currentPayment = params.get("payment") || "";
  const isCodPreset = !currentStatus && currentPayment === "cod";

  const tabs = [
    {
      key: "all",
      label: "All orders",
      count: data.tabCounts.all,
      active: !currentStatus && !isCodPreset,
      href: withOverrides({ status: null, payment: null }),
    },
    {
      key: "new",
      label: "New",
      count: data.tabCounts.new,
      active: currentStatus === "new",
      href: withOverrides({ status: "new" }),
    },
    {
      key: "unprocessed",
      label: "Unprocessed",
      count: data.tabCounts.unprocessed,
      active: currentStatus === "unprocessed",
      href: withOverrides({ status: "unprocessed" }),
    },
    {
      key: "shipped",
      label: "Shipment created",
      count: data.tabCounts.shipped,
      active: currentStatus === "shipped",
      href: withOverrides({ status: "shipped" }),
    },
    {
      key: "cancelled",
      label: "Cancelled",
      count: data.tabCounts.cancelled,
      active: currentStatus === "cancelled",
      href: withOverrides({ status: "cancelled" }),
    },
    {
      key: "cod",
      label: "COD",
      count: data.tabCounts.cod,
      active: isCodPreset,
      href: withOverrides({ status: null, payment: "cod" }),
    },
  ];

  const activeChips: { key: string; label: string; href: string }[] = [];
  const chipLabels: Record<string, string> = {
    q: "Search",
    status: "Status",
    payment: "Payment",
    customer: "Customer",
    warehouse: "Pickup",
    source: "Source",
    country: "Country",
    destination: "Destination",
    state: "State",
    sender: "Sender",
    receiver: "Receiver",
    sku: "SKU",
    store: "Store",
    tag: "Tag",
    trip: "Trip",
    from: "From",
    from_time: "From time (IST)",
    to: "To",
    to_time: "To time (IST)",
    ids: params.get("bulk_mode") === "trip_ids" ? "Trip IDs" : "Order IDs",
  };
  for (const [key, label] of Object.entries(chipLabels)) {
    const val = params.get(key);
    if (!val) continue;
    let display = val;
    if (key === "source" && val === "non_sample") {
      display = "Hide samples";
    } else if (key === "customer") {
      display = allCustomers.find((c) => c.id === val)?.name || val;
    } else if (key === "warehouse") {
      display = allWarehouses.find((w) => w.id === val)?.name || val;
    } else if (key === "trip") {
      display = allTrips.find((t) => t.id === val)?.code || val;
    } else if (key === "status" && val === "shipped") {
      display = "Shipment created";
    } else if (key === "ids") {
      display = `${data.bulkSummary?.unique_count ?? 0} pasted`;
    }
    const clearKeys: Record<string, null> = { [key]: null };
    if (key === "ids") clearKeys.bulk_mode = null;
    if (key === "from") clearKeys.from_time = null;
    if (key === "to") clearKeys.to_time = null;
    activeChips.push({
      key,
      label: `${label}: ${display}`,
      href: withOverrides(clearKeys),
    });
  }

  const hasAdvancedOpen = ADVANCED_FILTER_KEYS.some((k) => params.has(k));
  const hasBulkOpen = params.has("ids") || params.get("panel") === "bulk";
  const startIndex = data.total ? (data.page - 1) * 20 + 1 : 0;
  const endIndex = data.total ? Math.min(data.page * 20, data.total) : 0;

  return (
    <>
      <PageHeading
        eyebrow="ORDER MANAGEMENT"
        title="Every order, in one place."
        description={
          activeCustomer
            ? `Scoped to ${activeCustomer.name}. Filters, trips, exports and bulk actions apply only to this customer.`
            : "Search, filter, group into customer trips and prepare dispatches."
        }
      >
        <ExportAction
          url={"/api/orders/export?" + params.toString()}
          filename="cloudhandz-orders.csv"
          label={`Export CSV (${data.total} matching)`}
          scopeCustomer={scopeCustomer}
          variant="secondary"
        />
        {editable && (
          <>
            <Link className="button button-secondary" href="/orders/import">
              Import orders
            </Link>
            <Link className="button" href="/orders/new">
              + Create order
            </Link>
          </>
        )}
      </PageHeading>
      <section className="card">
        <nav className="status-tabs" aria-label="Order status presets">
          {tabs.map((tab) => (
            <Link
              key={tab.key}
              href={tab.href}
              aria-current={tab.active ? "page" : undefined}
              className={tab.active ? "is-active" : ""}
            >
              <span>{tab.label}</span>
              <span className="tab-count">{tab.count}</span>
            </Link>
          ))}
        </nav>

        <form
          key={params.toString()}
          action="/orders"
          className="worklist-filter-shell"
        >
          <div className="order-filters">
            <label>
              Search
              <input
                type="search"
                aria-keyshortcuts="/"
                name="q"
                defaultValue={params.get("q") || ""}
                placeholder="Order ref, parcel ref, AWB, customer or city"
                maxLength={100}
              />
            </label>
            <label>
              Status
              <select name="status" defaultValue={currentStatus}>
                <option value="">All statuses</option>
                {["new", "unprocessed", "shipped", "cancelled"].map((s) => (
                  <option key={s} value={s}>
                    {s === "shipped" ? "Shipment created" : s}
                  </option>
                ))}
              </select>
            </label>
            {!user.customer_id && (
              <label>
                Customer
                <select
                  name="customer"
                  defaultValue={params.get("customer") || ""}
                >
                  <option value="">All customers</option>
                  {allCustomers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {customerLabel(c)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Pickup
              <select
                name="warehouse"
                defaultValue={params.get("warehouse") || ""}
              >
                <option value="">All locations</option>
                {allWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Payment
              <select name="payment" defaultValue={currentPayment}>
                <option value="">All payments</option>
                <option value="prepaid">Prepaid</option>
                <option value="cod">COD</option>
              </select>
            </label>
            <label>
              From (IST)
              <input
                type="date"
                name="from"
                defaultValue={params.get("from") || ""}
              />
            </label>
            <label>
              To (IST)
              <input
                type="date"
                name="to"
                defaultValue={params.get("to") || ""}
              />
            </label>
            <label>
              Sort
              <select name="sort" defaultValue={params.get("sort") || "newest"}>
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="reference">Reference</option>
                <option value="value">Highest value</option>
              </select>
            </label>
            <button className="button">Apply filters</button>
            <Link className="text-link" href="/orders">
              Reset
            </Link>
          </div>

          <WorklistShortcuts />
          <div className="filter-drawers-row">
            <details className="filter-panel" open={hasAdvancedOpen}>
              <summary>
                More filters{" "}
                {hasAdvancedOpen && <span className="count-pill">Active</span>}
              </summary>
              <div className="order-filters advanced-filters-grid">
                <label>
                  From time (IST)
                  <input
                    type="time"
                    name="from_time"
                    defaultValue={params.get("from_time") || ""}
                  />
                </label>
                <label>
                  To time (IST)
                  <input
                    type="time"
                    name="to_time"
                    defaultValue={params.get("to_time") || ""}
                  />
                </label>
                <label>
                  Order source
                  <select
                    name="source"
                    defaultValue={params.get("source") || ""}
                  >
                    <option value="">All sources</option>
                    <option value="manual">Manual</option>
                    <option value="import">Bulk import</option>
                    <option value="channel">Channel sync</option>
                    <option value="transform">Split / merge</option>
                    {!user.hideSamples && <option value="non_sample">Hide samples</option>}
                    {!user.hideSamples && <option value="sample">Samples only</option>}
                  </select>
                </label>
                <label>
                  Country (ISO-2)
                  <input
                    name="country"
                    maxLength={2}
                    placeholder="IN, US, AE"
                    defaultValue={params.get("country") || ""}
                  />
                </label>
                <label>
                  Destination city
                  <input
                    name="destination"
                    maxLength={80}
                    placeholder="e.g. Mumbai"
                    defaultValue={params.get("destination") || ""}
                  />
                </label>
                <label>
                  Destination state
                  <input
                    name="state"
                    maxLength={80}
                    placeholder="e.g. Maharashtra"
                    defaultValue={params.get("state") || ""}
                  />
                </label>
                <label>
                  Sender / pickup
                  <input
                    name="sender"
                    maxLength={80}
                    placeholder="Warehouse name, code or city"
                    defaultValue={params.get("sender") || ""}
                  />
                </label>
                <label>
                  Receiver
                  <input
                    name="receiver"
                    maxLength={80}
                    placeholder="Name, phone or email"
                    defaultValue={params.get("receiver") || ""}
                  />
                </label>
                <label>
                  SKU
                  <input
                    name="sku"
                    maxLength={60}
                    placeholder="Product SKU"
                    defaultValue={params.get("sku") || ""}
                  />
                </label>
                <label>
                  Store
                  <input
                    name="store"
                    maxLength={80}
                    placeholder="Store name"
                    defaultValue={params.get("store") || ""}
                  />
                </label>
                <label>
                  Tag
                  <input
                    name="tag"
                    maxLength={32}
                    placeholder="Exact tag name"
                    defaultValue={params.get("tag") || ""}
                  />
                </label>
                <label>
                  Trip
                  <select name="trip" defaultValue={params.get("trip") || ""}>
                    <option value="">All trips</option>
                    {allTrips.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.code} · {t.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p className="field-help">
                Date and optional time filters evaluate against IST order
                boundaries to stay consistent across counts, pagination and CSV
                exports.
              </p>
            </details>

            <details className="filter-panel" open={hasBulkOpen}>
              <summary>
                Bulk search (Order IDs / Trip IDs){" "}
                {data.bulkSummary && (
                  <span className="count-pill">
                    {data.bulkSummary.matched_tokens.length}/
                    {data.bulkSummary.unique_count} matched
                  </span>
                )}
              </summary>
              <div className="bulk-search-grid">
                <label>
                  Identifier type
                  <select
                    name="bulk_mode"
                    defaultValue={params.get("bulk_mode") || "order_ids"}
                  >
                    <option value="order_ids">Order IDs / Parcel Refs</option>
                    <option value="trip_ids">Trip IDs</option>
                  </select>
                </label>
                <label className="bulk-textarea-field">
                  Paste multiple identifiers (newline, comma, semicolon or space
                  separated · up to 500 unique)
                  <textarea
                    name="ids"
                    rows={3}
                    maxLength={12000}
                    defaultValue={params.get("ids") || ""}
                    placeholder={"AVN-2026-001\nAVN-2026-002, AVN-2026-003"}
                  />
                </label>
                <div className="bulk-search-actions">
                  <button className="button">Run bulk search</button>
                  {params.has("ids") && (
                    <Link
                      className="button button-secondary"
                      href={withOverrides({ ids: null, bulk_mode: null })}
                    >
                      Clear bulk IDs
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
            <Link href="/orders" className="text-link">
              Reset all filters
            </Link>
          </div>
        )}

        {data.bulkSummary && (
          <div
            className="bulk-diagnostics"
            role="status"
            aria-label="Bulk search diagnostics"
          >
            <div className="bulk-diagnostics-summary">
              <strong>
                Bulk{" "}
                {data.bulkSummary.mode === "trip_ids" ? "Trip ID" : "Order ID"}{" "}
                search:
              </strong>{" "}
              <span>
                {data.bulkSummary.matched_tokens.length} of{" "}
                {data.bulkSummary.unique_count} unique identifiers matched (
                {data.total} order{data.total === 1 ? "" : "s"} in active scope)
              </span>
              {data.bulkSummary.duplicates.length > 0 && (
                <span className="diag-badge">
                  {data.bulkSummary.duplicates.length} duplicate
                </span>
              )}
              {data.bulkSummary.invalid.length > 0 && (
                <span className="diag-badge is-warn">
                  {data.bulkSummary.invalid.length} invalid
                </span>
              )}
              {data.bulkSummary.unmatched.length > 0 && (
                <span className="diag-badge is-warn">
                  {data.bulkSummary.unmatched.length} unmatched
                </span>
              )}
              {data.bulkSummary.ambiguous.length > 0 && (
                <span className="diag-badge is-warn">
                  {data.bulkSummary.ambiguous.length} shared across customers
                </span>
              )}
              {data.bulkSummary.truncated && (
                <span className="diag-badge is-warn">
                  Truncated at 500 unique IDs
                </span>
              )}
            </div>
            {(data.bulkSummary.unmatched.length > 0 ||
              data.bulkSummary.duplicates.length > 0 ||
              data.bulkSummary.invalid.length > 0 ||
              data.bulkSummary.ambiguous.length > 0) && (
              <details className="bulk-diagnostics-details">
                <summary>Inspect unmatched, duplicate, invalid & shared IDs</summary>
                <div className="bulk-diagnostics-lists">
                  {data.bulkSummary.unmatched.length > 0 && (
                    <div>
                      <strong>Unmatched in current scope:</strong>{" "}
                      <code>{data.bulkSummary.unmatched.join(", ")}</code>
                    </div>
                  )}
                  {data.bulkSummary.duplicates.length > 0 && (
                    <div>
                      <strong>Duplicate inputs ignored:</strong>{" "}
                      <code>{data.bulkSummary.duplicates.join(", ")}</code>
                    </div>
                  )}
                  {data.bulkSummary.invalid.length > 0 && (
                    <div>
                      <strong>Invalid identifier format:</strong>{" "}
                      <code>{data.bulkSummary.invalid.join(", ")}</code>
                    </div>
                  )}
                  {data.bulkSummary.ambiguous.length > 0 && (
                    <div>
                      <strong>Shared across multiple customers:</strong>{" "}
                      {data.bulkSummary.ambiguous.map((a) => (
                        <span key={a.token} className="ambiguous-item">
                          <code>{a.token}</code> ({a.customers.join(", ")})
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </details>
            )}
          </div>
        )}

        <OrderList
          key={`${user.id}:${scopeCustomer}`}
          rows={data.rows as unknown as OrderRow[]}
          editable={editable}
          userId={user.id}
          scopeCustomer={scopeCustomer}
          scopeLabel={scopeLabel}
          page={data.page}
          pages={data.pages}
          total={data.total}
          initialHiddenColumns={hiddenColumns}
          trips={allTrips}
          customers={allCustomers.map((c) => ({ id: c.id, name: c.name }))}
          activeCustomerId={user.customer_id || null}
          activeTripId={params.get("trip") || ""}
        />
        <div className="table-footer">
          <span className="queue-range">
            {data.total
              ? `Showing ${startIndex}–${endIndex} of ${data.total} orders · Page ${data.page} of ${data.pages} · 20 per page`
              : `0 matching orders · Page 1 of 1`}
          </span>
          <nav className="pagination" aria-label="Orders pagination">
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
