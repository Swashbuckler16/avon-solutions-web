import test from "node:test";
import assert from "node:assert/strict";
import { detailNavigation } from "../lib/detail-navigation.ts";

test("detail breadcrumbs return to the owning record or list", () => {
  for (const [path, expected] of [
    ["/orders/abc/edit", "/orders/abc"],
    ["/orders/abc", "/orders"],
    ["/shipments/abc/documents", "/shipments/abc"],
    ["/shipments/documents/batch", "/shipments"],
    ["/returns/new", "/returns"],
    ["/warehouse/manifests/abc", "/warehouse?tab=manifests"],
  ]) assert.equal(detailNavigation(path, false)?.href, expected);
  assert.equal(detailNavigation("/orders/new", false)?.page, "Create orders");
  assert.equal(detailNavigation("/orders/new", true)?.page, "Clone order");
  assert.equal(detailNavigation("/orders", false), null);
});
