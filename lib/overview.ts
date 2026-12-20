import type { DatabaseSync } from "node:sqlite";

export type Activity = {
  id: string;
  reference: string;
  customer: string;
  destination: string;
  created_date: string;
  status: string;
  amount_paise: number;
  payment_mode: string;
};
export function overview(
  db: DatabaseSync,
  days: number,
  query = "",
  now = new Date(),
  customerId: string | null = null,
) {
  const prepare = (sql: string) =>
    db.prepare(
      `WITH orders AS (SELECT * FROM main.orders WHERE customer_id=? OR ? IS NULL), shipments AS (SELECT s.* FROM main.shipments s JOIN orders o ON o.id=s.order_id) ${sql}`,
    );
  const end = now.toISOString().slice(0, 10);
  const start = new Date(now.getTime() - (days - 1) * 86400000)
    .toISOString()
    .slice(0, 10);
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
  const attention = byStatus("exception") + byStatus("rto");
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
    `SELECT o.id,o.reference,o.customer,o.destination,o.created_date,o.amount_paise,o.payment_mode,COALESCE((SELECT status FROM main.shipments WHERE order_id=o.id AND direction='forward' AND status<>'cancelled'),o.status) status
    FROM orders o WHERE ${where} ORDER BY o.created_date DESC,o.reference DESC,o.id DESC LIMIT 8`,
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
    attention,
    groups,
    trend,
    activity,
    matches,
    start,
    end,
  };
}
