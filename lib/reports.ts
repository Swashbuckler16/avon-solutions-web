import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { User } from "./auth-core.ts";
import {
  ORDER_SOURCE_SQL,
  InputError,
  record,
  text,
  date,
  writable,
  transaction,
} from "./orders.ts";
import { csv, isoWithZone, IST_OFFSET_MS } from "./order-format.ts";
import { integer } from "./operations.ts";
import { performance } from "./performance.ts";

export type ReportFilters = {
  from: string;
  to: string;
  carrier: string;
  status: string;
  mode: string;
  direction: string;
  customer_id: string;
  last_days: string;
  basis: string;
  zone: string;
  source: string;
  ids: string;
};
export function reportFilters(input: unknown): ReportFilters {
  const v = record(input),
    from = v.from ? date(v.from, "From") : "",
    to = v.to ? date(v.to, "To") : "";
  if (from && to && from > to)
    throw new InputError("Start date must not follow end date.");
  const carrier = text(v.carrier ?? "", "Carrier", 40, false),
    status = text(v.status ?? "", "Status", 30, false),
    mode = text(v.mode ?? "simulator", "Mode", 20),
    direction = text(v.direction ?? "", "Direction", 10, false);
  if (
    !["simulator", "fixture", "all"].includes(mode) ||
    !["", "forward", "reverse"].includes(direction) ||
    ![
      "",
      "info_received",
      "in_transit",
      "out_for_delivery",
      "delivered",
      "exception",
      "rto",
      "cancelled",
    ].includes(status)
  )
    throw new InputError("Invalid report filter.");
  const customer_id = text(v.customer_id ?? "", "Customer", 160, false);
  const last_days = String(integer(v.last_days || 0, "Rolling days", 0, 365));
  if (last_days !== "0" && (from || to))
    throw new InputError("Choose fixed dates or a rolling window, not both.");
  const basis = text(v.basis ?? "created", "Date basis"),
    zone = text(v.zone ?? "IST", "Time zone"),
    source = text(v.source ?? "", "Source", 20, false);
  if (
    !["created", "delivered"].includes(basis) ||
    !["UTC", "IST"].includes(zone) ||
    !["", "manual", "import", "channel", "transform", "sample"].includes(source)
  )
    throw new InputError("Invalid date basis, time zone or source.");
  const ids = [
    ...new Set(
      text(
        typeof v.ids === "string"
          ? v.ids.replace(/[\r\n\t]+/g, ",")
          : (v.ids ?? ""),
        "Identifiers",
        3000,
        false,
      )
        .split(/[,;]+/)
        .map((x) => x.trim())
        .filter(Boolean),
    ),
  ];
  if (ids.length > 100)
    throw new InputError("Use up to 100 order IDs, references or waybills.");
  if (ids.length === 0 && typeof v.ids === "string" && v.ids.trim())
    throw new InputError("Enter at least one identifier.");
  return {
    from,
    to,
    carrier,
    status,
    mode,
    direction,
    customer_id,
    last_days,
    basis,
    zone,
    source,
    ids: ids.join(","),
  };
}
export function reportRows(
  db: DatabaseSync,
  user: User,
  input: unknown,
  search?: string,
  now = Date.now(),
) {
  const f = reportFilters(input),
    where: string[] = [],
    values: SQLInputValue[] = [];
  const offset = f.zone === "IST" ? IST_OFFSET_MS : 0;
  const deliveredAt =
    "(SELECT MIN(t.occurred_at) FROM tracking_events t WHERE t.shipment_id=s.id AND t.status='delivered' AND t.applied=1)";
  // Legacy fixtures have calendar dates only. Never shift those by guessing a time.
  const createdDay = `CASE WHEN s.created_at>0 THEN date((s.created_at+${offset})/1000,'unixepoch') ELSE s.created_date END`;
  const cohort = f.basis === "delivered"
    ? `date((${deliveredAt}+${offset})/1000,'unixepoch')`
    : createdDay;
  if (f.basis === "delivered")
    where.push("s.status='delivered' AND " + deliveredAt + " IS NOT NULL");
  if (f.ids) {
    const ids = f.ids.split(",").map((x) => x.toLowerCase());
    const slots = ids.map(() => "?").join(",");
    where.push(
      `(lower(s.id) IN (${slots}) OR lower(o.id) IN (${slots}) OR lower(o.reference) IN (${slots}) OR lower(s.awb) IN (${slots}))`,
    );
    values.push(...ids, ...ids, ...ids, ...ids);
  }
  if (Number(f.last_days)) {
    f.to = new Date(now + offset).toISOString().slice(0, 10);
    f.from = new Date(Date.parse(f.to) - (Number(f.last_days) - 1) * 86400000)
      .toISOString()
      .slice(0, 10);
  }
  if (user.customer_id) {
    where.push("o.customer_id=?");
    values.push(user.customer_id);
  }
  if (search !== undefined) {
    where.push(
      "(instr(lower(o.reference),lower(?))>0 OR instr(lower(coalesce(s.awb,'')),lower(?))>0)",
    );
    values.push(search, search);
  }
  for (const [value, column, operator] of [
    [f.customer_id, "o.customer_id", "="],
    [f.source, "(" + ORDER_SOURCE_SQL + ")", "="],
    [f.from, cohort, ">="],
    [f.to, cohort, "<="],
    [f.carrier, "s.carrier", "="],
    [f.status, "s.status", "="],
    [f.direction, "s.direction", "="],
    [f.mode === "all" ? "" : f.mode, "s.mode", "="],
  ])
    if (value) {
      where.push(`${column}${operator}?`);
      values.push(value);
    }
  const rows = db
    .prepare(
      `SELECT s.id,s.order_id,s.awb,s.status,s.carrier,s.service,s.mode,s.direction,${createdDay} created_date,s.created_at,s.price_paise,s.qa_status,s.expected_delivery_at,s.last_event_at,s.last_scan_at,s.snapshot,o.reference,o.customer,o.customer_id,
    ${deliveredAt} delivered_at, ${cohort} cohort_date, (${ORDER_SOURCE_SQL}) order_source,
    (SELECT count(*) FROM exception_cases e WHERE e.shipment_id=s.id AND e.status<>'resolved') open_cases,
    (SELECT status FROM delivery_proofs p WHERE p.shipment_id=s.id ORDER BY created_at DESC,id DESC LIMIT 1) proof_status,
    f.quoted_paise,f.invoiced_paise,f.invoice_ref,f.resolution,f.resolution_note,f.revision freight_revision,b.score,b.note feedback_note,b.revision feedback_revision
    FROM shipments s JOIN orders o ON o.id=s.order_id LEFT JOIN freight_entries f ON f.shipment_id=s.id LEFT JOIN shipment_feedback b ON b.shipment_id=s.id
    ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY cohort_date DESC,s.created_at DESC,s.id DESC LIMIT ${search === undefined ? 5001 : 50}`,
    )
    .all(...values);
  if (rows.length > 5000)
    throw new InputError(
      "Report exceeds 5,000 shipments. Narrow the date range.",
    );
  return rows.map((r) => ({ ...r }));
}
export function analytics(
  db: DatabaseSync,
  user: User,
  input: unknown,
  now = Date.now(),
) {
  const rows = reportRows(db, user, input, undefined, now),
    delivered = rows.filter((r) => r.status === "delivered"),
    timed = delivered.filter(
      (r) => r.delivered_at != null && Number(r.created_at) > 0,
    ),
    responses = rows.filter((r) => r.score != null),
    freight = rows.filter((r) => r.invoiced_paise != null);
  const carriers = [...new Set(rows.map((r) => String(r.carrier)))].map(
    (carrier) => {
      const group = rows.filter((r) => r.carrier === carrier);
      return {
        carrier,
        total: group.length,
        delivered: group.filter((r) => r.status === "delivered").length,
        exceptions: group.reduce((sum, r) => sum + Number(r.open_cases), 0),
      };
    },
  );
  return {
    rows,
    carriers,
    total: rows.length,
    orders: new Set(rows.map((r) => r.order_id)).size,
    delivered: delivered.length,
    deliveryPercent: rows.length
      ? Math.round((delivered.length / rows.length) * 100)
      : null,
    averageHours: timed.length
      ? timed.reduce(
          (sum, r) =>
            sum + (Number(r.delivered_at) - Number(r.created_at)) / 3600000,
          0,
        ) / timed.length
      : null,
    returns: rows.filter((r) => r.direction === "reverse").length,
    openCases: rows.reduce((sum, r) => sum + Number(r.open_cases), 0),
    verifiedProofs: rows.filter((r) => r.proof_status === "verified").length,
    feedbackCount: responses.length,
    nps: responses.length
      ? Math.round(
          ((responses.filter((r) => Number(r.score) >= 9).length -
            responses.filter((r) => Number(r.score) <= 6).length) /
            responses.length) *
            100,
        )
      : null,
    missingFeedback: delivered.filter(
      (r) =>
        r.direction === "forward" && r.score == null && r.mode === "simulator",
    ).length,
    disputed: freight.filter((r) => r.resolution === "disputed").length,
    resolved: freight.filter((r) => r.resolution === "resolved").length,
    differences: freight.filter((r) => r.invoiced_paise !== r.quoted_paise)
      .length,
    freightCount: freight.length,
    variancePaise: freight.reduce(
      (sum, r) => sum + Number(r.invoiced_paise) - Number(r.quoted_paise),
      0,
    ),
  };
}
export function reportCsv(
  db: DatabaseSync,
  user: User,
  filters: unknown,
  now = Date.now(),
) {
  const f = reportFilters(filters);
  const rows = reportRows(db, user, f, undefined, now);
  return csv([
    [
      "Reference",
      "Waybill",
      "Customer",
      "Carrier",
      "Service",
      "Mode",
      "Direction",
      "Status",
      `Created ${f.zone}`,
      "Test charge INR",
      "Open cases",
      "Latest POD",
      "Return QA",
      "Supplied quote INR",
      "Supplied invoice INR",
      "Variance INR",
      "Invoice reference",
      "Feedback score",
      "Resolution",
      "Order source",
      "Cohort date",
      "Date basis",
      "Zone",
    ],
    ...rows.map((r) => [
      String(r.reference),
      String(r.awb ?? ""),
      String(r.customer),
      String(r.carrier),
      String(r.service),
      String(r.mode),
      String(r.direction),
      String(r.status),
      String(r.created_date),
      Number(r.price_paise) / 100,
      Number(r.open_cases),
      String(r.proof_status ?? "none"),
      String(r.qa_status),
      r.quoted_paise == null ? "" : Number(r.quoted_paise) / 100,
      r.invoiced_paise == null ? "" : Number(r.invoiced_paise) / 100,
      r.invoiced_paise == null
        ? ""
        : (Number(r.invoiced_paise) - Number(r.quoted_paise)) / 100,
      String(r.invoice_ref ?? ""),
      r.score == null ? "" : Number(r.score),
      String(r.resolution ?? ""),
      String(r.order_source),
      String(r.cohort_date),
      f.basis,
      f.zone,
    ]),
  ]);
}
export function reportDefinitions(db: DatabaseSync, user: User, page = 1) {
  return db
    .prepare(
      "SELECT * FROM report_definitions WHERE user_id=? AND scope_customer_id IS ? ORDER BY name,id LIMIT 26 OFFSET ?",
    )
    .all(user.id, user.customer_id ?? null, (page - 1) * 25)
    .map(
      (r) =>
        ({ ...r, filters: JSON.parse(String(r.filters)) }) as {
          id: string;
          name: string;
          interval_hours: number;
          next_run: number;
          attempts: number;
          available_at: number;
          revision: number;
          format: string;
          filters: ReportFilters;
        },
    );
}
export function saveReport(db: DatabaseSync, user: User, input: unknown) {
  writable(user);
  const v = record(input),
    name = text(v.name, "Name", 80),
    filters = reportFilters(v.filters),
    hours = integer(v.interval_hours, "Schedule hours", 0, 720);
  const format = text(v.format ?? "csv", "Report format");
  if (!["csv", "xlsx"].includes(format))
    throw new InputError("Choose CSV or XLSX.");
  if (hours && hours < 1)
    throw new InputError("Schedule must be hourly or slower.");
  return transaction(db, () => {
    const id = v.id ? text(v.id, "Report") : randomUUID();
    if (v.id) {
      const old = db
        .prepare("SELECT * FROM report_definitions WHERE id=? AND user_id=? AND scope_customer_id IS ?")
        .get(id, user.id, user.customer_id ?? null);
      if (!old) throw new InputError("Report not found.", 404);
      if (old.revision !== Number(v.revision))
        throw new InputError("Report changed. Reload.", 409);
      db.prepare(
        "UPDATE report_definitions SET name=?,filters=?,interval_hours=?,next_run=?,revision=revision+1 WHERE id=?",
      ).run(
        name,
        JSON.stringify(filters),
        hours,
        Date.now() + hours * 3600000,
        id,
      );
    } else
      db.prepare(
        "INSERT INTO report_definitions(id,user_id,name,filters,interval_hours,next_run,scope_customer_id) VALUES (?,?,?,?,?,?,?)",
      ).run(
        id,
        user.id,
        name,
        JSON.stringify(filters),
        hours,
        Date.now() + hours * 3600000,
        user.customer_id ?? null,
      );
    db.prepare("UPDATE report_definitions SET format=? WHERE id=?").run(
      format,
      id,
    );
    return {
      id,
      message: "Report saved. Scheduled output stays in the local outbox.",
    };
  });
}
export function runReport(
  db: DatabaseSync,
  user: User,
  id: string,
  now = Date.now(),
) {
  writable(user);
  return transaction(db, () => {
    const definition = db
      .prepare("SELECT * FROM report_definitions WHERE id=? AND user_id=? AND scope_customer_id IS ?")
      .get(id, user.id, user.customer_id ?? null);
    if (!definition) throw new InputError("Report not found.", 404);
    let content = "",
      workbook = "",
      status = "ready",
      message = "CSV generated in local outbox. No email sent.";
    try {
      content = reportCsv(db, user, JSON.parse(String(definition.filters)),now);
      if (definition.format === "xlsx")
        workbook = JSON.stringify(
          reportWorkbook(db, user, JSON.parse(String(definition.filters)),now),
        );
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      status = "failed";
      message = error.message;
    }
    const run = randomUUID();
    db.prepare(
      "INSERT INTO report_runs(id,definition_id,user_id,created_at,status,message,content,recipient) VALUES (?,?,?,?,?,?,?,?)",
    ).run(run, id, user.id, now, status, message, content, user.email);
    if (status === "ready")
      message = `${String(definition.format).toUpperCase()} snapshot generated locally. No email sent.`;
    db.prepare(
      "UPDATE report_runs SET format=?,workbook=?,message=? WHERE id=?",
    ).run(definition.format, workbook, message, run);
    return { id: run, message, status };
  });
}
// A committed lease survives process termination. The result and schedule update
// share one transaction, so a restarted worker cannot publish a second file.
const leaseMs = 5 * 60_000;
const maxAttempts = 3;

