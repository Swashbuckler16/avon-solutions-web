import chart from "@/components/report-chart.module.css";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Box,
  CheckCheck,
  ChevronRight,
  Clock,
  FlaskConical,
  Search,
  ShieldAlert,
  Truck,
  Warehouse,
} from "lucide-react";
import { getDb } from "@/lib/db";
import { shipmentLabel } from "@/lib/shipment-display";
import { overview } from "@/lib/overview";
import { formatINR } from "@/lib/shipping-format";
import { PageHeading, Metric, Badge } from "@/components/ui";
import { WorkspaceGuide } from "@/components/guide";
import { requireUser } from "@/lib/auth";

export default async function Dashboard({
  searchParams,
}: {
  searchParams: Promise<{ days?: string; q?: string }>;
}) {
  const params = await searchParams;
  const days = params.days === "30" ? 30 : 7;
  const q = typeof params.q === "string" ? params.q.slice(0, 100) : "";
  const user = await requireUser();
  const data = overview(getDb(), days, q, new Date(), user.customer_id || null, user.hideSamples);
  const peak = Math.max(...data.trend.map((d) => d.count));
  const max = Math.max(2, Math.ceil(peak / 2) * 2);
  const rate = data.shipments
    ? Math.round((data.delivered / data.shipments) * 100)
    : 0;
  return (
    <>
      <PageHeading
        eyebrow="Dashboard"
        title="Operations overview"
        description="Your day, in perspective."
      >
        <WorkspaceGuide />
        <Link className="button button-secondary" href={`/analytics?from=${data.start}&to=${data.end}&direction=forward&mode=all`}>Analyse shipments</Link>
        <a href="#activity" className="button">
          View activity <ArrowDown size={16} />
        </a>
      </PageHeading>
      <div className="sample-banner">
        <span>
          <FlaskConical size={17} />
          <strong>Local workspace</strong>
          <span className="banner-detail">
            {user.hideSamples ? "Historical samples hidden." : "Historical samples included."} All carrier activity is simulated.
          </span>
        </span>
        <span className="sample-tag">Local model</span>
      </div>
      <div className="section-toolbar">
        <div className="section-title">
          <h2>At a glance</h2>
          <span className="muted">
            {new Date(data.start + "T00:00:00Z").toLocaleDateString("en-IN", {
              day: "numeric",
              month: "short",
              timeZone: "Asia/Kolkata",
            })}{" "}
            –{" "}
            {new Date(data.end + "T00:00:00Z").toLocaleDateString("en-IN", {
              day: "numeric",
              month: "short",
              year: "numeric",
              timeZone: "Asia/Kolkata",
            })}{" "}
            (IST)
          </span>
        </div>
        <div className="period-switch" aria-label="Reporting period">
          <Link
            href={`/dashboard?days=7&q=${encodeURIComponent(q)}`}
            aria-current={days === 7 ? "true" : undefined}
            className={days === 7 ? "selected" : ""}
          >
            Last 7 days
          </Link>
          <Link
            href={`/dashboard?days=30&q=${encodeURIComponent(q)}`}
            aria-current={days === 30 ? "true" : undefined}
            className={days === 30 ? "selected" : ""}
          >
            Last 30 days
          </Link>
        </div>
      </div>
      <section className="metrics metrics-six" aria-label="Activity totals">
        <Metric
          label="Total orders"
          value={data.orders}
          note="Open filtered orders"
          icon={<Box size={20} />}
          href={`/orders?from=${data.start}&to=${data.end}`}
        />
        <Metric
          label="Forward shipments"
          value={data.shipments}
          note="Excludes reverse shipments"
          icon={<Truck size={20} />}
          href={`/shipments?from=${data.start}&to=${data.end}`}
        />
        <Metric
          label="In-process"
          value={data.inProcess}
          note="Includes open exceptions"
          icon={<Clock size={20} />}
          href={`/shipments?status=in_process&from=${data.start}&to=${data.end}`}
        />
        <Metric
          label="Delivered"
          value={data.delivered}
          note={data.shipments ? `${rate}% of ${data.shipments} forward shipments` : "No forward shipments"}
          icon={<CheckCheck size={20} />}
          accent
          href={`/shipments?status=delivered&from=${data.start}&to=${data.end}`}
        />
        <Metric
          label="NDR cases"
          value={data.ndrCases}
          note={
            data.ndrOpen > 0
              ? `${data.ndrOpen} open delivery failure${data.ndrOpen === 1 ? "" : "s"}`
              : "Delivery exceptions in period"
          }
          icon={<ShieldAlert size={20} />}
          href={`/exceptions?queue=ndr&from=${data.start}&to=${data.end}`}
        />
        <Metric
          label="NPR cases"
          value={data.nprCases}
          note={
            data.nprOpen > 0
              ? `${data.nprOpen} open pickup failure${data.nprOpen === 1 ? "" : "s"}`
              : "Pickup exceptions in period"
          }
          icon={<AlertTriangle size={20} />}
          href={`/exceptions?queue=npr&from=${data.start}&to=${data.end}`}
        />
      </section>
      <div className="insight-grid">
        <section className={`card trend-card ${chart.trend}`}>
          <div className="card-heading">
            <div>
              <h2>Shipment activity</h2>
              <p className="muted">Forward shipments by creation date</p>
            </div>
            <div className="chart-legend">
              <span>
                <i />
                Created
              </span>
              <span>
                <i />
                Delivered
              </span>
            </div>
          </div>
          {peak === 0 ? (
            <p className="empty-state">No forward shipments were created in this period.</p>
          ) : (
            <div
              className={`chart ${chart.plot}`}
              role="img"
              aria-label={`Shipments created by date. ${data.trend.map((d) => `${d.day}: ${d.count} created, ${d.delivered} currently delivered`).join("; ")}`}
            >
              <div className="chart-axis">
                <span>{max}</span>
                <span>{max / 2}</span>
                <span>0</span>
              </div>
              <div className={`chart-bars ${days === 30 ? `chart-dense ${chart.dense}` : chart.week}`}>
                {data.trend.map((d, i) => (
                  <div className={`chart-day ${chart.day}`} key={d.day}>
                    <div
                      className={`bar-pair ${chart.pair}`}
                      title={`${d.day}: ${d.count} shipments, ${d.delivered} delivered`}
                    >
                      <div
                        className="bar"
                        style={{ height: `${(d.count / max) * 100}%` }}
                      />
                      <div
                        className="bar delivered-bar"
                        style={{ height: `${(d.delivered / max) * 100}%` }}
                      />
                    </div>
                    <span>
                      {days === 7
                        ? new Date(d.day + "T00:00:00Z").toLocaleDateString(
                            "en-IN",
                            { weekday: "short", timeZone: "Asia/Kolkata" },
                          )
                        : i % 5 === 0
                          ? d.day.slice(8)
                          : ""}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
          <div className="chart-foot">
            <span>
              <span className="small-teal-dot" /> Shipment creation dates, IST
            </span>
            <span>Delivered as of now</span>
          </div>
          {peak > 0 && (
            <details className={chart.details}>
              <summary>Daily counts and shipment links</summary>
              <div className={chart.days} tabIndex={0} role="region" aria-label="Daily shipment counts">
                <table>
                  <thead>
                    <tr><th>Created on</th><th>Created</th><th>Delivered</th></tr>
                  </thead>
                  <tbody>
                    {data.trend.map(({ day, count, delivered }) => (
                      <tr key={day}>
                        <td>
                          {count ? (
                            <Link className="text-link" href={`/shipments?from=${day}&to=${day}`}>
                              {day}
                            </Link>
                          ) : day}
                        </td>
                        <td>{count}</td>
                        <td>{delivered}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </section>
        <section className="card status-card">
          <div className="card-heading">
            <div>
              <h2>Shipment breakdown</h2>
              <p className="muted">Current status for this period</p>
            </div>
          </div>
          <div className="breakdown">
            <div className="shipment-ring">
              <svg viewBox="0 0 120 120" aria-label="Status distribution" role="img">
                <circle cx="60" cy="60" r="50" className="ring-track" />
                {data.groups.map((g, i) => {
                  const prior = data.groups.slice(0, i).reduce((sum, group) => sum + group.count, 0);
                  return (
                    <circle
                      key={g.status}
                      className={`segment-${g.status}`}
                      cx="60" cy="60" r="50"
                      pathLength={data.shipments}
                      strokeDasharray={`${g.count} ${data.shipments}`}
                      strokeDashoffset={-prior}
                    >
                      <title>{`${g.status.replaceAll("_", " ")}: ${g.count}`}</title>
                    </circle>
                  );
                })}
              </svg>
              <strong>{data.shipments ? `${rate}%` : "—"}</strong>
              <span>Delivered</span>
            </div>
            <ul className="status-list">
              {[
                ["delivered", "Delivered"],
                ["in_transit", "In transit"],
                ["out_for_delivery", "Out for delivery"],
                ["info_received", "Awaiting pickup"],
                ["exception", "Exception"],
                ["rto", "Return to origin"],
                ...(data.groups.some(g => g.status === "cancelled") ? [["cancelled", "Cancelled"]] : []),
              ].map(([status, label]) => (
                <li key={status}>
                  <Link
                    href={`/shipments?status=${status}&from=${data.start}&to=${data.end}`}
                    className="status-breakdown-link"
                  >
                    <span>
                      <i className={`segment-${status}`} />
                      {label}
                    </span>
                    <strong>
                      {data.groups.find((g) => g.status === status)?.count || 0}
                    </strong>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </section>
      </div>
      <section className="card activity-card" id="activity">
        <div className="card-heading">
          <div>
            <h2>
              Recent activity <span className="count-pill">{data.matches}</span>
            </h2>
            <p className="muted">The latest orders in your workspace</p>
          </div>
          <form className="search-form" action="/dashboard">
            <input type="hidden" name="days" value={days} />
            <Search size={17} />
            <label className="sr-only" htmlFor="activity-search">
              Search recent activity
            </label>
            <input
              id="activity-search"
              name="q"
              defaultValue={q}
              maxLength={100}
              placeholder="Search reference, customer or city"
            />
            <button className="search-submit" aria-label="Search activity">
              <ArrowRight size={16} />
            </button>
          </form>
        </div>
        <div className="table-scroll">
          <table>
            <caption className="sr-only">
              Recent order and shipment activity
            </caption>
            <thead>
              <tr>
                <th>Order reference</th>
                <th>Customer</th>
                <th>Destination</th>
                <th>Status</th>
                <th className="number">Order value</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {data.activity.map((row) => (
                <tr key={row.id}>
                  <td className="order-reference">
                    <Link href={`/orders/${row.id}`} className="order-ref-link">
                      <span className="table-icon">
                        <Box size={16} />
                      </span>
                      {row.reference}
                    </Link>
                  </td>
                  <td>{row.customer}</td>
                  <td>{row.destination}</td>
                  <td>
                    <Badge status={row.status} label={row.mode ? shipmentLabel(row) : undefined} />
                  </td>
                  <td className="number">{formatINR(row.amount_paise)}</td>
                  <td className="muted">
                    {new Date(
                      row.created_date + "T00:00:00Z",
                    ).toLocaleDateString("en-IN", {
                      day: "2-digit",
                      month: "short",
                      timeZone: "Asia/Kolkata",
                    })}
                  </td>
                </tr>
              ))}
              {data.activity.length === 0 && (
                <tr>
                  <td colSpan={6}>
                    <div className="empty-state">
                      <Search size={25} />
                      <h3>No activity found</h3>
                      <p>Try another reference, customer or destination.</p>
                      <Link href={`/dashboard?days=${days}`}>Clear search</Link>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="table-footer">
          <span>
            Showing {data.activity.length} of {data.matches} matching orders
          </span>
          <span className="muted">Open Orders to manage activity</span>
        </div>
      </section>
      <section className="bottom-grid">
        <div className="workspace-summary">
          <span className="summary-icon">
            <Warehouse size={22} />
          </span>
          <div>
            <h3>Your workspace is taking shape.</h3>
            <p>Customer pickup locations. One connected workspace.</p>
          </div>
          <Link href="/settings" aria-label="Open workspace settings">
            <ArrowUpRight size={21} />
          </Link>
        </div>
        <Link href="/orders" className="next-stage-card">
          <div>
            <span className="eyebrow">ORDER MANAGEMENT</span>
            <h3>From orders to opportunity.</h3>
            <p>Order management, imports and warehouses</p>
          </div>
          <ChevronRight size={22} />
        </Link>
      </section>
    </>
  );
}
