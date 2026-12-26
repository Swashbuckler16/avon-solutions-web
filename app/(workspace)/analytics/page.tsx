import { shippingLabel } from "@/lib/shipment-display";
import chart from "@/components/report-chart.module.css";
import { customerLabel } from "@/lib/order-format";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { InputError, customers } from "@/lib/orders";
import {
  analytics,
  reportFilters,
  reportDefinitions,
  reportRuns,
} from "@/lib/reports";
import {
  formatINR,
  simulatorCarriers,
  trackingStatuses,
} from "@/lib/shipping-format";
import { PageHeading } from "@/components/ui";
import { OperationForm } from "@/components/operations-controls";
import { PerformancePanels } from "@/components/performance-panels";
import { ExportAction } from "@/components/export-action";
const formatField = {
  name: "format",
  label: "Download format",
  value: "xlsx",
  options: [
    { value: "xlsx", label: "Excel workbook (.xlsx)" },
    { value: "csv", label: "CSV" },
  ],
};
export default async function Analytics({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser(),
    db = getDb(),
    raw = await searchParams;
  let filters = reportFilters({}),
    data,
    filterError = "";
  try {
    filters = reportFilters(user.hideSamples ? { ...raw, mode: "simulator" } : raw);
    data = analytics(db, user, filters);
  } catch (error) {
    if (error instanceof InputError) filterError = error.message;
    else throw error;
  }
  const page = Math.max(
      1,
      Math.min(1_000_000, Math.floor(Number(raw.savedPage)) || 1),
    ),
    definitions = reportDefinitions(db, user, page),
    runs = reportRuns(db, user),
    write = user.role !== "viewer",
    accessibleCustomers = customers(db, user),
    activeCustomer = user.customer_id
      ? accessibleCustomers.find((c) => c.id === user.customer_id)
      : undefined,
    scopeCustomer = user.customer_id ?? "workspace",
    query = new URLSearchParams(filters).toString(),
    visibleDefinitions = definitions.slice(0, 25),
    hasMoreDefinitions = definitions.length > 25;
  return (
    <>
      <PageHeading
        eyebrow="ANALYTICS & REPORTS"
        title="Numbers you can trace."
        description={
          activeCustomer
            ? `Scoped to ${activeCustomer.name}. Live downloads, saved reports, and schedules are restricted to this customer.`
            : "Choose a date basis and source to review shipments, then save or export the same selection."
        }
      >
        <Link className="button button-secondary" href="/insights">
          Freight & feedback
        </Link>
        {data && (
          <ExportAction
            url={"/api/reports?" + query + "&format=xlsx"}
            filename="cloudhandz-report.xlsx"
            label={`Download Excel${activeCustomer ? ` (${activeCustomer.name})` : " workbook"}`}
            scopeCustomer={scopeCustomer}
            variant="secondary"
          />
        )}
        {data && (
          <ExportAction
            url={"/api/reports?" + query}
            filename="cloudhandz-shipment-report.csv"
            label={`Download CSV${activeCustomer ? ` (${activeCustomer.name})` : ""}`}
            scopeCustomer={scopeCustomer}
            variant="primary"
          />
        )}
      </PageHeading>
      <form className="card op-panel op-fields">
        <label className="op-field">
          Date basis
          <select name="basis" defaultValue={filters.basis}>
            <option value="created">Shipment creation</option>
            <option value="delivered">Applied delivery</option>
          </select>
        </label>
        <label className="op-field">
          Time zone
          <select name="zone" defaultValue={filters.zone}>
            <option>UTC</option>
            <option>IST</option>
          </select>
        </label>
        <label className="op-field">
          Order source
          <select name="source" defaultValue={filters.source}>
            <option value="">All sources</option>
            {["manual", "import", "channel", "transform", "sample"].filter(x => !user.hideSamples || x !== "sample").map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </label>
        <label className="op-field">
          Order references, IDs or waybills
          <textarea
            name="ids"
            rows={2}
            maxLength={3000}
            defaultValue={filters.ids}
            placeholder="Up to 100, separated by commas or lines"
          />
        </label>
        <label className="op-field">
          Customer
          <select name="customer_id" defaultValue={filters.customer_id}>
            <option value="">All accessible customers</option>
            {customers(db, user).map((c) => (
              <option key={c.id} value={c.id}>
                {customerLabel(c)}
              </option>
            ))}
          </select>
        </label>
        <label className="op-field">
          From
          <input type="date" name="from" defaultValue={filters.from} />
        </label>
        <label className="op-field">
          Rolling window (clear fixed dates)
          <select name="last_days" defaultValue={filters.last_days}>
            <option value="0">Use fixed dates / all time</option>
            <option value="7">Last 7 days</option>
            <option value="30">Last 30 days</option>
            <option value="90">Last 90 days</option>
            <option value="365">Last 365 days</option>
          </select>
        </label>
        <label className="op-field">
          To
          <input type="date" name="to" defaultValue={filters.to} />
        </label>
        <label className="op-field">
          Carrier
          <select name="carrier" defaultValue={filters.carrier}>
            <option value="">All</option>
            {[...simulatorCarriers, "Local simulator"].map((c) => (
              <option key={c} value={c}>{c === "Local simulator" ? "Other" : c}</option>
            ))}
          </select>
        </label>
        <label className="op-field">
          Status
          <select name="status" defaultValue={filters.status}>
            <option value="">All</option>
            {[...trackingStatuses, "cancelled"].map((s) => (
              <option key={s} value={s}>
                {s.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </label>
        <label className="op-field">
          Data type
          <select name="mode" defaultValue={filters.mode}>
            <option value="simulator">Workspace bookings</option>
            {!user.hideSamples && <option value="fixture">Historical samples</option>}
            {!user.hideSamples && <option value="all">All</option>}
          </select>
        </label>
        <label className="op-field">
          Direction
          <select name="direction" defaultValue={filters.direction}>
            <option value="">Both</option>
            <option value="forward">Forward</option>
            <option value="reverse">Reverse</option>
          </select>
        </label>
        <button className="button">Apply filters</button>
      </form>
      {filterError && (
        <p className="notice" role="alert">
          {filterError} Adjust the filters above and try again.
        </p>
      )}
      {data && (
        <>
          <p className="notice">
            <strong>
              {data.total - data.returns} forward · {data.returns} reverse
            </strong>{" "}
            · {filters.basis === "delivered"
              ? "Applied delivery day"
              : "Shipment creation day"}{" "}
            · {filters.zone}. Dashboard and worklists use IST creation dates.
            Historical records without a timestamp keep their recorded day.
          </p>
          <section className="stage4-metrics" aria-label="Shipment report totals">
            {[
              ["Total shipments", data.total],
              ["Distinct orders", data.orders],
              [
                "Currently delivered",
                data.deliveryPercent == null
                  ? "No shipments"
                  : `${data.delivered} (${data.deliveryPercent}%)`,
              ],
              ["Reverse shipments", data.returns],
              ["Open cases", data.openCases],
              ["Latest POD verified", data.verifiedProofs],
              [
                "Average delivery hours",
                data.averageHours === null
                  ? "No timed deliveries"
                  : data.averageHours.toFixed(1),
              ],
              ["Feedback score (NPS)", data.nps ?? "No responses"],
              ["Feedback responses", data.feedbackCount],
              ["Awaiting feedback", data.missingFeedback],
              ["Invoice differences", data.differences],
              ["Disputed / resolved", data.disputed + " / " + data.resolved],
              [
                "Supplied freight variance",
                data.freightCount
                  ? formatINR(data.variancePaise)
                  : "No comparisons",
              ],
            ].map(([label, value]) => (
              <article className="card op-panel" key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </article>
            ))}
          </section>
          <p>
            {data.total > 0 && (
              <>
                Delivery rate uses all {data.total} matching shipments, including
                cancellations.{" "}
              </>
            )} Duration uses applied delivery events where
            booking time exists. NPS = % scoring 9–10 minus % scoring 0–6; one
            current response per delivered forward shipment. Freight variance
            covers {data.freightCount} supplied comparisons, invoice minus
            quote.
          </p>
          <section className="card op-panel">
            <h2>Carrier comparison</h2>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Carrier</th>
                    <th>Shipments</th>
                    <th>Delivered</th>
                    <th>Open cases</th>
                  </tr>
                </thead>
                <tbody>
                  {data.carriers.map((c) => (
                    <tr key={c.carrier}>
                      <td>
                        <Link
                          className="text-link"
                          href={
                            "/analytics?" +
                            new URLSearchParams({
                              ...filters,
                              carrier: c.carrier,
                            })
                          }
                        >
                          {shippingLabel(c.carrier)}
                        </Link>
                      </td>
                      <td>{c.total}</td>
                      <td>
                        <span className={chart.delivery}>
                          {c.delivered}
                          {c.total > 0 && (
                            <>
                              <progress value={c.delivered} max={c.total} aria-label={`${shippingLabel(c.carrier)} delivered`} />
                              {Math.round(100 * c.delivered / c.total)}%
                            </>
                          )}
                        </span>
                      </td>
                      <td>{c.exceptions}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <details>
              <summary>
                Preview matching shipments · first {Math.min(data.total, 25)} of{" "}
                {data.total}
              </summary>
              <ol>
                {data.rows.slice(0, 25).map((row) => (
                  <li key={String(row.id)}>
                    <Link className="text-link" href={"/shipments/" + row.id}>
                      {String(row.reference)} ·{" "}
                      {String(row.awb || "No waybill")}
                    </Link>{" "}
                    · {String(row.cohort_date)} · {String(row.status)}
                  </li>
                ))}
              </ol>
            </details>
            {write && (
              <p>
                Email preview · To {user.email} · {data.total} shipment
                rows. Saved reports use the owner's address. No email is sent.
              </p>
            )}
            {!data.total && <div className="empty-state"><h3>No shipments match</h3>
              <Link href="/analytics" className="button button-secondary">Clear filters</Link>
            </div>}
          </section>
          <PerformancePanels rows={data.rows} zone={filters.zone} />
        </>
      )}
      {write && data && (
        <OperationForm
          action="report_save"
          title="Save these report filters"
          data={{ filters }}
          fields={[
            formatField,
            { name: "name", label: "Report name" },
            {
              name: "interval_hours",
              label: "Repeat every hours (0 = manual)",
              type: "number",
              min: 0,
              max: 720,
              value: "0",
            },
          ]}
        />
      )}
      <section className="card op-panel">
        <h2 id="saved">My saved reports</h2>
        <div className="table-footer">
          <span className="queue-range">
            Showing {visibleDefinitions.length} saved definition
            {visibleDefinitions.length === 1 ? "" : "s"} on page {page} (bounded
            to 25 per page{hasMoreDefinitions ? "; more available" : ""})
          </span>
          {(page > 1 || hasMoreDefinitions) && (
            <nav className="pagination" aria-label="Saved reports pagination">
              {page > 1 && (
                <Link href={`/analytics?${query}&savedPage=${page - 1}#saved`}>
                  ← Previous
                </Link>
              )}
              <span>Page {page}</span>
              {hasMoreDefinitions && (
                <Link href={`/analytics?${query}&savedPage=${page + 1}#saved`}>
                  Next →
                </Link>
              )}
            </nav>
          )}
        </div>
        <p>
          Only you can view your definitions and generated files. Scheduled
          output is addressed to your account email in the outbox; nothing
          is emailed. Run <code>npm run scheduler -- --watch</code> locally for
          minute-by-minute processing while this computer is on. Missed
          intervals coalesce into one run. Failed schedules retry up to 3
          attempts (1 min, then 2 min backoff) before pausing automatically.
        </p>
        {!visibleDefinitions.length && (
          <p className="muted">No saved reports on this page.</p>
        )}
        {visibleDefinitions.map((d) => {
          const scheduleState = !d.interval_hours
            ? "Paused / manual"
            : d.attempts > 0
              ? `Retrying (attempt ${d.attempts} of 3)`
              : `Every ${d.interval_hours}h`;
          return (
            <details key={String(d.id)}>
              <summary>
                {String(d.name)} · {scheduleState}
              </summary>
              <p>
                Filters:{" "}
                {Object.entries(d.filters)
                  .filter(([, v]) => v)
                  .map(([k, v]) => `${k}: ${v}`)
                  .join(" · ") || "default"}
              </p>
              <p>
                Next scheduled run:{" "}
                {d.interval_hours
                  ? new Date(
                      Math.max(d.next_run, d.available_at),
                    ).toLocaleString("en-IN", {
                      timeZone: "Asia/Kolkata",
                    }) + " IST"
                  : "paused / manual (edit and set interval hours above 0 to resume)"}
                {d.interval_hours > 0 && d.attempts > 0
                  ? ` · Backoff after attempt ${d.attempts} of 3`
                  : ""}
              </p>
              {write && (
                <>
                  <OperationForm
                    action="report_run"
                    title="Generate now"
                    data={{ id: d.id }}
                    button={`Generate ${d.format.toUpperCase()}`}
                  />
                  <OperationForm
                    key={String(d.revision)}
                    action="report_save"
                    title="Edit schedule / pause"
                    data={{
                      id: d.id,
                      revision: d.revision,
                      filters: d.filters,
                    }}
                    fields={[
                      { ...formatField, value: d.format },
                      {
                        name: "name",
                        label: "Report name",
                        value: String(d.name),
                      },
                      {
                        name: "interval_hours",
                        label: "Interval hours (0 pauses)",
                        type: "number",
                        value: String(d.interval_hours),
                        min: 0,
                        max: 720,
                      },
                    ]}
                  />
                </>
              )}
            </details>
          );
        })}
      </section>
      {write && (
        <OperationForm
          action="report_tick"
          title="Process my due schedules"
          button="Run due reports now"
        />
      )}
      <section className="card op-panel">
        <h2>Outbox &amp; retry history</h2>
        <p>
          Showing latest {runs.length} of up to 100 runs in this scope. No messages sent.
        </p>
        {!runs.length && <p className="muted">No report runs recorded yet.</p>}
        {runs.map((r) => {
          const isScheduled =
            r.scheduled_for != null && Number(r.scheduled_for) > 0;
          const attempt = Number(r.attempt || 1);
          const failed = r.status === "failed";
          return (
            <article className="case-entry" key={String(r.id)}>
              <div className="retry-meta">
                <strong>
                  {String(r.name)} · {String(r.status)}
                </strong>
                <span
                  className={`retry-badge ${failed ? "is-failed" : "is-ready"}`}
                >
                  {isScheduled
                    ? `Scheduled · Attempt ${attempt} of 3`
                    : "Manual run"}
                </span>
              </div>
              <p>
                Ran:{" "}
                {new Date(Number(r.created_at)).toLocaleString("en-IN", {
                  timeZone: "Asia/Kolkata",
                })}{" "}
                IST
                {isScheduled && (
                  <>
                    {" "}
                    · Scheduled for:{" "}
                    {new Date(Number(r.scheduled_for)).toLocaleString("en-IN", {
                      timeZone: "Asia/Kolkata",
                    })}{" "}
                    IST
                  </>
                )}
                {r.recipient ? ` · To: ${String(r.recipient)}` : ""}
              </p>
              <p className={failed ? "export-error" : undefined}>
                {String(r.message)}
              </p>
              {r.status === "ready" && (
                <ExportAction
                  url={"/api/reports?run=" + r.id + "&format=" + r.format}
                  filename={`cloudhandz-report-${String(r.id).slice(0, 8)}.${String(r.format)}`}
                  label={`Download generated ${String(r.format).toUpperCase()}`}
                  scopeCustomer={scopeCustomer}
                  variant="link"
                />
              )}
            </article>
          );
        })}
      </section>
    </>
  );
}
