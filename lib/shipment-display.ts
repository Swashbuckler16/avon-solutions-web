import { TRACKING_MILESTONES, trackingSubstatusLabel, type TrackingSubstatus } from "./shipping-format.ts";

export type ShipmentState = {
  status: string;
  substatus?: string | null;
  mode?: string | null;
  pickup_status?: string | null;
};

// A legacy or inconsistent substatus must never override a terminal status.
export function currentMilestone({ status, substatus }: ShipmentState) {
  if (substatus && Object.hasOwn(TRACKING_MILESTONES, substatus)) {
    const definition = TRACKING_MILESTONES[substatus as TrackingSubstatus];
    if (definition.primary === status) return definition.substatus;
  }
  return status;
}

const pickupLabels = new Map([
  ["requested", "Pickup requested"],
  ["simulated_accepted", "Pickup scheduled"],
  ["rescheduled", "Pickup rescheduled"],
  ["simulated_rejected", "Pickup rejected"],
  ["cancelled", "Pickup cancelled"],
  ["missed", "Pickup missed"],
]);

export function pickupLabel(state: ShipmentState) {
  if (state.mode !== "simulator" || state.status !== "info_received" ||
      currentMilestone(state) === "out_for_pickup") return null;
  return pickupLabels.get(state.pickup_status ?? "") ?? null;
}

export function shipmentLabel(state: ShipmentState): string {
  const key = currentMilestone(state);
  const pickup = pickupLabel(state);
  if (pickup) return pickup;
  if (key === "info_received" && state.mode === "simulator") return "Shipment booked";
  if (key === "rto") return "Return to origin";
  if (key === "exception") return "Exception";
  return trackingSubstatusLabel(key, state.status);
}

// Only an explicit pickup label overrides the generic booking colour.
export function badgeStatus(status: string, label?: string) {
  if (status === "info_received" && label) {
    for (const [key, text] of pickupLabels) {
      if (text === label) return key;
    }
  }
  return status;
}

type Scan = { status?: unknown; substatus?: unknown; applied?: unknown };

export function recordedMilestones(state: ShipmentState, events: Scan[]) {
  const recorded = new Set([currentMilestone(state)]);
  for (const event of events) {
    if (event.applied === 0 || event.applied === false) continue;
    recorded.add(currentMilestone({
      status: String(event.status || event.substatus || ""),
      substatus: String(event.substatus || ""),
    }));
  }
  return recorded;
}

// Keep stored carrier and service identifiers intact for rate matching and retries.
export function shippingLabel(value: string | null | undefined) {
  switch (value) {
    case "Local simulator": return "Other";
    case "Simulated Surface": return "Surface";
    case "Simulated Express": return "Express";
    case "Simulated international": return "International";
    case "Simulated international return": return "International return";
    default: return value;
  }
}

export function shipmentEventText(note: string) {
  if (note === "Local simulator") return "Workspace booking";
  if (note === "Simulated booking accepted") return "Booking accepted";
  return note.replace(/^Local simulator: /, "AWB: ")
    .replace(/^Simulated pickup acknowledged +\(/, "Pickup marked as accepted (")
    .replace(/^Collected under simulated pickup /, "Collected under pickup ");
}