export function runScheduledReports(
  db: DatabaseSync,
  at?: number,
  owner?: User,
) {
  if (owner) writable(owner);
  if (db.isTransaction) throw new Error("Scheduling requires an independent connection transaction.");
  const scanAt = at ?? Date.now();
  const due = db.prepare(
    `SELECT id,next_run,revision,attempts FROM report_definitions
     WHERE interval_hours>0 AND next_run<=? AND available_at<=?
     ${owner ? "AND user_id=? AND scope_customer_id IS ?" : ""}
     ORDER BY next_run,id LIMIT 50`,
  ).all(scanAt, scanAt, ...(owner ? [owner.id, owner.customer_id ?? null] : []));
  const results = [];
  for (const job of due) {
    const now = at ?? Date.now();
    const expired = job.attempts === maxAttempts;
    const attempt = expired ? maxAttempts : Number(job.attempts) + 1;
    const lease = now + leaseMs;
    const claim = db.prepare(
      `UPDATE report_definitions SET attempts=?,available_at=?
       WHERE id=? AND revision=? AND next_run=? AND attempts=?
       AND interval_hours>0 AND available_at<=?`,
    ).run(attempt, lease, job.id, job.revision, job.next_run, job.attempts, now);
    if (!claim.changes) continue;

    const result = transaction(db, () => {
      const d = db.prepare(
        `SELECT * FROM report_definitions WHERE id=? AND revision=? AND next_run=?
         AND attempts=? AND available_at=? AND interval_hours>0`,
      ).get(job.id, job.revision, job.next_run, attempt, lease);
      if (!d) return;
      const row = db.prepare(
        "SELECT id,email,name,role,customer_id FROM users WHERE id=? AND enabled=1 AND password_hash<>'pending'",
      ).get(d.user_id) as User | undefined;
      const scope = d.scope_customer_id === null ? null : String(d.scope_customer_id);
      const failure = (message: string) => {
        const id = randomUUID();
        db.prepare(
          "INSERT INTO report_runs(id,definition_id,user_id,created_at,status,message,recipient,format) VALUES (?,?,?,?,'failed',?,'',?)",
        ).run(id, d.id, d.user_id, now, message, d.format);
        return { id, status: "failed", message };
      };
      let run;
      let pause = false;
      if (!row || row.role === "viewer" || (row.customer_id && row.customer_id !== scope) ||
          (scope && !db.prepare("SELECT id FROM customers WHERE id=? AND active=1").get(scope))) {
        pause = true;
        run = failure("Owner unavailable. Schedule paused.");
      } else if (expired) {
        run = failure("Last worker lease expired.");
      } else {
        try {
          run = runReport(db, { ...row, customer_id: scope }, String(d.id), now);
        } catch {
          run = failure("Report generation interrupted.");
        }
      }
      if (run.status === "failed" && !pause) {
        pause = attempt >= maxAttempts;
        run.message += pause ? " Retry limit reached. Edit the schedule to resume."
          : attempt === 1 ? " Retry in one minute." : " Retry in two minutes.";
      }
      db.prepare(
        "UPDATE report_runs SET scheduled_for=?,attempt=?,message=? WHERE id=?",
      ).run(d.next_run, attempt, run.message, run.id);
      if (pause) {
        db.prepare(
          "UPDATE report_definitions SET interval_hours=0,next_run=0,revision=revision+1 WHERE id=?",
        ).run(d.id);
      } else if (run.status === "ready") {
        // Coalesce missed intervals. The schedule trigger clears the lease.
        db.prepare(
          "UPDATE report_definitions SET next_run=?,revision=revision+1 WHERE id=?",
        ).run(now + Number(d.interval_hours) * 3600000, d.id);
      } else {
        db.prepare("UPDATE report_definitions SET available_at=? WHERE id=?")
          .run((at ?? Date.now()) + attempt * 60_000, d.id);
      }
      return { ...run, attempt, lag_ms: now - Number(d.next_run) };
    });
    if (result) results.push(result);
  }
  return results;
}
export function reportRuns(db: DatabaseSync, user: User) {
  return db
    .prepare(
      "SELECT r.id,r.created_at,r.scheduled_for,r.attempt,r.status,r.message,r.recipient,r.delivery,r.format,d.name FROM report_runs r JOIN report_definitions d ON d.id=r.definition_id WHERE r.user_id=? AND d.scope_customer_id IS ? ORDER BY r.created_at DESC,r.id DESC LIMIT 100",
    )
    .all(user.id, user.customer_id ?? null)
    .map((r) => ({ ...r }));
}
export function reportDownload(db: DatabaseSync, user: User, id: string) {
  const row = db
    .prepare("SELECT content,status FROM report_runs WHERE id=? AND user_id=? AND definition_id IN (SELECT id FROM report_definitions WHERE scope_customer_id IS ?)")
    .get(id, user.id, user.customer_id ?? null);
  if (!row) throw new InputError("Report run not found.", 404);
  if (row.status !== "ready")
    throw new InputError("Failed report has no download.", 409);
  return String(row.content);
}

