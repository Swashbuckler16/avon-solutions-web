"use client";
import {
  TRACKING_MILESTONES,
  trackingSubstatusLabel,
  type TrackingSubstatus,
} from "@/lib/shipping-format";

const FORWARD_STEPS: { key: TrackingSubstatus; label: string; minRank: number }[] = [
  { key: "info_received", label: "Info received", minRank: 0 },
  { key: "picked_up", label: "Picked up", minRank: 3 },
  { key: "in_transit", label: "In transit", minRank: 4 },
  { key: "out_for_delivery", label: "Out for delivery", minRank: 5 },
  { key: "delivered", label: "Delivered", minRank: 6 },
];

const RTO_STEPS: { key: TrackingSubstatus; label: string; rtoRank: number }[] = [
  { key: "rto_initiated", label: "RTO initiated", rtoRank: 1 },
  { key: "rto_in_transit", label: "RTO in transit", rtoRank: 2 },
  { key: "rto_delivered", label: "RTO delivered", rtoRank: 3 },
];

export function TrackingProgress({
  status,
  substatus,
  direction = "forward",
  events = [],
}: {
  status: string;
  substatus?: string;
  direction?: string;
  events?: { status?: unknown; substatus?: unknown; applied?: unknown }[];
}) {
  const curSub = (substatus || status || "info_received").toLowerCase() as TrackingSubstatus;
  const curDef = TRACKING_MILESTONES[curSub];

  // Compute the highest actually reached forward milestone from applied events (never fabricate completion!)
  let highestForwardRank = status === "info_received" ? 0 : -1;
  for (const ev of events) {
    if (ev.applied === 0 || ev.applied === false) continue;
    const key = String(ev.substatus || ev.status || "").toLowerCase() as TrackingSubstatus;
    const def = TRACKING_MILESTONES[key];
    if (def && !def.exceptionKind && !def.rtoRank && def.primary !== "cancelled") {
      if (def.stageRank > highestForwardRank) highestForwardRank = def.stageRank;
    }
  }
  if (curDef && !curDef.exceptionKind && !curDef.rtoRank && curDef.primary !== "cancelled") {
    if (curDef.stageRank > highestForwardRank) highestForwardRank = curDef.stageRank;
  }

  const isCancelled = status === "cancelled";
  const isRto = status === "rto";
  const isException = status === "exception";
  const currentRtoRank = isRto ? curDef?.rtoRank ?? 1 : 0;

  return (
    <div className="tracking-progress-box" aria-label="Shipment milestone progress">
      <div className="tracking-progress-head">
        <strong>
          {direction === "reverse" ? "Reverse return progress" : "Shipment progress"}:{" "}
          {trackingSubstatusLabel(curSub, status)}
        </strong>
        {isCancelled && (
          <span className="pill-subtle">Cancelled before handover</span>
        )}
        {isException && (
          <span className="pill-subtle">
            {curDef?.exceptionKind === "npr"
              ? "Pickup exception path (NPR)"
              : "Delivery exception path (NDR)"}
          </span>
        )}
        {isRto && <span className="pill-subtle">Return-to-Origin (RTO) path</span>}
      </div>

      <ol className="milestone-track">
        {FORWARD_STEPS.map((step) => {
          const reached = !isCancelled && highestForwardRank >= step.minRank;
          const isCurrent =
            !isCancelled &&
            !isRto &&
            !isException &&
            curDef &&
            curDef.stageRank >= step.minRank &&
            (step.key === "delivered"
              ? status === "delivered"
              : curDef.stageRank <
                (FORWARD_STEPS.find((x) => x.minRank > step.minRank)?.minRank ?? 99));
          return (
            <li
              key={step.key}
              className={`milestone-step ${reached ? "is-done" : ""} ${isCurrent ? "is-current" : ""}`}
            >
              <span className="milestone-dot" aria-hidden="true" />
              <span className="milestone-label">{step.label}</span>
            </li>
          );
        })}
      </ol>

      {isRto && (
        <ol className="milestone-track milestone-track-rto" aria-label="RTO milestone progress">
          {RTO_STEPS.map((step) => {
            const reached = currentRtoRank >= step.rtoRank;
            const isCurrent = currentRtoRank === step.rtoRank;
            return (
              <li
                key={step.key}
                className={`milestone-step ${reached ? "is-done" : ""} ${isCurrent ? "is-current" : ""}`}
              >
                <span className="milestone-dot" aria-hidden="true" />
                <span className="milestone-label">{step.label}</span>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
