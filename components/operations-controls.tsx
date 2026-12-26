"use client";
import { shippingLabel } from "@/lib/shipment-display";
import { OperationNotice } from "./operation-notice";
import Link from "next/link";
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { operation } from "./operations-forms";

export type FormField = {
  name: string;
  label: string;
  type?: string;
  value?: string;
  required?: boolean;
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
};
export function OperationForm({
  action,
  title,
  fields = [],
  data = {},
  button = "Save",
}: {
  action: string;
  title: string;
  fields?: FormField[];
  data?: Record<string, unknown>;
  button?: string;
}) {
  const [failed, setFailed] = useState(false);
  const router = useRouter(),
    lock = useRef(false),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [results, setResults] = useState<
      { id?: string; event_key?: string; status: string; message: string }[]
    >([]);
  return (
    <form
      className="card op-panel"
      onSubmit={async (e) => {
        e.preventDefault();
        if (lock.current) return;
        lock.current = true;
        setBusy(true);
        setFailed(false);
        setMessage("");
        setResults([]);
        try {
          const values: Record<string, unknown> = { ...data };
          const form = new FormData(e.currentTarget);
          for (const field of fields) {
            const value = String(form.get(field.name) ?? "");
            values[field.name] =
              field.type === "json" ? JSON.parse(value) : value;
          }
          const result = await operation<{
            message?: string;
            results?: typeof results;
          }>(action, values);
          setMessage(result.message || "Saved.");
          setResults(result.results || []);
          router.refresh();
        } catch (error) {
          setFailed(true);
          setMessage(
            error instanceof SyntaxError
              ? "Enter valid JSON."
              : (error as Error).message,
          );
        } finally {
          setBusy(false);
          lock.current = false;
        }
      }}
    >
      <h2>{title}</h2>
      <fieldset disabled={busy} className="op-fields">
        {fields.map((f) => (
          <label className="op-field" key={f.name}>
            <span>{f.label}</span>
            {f.options ? (
              <select
                name={f.name}
                defaultValue={f.value ?? f.options[0]?.value}
                required={f.required !== false}
              >
                {f.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            ) : f.type === "json" || f.type === "textarea" ? (
              <textarea
                name={f.name}
                defaultValue={f.value ?? ""}
                required={f.required !== false}
                rows={f.type === "json" ? 10 : 3}
                maxLength={f.type === "json" ? 1000000 : 500}
              />
            ) : (
              <input
                name={f.name}
                type={f.type || "text"}
                defaultValue={f.value ?? ""}
                required={f.required !== false}
                min={f.min}
                max={f.max}
                step={f.type === "number" ? "any" : undefined}
                maxLength={500}
              />
            )}
          </label>
        ))}
      </fieldset>
      <button className="button" disabled={busy}>
        {busy ? "Saving…" : button}
      </button>
      <OperationNotice message={message} tone={failed ? "error" : "success"} />
      {results.length > 0 && (
        <ul>
          {results.map((r, i) => (
            <li key={i}>
              {r.event_key || r.id}: {r.status} — {r.message}
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
type CaseRow = import("@/lib/operations").ExceptionCaseRow;
export function ExceptionQueue({
  now,
  rows,
  staff,
  write,
  page = 1,
  pages = 1,
  total,
  scopeLabel,
}: {
  now: number;
  rows: CaseRow[];
  staff: boolean;
  write: boolean;
  page?: number;
  pages?: number;
  total?: number;
  scopeLabel?: string;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const chosen = rows.filter((r) => selected.includes(r.id));
  const totalCount = total ?? rows.length;
  return (
    <>
      <div className="select-scope-bar">
        <span>
          {chosen.length} of {rows.length} visible cases selected (page {page}{" "}
          of {pages}, {totalCount} matching)
          {scopeLabel ? ` · Scope: ${scopeLabel}` : ""}
        </span>
        {write && rows.length > 0 && (
          <div className="select-scope-actions">
            <label className="check-label">
              <input
                type="checkbox"
                checked={rows.length > 0 && chosen.length === rows.length}
                onChange={(e) =>
                  setSelected(e.target.checked ? rows.map((r) => r.id) : [])
                }
              />
              Select all {rows.length} visible on page {page}
            </label>
            {chosen.length > 0 && (
              <button
                type="button"
                className="text-link"
                onClick={() => setSelected([])}
              >
                Clear selection
              </button>
            )}
          </div>
        )}
      </div>
      {rows.map((r) => (
        <article key={r.id} className="case-entry">
          <h3>
            {write && (
              <input
                aria-label={`Select ${r.reference} ${r.kind}`}
                type="checkbox"
                checked={selected.includes(r.id)}
                onChange={(e) =>
                  setSelected(
                    e.target.checked
                      ? [...selected, r.id]
                      : selected.filter((id) => id !== r.id),
                  )
                }
              />
            )}{" "}
            {r.kind.toUpperCase()} · {r.reference} · {r.status}
          </h3>
          <p>
            {r.customer} ·{" "}
            {r.external_id ? (
              <a
                href={"/shipments?mode=external&q=" + encodeURIComponent(r.awb)}
              >
                {r.awb} · external
              </a>
            ) : (
              <a href={"/shipments/" + r.shipment_id}>{r.awb}</a>
            )}{" "}
            · {shippingLabel(r.carrier)}
          </p>
          <p>{r.reason}</p>
          <p className="field-help">
            {r.shipment_status.replaceAll("_", " ")} ·{" "}
            {r.kind === "npr" ? "Missed pickups" : "Delivery attempts"}{" "}
            {r.attempts} · Opened{" "}
            {Math.max(0, Math.floor((now - r.created_at) / 3600000))}h ago ·
            Revision {r.revision}
          </p>
          {r.response && (
            <p role="status">
              <strong>
                {r.request_kind.replaceAll("_", " ")} ·{" "}
                {r.response === "pending"
                  ? "Awaiting review"
                  : "Response: " + r.response}
              </strong>
            </p>
          )}
          {write &&
            r.kind === "ndr" &&
            r.status !== "resolved" &&
            !["delivered", "rto", "cancelled"].includes(r.shipment_status) &&
            r.response !== "pending" && (
              <details>
                <summary>Propose delivery correction</summary>
                <OperationForm
                  key={r.revision}
                  title="Propose a change for review"
                  action="exception_action"
                  data={{
                    action: "correction",
                    cases: [{ id: r.id, revision: r.revision }],
                  }}
                  fields={[
                    {
                      name: "field",
                      label: "Change",
                      options: [
                        { value: "phone", label: "Alternate phone" },
                        { value: "address", label: "Full delivery address" },
                      ],
                    },
                    { name: "value", label: "Proposed value" },
                    { name: "note", label: "Reason (omit contact details)" },
                  ]}
                  button="Submit for review"
                />
              </details>
            )}
          {staff &&
            r.response === "pending" &&
            !["delivered", "rto", "cancelled"].includes(r.shipment_status) && (
              <OperationForm
                key={r.revision}
                title="Review pending request"
                action="exception_action"
                data={{ cases: [{ id: r.id, revision: r.revision }] }}
                fields={[
                  {
                    name: "action",
                    label: "Decision",
                    options: [
                      { value: "", label: "Choose decision" },
                      { value: "accept", label: "Record acceptance" },
                      { value: "refuse", label: "Record refusal" },
                    ],
                  },
                  { name: "note", label: "Decision reason" },
                ]}
                button="Record decision"
              />
            )}
          {r.follow_up_date && (
            <p>Requested follow-up: {r.follow_up_date} · reminder only</p>
          )}
          <details open={staff && r.response === "pending"}>
            <summary>Case history ({r.history.length})</summary>
            <ol>
              {r.history.map((h, i) => (
                <li key={i}>
                  {h.actor} · {h.action} · {h.note}
                  {h.proposal && <Proposal data={h.proposal} />} ·{" "}
                  {new Date(h.created_at).toLocaleString("en-IN", {
                    timeZone: "Asia/Kolkata",
                  })}{" "}
                  IST
                </li>
              ))}
            </ol>
          </details>
        </article>
      ))}
      {!rows.length && <div className="empty-state"><h3>No matching cases</h3>
        <Link href="/exceptions" className="button button-secondary">Clear filters</Link>
        <Link href="/shipments" className="button">View shipments</Link>
      </div>}
      {write && chosen.length > 0 && (
        <OperationForm
          key={chosen.map((r) => r.id).join()}
          action="exception_action"
          title={`Update ${chosen.length} selected cases on page ${page}${scopeLabel ? ` (${scopeLabel})` : ""}`}
          data={{
            cases: chosen.map((r) => ({ id: r.id, revision: r.revision })),
          }}
          fields={[
            {
              name: "follow_up_date",
              label: "Requested follow-up date (optional)",
              type: "date",
              required: false,
            },
            {
              name: "action",
              label: "Action",
              options: [
                { value: "reattempt", label: "Request reattempt" },
                { value: "contact", label: "Request customer contact" },
                { value: "return_request", label: "Request return to origin" },
                ...(staff
                  ? [
                      { value: "resolve", label: "Mark case resolved" },
                      { value: "reopen", label: "Reopen case" },
                    ]
                  : []),
              ],
            },
            { name: "note", label: "Reason / response", type: "textarea" },
          ]}
          button="Record action"
        />
      )}
    </>
  );
}

function Proposal({ data }: { data: string }) {
  const { field, previous, value } = JSON.parse(data);
  return (
    <p>
      Proposed {field} · Booking value {previous || "Unknown"} → {value}
    </p>
  );
}

type RulePreviewResult = {
  matched?: boolean;
  token?: string;
  message: string;
  rule_id?: string;
  rule_name?: string;
  rule_revision?: number;
  order_revision?: number;
  pickup_name?: string;
  carrier?: string;
  dimensions?: string;
};

export function RuleApplyControl({
  orderId,
  revision,
  reference,
  customer,
  parcelReference,
  destination,
}: {
  orderId: string;
  revision: number;
  reference: string;
  customer: string;
  parcelReference: string;
  destination: string;
}) {
  const router = useRouter(),
    lock = useRef(false),
    [busy, setBusy] = useState(false),
    [preview, setPreview] = useState<RulePreviewResult | null>(null),
    [message, setMessage] = useState(""),
    [error, setError] = useState("");

  async function runPreview() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await operation<RulePreviewResult>("rule_preview", {
        order_id: orderId,
        revision,
      });
      setPreview(res.matched && res.token ? res : null);
      setMessage(res.message);
    } catch (e) {
      setPreview(null);
      setError((e as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  async function runApply() {
    if (lock.current || !preview?.token) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const res = await operation<RulePreviewResult>("rule_apply", {
        order_id: orderId,
        revision,
        token: preview.token,
      });
      setPreview(null);
      setMessage(res.message);
      router.refresh();
    } catch (e) {
      // Clear stale confirmation on any conflict so operator must review a fresh preview.
      setPreview(null);
      setError((e as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  return (
    <div className="op-panel">
      <p className="field-help">
        Target: <strong>{reference}</strong> · {customer}
        {parcelReference ? ` · Parcel ${parcelReference}` : ""} · {destination}
      </p>
      <div className="op-actions">
        <button
          type="button"
          className="button button-secondary"
          disabled={busy}
          onClick={() => void runPreview()}
        >
          {busy ? "Checking…" : "Preview matching rule"}
        </button>
        {preview?.token && (
          <button
            type="button"
            className="button"
            disabled={busy}
            onClick={() => void runApply()}
          >
            {busy
              ? "Applying…"
              : `Apply ${preview.rule_name} (${shippingLabel(preview.carrier)})`}
          </button>
        )}
      </div>
      {preview?.token && (
        <div className="notice" role="status">
          <strong>
            Reviewed match: {preview.rule_name} (rev {preview.rule_revision})
          </strong>{" "}
          · Carrier: {shippingLabel(preview.carrier)} · Pickup: {preview.pickup_name} ·
          Dimensions: {preview.dimensions}
        </div>
      )}
      {message && !preview?.token && (
        <p role="status" className="op-message">
          {message}
        </p>
      )}
      <OperationNotice message={error} tone="error" />
    </div>
  );
}
