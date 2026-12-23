export function detailNavigation(path: string, clone: boolean) {
  if (path === "/orders/new" || path === "/orders/import") {
    const page = clone ? "Clone order" : "Create orders";
    return { page, parent: "Orders", href: "/orders" };
  }
  if (/^\/orders\/[^/]+\/edit$/.test(path))
    return { page: "Edit order", parent: "Order details", href: path.slice(0, -5) };
  if (/^\/orders\/[^/]+$/.test(path))
    return { page: "Order details", parent: "Orders", href: "/orders" };
  if (path === "/returns/new")
    return { page: "New return", parent: "Returns", href: "/returns" };
  if (path === "/shipments/new")
    return { page: "New shipment", parent: "Shipments", href: "/shipments" };
  if (path === "/shipments/documents/batch")
    return { page: "Batch documents", parent: "Shipments", href: "/shipments" };
  if (/^\/shipments\/[^/]+\/documents$/.test(path))
    return { page: "Documents", parent: "Shipment details", href: path.slice(0, -10) };
  if (/^\/shipments\/[^/]+$/.test(path))
    return { page: "Shipment details", parent: "Shipments", href: "/shipments" };
  if (/^\/warehouse\/manifests\/[^/]+$/.test(path))
    return { page: "Manifest details", parent: "Manifests", href: "/warehouse?tab=manifests" };
  return null;
}
