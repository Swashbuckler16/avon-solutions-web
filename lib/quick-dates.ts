import { businessDate } from "./order-format.ts";

export function quickDates(days: 1 | 7 | 30, now = new Date()) {
  const to = businessDate(now);
  const start = new Date(to + "T00:00:00Z");
  start.setUTCDate(start.getUTCDate() - days + 1);
  return { from: start.toISOString().slice(0, 10), to };
}
