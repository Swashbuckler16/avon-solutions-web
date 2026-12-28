"use client";

import { useState } from "react";
import { operation } from "./operations-forms";
import { formatINR } from "@/lib/shipping-format";
import type { blueDartPreview } from "@/lib/bluedart-preview";

type Result = ReturnType<typeof blueDartPreview>;

export function BlueDartPreview({
  orderId,
  tomorrow,
}: {
  orderId: string;
  tomorrow: string;
}) {
  const [result, setResult] = useState<Result>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <details className="card op-panel">
      <summary>Blue Dart · Check order details</summary>
      <p>
        Validate domestic order fields before booking. This check does not
        contact Blue Dart, reserve a pickup or issue a waybill.
      </p>
      <form
        onChange={() => {
          setResult(undefined);
          setError("");
        }}
        onSubmit={async (event) => {
          event.preventDefault();
          const values = Object.fromEntries(new FormData(event.currentTarget));
          setBusy(true);
          setError("");
          setResult(undefined);
          try {
            setResult(
              await operation<Result>("bluedart_preview", {
                ...values,
                order_id: orderId,
              }),
            );
          } catch (e) {
            setError((e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <fieldset className="op-actions" disabled={busy}>
          <label className="op-field">
            Product
            <select name="product" defaultValue="Ground">
              <option value="DomesticPriority">Domestic Priority</option>
              <option value="Apex">Apex · E-commerce</option>
              <option value="Ground">Ground · E-commerce</option>
            </select>
          </label>
          <label className="op-field">
            Pickup date
            <input type="date" name="day" required defaultValue={tomorrow} />
          </label>
          <label className="op-field">
            Time in India
            <input type="time" name="time" required defaultValue="14:00" />
          </label>
          <button className="button button-secondary" type="submit">
            {busy ? "Checking…" : "Check order"}
          </button>
        </fieldset>
      </form>
      {error && <p role="alert">{error}</p>}
      {result && (
        <div role="status">
          <p>
            <strong>Order fields checked</strong> · Product {result.product} ·{" "}
            {result.pieces} parcel(s) · {result.kg} kg ·{" "}
            {result.payment === "C"
              ? "Collect " + formatINR(Math.round(result.cod * 100))
              : "Prepaid"}
          </p>
          <p>
            Carrier coverage, service eligibility and pickup times still require
            confirmation.
          </p>
          {result.estimates.length > 0 ? (
            <>
              <strong>Blue Dart rate cards for this route</strong>
              <ul>
                {result.estimates.map((r, i) => (
                  <li key={i}>
                    {r.name} · {formatINR(r.paise)}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>No Blue Dart rate card matches this route.</p>
          )}
        </div>
      )}
    </details>
  );
}
