export const trackingStatuses = [
  "info_received",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "exception",
  "rto",
] as const;
export type TrackingStatus = (typeof trackingStatuses)[number];

export const trackingSubstatuses = [
  "info_received",
  "pickup_registered",
  "out_for_pickup",
  "picked_up",
  "in_transit",
  "out_for_delivery",
  "delivered",
  "pickup_exception",
  "pickup_cancelled",
  "delivery_exception",
  "lost_or_damaged",
  "rto_initiated",
  "rto_in_transit",
  "rto_delivered",
  "cancelled",
] as const;
export type TrackingSubstatus = (typeof trackingSubstatuses)[number];

export type MilestoneDefinition = {
  substatus: TrackingSubstatus;
  primary: TrackingStatus | "cancelled";
  label: string;
  stageRank: number;
  rtoRank?: number;
  exceptionKind?: "npr" | "ndr";
  terminal?: boolean;
};

export const TRACKING_MILESTONES: Record<TrackingSubstatus, MilestoneDefinition> = {
  info_received: {
    substatus: "info_received",
    primary: "info_received",
    label: "Information received",
    stageRank: 0,
  },
  pickup_registered: {
    substatus: "pickup_registered",
    primary: "info_received",
    label: "Pickup registered",
    stageRank: 1,
  },
  out_for_pickup: {
    substatus: "out_for_pickup",
    primary: "info_received",
    label: "Out for pickup",
    stageRank: 2,
  },
  picked_up: {
    substatus: "picked_up",
    primary: "in_transit",
    label: "Picked up",
    stageRank: 3,
  },
  in_transit: {
    substatus: "in_transit",
    primary: "in_transit",
    label: "In transit",
    stageRank: 4,
  },
  out_for_delivery: {
    substatus: "out_for_delivery",
    primary: "out_for_delivery",
    label: "Out for delivery",
    stageRank: 5,
  },
  delivered: {
    substatus: "delivered",
    primary: "delivered",
    label: "Delivered",
    stageRank: 6,
    terminal: true,
  },
  pickup_exception: {
    substatus: "pickup_exception",
    primary: "exception",
    label: "Pickup exception",
    stageRank: 2,
    exceptionKind: "npr",
  },
  pickup_cancelled: {
    substatus: "pickup_cancelled",
    primary: "exception",
    label: "Pickup cancelled",
    stageRank: 2,
    exceptionKind: "npr",
  },
  delivery_exception: {
    substatus: "delivery_exception",
    primary: "exception",
    label: "Delivery exception",
    stageRank: 5,
    exceptionKind: "ndr",
  },
  lost_or_damaged: {
    substatus: "lost_or_damaged",
    primary: "exception",
    label: "Lost or damaged",
    stageRank: 5,
    exceptionKind: "ndr",
  },
  rto_initiated: {
    substatus: "rto_initiated",
    primary: "rto",
    label: "RTO initiated",
    stageRank: 6,
    rtoRank: 1,
  },
  rto_in_transit: {
    substatus: "rto_in_transit",
    primary: "rto",
    label: "RTO in transit",
    stageRank: 6,
    rtoRank: 2,
  },
  rto_delivered: {
    substatus: "rto_delivered",
    primary: "rto",
    label: "RTO delivered",
    stageRank: 6,
    rtoRank: 3,
    terminal: true,
  },
  cancelled: {
    substatus: "cancelled",
    primary: "cancelled",
    label: "Cancelled",
    stageRank: 6,
    terminal: true,
  },
};

export function resolveTrackingMilestone(
  rawStatus: string,
  rawSubstatus?: string,
): { primary: TrackingStatus; substatus: TrackingSubstatus; def: MilestoneDefinition } | null {
  const s = (rawStatus || "").trim().toLowerCase();
  const sub = (rawSubstatus || "").trim().toLowerCase();

  // When an explicit substatus is supplied, reject unsupported or cancelled values instead of falling back.
  if (sub) {
    if (!Object.hasOwn(TRACKING_MILESTONES, sub) || sub === "cancelled") {
      return null;
    }
    const def = TRACKING_MILESTONES[sub as TrackingSubstatus];
    if (def.primary === "cancelled") return null;
    if (s && s !== def.primary && s !== sub) return null;
    return { primary: def.primary, substatus: def.substatus, def };
  }

  // Allow extended milestone name directly in status column (e.g. CSV "picked_up", "rto_in_transit")
  if (Object.hasOwn(TRACKING_MILESTONES, s) && s !== "cancelled") {
    const def = TRACKING_MILESTONES[s as TrackingSubstatus];
    if (def.primary === "cancelled") return null;
    return { primary: def.primary, substatus: def.substatus, def };
  }

  // Legacy primary aliases ("exception" / "rto")
  if (s === "exception") {
    const def = TRACKING_MILESTONES.delivery_exception;
    return { primary: "exception", substatus: "delivery_exception", def };
  }
  if (s === "rto") {
    const def = TRACKING_MILESTONES.rto_initiated;
    return { primary: "rto", substatus: "rto_initiated", def };
  }
  return null;
}

