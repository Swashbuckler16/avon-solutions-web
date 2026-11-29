export const trackingStatuses = [
  "info_received",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "exception",
  "rto",
] as const;
export type TrackingStatus = (typeof trackingStatuses)[number];
export function trackingEventTime(
  automaticTimes: Map<string, string>,
  eventKey: string,
  explicitTime: string,
  now = Date.now(),
) {
  if (explicitTime.trim()) return explicitTime.trim();
  const key = eventKey.trim();
  if (!automaticTimes.has(key))
    automaticTimes.set(key, new Date(now).toISOString());
  return automaticTimes.get(key)!;
}
export const simulatorCarriers = ["Blue Dart", "DTDC", "Delhivery"] as const;
export const formatINR = (paise: number) =>
  (paise / 100).toLocaleString("en-IN", { style: "currency", currency: "INR" });
export const simulationNotice =
  "LOCAL SIMULATOR — no real carrier booking, charge or pickup. Rates, tracking and labels are test data.";
