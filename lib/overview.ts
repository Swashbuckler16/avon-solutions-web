import { businessDate } from "./order-format.ts";
import type { DatabaseSync } from "node:sqlite";
import { SHIPMENT_PICKUP_STATUS_SQL } from "./orders.ts";

export type Activity = {
  id: string;
  reference: string;
  customer: string;
  destination: string;
  created_date: string;
  status: string;
  mode?: string;
  substatus?: string;
  pickup_status?: string;
  amount_paise: number;
  payment_mode: string;
};
export function overview(
  db: DatabaseSync,
  days: number,
  query = "",
  now = new Date(),
  customerId: string | null = null,
  hideSamples = false,
) {
  const prepare = (sql: string) =>
    db.prepare(
      `WITH orders AS (SELECT * FROM main.orders WHERE (customer_id=? OR ? IS NULL) ${hideSamples ? "AND synthetic=0" : ""}), shipments AS (SELECT s.* FROM main.shipments s JOIN orders o ON o.id=s.order_id WHERE s.direction='forward') ${sql}`,
    );
  const end = businessDate(now);
  const start = businessDate(new Date(now.getTime() - (days - 1) * 86400000));
  const count = (sql: string) =>
    Number(
      (
        prepare(sql).get(customerId, customerId, start, end) as {
          count: number;
        }
      ).count,
    );
  const orders = count(
    "SELECT count(*) count FROM orders WHERE created_date BETWEEN ? AND ?",
  );
  const groups = prepare(
    "SELECT status,count(*) count FROM shipments WHERE created_date BETWEEN ? AND ? GROUP BY status",
  ).all(customerId, customerId, start, end) as {
    status: string;
    count: number;
  }[];
  const shipments = groups.reduce((total, g) => total + g.count, 0);
  const byStatus = (status: string) => groups.find(g => g.status === status)?.count ?? 0;
  const delivered = byStatus("delivered");
  const inProcess =
    byStatus("info_received") +
    byStatus("in_transit") +
    byStatus("out_for_delivery") +
    byStatus("exception");
  const attention = byStatus("exception") + byStatus("rto");
  const exceptionSummary = db
    .prepare(
      `SELECT e.kind,
              count(*) AS total,
              sum(CASE WHEN e.status<>'resolved' THEN 1 ELSE 0 END) AS active
       FROM case_details e WHERE (e.customer_id=? OR ? IS NULL)
         AND date(e.created_at/1000,'unixepoch','+330 minutes') BETWEEN ? AND ?
         ${hideSamples ? "AND NOT EXISTS (SELECT 1 FROM main.shipments s JOIN main.orders o ON o.id=s.order_id WHERE s.id=e.shipment_id AND (o.synthetic=1 OR s.mode='fixture'))" : ""}
       GROUP BY e.kind`,
    )
    .all(customerId, customerId, start, end) as {
    kind: string;
    total: number;
    active: number;
  }[];
  const ndrRow = exceptionSummary.find((r) => r.kind === "ndr");
  const nprRow = exceptionSummary.find((r) => r.kind === "npr");
  const ndrCases = Number(ndrRow?.total ?? 0);
  const ndrOpen = Number(ndrRow?.active ?? 0);
  const nprCases = Number(nprRow?.total ?? 0);
  const nprOpen = Number(nprRow?.active ?? 0);
  const dates = prepare(
    `SELECT created_date day,count(*) count,sum(CASE WHEN status='delivered' THEN 1 ELSE 0 END) delivered
    FROM shipments WHERE created_date BETWEEN ? AND ? GROUP BY created_date`,
  ).all(customerId, customerId, start, end) as {
    day: string;
    count: number;
    delivered: number;
  }[];
  const trend = Array.from({ length: days }, (_, i) => {
    const day = new Date(
      new Date(start + "T00:00:00Z").getTime() + i * 86400000,
    )
      .toISOString()
      .slice(0, 10);
    return dates.find((d) => d.day === day) || { day, count: 0, delivered: 0 };
  });
  // Escape LIKE metacharacters: a literal % in search should not match every order.
  const search = "%" + query.replace(/[\\%_]/g, (c) => "\\" + c) + "%";
  const where = `o.created_date BETWEEN ? AND ? AND (o.reference LIKE ? ESCAPE '\\' OR o.customer LIKE ? ESCAPE '\\' OR o.destination LIKE ? ESCAPE '\\')`;
  const activity = prepare(
    `SELECT o.id,o.reference,o.customer,o.destination,o.created_date,o.amount_paise,o.payment_mode,COALESCE(s.status,o.status) status,s.mode,s.substatus,
    CASE WHEN s.status='info_received' THEN ${SHIPMENT_PICKUP_STATUS_SQL} END pickup_status
    FROM orders o LEFT JOIN shipments s ON s.order_id=o.id AND s.status<>'cancelled' WHERE ${where} ORDER BY o.created_date DESC,o.reference DESC,o.id DESC LIMIT 8`,
  ).all(
    customerId,
    customerId,
    start,
    end,
    search,
    search,
    search,
  ) as Activity[];
  const matches = !query ? orders : Number(
    (
      prepare(`SELECT count(*) count FROM orders o WHERE ${where}`).get(
        customerId,
        customerId,
        start,
        end,
        search,
        search,
        search,
      ) as { count: number }
    ).count,
  );
  return {
    orders,
    shipments,
    delivered,
    inProcess,
    attention,
    ndrCases,
    ndrOpen,
    nprCases,
    nprOpen,
    groups,
    trend,
    activity,
    matches,
    start,
    end,
  };
}
