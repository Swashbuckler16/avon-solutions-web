import { randomUUID, createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { User } from "./auth-core.ts";
import {
  InputError,
  record,
  text,
  multilineText,
  writable,
  transaction,
  getOrder,
  saveOrder,
  validateOrder,
  money,
  date,
  type OrderData,
} from "./orders.ts";
import { getShipment } from "./shipping.ts";
import { simulatorCarriers } from "./shipping-format.ts";

export function staffOnly(user: User) {
  writable(user);
  if (user.customer_id)
    throw new InputError("Only Cloudhandz staff can perform this action.", 403);
}
function customerAccess(db: DatabaseSync, user: User, id: string) {
  if (
    (user.customer_id && user.customer_id !== id) ||
    !db.prepare("SELECT id FROM customers WHERE id=? AND active=1").get(id)
  )
    throw new InputError("Active customer not found.", 404);
}
function revision(row: { revision: unknown }, value: unknown) {
  if (Number(row.revision) !== Number(value))
    throw new InputError("Record changed. Reload before saving.", 409);
}
function audit(db: DatabaseSync, user: User, action: string) {
  db.prepare(
    "INSERT INTO audit_events(user_id,action,created_at) VALUES (?,?,?)",
  ).run(user.id, action, Date.now());
}
export function integer(
  value: unknown,
  label: string,
  min: number,
  max: number,
) {
  const n = Number(value);
  if (
    value === "" ||
    value == null ||
    !Number.isInteger(n) ||
    n < min ||
    n > max
  )
    throw new InputError(`${label} must be ${min}–${max}.`);
  return n;
}

export function openException(db: DatabaseSync, user: User, input: unknown) {
  staffOnly(user);
  const v = record(input),
    id = text(v.shipment_id, "Shipment"),
    kind = text(v.kind, "Kind"),
    reason = multilineText(v.reason, "Reason", 250);
  if (!["ndr", "npr"].includes(kind))
    throw new InputError("Choose NDR or NPR.");
  return transaction(db, () => {
    const s = getShipment(db, user, id);
    if (
      s.mode !== "simulator" ||
      ["delivered", "rto", "cancelled"].includes(s.status)
    )
      throw new InputError("Choose an active shipment booked in Cloudhandz. Historical samples are excluded.");
    if (
      (kind === "npr") !==
      (s.status === "info_received" ||
        ["pickup_cancelled", "pickup_exception"].includes(s.substatus || ""))
    )
      throw new InputError(
        "NPR is for pickup failures; NDR is for delivery failures.",
      );
    if (
      db
        .prepare(
          "SELECT id FROM exception_cases WHERE shipment_id=? AND kind=? AND status<>'resolved'",
        )
        .get(id, kind)
    )
      throw new InputError("An open case already exists.", 409);
    const caseId = randomUUID();
    db.prepare(
      "INSERT INTO exception_cases(id,shipment_id,kind,reason,created_at) VALUES (?,?,?,?,?)",
    ).run(caseId, id, kind, reason, Date.now());
    db.prepare(
      "INSERT INTO exception_history(case_id,user_id,action,note,created_at) VALUES (?,?,'opened',?,?)",
    ).run(caseId, user.id, reason, Date.now());
    return { message: "Exception case opened.", id: caseId };
  });
}
export type ExceptionCaseRow = {
  id: string;
  shipment_id: string | null;
  external_id: string | null;
  kind: string;
  reason: string;
  status: string;
  shipment_status: string;
  follow_up_date: string;
  revision: number;
  awb: string;
  reference: string;
  customer: string;
  carrier: string;
  request_kind: string;
  response: string;
  created_at: number;
  attempts: number;
  history: {
    action: string;
    note: string;
    created_at: number;
    proposal?: string;
    actor: string;
  }[];
};

const buckets = {
  required: "e.status='open'",
  requested: "e.status='requested'",
  picked: "e.shipment_status IN ('in_transit','out_for_delivery')",
  delivered: "e.shipment_status='delivered'",
  rto: "e.shipment_status='rto'",
  overdue:
    "e.status<>'resolved' AND e.follow_up_date<>'' AND e.follow_up_date<date('now','+330 minutes')",
};

const attemptCount = `CASE WHEN e.kind='npr'
  THEN count(*) FILTER (WHERE t.substatus IN ('pickup_exception','pickup_cancelled'))
  ELSE max(count(*) FILTER (WHERE t.status='out_for_delivery'),
           count(*) FILTER (WHERE t.substatus='delivery_exception' OR t.status='delivered')>0)
  END`;

function loadCases(
  db: DatabaseSync,
  user: User,
  base: string,
  values: (string | number | null)[],
) {
  const history = db.prepare(`SELECT h.action,h.note,h.created_at,u.name actor,
    CASE WHEN ?=1 THEN h.proposal END proposal FROM exception_history h
    JOIN users u ON u.id=h.user_id WHERE h.case_id=? ORDER BY h.id DESC`);
  return db
    .prepare(
      `SELECT e.*,
    CASE WHEN e.external_id IS NULL THEN
      (SELECT ${attemptCount} FROM tracking_events t WHERE t.shipment_id=e.shipment_id AND applied=1)
    ELSE
      (SELECT ${attemptCount} FROM external_tracking_events t WHERE t.external_shipment_id=e.external_id AND applied=1)
    END attempts
    ${base} ORDER BY e.created_at DESC,e.id DESC LIMIT ? OFFSET ?`,
    )
    .all(...values)
    .map(
      (row) =>
        ({
          ...row,
          history: history
            .all(user.role === "viewer" ? 0 : 1, row.id)
            .map((h) => ({ ...h })),
        }) as ExceptionCaseRow,
    );
}
export function listExceptionCases(
  db: DatabaseSync,
  user: User,
  params: URLSearchParams,
) {
  const q = text(params.get("q") || "", "Search", 100, false),
    queue = text(params.get("queue") || "", "Queue", 10, false),
    status = text(params.get("status") || "", "Case status", 20, false),
    from = params.get("from") ? date(params.get("from"), "Start date") : "",
    to = params.get("to") ? date(params.get("to"), "End date") : "";
  if (!["", "ndr", "npr"].includes(queue))
    throw new InputError("Invalid exception queue filter.");
  if (!["", "open", "requested", "resolved"].includes(status))
    throw new InputError("Invalid exception status filter.");
  if (from && to && from > to)
    throw new InputError("Start date must not follow end date.");
  const page = Math.max(
    1,
    Math.min(1_000_000, Math.floor(Number(params.get("page"))) || 1),
  );
  const limit = 25;
  const where: string[] = [];
  const values: (string | number)[] = [];
  if (user.customer_id) {
    where.push("e.customer_id=?");
    values.push(user.customer_id);
  }
  if (queue) {
    where.push("e.kind=?");
    values.push(queue);
  }
  if (status) {
    where.push("e.status=?");
    values.push(status);
  }
  if (from) {
    where.push("date(e.created_at/1000,'unixepoch','+330 minutes')>=?");
    values.push(from);
  }
  if (to) {
    where.push("date(e.created_at/1000,'unixepoch','+330 minutes')<=?");
    values.push(to);
  }
  if (q) {
    where.push(
      "(instr(lower(coalesce(e.awb,'')),lower(?))>0 OR instr(lower(e.reference),lower(?))>0 OR instr(lower(e.customer),lower(?))>0 OR instr(lower(e.reason),lower(?))>0)",
    );
    values.push(q, q, q, q);
  }
  const whereClause = where.length ? "WHERE " + where.join(" AND ") : "";
  const base = "FROM case_details e " + whereClause;
  const bucket = params.get("bucket") || "";
  if (bucket && !Object.hasOwn(buckets, bucket))
    throw new InputError("Invalid queue breakdown.");
  const counts = db
    .prepare(
      `SELECT count(*) total, ${Object.entries(buckets)
        .map(([key, expr]) => `count(*) FILTER (WHERE ${expr}) AS ${key}`)
        .join(",")} ${base}`,
    )
    .get(...values) as Record<string, number>;
  const total = counts[bucket || "total"];
  const pages = Math.max(1, Math.ceil(total / limit)),
    safePage = Math.min(page, pages);
  const filtered = bucket
    ? base +
      (whereClause ? " AND " : " WHERE ") +
      buckets[bucket as keyof typeof buckets]
    : base;
  const rows = loadCases(db, user, filtered, [
    ...values,
    limit,
    (safePage - 1) * limit,
  ]);
  return { rows, total, counts: { ...counts }, page: safePage, pages, limit };
}
export function exceptionCases(db: DatabaseSync, user: User) {
  return loadCases(
    db,
    user,
    "FROM case_details e WHERE e.customer_id=? OR ? IS NULL",
    [user.customer_id ?? null, user.customer_id ?? null, -1, 0],
  );
}
export function exceptionAction(db: DatabaseSync, user: User, input: unknown) {
  writable(user);
  const v = record(input),
    action = text(v.action, "Action"),
    note = multilineText(v.note, "Reason", 500),
    followUp = v.follow_up_date ? date(v.follow_up_date, "Follow-up date") : "";
  if (
    ![
      "reattempt",
      "contact",
      "return_request",
      "resolve",
      "reopen",
      "correction",
      "accept",
      "refuse",
    ].includes(action)
  )
    throw new InputError("Unknown exception action.");
  if (["resolve", "reopen", "accept", "refuse"].includes(action))
    staffOnly(user);
  if (!Array.isArray(v.cases) || !v.cases.length || v.cases.length > 100)
    throw new InputError("Select 1–100 cases.");
  if (action === "correction" && v.cases.length !== 1)
    throw new InputError("Correct one case at a time.");
  const results = v.cases.map((raw, index) => {
    let id = `Entry ${index + 1}`;
    try {
      const item = record(raw);
      id = text(item.id, "Case");
      transaction(db, () => {
        const row = db
          .prepare(
            "SELECT * FROM case_details WHERE id=? AND (customer_id=? OR ? IS NULL)",
          )
          .get(id, user.customer_id ?? null, user.customer_id ?? null);
        if (!row) throw new InputError("Case not found.", 404);
        revision(row as { revision: unknown }, item.revision);
        const terminal = ["delivered", "cancelled", "rto"].includes(
          String(row.shipment_status),
        );
        if (action === "reopen") {
          if (row.status !== "resolved" || terminal)
            throw new InputError(
              "Only a resolved case on an active shipment can reopen.",
              409,
            );
          if (
            db
              .prepare(
                "SELECT 1 FROM exception_cases WHERE (shipment_id=? OR external_id=?) AND kind=? AND status<>'resolved'",
              )
              .get(row.shipment_id, row.external_id, row.kind)
          )
            throw new InputError("Another open case exists.", 409);
        } else if (row.status === "resolved")
          throw new InputError("Case is already resolved.", 409);
        if (terminal && action !== "resolve")
          throw new InputError(
            "Shipment is terminal; staff can close the case.",
            409,
          );
        const answering = action === "accept" || action === "refuse";
        const closing = action === "resolve" || action === "reopen";
        if (answering && row.response !== "pending")
          throw new InputError("No pending request to review.", 409);
        if (!answering && !closing && row.response === "pending")
          throw new InputError("A request is already pending review.", 409);
        if (
          !closing &&
          row.kind === "npr" &&
          row.shipment_status !== "info_received" &&
          !["pickup_exception", "pickup_cancelled"].includes(
            String(row.substatus),
          )
        )
          throw new InputError(
            "Pickup already progressed. Close the case.",
            409,
          );
        if (
          row.kind === "npr" &&
          ["return_request", "correction"].includes(action)
        )
          throw new InputError(
            "Address changes and RTO requests require a delivery case.",
          );
        let proposal: string | null = null;
        if (action === "correction") {
          const field = text(v.field, "Correction type", 20);
          if (!["address", "phone"].includes(field))
            throw new InputError("Choose address or phone.");
          const value = text(
            v.value,
            "New value",
            field === "phone" ? 16 : 250,
          );
          if (field === "phone" && !/^\+?[0-9]{7,15}$/.test(value))
            throw new InputError("Use 7–15 digits and an optional leading +.");
          const data = db
            .prepare(
              `SELECT coalesce(json_extract(s.snapshot,'$.recipient'),x.recipient_json) recipient
            FROM exception_cases e LEFT JOIN shipments s ON s.id=e.shipment_id
            LEFT JOIN external_shipments x ON x.id=e.external_id WHERE e.id=?`,
            )
            .get(id);
          const previous =
            JSON.parse(String(data?.recipient || "{}"))[field] || "";
          if (previous === value)
            throw new InputError("Enter a different value.");
          proposal = JSON.stringify({ field, previous, value });
        }
        const response = closing
          ? ""
          : answering
            ? action === "accept"
              ? "accepted"
              : "refused"
            : "pending";
        const next =
          action === "resolve"
            ? "resolved"
            : action === "reopen" || action === "refuse"
              ? "open"
              : "requested";
        db.prepare(
          "UPDATE exception_cases SET status=?,follow_up_date=?,request_kind=?,response=?,revision=revision+1 WHERE id=?",
        ).run(
          next,
          closing ? "" : followUp || row.follow_up_date,
          closing ? "" : answering ? row.request_kind : action,
          response,
          id,
        );
        db.prepare(
          "INSERT INTO exception_history(case_id,user_id,action,note,created_at,proposal) VALUES (?,?,?,?,?,?)",
        ).run(
          id,
          user.id,
          action,
          note + (followUp ? " · Requested follow-up: " + followUp : ""),
          Date.now(),
          proposal,
        );
      });
      return {
        id,
        status: "saved",
        message: "Saved locally; no carrier request sent.",
      };
    } catch (error) {
      if (!(error instanceof InputError)) throw error;
      return { id, status: "error", message: error.message };
    }
  });
  return {
    message: `${results.filter((r) => r.status === "saved").length} of ${results.length} cases updated.`,
    results,
  };
}

// Preview runs the same revision and authorization checks as commit, then rolls back.
export function caseFile(
  db: DatabaseSync,
  user: User,
  input: unknown,
  commit = false,
) {
  writable(user);
  const v = record(input);
  if (!Array.isArray(v.rows) || !v.rows.length || v.rows.length > 100)
    throw new InputError("Upload 1–100 actions.");
  const rows = v.rows;
  const fingerprint = (eligible: string) =>
    createHash("sha256")
      .update(JSON.stringify([user.id, user.customer_id, rows, eligible]))
      .digest("hex");
  const approved = commit ? String(v.token || "").split(".")[0] : "";
  if (
    commit &&
    (approved.length !== rows.length ||
      v.token !== approved + "." + fingerprint(approved))
  )
    throw new InputError("Preview this exact file again.", 409);
  return transaction(db, () => {
    const seen = new Set<string>();
    if (!commit) db.exec("SAVEPOINT case_preview");
    const results = rows.map((raw, index) => {
      let id = "Row " + (index + 1);
      try {
        const r = record(raw);
        id = text(r.id, "Case");
        if (commit && approved[index] !== "1")
          throw new InputError("Skipped because this row failed preview.");
        if (seen.has(id)) throw new InputError("Duplicate case in file.");
        seen.add(id);
        const action = text(r.action, "Action", 20);
        if (!["reattempt", "contact", "return_request"].includes(action))
          throw new InputError("Choose reattempt, contact or return_request.");
        const result = exceptionAction(db, user, {
          action,
          note: r.note,
          follow_up_date: r.follow_up_date,
          cases: [{ id, revision: r.revision }],
        }).results[0];
        return !commit && result.status === "saved"
          ? { id, status: "valid", message: "Ready to submit" }
          : result;
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        return { id, status: "error", message: error.message };
      }
    });
    if (!commit) db.exec("ROLLBACK TO case_preview; RELEASE case_preview");
    const mask = results
      .map((r) => (r.status === "valid" ? "1" : "0"))
      .join("");
    return { results, token: commit ? "" : mask + "." + fingerprint(mask) };
  });
}
type RuleConfig = {
  pin: string;
  payment: string;
  max_kg: number;
  carrier: string;
  warehouse_id: string;
  length: string;
  width: string;
  height: string;
};
export function rules(db: DatabaseSync, user: User) {
  return db
    .prepare(
      `SELECT r.*,c.name customer FROM shipping_rules r JOIN customers c ON c.id=r.customer_id ${user.customer_id ? "WHERE r.customer_id=?" : ""} ORDER BY priority,id`,
    )
    .all(...(user.customer_id ? [user.customer_id] : []))
    .map(
      (r) =>
        ({ ...r, config: JSON.parse(String(r.config)) }) as {
          id: string;
          customer_id: string;
          name: string;
          customer: string;
          priority: number;
          active: number;
          revision: number;
          config: RuleConfig;
        },
    );
}
export function saveRule(db: DatabaseSync, user: User, input: unknown) {
  staffOnly(user);
  const v = record(input),
    customer = text(v.customer_id, "Customer");
  customerAccess(db, user, customer);
  const config: RuleConfig = {
    pin: text(v.pin ?? "", "PIN prefix", 6, false),
    payment: text(v.payment ?? "any", "Payment", 10),
    max_kg: integer(v.max_kg, "Maximum weight", 1, 20000),
    carrier: text(v.carrier, "Carrier"),
    warehouse_id: text(v.warehouse_id ?? "", "Warehouse", 160, false),
    length: text(v.length ?? "", "Length", 10, false),
    width: text(v.width ?? "", "Width", 10, false),
    height: text(v.height ?? "", "Height", 10, false),
  };
  if (
    !/^\d{0,6}$/.test(config.pin) ||
    !["any", "prepaid", "cod"].includes(config.payment) ||
    !(simulatorCarriers as readonly string[]).includes(config.carrier)
  )
    throw new InputError("Invalid rule conditions or carrier.");
  const dims = [config.length, config.width, config.height];
  if (
    dims.some(Boolean) &&
    !dims.every(
      (d) => /^\d+(\.\d{1,3})?$/.test(d) && Number(d) > 0 && Number(d) <= 500,
    )
  )
    throw new InputError(
      "Supply all three dimensions, each positive and at most 500 cm.",
    );
  if (
    config.warehouse_id &&
    !db
      .prepare(
        "SELECT id FROM warehouses WHERE id=? AND customer_id=? AND active=1",
      )
      .get(config.warehouse_id, customer)
  )
    throw new InputError(
      "Choose an active pickup location belonging to this customer.",
    );
  const name = text(v.name, "Name", 80),
    priority = integer(v.priority, "Priority", 1, 1000),
    active = integer(v.active, "Active", 0, 1),
    id = v.id ? text(v.id, "Rule") : randomUUID();
  return transaction(db, () => {
    if (v.id) {
      const old = db.prepare("SELECT * FROM shipping_rules WHERE id=?").get(id);
      if (!old || old.customer_id !== customer)
        throw new InputError("Rule not found.", 404);
      revision(old as { revision: unknown }, v.revision);
      db.prepare(
        "UPDATE shipping_rules SET name=?,priority=?,active=?,config=?,revision=revision+1 WHERE id=?",
      ).run(name, priority, active, JSON.stringify(config), id);
    } else
      db.prepare(
        "INSERT INTO shipping_rules(id,customer_id,name,priority,active,config) VALUES (?,?,?,?,?,?)",
      ).run(id, customer, name, priority, active, JSON.stringify(config));
    audit(db, user, "shipping_rule_saved:" + id);
    return {
      message: "Rule saved. First matching active rule wins; ties use rule ID.",
      id,
    };
  });
}
export function applyRule(
  db: DatabaseSync,
  user: User,
  input: unknown,
  commit = false,
) {
  writable(user);
  const v = record(input),
    id = text(v.order_id, "Order");
  return transaction(db, () => {
    const order = getOrder(db, user, id);
    revision(order, v.revision);
    const { data } = validateOrder(db, user, order.details);
    const grams = data.packages.reduce(
      (sum, p) => sum + Math.round(Number(p.weight) * 1000),
      0,
    );
    const match = rules(db, user).find(
      (r) =>
        r.active === 1 &&
        r.customer_id === data.customer_id &&
        data.recipient.pincode.startsWith(r.config.pin) &&
        (r.config.payment === "any" ||
          r.config.payment === data.payment_mode) &&
        grams <= r.config.max_kg * 1000,
    );
    if (!match) {
      if (commit)
        throw new InputError(
          "No active rule matches this order. Preview again before applying.",
          409,
        );
      return {
        matched: false,
        message: "No active rule matches this order.",
      };
    }
    const c = match.config,
      next: OrderData = {
        ...data,
        carrier: c.carrier,
        warehouse_id: c.warehouse_id || data.warehouse_id,
        packages: c.length
          ? data.packages.map((p) => ({
              ...p,
              length: c.length,
              width: c.width,
              height: c.height,
            }))
          : data.packages,
      };
    validateOrder(db, user, next);
    const pickup = db
      .prepare("SELECT id,name,revision FROM warehouses WHERE id=?")
      .get(next.warehouse_id)!;
    const token = createHash("sha256")
      .update(
        JSON.stringify({
          order_id: id,
          order_revision: order.revision,
          rule_id: String(match.id),
          rule_revision: Number(match.revision),
          pickup_id: String(pickup.id),
          pickup_revision: Number(pickup.revision),
          carrier: c.carrier,
          packages: next.packages,
        }),
      )
      .digest("hex");
    if (commit) {
      if (typeof v.token !== "string" || !v.token)
        throw new InputError(
          "Preview the matching rule before applying it to this order.",
          409,
        );
      if (v.token !== token)
        throw new InputError(
          "Matching rule, pickup location, or order changed since preview. Preview again before applying.",
          409,
        );
      saveOrder(db, user, { ...next, revision: order.revision }, id);
      db.prepare(
        "INSERT INTO order_events(order_id,user_id,action,note,created_at) VALUES (?,?,'rule_applied',?,?)",
      ).run(id, user.id, String(match.name), Date.now());
    }
    return {
      matched: true,
      token,
      message: `${commit ? "Applied" : "Preview"}: ${match.name}. Carrier preference ${c.carrier}; pickup ${pickup.name}; ${c.length ? "package dimensions replaced" : "package dimensions preserved"}. No booking created.`,
      rule_id: String(match.id),
      rule_name: String(match.name),
      rule_revision: Number(match.revision),
      order_id: id,
      order_revision: order.revision,
      pickup_id: String(pickup.id),
      pickup_name: String(pickup.name),
      pickup_revision: Number(pickup.revision),
      carrier: c.carrier,
      dimensions: c.length
        ? `${c.length} × ${c.width} × ${c.height} cm`
        : "Preserved",
      packages: next.packages,
    };
  });
}

export function channels(db: DatabaseSync, user: User) {
  return db
    .prepare(
      `SELECT c.*,u.name customer FROM channels c JOIN customers u ON u.id=c.customer_id ${user.customer_id ? "WHERE c.customer_id=?" : ""} ORDER BY c.name`,
    )
    .all(...(user.customer_id ? [user.customer_id] : []))
    .map(
      (c) =>
        ({
          ...c,
          events: db
            .prepare(
              "SELECT event_key,status,order_id,message,created_at FROM channel_events WHERE channel_id=? ORDER BY id DESC LIMIT 50",
            )
            .all(c.id),
        }) as {
          id: string;
          customer_id: string;
          name: string;
          customer: string;
          active: number;
          callbacks: number;
          revision: number;
          events: Record<string, import("node:sqlite").SQLOutputValue>[];
        },
    );
}
export function saveChannel(db: DatabaseSync, user: User, input: unknown) {
  staffOnly(user);
  if (user.role !== "admin")
    throw new InputError(
      "Only Cloudhandz administrators can configure channels.",
      403,
    );
  const v = record(input),
    customer = text(v.customer_id, "Customer"),
    name = text(v.name, "Name", 80),
    active = integer(v.active, "Active", 0, 1),
    callbacks = integer(v.callbacks, "Local replay enabled", 0, 1);
  customerAccess(db, user, customer);
  return transaction(db, () => {
    const id = v.id ? text(v.id, "Channel") : randomUUID();
    if (v.id) {
      const old = db
        .prepare("SELECT * FROM channels WHERE id=? AND customer_id=?")
        .get(id, customer);
      if (!old) throw new InputError("Channel not found.", 404);
      revision(old as { revision: unknown }, v.revision);
      db.prepare(
        "UPDATE channels SET name=?,active=?,callbacks=?,revision=revision+1 WHERE id=?",
      ).run(name, active, callbacks, id);
    } else
      db.prepare(
        "INSERT INTO channels(id,customer_id,name,active,callbacks) VALUES (?,?,?,?,?)",
      ).run(id, customer, name, active, callbacks);
    audit(db, user, "local_channel_saved:" + id);
    return {
      message:
        "Channel configured. External sync and public webhooks are disabled.",
      id,
    };
  });
}

export function channelTemplates(
  db: DatabaseSync,
  user: User,
  customerId: string,
) {
  return db
    .prepare(
      `SELECT id,reference FROM orders WHERE customer_id=? AND (customer_id=? OR ? IS NULL)
     AND json_extract(details,'$.recipient.name') IS NOT NULL ORDER BY creation_seq DESC LIMIT 100`,
    )
    .all(customerId, user.customer_id || null, user.customer_id || null);
}
export function syncChannel(db: DatabaseSync, user: User, input: unknown) {
  writable(user);
  const v = record(input),
    id = text(v.channel_id, "Channel"),
    channel = db.prepare("SELECT * FROM channels WHERE id=?").get(id);
  if (!channel) throw new InputError("Channel not found.", 404);
  customerAccess(db, user, String(channel.customer_id));
  if (channel.active !== 1 || channel.callbacks !== 1)
    throw new InputError("Enable this local channel and replay first.");
  if (!Array.isArray(v.events) || !v.events.length || v.events.length > 100)
    throw new InputError("Replay 1–100 events.");
  const events = v.events.map((raw) => {
    const event = record(raw),
      key = text(event.event_key, "Event key", 80),
      data = record(event.order);
    return { key, data };
  });
  const results = events.map(({ key, data }) => {
    const hash = createHash("sha256")
      .update(JSON.stringify(data))
      .digest("hex");
    return transaction(db, () => {
      const old = db
        .prepare(
          "SELECT * FROM channel_events WHERE channel_id=? AND event_key=?",
        )
        .get(id, key);
      if (old && old.payload_hash !== hash)
        return {
          event_key: key,
          status: "error",
          message:
            "Event key already has different content. Use a new key for corrected data.",
        };
      if (old?.status === "imported")
        return {
          event_key: key,
          status: "duplicate",
          order_id: old.order_id,
          message: "Existing order retained.",
        };
      try {
        const current = db.prepare("SELECT * FROM channels WHERE id=?").get(id);
        if (!current || current.active !== 1 || current.callbacks !== 1)
          throw new InputError("Enable this local channel and replay first.");
        customerAccess(db, user, String(current.customer_id));
        if (data.customer_id !== current.customer_id)
          throw new InputError("Order customer must match the channel.");
        const orderId = saveOrder(db, user, { ...data, order_source: "channel" });
        db.prepare(
          "INSERT INTO channel_events(channel_id,event_key,payload_hash,status,order_id,message,created_at) VALUES (?,?,?,'imported',?,'Imported locally',?) ON CONFLICT(channel_id,event_key) DO UPDATE SET status='imported',order_id=excluded.order_id,message=excluded.message,created_at=excluded.created_at",
        ).run(id, key, hash, orderId, Date.now());
        return {
          event_key: key,
          status: "imported",
          order_id: orderId,
          message: "Imported locally.",
        };
      } catch (error) {
        if (!(error instanceof InputError)) throw error;
        db.prepare(
          "INSERT INTO channel_events(channel_id,event_key,payload_hash,status,message,created_at) VALUES (?,?,?,'failed',?,?) ON CONFLICT(channel_id,event_key) DO UPDATE SET message=excluded.message,created_at=excluded.created_at",
        ).run(id, key, hash, error.message, Date.now());
        return { event_key: key, status: "failed", message: error.message };
      }
    });
  });
  return {
    message: "Replay complete. No external service contacted.",
    results,
  };
}

export function saveFreight(db: DatabaseSync, user: User, input: unknown) {
  staffOnly(user);
  const v = record(input),
    id = text(v.shipment_id, "Shipment"),
    quoted = money(v.quoted),
    invoiced = money(v.invoiced),
    reference = text(v.invoice_ref, "Invoice reference", 100);
  return transaction(db, () => {
    const s = getShipment(db, user, id);
    if (s.mode !== "simulator")
      throw new InputError("Choose a workspace shipment.");
    const old = db
      .prepare(
        "SELECT revision,quoted_paise,invoiced_paise,invoice_ref FROM freight_entries WHERE shipment_id=?",
      )
      .get(id);
    if (old) revision(old as { revision: unknown }, v.revision);
    else if (Number(v.revision) !== 0)
      throw new InputError("Reload freight record.", 409);
    db.prepare(
      "INSERT INTO freight_entries(shipment_id,quoted_paise,invoiced_paise,invoice_ref,user_id,updated_at) VALUES (?,?,?,?,?,?) ON CONFLICT(shipment_id) DO UPDATE SET quoted_paise=excluded.quoted_paise,invoiced_paise=excluded.invoiced_paise,invoice_ref=excluded.invoice_ref,user_id=excluded.user_id,revision=freight_entries.revision+1,updated_at=excluded.updated_at",
    ).run(id, quoted, invoiced, reference, user.id, Date.now());
    if (
      !old ||
      old.quoted_paise !== quoted ||
      old.invoiced_paise !== invoiced ||
      old.invoice_ref !== reference
    )
      db.prepare(
        "UPDATE freight_entries SET resolution='open',resolution_note='' WHERE shipment_id=?",
      ).run(id);
    audit(db, user, "freight_recorded:" + id);
    return {
      message: "Supplied amounts recorded. No payment or settlement performed.",
    };
  });
}
export function saveFeedback(db: DatabaseSync, user: User, input: unknown) {
  writable(user);
  const v = record(input),
    id = text(v.shipment_id, "Shipment"),
    score = integer(v.score, "Score", 0, 10),
    note = multilineText(v.note ?? "", "Feedback", 500, false);
  return transaction(db, () => {
    const s = getShipment(db, user, id);
    if (
      s.status !== "delivered" ||
      s.direction !== "forward" ||
      s.mode !== "simulator"
    )
      throw new InputError(
        "Feedback requires a delivered forward shipment booked in Cloudhandz. Historical samples are excluded.",
      );
    const old = db
      .prepare("SELECT revision FROM shipment_feedback WHERE shipment_id=?")
      .get(id);
    if (old) revision(old as { revision: unknown }, v.revision);
    else if (Number(v.revision) !== 0)
      throw new InputError("Reload feedback record.", 409);
    db.prepare(
      "INSERT INTO shipment_feedback(shipment_id,score,note,user_id,updated_at) VALUES (?,?,?,?,?) ON CONFLICT(shipment_id) DO UPDATE SET score=excluded.score,note=excluded.note,user_id=excluded.user_id,revision=shipment_feedback.revision+1,updated_at=excluded.updated_at",
    ).run(id, score, note, user.id, Date.now());
    audit(db, user, "feedback_saved:" + id);
    return {
      message: "Feedback saved. One current response per delivered shipment.",
    };
  });
}
