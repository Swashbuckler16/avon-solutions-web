import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { listExceptionCases } from "@/lib/operations";
import { InputError, customers } from "@/lib/orders";
import { CaseFile } from "@/components/case-file";
import { PageHeading } from "@/components/ui";
import {
  ExceptionQueue,
  OperationForm,
} from "@/components/operations-controls";
export default async function Exceptions({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser(),
    db = getDb(),
    staff = !user.customer_id && user.role !== "viewer",
    write = user.role !== "viewer",
    raw = await searchParams,
    params = new URLSearchParams();
  for (const [key, value] of Object.entries(raw))
    if (typeof value === "string") params.set(key, value);
  let data;
  try {
    data = listExceptionCases(db, user, params);
  } catch (error) {
    if (error instanceof InputError)
      return (
        <div role="alert" className="notice">
          {error.message} <Link href="/exceptions">Clear filters</Link>
        </div>
      );
    throw error;
  }
  const activeCustomer = user.customer_id
    ? customers(db, user).find((c) => c.id === user.customer_id)
    : undefined;
  const scopeLabel = activeCustomer
    ? activeCustomer.name
    : user.customer_id
      ? user.customer_id
      : "Workspace (all customers)";
  const pageLink = (page: number) => {
    const next = new URLSearchParams(params);
    next.set("page", String(page));
    return "/exceptions?" + next.toString();
  };
  const shipments = staff
    ? db
        .prepare(
          `SELECT s.id, s.awb, s.status, o.reference
    FROM shipments s JOIN orders o ON s.order_id=o.id
    WHERE s.mode='simulator' AND s.status NOT IN ('delivered','cancelled','rto')
    ORDER BY s.created_at DESC,s.id LIMIT 200`,
        )
        .all()
    : [];
  const panels = {
    total: "All matches",
    required: "Action required",
    requested: "Requested",
    picked: "Picked up / moving",
    delivered: "Delivered",
    rto: "RTO",
    overdue: "Overdue",
  };

  const startIndex = data.total ? (data.page - 1) * data.limit + 1 : 0;
  const endIndex = data.total
    ? Math.min(data.page * data.limit, data.total)
    : 0;
  return (
    <>
      <PageHeading
        eyebrow="EXCEPTION DESK"
        title="A clear next step for every delay."
        description={
          activeCustomer
            ? `Scoped to ${activeCustomer.name}. NDR tracks delivery failures; NPR tracks pickup failures.`
            : "NDR tracks delivery failures; NPR tracks pickup failures. Case closure does not change shipment tracking."
        }
      />
      <p className="notice">
        Local simulation only. Requests, contact notes and resolutions are
        stored here; no carrier receives them. Applied tracking exceptions open
        cases automatically.
      </p>
      <section className="card op-panel">
        <form action="/exceptions" className="order-filters">
          <label>
            Search cases
            <input
              name="q"
              maxLength={100}
              defaultValue={params.get("q") || ""}
              placeholder="AWB, reference, customer or reason"
            />
          </label>
          <label>
            Queue
            <select name="queue" defaultValue={params.get("queue") || ""}>
              <option value="">All queues</option>
              <option value="ndr">NDR · delivery</option>
              <option value="npr">NPR · pickup</option>
            </select>
          </label>
          <label>
            Case status
            <select name="status" defaultValue={params.get("status") || ""}>
              <option value="">All statuses</option>
              <option value="open">Open</option>
              <option value="requested">Action requested</option>
              <option value="resolved">Resolved</option>
            </select>
          </label>
          <label>
            From (UTC)
            <input
              type="date"
              name="from"
              defaultValue={params.get("from") || ""}
            />
          </label>
          <label>
            To (UTC)
            <input
              type="date"
              name="to"
              defaultValue={params.get("to") || ""}
            />
          </label>
          <button className="button">Apply filters</button>
          <Link className="text-link" href="/exceptions">
            Reset
          </Link>
        </form>
        <nav className="case-panels" aria-label="Queue breakdown">
          {Object.entries(panels).map(([key, label]) => {
            const next = new URLSearchParams(params);
            next.delete("page");
            if (key === "total") next.delete("bucket");
            else next.set("bucket", key);
            return (
              <Link
                key={key}
                href={"/exceptions?" + next.toString()}
                aria-current={
                  (params.get("bucket") || "total") === key ? "page" : undefined
                }
              >
                {label}
                <strong>{data.counts[key]}</strong>
              </Link>
            );
          })}
        </nav>
        <p className="field-help">
          Case and shipment counts can overlap. Overdue means an unresolved
          follow-up before today in India.
        </p>
        {write && (
          <CaseFile
            key={JSON.stringify([user.id, user.customer_id, params.toString()])}
            rows={data.rows}
          />
        )}
        <ExceptionQueue
          now={Date.now()}
          key={`${user.customer_id || "workspace"}:${params.toString()}`}
          rows={data.rows}
          staff={staff}
          write={write}
          page={data.page}
          pages={data.pages}
          total={data.total}
          scopeLabel={scopeLabel}
        />
        <div className="table-footer">
          <span className="queue-range">
            {data.total
              ? `Showing ${startIndex}–${endIndex} of ${data.total} cases · Page ${data.page} of ${data.pages} · ${data.limit} per page`
              : `0 matching cases · Page 1 of 1`}
          </span>
          <nav className="pagination" aria-label="Exception cases pagination">
            {data.page > 1 && (
              <Link href={pageLink(data.page - 1)}>← Previous</Link>
            )}
            {data.page < data.pages && (
              <Link href={pageLink(data.page + 1)}>Next →</Link>
            )}
          </nav>
        </div>
      </section>
      {staff && shipments.length > 0 && (
        <OperationForm
          title="Open a local exception"
          action="exception_open"
          fields={[
            {
              name: "shipment_id",
              label: "Active shipment (latest 200)",
              options: shipments.map((s) => ({
                value: String(s.id),
                label: `${s.reference} · ${s.awb} · ${s.status}`,
              })),
            },
            {
              name: "kind",
              label: "Queue",
              options: [
                { value: "npr", label: "NPR · pickup failure" },
                { value: "ndr", label: "NDR · delivery failure" },
              ],
            },
            { name: "reason", label: "Failure reason", type: "textarea" },
          ]}
          button="Open case"
        />
      )}
    </>
  );
}
