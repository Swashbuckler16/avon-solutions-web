import assert from "node:assert/strict";
import test from "node:test";
import { customerOptions } from "../lib/order-format.ts";

test("customer selectors keep active IDs and distinguish matching names and emails", () => {
  const shop = { name: "Loom", email: "shop@example.test", active: 1 };
  const choices = customerOptions([
    { ...shop, id: "a" },
    { ...shop, id: "b", name: "LOOM", email: "SHOP@example.test" },
    { ...shop, id: "c", email: "other@example.test" },
    { ...shop, id: "d", email: "other@example.test", active: 0 },
  ]);
  assert.deepEqual(choices.map((c) => c.id), ["a", "b", "c"]);
  assert.match(choices[0].label, /ID: a$/);
  assert.match(choices[1].label, /ID: b$/);
  assert.equal(choices[2].label, "Loom — other@example.test");
});