export function trackingSubstatusLabel(substatus: string, fallbackStatus?: string): string {
  const key = (substatus || fallbackStatus || "").trim().toLowerCase();
  if (Object.hasOwn(TRACKING_MILESTONES, key)) {
    return TRACKING_MILESTONES[key as TrackingSubstatus].label;
  }
  return (fallbackStatus || substatus || "Unknown").replaceAll("_", " ");
}

/**
 * Shared extended tracking transition evaluator used by BOTH simulated shipments
 * and external tracking-only records.
 */
export function evaluateTrackingTransition(params: {
  currentStatus: string;
  currentSubstatus: string;
  lastAppliedMilestoneSubstatus: string;
  lastEventAt: number;
  occurredAt: number;
  nextPrimary: TrackingStatus;
  nextSubstatus: TrackingSubstatus;
}): "applied" | "terminal_state" | "out_of_order" | "no_progress" {
  const {
    currentStatus,
    currentSubstatus,
    lastAppliedMilestoneSubstatus,
    lastEventAt,
    occurredAt,
    nextPrimary,
    nextSubstatus,
  } = params;

  const curSubKey = (currentSubstatus || currentStatus).toLowerCase() as TrackingSubstatus;
  const curDef = Object.hasOwn(TRACKING_MILESTONES, curSubKey)
    ? TRACKING_MILESTONES[curSubKey]
    : undefined;
  const nextDef = Object.hasOwn(TRACKING_MILESTONES, nextSubstatus)
    ? TRACKING_MILESTONES[nextSubstatus]
    : undefined;

  if (
    currentStatus === "delivered" ||
    currentStatus === "cancelled" ||
    curSubKey === "rto_delivered"
  ) {
    return "terminal_state";
  }

  if (currentStatus === "rto") {
    if (nextPrimary !== "rto") return "terminal_state";
    if (occurredAt <= lastEventAt) return "out_of_order";
    const curRtoRank = curDef?.rtoRank ?? 1;
    const nextRtoRank = nextDef?.rtoRank ?? 1;
    if (nextRtoRank <= curRtoRank) return "no_progress";
    return "applied";
  }

  if (occurredAt <= lastEventAt) return "out_of_order";

  if (nextPrimary === "exception") {
    if (currentStatus === "exception" && nextSubstatus === curSubKey) {
      return "no_progress";
    }
    return "applied";
  }

  const baseKey = (lastAppliedMilestoneSubstatus || "info_received").toLowerCase() as TrackingSubstatus;
  const baseRank = Object.hasOwn(TRACKING_MILESTONES, baseKey)
    ? TRACKING_MILESTONES[baseKey].stageRank
    : 0;
  const nextRank = nextDef?.stageRank ?? 0;

  if (nextSubstatus === curSubKey && currentStatus !== "exception") {
    return "no_progress";
  }
  if (nextRank < baseRank) {
    return "no_progress";
  }
  return "applied";
}

export const PICKUP_STATUSES = [
  "draft",
  "requested",
  "simulated_accepted",
  "simulated_rejected",
  "rescheduled",
  "cancelled",
  "missed",
  "collected",
] as const;
export type PickupStatus = (typeof PICKUP_STATUSES)[number];

export const MANIFEST_STATUSES = [
  "draft",
  "finalized",
  "voided",
  "superseded",
] as const;
export type ManifestStatus = (typeof MANIFEST_STATUSES)[number];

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
export const simulatedLabelWarning =
  "SIMULATED — NOT VALID FOR ACTUAL CARRIER DISPATCH";