export type Workbook = { name: string; rows: (string | number)[][] }[];
export function reportWorkbook(
  db: DatabaseSync,
  user: User,
  input: unknown,
  now = Date.now(),
): Workbook {
  const f = reportFilters(input);
  const data = analytics(db, user, f, now),
    p = performance(data.rows, now, f.zone);
  return [
    {
      name: "Summary",
      rows: [
        ["Metric", "Value"],
        ["Shipments", data.total],
        ["Distinct orders", data.orders],
        ["Delivered", data.delivered],
        ["Early", p.early],
        ["On estimated day", p.onTime],
        ["Late", p.late],
        ["Unknown estimate", p.unknown],
        ["Open overdue", p.overdue],
        ["Stale over 7 days", p.stale],
        ["NPS", data.nps ?? "No responses"],
        ["Missing feedback", data.missingFeedback],
        ["Disputed", data.disputed],
        ["Resolved", data.resolved],
        [
          "Freight variance INR",
          data.freightCount ? data.variancePaise / 100 : "No comparisons",
        ],
        [
          "Definition",
          f.basis +
            " cohort, " +
            f.zone +
            ". Estimates use the selected time zone.",
        ],
      ],
    },
    {
      name: "Shipments",
      rows: [
        [
          "Reference",
          "Waybill",
          "Customer",
          "Carrier",
          "Status",
          "Direction",
          `Created ${f.zone}`,
          `Estimated delivery ${f.zone}`,
          `Actual delivery ${f.zone}`,
          "Simulated INR",
          "Invoice INR",
          "Variance INR",
          "Resolution",
          "Feedback score",
          "Order source",
          "Cohort date",
        ],
        ...data.rows.map((r) => [
          String(r.reference),
          String(r.awb || ""),
          String(r.customer),
          String(r.carrier),
          String(r.status),
          String(r.direction),
          String(r.created_date),
          r.expected_delivery_at
            ? isoWithZone(Number(r.expected_delivery_at), f.zone)
            : "",
          r.delivered_at ? isoWithZone(Number(r.delivered_at), f.zone) : "",
          Number(r.price_paise) / 100,
          r.invoiced_paise == null ? "" : Number(r.invoiced_paise) / 100,
          r.invoiced_paise == null
            ? ""
            : (Number(r.invoiced_paise) - Number(r.quoted_paise)) / 100,
          String(r.resolution || ""),
          r.score == null ? "" : Number(r.score),
          String(r.order_source),
          String(r.cohort_date),
        ]),
      ],
    },
    {
      name: "Payments",
      rows: [["Payment", "Shipments"], ...p.payments],
    },
    { name: "Weights", rows: [["Actual weight", "Shipments"], ...p.weights] },
    {
      name: "Regions",
      rows: [["Destination country / state", "Shipments"], ...p.regions],
    },
    { name: "Daily", rows: [[f.basis + " " + f.zone, "Shipments"], ...p.days] },
    {
      name: "Products",
      rows: [
        ["SKU or product (top 20)", "Units in distinct forward orders"],
        ...p.products,
      ],
    },
    {
      name: "Customers",
      rows: [["Customer (top 20)", "Distinct forward orders"], ...p.customers],
    },
    {
      name: "Filters",
      rows: [
        ["Filter", "Value"],
        ...Object.entries(reportFilters(input)),
        [`Generated ${f.zone}`, isoWithZone(now, f.zone)],
      ],
    },
  ];
}
export function savedWorkbook(
  db: DatabaseSync,
  user: User,
  id: string,
): Workbook {
  const r = db
    .prepare(
      "SELECT workbook,status,format FROM report_runs WHERE id=? AND user_id=? AND definition_id IN (SELECT id FROM report_definitions WHERE scope_customer_id IS ?)",
    )
    .get(id, user.id, user.customer_id ?? null);
  if (!r) throw new InputError("Report run not found.", 404);
  if (r.status !== "ready" || r.format !== "xlsx")
    throw new InputError("This run has no Excel snapshot.", 409);
  return JSON.parse(String(r.workbook));
}
