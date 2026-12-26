import test from "node:test";
import assert from "node:assert/strict";
import { shippingLabel, shipmentEventText, badgeStatus, shipmentLabel, recordedMilestones } from "../lib/shipment-display.ts";

test("only simulator bookings receive booking and pickup labels", () => {
  const info = { status: "info_received", pickup_status: "requested" };
  assert.equal(shipmentLabel(info), "Information received");
  assert.equal(shipmentLabel({ ...info, mode: "fixture" }), "Information received");
  const booking = { ...info, mode: "simulator" };
  assert.equal(shipmentLabel({ ...booking, pickup_status: "draft" }), "Shipment booked");
  assert.equal(shipmentLabel({ ...booking, pickup_status: "cancelled" }), "Pickup cancelled");
  assert.equal(shipmentLabel({ ...booking, pickup_status: "simulated_rejected" }), "Pickup rejected");
  assert.equal(shipmentLabel({ ...booking, substatus: "out_for_pickup" }), "Out for pickup");
});

test("stale pickup data never replaces later scans, exceptions or terminal states", () => {
  const pickup = { mode: "simulator", pickup_status: "simulated_accepted" };
  for (const [status, substatus, expected] of [
    ["in_transit", "picked_up", "Picked up"],
    ["in_transit", "in_transit", "In transit"],
    ["out_for_delivery", "", "Out for delivery"],
    ["delivered", "pickup_registered", "Delivered"],
    ["cancelled", "info_received", "Cancelled"],
    ["exception", "delivery_exception", "Delivery exception"],
    ["rto", "rto_in_transit", "RTO in transit"],
    ["rto", "rto_delivered", "RTO delivered"],
  ]) assert.equal(shipmentLabel({ ...pickup, status, substatus }), expected);
});

test("pickup request outcomes alone are not courier scans", () => {
  for (const pickup_status of ["requested", "simulated_rejected", "cancelled", "missed"]) {
    const state = { status: "info_received", mode: "simulator", pickup_status };
    assert.ok(!recordedMilestones(state, []).has("pickup_registered"));
    const scan = { status: "info_received", substatus: "pickup_registered", applied: 1 };
    assert.ok(recordedMilestones(state, [scan]).has("pickup_registered"));
  }
});

test("a direct delivery scan does not invent intermediate milestones", () => {
  const seen = recordedMilestones({ status: "delivered" }, [
    { status: "info_received", applied: 1 },
    { status: "in_transit", substatus: "picked_up", applied: 0 },
    { status: "out_for_delivery", applied: false },
  ]);
  assert.deepEqual(seen, new Set(["info_received", "delivered"]));
});

test("pickup badges respect simulator scope and cannot override later milestones", () => {
  const booked = { status: "info_received", mode: "simulator" };
  const scheduled = shipmentLabel({ ...booked, pickup_status: "simulated_accepted" });
  assert.equal(badgeStatus(booked.status, scheduled), "simulated_accepted");
  const missed = { ...booked, pickup_status: "missed" };
  assert.equal(badgeStatus(booked.status, shipmentLabel(missed)), "missed");
  assert.equal(badgeStatus(booked.status, shipmentLabel({ ...missed, mode: "fixture" })), "info_received");
  assert.equal(badgeStatus(booked.status, shipmentLabel({ ...missed, substatus: "out_for_pickup" })), "info_received");
  assert.equal(badgeStatus("delivered", scheduled), "delivered");
});

test("legacy booking names are formatted without rewriting custom service names or notes", () => {
  assert.equal(shippingLabel("Local simulator"), "Other");
  assert.equal(shippingLabel("Simulated Express"), "Express");
  assert.equal(shippingLabel("Simulated international return"), "International return");
  assert.equal(shippingLabel("Express Plus"), "Express Plus");
  assert.equal(shipmentEventText("Local simulator: ABC123"), "AWB: ABC123");
  assert.equal(shipmentEventText("Simulated booking accepted"), "Booking accepted");
  assert.equal(shipmentEventText("Customer requested a pickup"), "Customer requested a pickup");
});
