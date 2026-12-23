export function selectionStorageKey(userId: string, scopeCustomer: string) {
  return `avon_order_sel:${userId}:${scopeCustomer}`;
}

export function batchContractStorageKey(userId: string, scopeCustomer: string) {
  return `avon_phase2_batch_contract:${userId}:${scopeCustomer}`;
}

// These are independent caches. A malformed entry or a storage failure must
// never turn a successful booking into a failed booking in the UI.
export function forgetBookedOrders(
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
  userId: string,
  scope: string,
  booked: ReadonlySet<string>,
) {
  const selection = selectionStorageKey(userId, scope);
  for (const key of [selection, batchContractStorageKey(userId, scope)]) {
    try {
      const raw = storage.getItem(key);
      if (!raw) continue;
      const data = JSON.parse(raw);
      if (key === selection) {
        for (const id of booked) delete data[id];
        if (Object.keys(data).length) storage.setItem(key, JSON.stringify(data));
        else storage.removeItem(key);
      } else {
        const ids: string[] = data.order_ids;
        const remaining = ids.filter((id) => !booked.has(id));
        if (remaining.length === ids.length) continue;
        if (!remaining.length) storage.removeItem(key);
        else {
          // Only the version, scope and remaining IDs are read on resume.
          storage.setItem(key, JSON.stringify({
            version: data.version, scope_customer: data.scope_customer, order_ids: remaining,
          }));
        }
      }
    } catch {
      // The normal loader handles unreadable data on the next visit.
    }
  }
}
