"use client";
import { storedPhone } from "@/lib/locations";
import { OperationNotice } from "./operation-notice";
import { useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { operation, Field, AddressFields } from "./operations-forms";
import {
  formatINR,
  simulationNotice,
  trackingSubstatuses,
  TRACKING_MILESTONES,
  trackingEventTime,
} from "@/lib/shipping-format";
import type { Shipment, BookingResult, quoteShipment, pendingBookingForOrder } from "@/lib/shipping";
type QuoteResult = ReturnType<typeof quoteShipment>;

type PendingBookingInfo = NonNullable<ReturnType<typeof pendingBookingForOrder>>;

function formatIstTime(ms: number) {
  try {
    return (
      new Date(ms).toLocaleTimeString("en-IN", {
        timeZone: "Asia/Kolkata",
        hour: "2-digit",
        minute: "2-digit",
      }) + " IST"
    );
  } catch {
    return "";
  }
}

export function PendingBookingNotice({
  orderId,
  pending,
}: {
  orderId: string;
  pending: PendingBookingInfo;
}) {
  const router = useRouter();
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<BookingResult | null>(null);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState("");

  async function refreshStatus() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    setFailed(false);
    try {
      const response = await operation<BookingResult>("shipping_reconcile", {
        order_id: orderId,
      });
      setResult(response);
      setMessage(response.message);
      if (response.state === "booked" || response.state === "retryable") {
        router.refresh();
      }
    } catch (error) {
      setFailed(true);
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  return (
    <section
      className="pending-reconcile-box"
      role="region"
      aria-label="Pending booking reconciliation"
    >
      <div>
        <span className="delivery-pill">PENDING RECONCILIATION</span>
        <h3>Booking status unconfirmed · {pending.carrier} ({pending.service})</h3>
        <p className="muted">
          Booking ref <code>{pending.booking_ref}</code> · Estimated simulated
          charge {formatINR(pending.price_paise)}. New bookings, waybills, and
          order edits are paused until status is confirmed. Refreshing never
          submits a second booking.
        </p>
      </div>
      <div className="op-actions">
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={refreshStatus}
        >
          {busy ? "Checking status…" : "Refresh booking status"}
        </button>
        {result?.id && (
          <>
            <Link className="button button-secondary" href={`/shipments/${result.id}`}>
              Open shipment
            </Link>
            <Link
              className="button button-secondary"
              href={`/shipments/${result.id}/documents?type=waybill`}
            >
              Print simulated waybill
            </Link>
          </>
        )}
      </div>
      {result?.state === "booked" && typeof result.price_paise === "number" && (
        <p className="reconcile-confirmed">
          Confirmed simulated charge:{" "}
          <strong>{formatINR(result.price_paise)}</strong>
        </p>
      )}
      <OperationNotice message={message} tone={failed ? "error" : result?.state === "booked" ? "success" : "info"} />
    </section>
  );
}

export function BookingPanel({
  orderId,
  parentId,
  customerName = "",
  initialPending = null,
  returnPickup,
  returnCountry,
  returnWarehouses = [],
  originalWarehouseId = "",
}: {
  orderId: string;
  parentId?: string;
  customerName?: string;
  initialPending?: PendingBookingInfo | null;
  returnPickup?: Shipment["snapshot"]["recipient"];
  returnCountry?: string;
  returnWarehouses?: { id: string; name: string }[];
  originalWarehouseId?: string;
}) {
  const router = useRouter(),
    [result, setResult] = useState<QuoteResult | null>(null),
    [selected, setSelected] = useState(""),
    [scenario, setScenario] = useState("success"),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState(""),
    [errorBanner, setErrorBanner] = useState(""),
    [pendingReload, setPendingReload] = useState<PendingBookingInfo | null>(
      initialPending,
    ),
    [transportUncertain, setTransportUncertain] = useState(false),
    [attempt, setAttempt] = useState<{
      quote_id: string;
      request_key: string;
      scenario: string;
    } | null>(null),
    [booking, setBooking] = useState<BookingResult | null>(null);
  const [draftPickup, setDraftPickup] = useState(() => returnPickup && ({
    ...returnPickup, phone: storedPhone(returnPickup.phone, returnCountry),
  }));
  const [returnWarehouse, setReturnWarehouse] = useState(
    returnWarehouses.some((w) => w.id === originalWarehouseId)
      ? originalWarehouseId
      : "",
  );
  const lock = useRef(false);

  const chosenQuote = result?.quotes.find((q) => q.id === selected) || null;
  const isUnknownLocked =
    Boolean(pendingReload) ||
    booking?.state === "unknown" ||
    transportUncertain;
  const isBooked = booking?.state === "booked" && Boolean(booking.id);

  async function fetchQuotes() {
    if (lock.current || isUnknownLocked) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    setErrorBanner("");
    setBooking(null);
    setAttempt(null);
    setResult(null);
    setSelected("");
    try {
      const response = await operation<QuoteResult>("shipping_quote", {
        order_id: orderId,
        parent_id: parentId,
        return_pickup: parentId ? draftPickup : undefined,
        return_warehouse_id: parentId ? returnWarehouse : undefined,
      });
      setResult(response);
      setSelected(
        response.quotes.find(
          (q) => q.available && q.carrier === response.snapshot.order.carrier,
        )?.id ||
          response.quotes.find((q) => q.available)?.id ||
          "",
      );
    } catch (error) {
      setErrorBanner((error as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  async function book() {
    if (lock.current || isUnknownLocked || !selected) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    setErrorBanner("");
    setBooking(null);
    const request = attempt || {
      quote_id: selected,
      request_key: crypto.randomUUID(),
      scenario,
    };
    setAttempt(request);
    try {
      const response = await operation<BookingResult>("shipping_book", request);
      setBooking(response);
      setTransportUncertain(false);
      setMessage(response.message);
      if (response.state === "booked" && response.id && !parentId) {
        router.refresh();
      }
    } catch (error) {
      setTransportUncertain(true);
      setErrorBanner(
        (error as Error).message +
          " Booking outcome may be pending. Use 'Refresh booking status' before retrying or fetching new rates.",
      );
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  async function reconcile() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    setErrorBanner("");
    try {
      const payload = attempt
        ? { request_key: attempt.request_key }
        : { order_id: orderId };
      const response = await operation<BookingResult>(
        "shipping_reconcile",
        payload,
      );
      setBooking(response);
      setMessage(response.message);
      if (response.state !== "unknown") {
        setPendingReload(null);
        setTransportUncertain(false);
        if (!parentId || response.state !== "booked") router.refresh();
      }
    } catch (error) {
      setErrorBanner((error as Error).message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }

  return (
    <section className="card op-panel">
      <div className="shipping-mode-bar">
        <span className="import-badge is-ready">Mode: Local Simulator</span>
        <span className="muted">
          Live carrier booking is unavailable. No pickup or payment will be
          made.
        </span>
      </div>
      <p className="notice">{simulationNotice}</p>
      <h2>{parentId ? "Book a full return" : "Choose a delivery service"}</h2>
      <p>
        All packages travel together. Prices shown before confirmation are
        fictional test <strong>estimates</strong>; the final confirmed simulated
        charge is returned upon booking acceptance.
      </p>

      {isUnknownLocked && (
        <section
          className="pending-reconcile-box"
          role="region"
          aria-label="Pending booking reconciliation"
        >
          <span className="delivery-pill">PENDING RECONCILIATION</span>
          <h3>Booking status unconfirmed — refresh required</h3>
          <p className="muted">
            {booking?.booking_ref || pendingReload?.booking_ref ? (
              <>
                Booking reference:{" "}
                <code>
                  {booking?.booking_ref || pendingReload?.booking_ref}
                </code>
                .{" "}
              </>
            ) : null}
            New booking submissions are disabled until the server confirms this
            attempt. Refreshing checks status only and never submits a duplicate
            booking.
          </p>
          <div className="op-actions">
            <button
              type="button"
              className="button"
              disabled={busy}
              onClick={reconcile}
            >
              {busy ? "Checking status…" : "Refresh booking status"}
            </button>
          </div>
        </section>
      )}

      {isBooked && booking?.id && (
        <section
          className="booking-confirmed-box"
          role="status"
          aria-label="Booking confirmed"
        >
          <span className="import-badge is-imported">
            Simulated Booking Confirmed
          </span>
          <dl className="manual-review-grid">
            <div>
              <dt>Booking reference</dt>
              <dd>
                <code>{booking.booking_ref || "—"}</code>
              </dd>
            </div>
            <div>
              <dt>Estimated vs Confirmed charge</dt>
              <dd>
                {chosenQuote
                  ? `Estimated ${formatINR(chosenQuote.price_paise)} → `
                  : ""}
                <strong>
                  Confirmed{" "}
                  {typeof booking.price_paise === "number"
                    ? formatINR(booking.price_paise)
                    : "—"}
                </strong>
              </dd>
            </div>
          </dl>
          <div className="op-actions">
            <Link className="button" href={`/shipments/${booking.id}`}>
              Open shipment & tracking
            </Link>
            <Link
              className="button button-secondary"
              href={`/shipments/${booking.id}/documents?type=waybill`}
            >
              Print simulated waybill
            </Link>
          </div>
        </section>
      )}

      {parentId && draftPickup && (
        <fieldset data-entry
          className="op-panel"
          disabled={busy || !!attempt || isUnknownLocked || isBooked}
        >
          <legend>
            Full return · pickup address ({returnCountry || "IN"})
          </legend>
          <p className="field-help">
            Edit pickup details before fetching rates. Changes clear the
            estimate and leave the original delivery untouched. This draft lasts
            until you leave the page.
          </p>
          <AddressFields
            value={draftPickup}
            international={!!returnCountry && returnCountry !== "IN"}
            onChange={(value) => {
              setDraftPickup(value);
              setResult(null);
              setSelected("");
            }}
          />
        </fieldset>
      )}
      {parentId && (
        <label className="op-field">
          Return warehouse
          <select
            value={returnWarehouse}
            disabled={busy || !!attempt || isUnknownLocked || isBooked}
            onChange={(e) => {
              setReturnWarehouse(e.target.value);
              setResult(null);
              setSelected("");
            }}
          >
            <option value="">Choose an active return warehouse</option>
            {returnWarehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="op-actions">
        <button
          type="button"
          className="button button-secondary"
          disabled={
            busy ||
            !!attempt ||
            isUnknownLocked ||
            isBooked ||
            (!!parentId && !returnWarehouse)
          }
          onClick={fetchQuotes}
        >
          {busy && !result ? "Fetching estimates…" : "Fetch simulated services"}
        </button>
      </div>

      {result && (
        <>
          <div className="shipping-addresses">
            <div>
              <h3>Pickup snapshot</h3>
              <address>
                {result.snapshot.pickup.name}
                <br />
                {result.snapshot.pickup.address}
                <br />
                {result.snapshot.pickup.city} {result.snapshot.pickup.pincode}
              </address>
            </div>
            <div>
              <h3>Deliver to snapshot</h3>
              <address>
                {result.snapshot.recipient.name}
                <br />
                {result.snapshot.recipient.address}
                <br />
                {result.snapshot.recipient.city}{" "}
                {result.snapshot.recipient.pincode}
              </address>
            </div>
          </div>
          <fieldset
            disabled={busy || !!attempt || isUnknownLocked || isBooked}
            className="service-options"
          >
            <legend>
              Service comparison · estimates expire after 15 minutes
              {result.quotes[0]?.expires_at
                ? ` (${formatIstTime(result.quotes[0].expires_at)})`
                : ""}
            </legend>
            {result.quotes.map((q) => (
              <label
                key={q.carrier + q.service}
                className={
                  "service-option " + (selected === q.id ? "selected" : "")
                }
              >
                <input
                  type="radio"
                  name="service"
                  value={q.id || ""}
                  disabled={!q.available}
                  checked={selected === q.id}
                  onChange={() => setSelected(q.id || "")}
                />
                <span>
                  <strong>
                    {q.carrier} · {q.service}
                  </strong>
                  <small>
                    {q.available
                      ? `${q.chargeable_kg} kg chargeable · ${q.eta_days} simulated days · Estimate`
                      : q.reason}
                  </small>
                </span>
                <strong>
                  {q.available
                    ? `${formatINR(q.price_paise)} est.`
                    : "Unavailable"}
                </strong>
              </label>
            ))}
          </fieldset>

          {chosenQuote && !isBooked && (
            <div className="charge-review-box" aria-label="Final charge review">
              <h3>Final charge & dispatch review</h3>
              <dl className="manual-review-grid">
                <div>
                  <dt>Customer & Order</dt>
                  <dd>
                    {customerName || result.snapshot.order.customer_id} ·{" "}
                    {result.snapshot.reference}
                  </dd>
                </div>
                <div>
                  <dt>Selected Service</dt>
                  <dd>
                    {chosenQuote.carrier} · {chosenQuote.service} (
                    {chosenQuote.eta_days} est. days)
                  </dd>
                </div>
                <div>
                  <dt>Estimated Simulated Charge</dt>
                  <dd>
                    <strong>{formatINR(chosenQuote.price_paise)}</strong>{" "}
                    <small className="muted">
                      (estimate until booking confirmation)
                    </small>
                  </dd>
                </div>
                <div>
                  <dt>Quote Expires</dt>
                  <dd>{formatIstTime(chosenQuote.expires_at)}</dd>
                </div>
              </dl>
            </div>
          )}

          <label className="op-field">
            Test booking behavior (simulator only)
            <select
              disabled={busy || !!attempt || isUnknownLocked || isBooked}
              value={scenario}
              onChange={(e) => setScenario(e.target.value)}
            >
              <option value="success">Successful booking</option>
              <option value="fail_once">
                Fail once, then succeed on retry
              </option>
              <option value="timeout_after_booking">
                Lose response after booking; recover on status refresh
              </option>
            </select>
          </label>
          <p className="field-help">
            Blue Dart is the planned first real integration. No carrier
            credentials or external APIs are used here.
          </p>
          <div className="op-actions">
            {!!selected && !isUnknownLocked && !isBooked && (
              <button
                type="button"
                className="button"
                disabled={busy}
                onClick={book}
              >
                {busy
                  ? "Processing…"
                  : attempt && booking?.state === "retryable"
                    ? "Retry same booking safely"
                    : "Confirm simulated booking"}
              </button>
            )}
            {attempt && !isBooked && !isUnknownLocked && (
              <button
                type="button"
                className="button button-secondary"
                disabled={busy}
                onClick={reconcile}
              >
                Refresh booking status
              </button>
            )}
            {attempt && booking?.state === "retryable" && (
              <button
                type="button"
                className="button button-secondary"
                disabled={busy}
                onClick={() => {
                  setAttempt(null);
                  setBooking(null);
                  setResult(null);
                  setMessage("No shipment was created. Fetch services again.");
                }}
              >
                Abandon & fetch fresh quote
              </button>
            )}
          </div>
        </>
      )}
      <OperationNotice message={errorBanner} tone="error" />
      <OperationNotice message={message} tone={booking?.state === "booked" ? "success" : "info"} />
    </section>
  );
}
export function ShipmentCancel({ shipment }: { shipment: Shipment }) {
  const [failed, setFailed] = useState(false);
  const router = useRouter(),
    [note, setNote] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  return (
    <form
      className="card op-panel"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setFailed(false);
        setMessage("");
        try {
          const response = await operation<{ message: string }>(
            "shipping_cancel",
            { id: shipment.id, revision: shipment.revision, note },
          );
          setMessage(response.message);
          router.refresh();
        } catch (error) {
          setFailed(true);
          setMessage((error as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>Cancel before pickup</h2>
      <Field
        label="Cancellation reason"
        value={note}
        onChange={setNote}
        maxLength={250}
      />
      <label className="check-label">
        <input type="checkbox" required />
        Confirm cancellation of this simulated shipment
      </label>
      <button className="button button-secondary" disabled={busy}>
        Cancel shipment
      </button>
      <OperationNotice message={message} tone={failed ? "error" : "success"} />
    </form>
  );
}
export function TrackingReplay({ shipment }: { shipment: Shipment }) {
  const automaticTimes = useRef(new Map<string, string>());
  const [failed, setFailed] = useState(false);
  const router = useRouter(),
    [status, setStatus] = useState("in_transit"),
    [key, setKey] = useState(""),
    [location, setLocation] = useState(""),
    [note, setNote] = useState(""),
    [time, setTime] = useState(""),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  return (
    <form
      className="card op-panel"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setFailed(false);
        setMessage("");
        try {
          const eventTime = trackingEventTime(
            automaticTimes.current,
            `${shipment.id}:${key.trim()}`,
            time,
          );
          const response = await operation<{ message: string }>(
            "tracking_replay",
            {
              id: shipment.id,
              event_key: key,
              status,
              location,
              note,
              occurred_at: eventTime,
            },
          );
          setMessage(response.message);
          router.refresh();
        } catch (error) {
          setFailed(true);
          setMessage((error as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>Replay a simulator event</h2>
      <p>
        Staff-only local test tool. Event IDs prevent duplicates; late events
        remain in the timeline without moving the shipment backwards. After an exception, recovery must reach the previous milestone or a later one.
      </p>
      <Field
        label="Unique event ID"
        value={key}
        onChange={setKey}
        maxLength={80}
      />
      <label className="op-field">
        Tracking milestone / status
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          {trackingSubstatuses
            .filter((s) => s !== "cancelled")
            .map((sub) => (
              <option key={sub} value={sub}>
                {TRACKING_MILESTONES[sub].label} ({TRACKING_MILESTONES[sub].primary})
              </option>
            ))}
        </select>
      </label>
      <Field
        label="Event time (ISO 8601; blank = now)"
        value={time}
        onChange={setTime}
        required={false}
      />
      <Field
        label="Location"
        value={location}
        onChange={setLocation}
        required={false}
      />
      <Field
        label="Tracking note"
        value={note}
        onChange={setNote}
        required={false}
      />
      <button className="button" disabled={busy}>
        Replay event
      </button>
      <OperationNotice message={message} tone={failed ? "error" : "success"} />
    </form>
  );
}
export function ReviewForm({
  id,
  revision,
  kind,
}: {
  id: string;
  revision: number;
  kind: "return" | "pod";
}) {
  const [failed, setFailed] = useState(false);
  const router = useRouter(),
    [decision, setDecision] = useState(
      kind === "pod" ? "verified" : "accepted",
    ),
    [note, setNote] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <form
      className="review-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setFailed(false);
        setMessage("");
        try {
          await operation(kind === "pod" ? "pod_review" : "return_qa", {
            id,
            revision,
            decision,
            note,
          });
          setMessage("Review saved.");
          router.refresh();
        } catch (error) {
          setFailed(true);
          setMessage((error as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="op-field">
        {kind === "pod" ? "POD decision" : "Return quality decision"}
        <select value={decision} onChange={(e) => setDecision(e.target.value)}>
          <option value={kind === "pod" ? "verified" : "accepted"}>
            {kind === "pod" ? "Verified" : "Accepted"}
          </option>
          <option value="rejected">Rejected</option>
        </select>
      </label>
      <Field
        label="Review note"
        value={note}
        onChange={setNote}
        maxLength={500}
      />
      <button className="button" disabled={busy}>
        Save review
      </button>
      <OperationNotice message={message} tone={failed ? "error" : "success"} />
    </form>
  );
}
export function ProofUpload({ shipmentId }: { shipmentId: string }) {
  const [failed, setFailed] = useState(false);
  const router = useRouter(),
    [file, setFile] = useState<File | null>(null),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState("");
  return (
    <form
      onSubmit={async (e) => {
        e.preventDefault();
        if (!file) return;
        setBusy(true);
        setFailed(false);
        setMessage("");
        try {
          if (file.size > 1_000_000)
            throw new Error("Choose an image of at most 1 MB.");
          const content = await new Promise<string>((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(",")[1]);
            reader.onerror = () => reject(new Error("Unable to read file."));
            reader.readAsDataURL(file);
          });
          const result = await operation<{ message: string }>("pod_upload", {
            id: shipmentId,
            filename: file.name,
            content,
          });
          setMessage(result.message);
          router.refresh();
        } catch (error) {
          setFailed(true);
          setMessage((error as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3>Upload delivery proof</h3>
      <label className="op-field">
        PNG or JPEG · max 1 MB
        <input
          type="file"
          required
          accept="image/png,image/jpeg"
          disabled={busy}
          onChange={(e) => setFile(e.target.files?.[0] || null)}
        />
      </label>
      <p className="field-help">
        Images are decoded, sanitized and stored privately. Uploading a proof
        does not verify it.
      </p>
      <button className="button button-secondary" disabled={busy || !file}>
        Upload proof
      </button>
      <OperationNotice message={message} tone={failed ? "error" : "success"} />
    </form>
  );
}
export function GenerateWaybillButton({
  orderId,
  compact = false,
  onReady,
}: {
  orderId: string;
  compact?: boolean;
  onReady?: (id: string, awb: string) => void;
}) {
  const router = useRouter(),
    lock = useRef(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [statusNote, setStatusNote] = useState(""),
    [recovery, setRecovery] = useState<"none" | "reconcile" | "fresh_quote">(
      "none",
    );

  async function submitWaybill() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setStatusNote("");
    try {
      const result = await operation<{ id: string; awb: string }>(
        "waybill_generate",
        { order_id: orderId },
      );
      setRecovery("none");
      if (onReady) onReady(result.id, result.awb);
      else router.push(`/shipments/${result.id}/documents?type=waybill`);
      router.refresh();
    } catch (e) {
      const msg = (e as Error).message;
      setError(msg);
      if (/pending|refresh booking status/i.test(msg)) {
        setRecovery("reconcile");
      } else if (/expired|fresh estimate/i.test(msg)) {
        setRecovery("fresh_quote");
      } else {
        setRecovery("none");
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function refreshPendingStatus() {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const rec = await operation<BookingResult>("shipping_reconcile", {
        order_id: orderId,
      });
      setStatusNote(rec.message);
      if (rec.state === "booked" && rec.id) {
        setRecovery("none");
        if (onReady && rec.awb) onReady(rec.id, rec.awb);
        else router.push(`/shipments/${rec.id}/documents?type=waybill`);
        router.refresh();
      } else if (rec.state === "retryable") {
        setRecovery("none");
        router.refresh();
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return (
    <span className="waybill-action-wrap">
      <button
        type="button"
        className={compact ? "text-link waybill-inline-btn" : "button"}
        disabled={busy}
        onClick={() => void submitWaybill()}
      >
        {busy
          ? "Generating…"
          : compact
            ? "Generate waybill"
            : "Generate waybill (1-click)"}
      </button>
      {recovery === "reconcile" && (
        <button
          type="button"
          className="text-link waybill-inline-btn"
          disabled={busy}
          onClick={() => void refreshPendingStatus()}
        >
          Refresh booking status
        </button>
      )}
      {recovery === "fresh_quote" && (
        <Link className="text-link waybill-inline-btn" href={`/shipments/new?order=${orderId}`}>
          Review fresh rates and confirm booking
        </Link>
      )}
      {statusNote && (
        <small role="status" className="export-status">
          {statusNote}
        </small>
      )}
      {error && (
        <small role="alert" className="waybill-inline-error">
          {error}
        </small>
      )}
    </span>
  );
}
export function PrintDocument() {
  return (
    <button
      type="button"
      className="button no-print"
      onClick={() => window.print()}
    >
      Print / save as PDF
    </button>
  );
}
