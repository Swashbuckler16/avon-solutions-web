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

export function pickupLabel(state: ShipmentState) {
  if (state.mode !== "simulator" || state.status !== "info_received" ||
      currentMilestone(state) === "out_for_pickup") return null;
  switch (state.pickup_status) {
    case "requested": return "Pickup requested";
    case "simulated_accepted": return "Pickup scheduled";
    case "rescheduled": return "Pickup rescheduled";
    case "simulated_rejected": return "Pickup rejected";
    case "cancelled": return "Pickup cancelled";
    case "missed": return "Pickup missed";
    default: return null;
  }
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
