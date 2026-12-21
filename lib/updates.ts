import { randomBytes } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { digest, type User } from "./auth-core.ts";
import { InputError, record, text, transaction, writable } from "./orders.ts";
import { getShipment } from "./shipping.ts";
import { trackingStatuses, trackingSubstatuses } from "./shipping-format.ts";

export function publicTimeline(
  db: DatabaseSync,
  token: string,
  now = Date.now(),
) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return [];
  return db
    .prepare(
      `SELECT t.status,t.substatus,t.occurred_at FROM shipment_updates p
 JOIN tracking_events t ON t.shipment_id=p.shipment_id
 JOIN shipments s ON s.id=p.shipment_id JOIN orders o ON o.id=s.order_id
 JOIN customers c ON c.id=o.customer_id
 WHERE p.token_hash=? AND p.expires_at>? AND t.applied=1 AND c.active=1 AND s.mode='simulator'
 ORDER BY t.occurred_at DESC,t.id DESC`,
    )
    .all(digest(token), now)
    .flatMap((r) => {
      const step =
        trackingSubstatuses.find((x) => x === r.substatus) ||
        [...trackingStatuses, "cancelled"].find((x) => x === r.status);
      return step ? [{ step, at: Number(r.occurred_at) }] : [];
    });
}

export function shipmentUpdates(db: DatabaseSync, user: User, id: string) {
  const shipment = getShipment(db, user, id);
  const p = db
    .prepare(
      "SELECT expires_at,revision,events,template FROM shipment_updates WHERE shipment_id=?",
    )
    .get(id);
  const history = db
    .prepare(
      "SELECT event_id,message,state,created_at FROM shipment_outbox WHERE shipment_id=? ORDER BY event_id DESC LIMIT 20",
    )
    .all(id);
  return {
    revision: Number(p?.revision ?? 0),
    expires: Number(p?.expires_at ?? 0),
    events: JSON.parse(String(p?.events ?? "[]")) as string[],
    template: String(p?.template ?? "Shipment {waybill} is now {status}."),
    awb: shipment.awb || "",
    history: history.map((h) => ({
      id: Number(h.event_id),
      message: String(h.message),
      state: String(h.state),
      created: Number(h.created_at),
    })),
  };
}

export function changeUpdates(
  db: DatabaseSync,
  user: User,
  input: unknown,
  now = Date.now(),
) {
  writable(user);
  const v = record(input),
    id = text(v.id, "Shipment");
  return transaction(db, () => {
    const s = getShipment(db, user, id);
    if (s.mode !== "simulator" || !s.awb)
      throw new InputError("Select a simulated booking.");
    db.prepare(
      "INSERT INTO shipment_updates(shipment_id) VALUES (?) ON CONFLICT DO NOTHING",
    ).run(id);
    const row = db
      .prepare("SELECT revision FROM shipment_updates WHERE shipment_id=?")
      .get(id)!;
    if (row.revision !== v.revision)
      throw new InputError("Settings changed. Reload before continuing.", 409);
    let token: string | undefined;
    if (v.action === "issue" || v.action === "revoke") {
      const issue = v.action === "issue";
      if (issue && ![1, 24, 168].includes(Number(v.hours)))
        throw new InputError("Choose a link duration.");
      if (issue) token = randomBytes(32).toString("base64url");
      db.prepare(
        "UPDATE shipment_updates SET token_hash=?,expires_at=?,revision=revision+1 WHERE shipment_id=?",
      ).run(
        token ? digest(token) : null,
        issue ? now + Number(v.hours) * 3600000 : 0,
        id,
      );
    } else if (v.action === "preferences") {
      const template = text(v.template, "Template", 250);
      if (
        !template.includes("{status}") ||
        /[{}]/.test(
          template.replaceAll("{status}", "").replaceAll("{waybill}", ""),
        )
      )
        throw new InputError(
          "Include {status}. Only {waybill} and {status} are supported.",
        );
      if (
        !Array.isArray(v.events) ||
        v.events.length > 7 ||
        v.events.some((x) => ![...trackingStatuses, "cancelled"].includes(x))
      )
        throw new InputError("Select supported events.");
      const events = JSON.stringify([...new Set(v.events)]);
      db.prepare(
        "UPDATE shipment_updates SET events=?,template=?,revision=revision+1 WHERE shipment_id=?",
      ).run(events, template, id);
      db.prepare(
        `UPDATE shipment_outbox SET state='cancelled',processed_at=? WHERE shipment_id=? AND state='queued'
 AND event_id NOT IN (SELECT id FROM tracking_events WHERE shipment_id=? AND status IN (SELECT value FROM json_each(?)))`,
      ).run(now, id, id, events);
    } else if (v.action === "simulate") {
      simulateUpdates(db, now, id);
    } else throw new InputError("Unknown update action.");
    db.prepare(
      "INSERT INTO shipment_audit(shipment_id,user_id,action,note,created_at) VALUES(?,?,?,?,?)",
    ).run(id, user.id, "updates_" + v.action, "Local shipment updates", now);
    return { token, settings: shipmentUpdates(db, user, id) };
  });
}

// Called by the local scheduler and the shipment's manual processing button.
export function simulateUpdates(
  db: DatabaseSync,
  now = Date.now(),
  id: string | null = null,
) {
  return db
    .prepare(
      `UPDATE shipment_outbox SET state='simulated',processed_at=?
 WHERE event_id IN (SELECT event_id FROM shipment_outbox WHERE state='queued'
 AND (? IS NULL OR shipment_id=?) ORDER BY event_id LIMIT 200) AND state='queued'`,
    )
    .run(now, id, id).changes;
}
