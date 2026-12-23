import test from "node:test";
import assert from "node:assert/strict";
import { selectionStorageKey, batchContractStorageKey, forgetBookedOrders } from "../lib/order-selection.ts";

test("partial booking keeps pending orders and isolates other scopes and users", () => {
  const selection = selectionStorageKey("user", "shop");
  const batch = batchContractStorageKey("user", "shop");
  const other = selectionStorageKey("user", "other");
  const staff = selectionStorageKey("staff", "shop");
  const map = new Map([
    [selection, '{"a":{"revision":2},"b":{"revision":3}}'],
    [batch, '{"version":1,"scope_customer":"shop","order_ids":["a","b"]}'],
    [other, '{"a":{}}'], [staff, '{"a":{}}'],
  ]);
  const store = {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => map.set(key, value),
    removeItem: (key: string) => map.delete(key),
  };
  const remove = (id: string) => forgetBookedOrders(store, "user", "shop", new Set([id]));
  remove("a");
  assert.deepEqual(JSON.parse(map.get(selection)!), { b: { revision: 3 } });
  assert.deepEqual(JSON.parse(map.get(batch)!), { version: 1, scope_customer: "shop", order_ids: ["b"] });
  remove("b");
  assert.deepEqual([...map.keys()], [other, staff]);
  map.set(selection, "bad JSON");
  map.set(batch, '{"order_ids":["a"]}');
  remove("a");
  assert.equal(map.has(batch), false);
});
