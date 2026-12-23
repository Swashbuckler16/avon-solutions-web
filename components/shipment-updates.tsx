"use client";
import { CopyValue } from "./copy-value";
import { useState } from "react";
import type { shipmentUpdates } from "@/lib/updates";
import { trackingStatuses } from "@/lib/shipping-format";
import { operation } from "./operations-forms";

type Settings = ReturnType<typeof shipmentUpdates>;
export function ShipmentUpdates({
  id,
  initial,
}: {
  id: string;
  initial: Settings;
}) {
  const [data, setData] = useState(initial),
    [token, setToken] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [hours, setHours] = useState("24"),
    [events, setEvents] = useState(data.events),
    [template, setTemplate] = useState(data.template);
  async function run(action: string) {
    if (busy) return;
    if (data.expires > Date.now() && (action === "issue" || action === "revoke")) {
      const verb = action === "issue" ? "Replace" : "Revoke";
      if (!window.confirm(`${verb} the current tracking link? Anyone using it will lose access.`)) return;
    }
    setBusy(true);
    setMessage("");
    try {
      const res = await operation<{ token?: string; settings: Settings }>(
        "shipment_updates",
        { action, id, hours, events, template, revision: data.revision },
      );
      setData(res.settings);
      if (action === "issue" || action === "revoke") setToken(res.token || "");
      setMessage(
        action === "issue"
          ? "Link created. Copy it now."
          : action === "revoke"
            ? "Link revoked."
            : action === "preferences"
              ? "Preferences saved."
              : "Local queue processed.",
      );
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="card op-panel update-panel">
      <h2>Customer updates</h2>
      <p>
        Local simulation only. A link shows milestones on this computer.
        Creating another replaces it.
      </p>
      {data.expires > 0 && (
        <p>
          Link expiry ·{" "}
          {new Date(data.expires).toLocaleString("en-IN", {
            timeZone: "Asia/Kolkata",
          })}{" "}
          IST
        </p>
      )}
      <fieldset disabled={busy}>
        <label className="op-field">
          Link duration
          <select value={hours} onChange={(e) => setHours(e.target.value)}>
            <option value="1">1 hour</option>
            <option value="24">24 hours</option>
            <option value="168">7 days</option>
          </select>
        </label>
        <div className="op-actions">
          <button className="button" onClick={() => run("issue")}>
            Create tracking link
          </button>
          {!!data.expires && (
            <button
              className="button button-secondary"
              onClick={() => run("revoke")}
            >
              Revoke link
            </button>
          )}
        </div>
        {token && (
          <>
            <label className="op-field">
              Private link
              <input
                readOnly
                onFocus={(e) => e.target.select()}
                value={location.origin + "/track#" + token}
              />
            </label>
            <a
              className="text-link"
              href={"/track#" + token}
              target="_blank"
              rel="noreferrer"
            >
              Open customer view
            </a>
            <CopyValue value={location.origin + "/track#" + token} label="private tracking link" />
          </>
        )}
        <details>
          <summary>
            Notifications ·{" "}
            {data.events.length ? data.events.length + " events" : "Opted out"}
          </summary>
          <p>
            Each new matching scan queues one local message. Clear all events
            and save to opt out and cancel pending messages.
          </p>
          {[...trackingStatuses, "cancelled"].map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={events.includes(k)}
                onChange={(e) =>
                  setEvents(
                    e.target.checked
                      ? [...events, k]
                      : events.filter((x) => x !== k),
                  )
                }
              />{" "}
              {k.replaceAll("_", " ")}
            </label>
          ))}
          <label className="op-field">
            Message template
            <textarea
              maxLength={250}
              value={template}
              onChange={(e) => setTemplate(e.target.value)}
            />
          </label>
          <p>
            Use {"{status}"} and optionally {"{waybill}"}. Leave out personal
            details.
          </p>
          <p className="notice">
            Preview ·{" "}
            {template
              .replaceAll("{waybill}", data.awb)
              .replaceAll(
                "{status}",
                (events[0] || "in transit").replaceAll("_", " "),
              )}
          </p>
          <div className="op-actions">
            <button className="button" onClick={() => run("preferences")}>
              Save notifications
            </button>
            <button
              className="button button-secondary"
              onClick={() => setEvents([])}
            >
              Clear events
            </button>
          </div>
        </details>
        <h3>Local outbox</h3>
        <p>The scheduler can simulate delivery. Nothing is sent.</p>
        {data.history.some((h) => h.state === "queued") && (
          <button
            className="button button-secondary"
            onClick={() => run("simulate")}
          >
            Simulate delivery
          </button>
        )}
        {data.history.length ? (
          <ol>
            {data.history.map((h) => (
              <li key={h.id}>
                <strong>{h.state}</strong> · {h.message} ·{" "}
                {new Date(h.created).toLocaleString("en-IN", {
                  timeZone: "Asia/Kolkata",
                })}{" "}
                IST
              </li>
            ))}
          </ol>
        ) : (
          <p>No messages yet.</p>
        )}
      </fieldset>
      <p role="status">{message}</p>
    </section>
  );
}
