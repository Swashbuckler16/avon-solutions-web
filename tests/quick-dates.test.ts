import { test } from "node:test";
import assert from "node:assert/strict";
import { quickDates } from "../lib/quick-dates.ts";

test("quick ranges include today in India across year and leap day boundaries", () => {
  const midnight = new Date("2026-12-31T18:30:00Z");
  assert.deepEqual(quickDates(1, midnight), { from: "2027-01-01", to: "2027-01-01" });
  assert.deepEqual(quickDates(7, midnight), { from: "2026-12-26", to: "2027-01-01" });
  assert.deepEqual(quickDates(30, new Date("2024-03-01T01:00:00Z")),
    { from: "2024-02-01", to: "2024-03-01" });
});
