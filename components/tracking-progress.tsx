"use client";
import { currentMilestone, pickupLabel, recordedMilestones, shipmentLabel, type ShipmentState } from "@/lib/shipment-display";
import { trackingSubstatusLabel } from "@/lib/shipping-format";

const route = ["info_received", "pickup_registered", "out_for_pickup", "picked_up",
  "in_transit", "out_for_delivery", "delivered"];
const returnRoute = ["rto_initiated", "rto_in_transit", "rto_delivered"];

export function TrackingProgress({
  direction = "forward",
  events = [],
  ...state
}: ShipmentState & {
  direction?: string;
  events?: { status?: unknown; substatus?: unknown; applied?: unknown }[];
}) {
  const current = currentMilestone(state);
  const recorded = recordedMilestones(state, events);
  const label = shipmentLabel(state);
  const scheduled = state.mode === "simulator" && state.pickup_status === "simulated_accepted";
  const pickupStep = pickupLabel(state);
  const highlight = pickupStep ? "pickup_registered" : current;

  function step(key: string) {
    const active = key === highlight;
    const reached = recorded.has(key) || active || (key === "pickup_registered" && scheduled);
    let text = trackingSubstatusLabel(key);
    if (key === "info_received" && state.mode === "simulator") text = "Booked";
    if (key === "pickup_registered" && state.mode === "simulator")
      text = active ? label : scheduled ? "Pickup scheduled" : "Pickup registered";
    return (
      <li key={key} aria-current={active ? "step" : undefined}
        className={`milestone-step ${reached ? "is-done" : ""} ${active ? "is-current" : ""}`}>
        <span className="milestone-dot" aria-hidden="true" />
        <span className="milestone-label">{text}</span>
      </li>
    );
  }

  return (
    <div className="tracking-progress-box" aria-label="Shipment milestone progress">
      <div className="tracking-progress-head">
        <strong>{direction === "reverse" ? "Return progress" : "Shipment progress"}: {label}</strong>
        {state.status === "exception" && (
          <span className="pill-subtle">
            {current.startsWith("pickup_") ? "Pickup exception (NPR)" : "Delivery exception (NDR)"}
          </span>
        )}
      </div>
      <ol className="milestone-track" aria-label="Shipment stages">
        {route.filter(key => {
          if (state.status === "cancelled" || state.status === "rto") return recorded.has(key);
          if (key === "out_for_pickup") return recorded.has(key);
          return true;
        }).map(step)}
      </ol>
      {state.status === "rto" && (
        <ol className="milestone-track milestone-track-rto" aria-label="Return to origin">
          {returnRoute.map(step)}
        </ol>
      )}
      <small className="muted">Filled dots show recorded milestones. A pickup request does not confirm collection.</small>
    </div>
  );
}
