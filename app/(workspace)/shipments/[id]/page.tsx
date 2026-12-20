import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { InputError } from "@/lib/orders";
import {
  activeReturnForShipment,
  pendingBookingForOrder,
  shipmentDetail,
} from "@/lib/shipping";
import { formatINR, simulationNotice } from "@/lib/shipping-format";
import { PageHeading, Badge } from "@/components/ui";
import { ShippingDetailsSummary } from "@/components/shipping-details";
import {
  ShipmentCancel,
  TrackingReplay,
  ReviewForm,
  ProofUpload,
} from "@/components/shipping-controls";
export default async function ShipmentDetail({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireUser();
  const db = getDb();
  let data;
  try {
    data = shipmentDetail(db, user, (await params).id);
  } catch (error) {
    if (error instanceof InputError && error.status === 404) notFound();
    throw error;
  }
  const { shipment: s, events, proofs, history, notes } = data,
    editable = user.role !== "viewer",
    isStaff = !user.customer_id && editable,
    existingReturn =
      s.direction === "forward" ? activeReturnForShipment(db, user, s.id) : null,
    pendingReturn =
      s.direction === "forward" && s.status === "delivered" && !existingReturn
        ? pendingBookingForOrder(db, user, s.order_id)
        : null,
    openCases = db
      .prepare(
        "SELECT id, kind, status, reason, follow_up_date FROM exception_cases WHERE shipment_id=? ORDER BY status='resolved',created_at DESC,id DESC LIMIT 5",
      )
      .all(s.id) as {
      id: string;
      kind: string;
      status: string;
      reason: string;
      follow_up_date: string;
    }[];
  return (
    <>
      <PageHeading
        eyebrow={
          s.direction === "reverse" ? "RETURN SHIPMENT" : "SHIPMENT DETAILS"
        }
        title={s.awb || s.reference}
        description={`${s.carrier} · ${s.service || "Historical fixture"} · ${s.reference}`}
      >
        <Link
          className="button button-secondary"
          href={s.direction === "reverse" ? "/returns" : "/shipments"}
        >
          Back to worklist
        </Link>
        {s.mode === "simulator" && (
          <>
            <Link
              className="button"
              href={`/shipments/${s.id}/documents?type=waybill`}
            >
              Print simulated waybill
            </Link>
            <Link
              className="button button-secondary"
              href={`/shipments/${s.id}/documents?type=invoice`}
            >
              Invoice summary
            </Link>
            <button
              type="button"
              className="button button-secondary"
              disabled
              title="ZPL thermal label output is not yet generated; use Print / save as PDF."
            >
              ZPL thermal (Unavailable)
            </button>
          </>
        )}
      </PageHeading>
      <p className="notice">
        {s.mode === "simulator"
          ? simulationNotice
          : "Historical synthetic fixture. No operational tracking, documents or booking are available."}
      </p>
      <div className="order-detail-grid">
        {s.direction === "forward" && (
          <ShippingDetailsSummary value={s.snapshot.order?.shipping} />
        )}
        {s.snapshot.pricing_source && (
          <p className="notice">Pricing basis: {s.snapshot.pricing_source}</p>
        )}
        <div>
          <section className="card op-panel">
            <Badge status={s.status} />
            <h2>{s.direction === "reverse" ? "Return" : "Dispatch"} summary</h2>
            <dl className="op-details">
              <div>
                <dt>Customer</dt>
                <dd>{s.customer}</dd>
              </div>
              <div>
                <dt>Order</dt>
                <dd>
                  <Link href={"/orders/" + s.order_id}>{s.reference}</Link>
                </dd>
              </div>
              {s.snapshot.parcel_reference && (
                <div>
                  <dt>Parcel reference</dt>
                  <dd>{s.snapshot.parcel_reference}</dd>
                </div>
              )}
              <div>
                <dt>Confirmed simulated charge</dt>
                <dd>{formatINR(s.price_paise)}</dd>
              </div>
              {s.parent_id && (
                <div>
                  <dt>Original shipment</dt>
                  <dd>
                    <Link href={"/shipments/" + s.parent_id}>
                      View forward shipment
                    </Link>
                  </dd>
                </div>
              )}
            </dl>
            {s.mode === "simulator" && (
              <>
                <div className="shipping-addresses">
                  {[
                    ["Pickup", s.snapshot.pickup],
                    ["Delivery", s.snapshot.recipient],
                  ].map(([label, a]) => {
                    const address = a as typeof s.snapshot.pickup;
                    return (
                      <div key={String(label)}>
                        <h3>{String(label)} snapshot</h3>
                        <address>
                          {address.name}
                          <br />
                          {address.address}
                          <br />
                          {address.city}, {address.state} {address.pincode}
                          <br />
                          {address.phone}
                        </address>
                      </div>
                    );
                  })}
                </div>
                <h3>Packages</h3>
                <ul>
                  {s.snapshot.order.packages.map((p, i) => (
                    <li key={i}>
                      {p.weight} kg · {p.length} × {p.width} × {p.height} cm
                    </li>
                  ))}
                </ul>
              </>
            )}
            {s.mode === "simulator" &&
              s.direction === "forward" &&
              existingReturn && (
                <div className="op-actions">
                  <Link
                    className="button button-secondary"
                    href={"/shipments/" + existingReturn.id}
                  >
                    View existing return ({existingReturn.awb || existingReturn.status})
                  </Link>
                </div>
              )}
            {editable &&
              s.mode === "simulator" &&
              s.direction === "forward" &&
              s.status === "delivered" &&
              !existingReturn &&
              pendingReturn && (
                <div className="op-actions">
                  <Link
                    className="button button-secondary"
                    href={"/returns/new?shipment=" + s.id}
                  >
                    Reconcile pending return ({pendingReturn.booking_ref})
                  </Link>
                </div>
              )}
            {editable &&
              s.mode === "simulator" &&
              s.direction === "forward" &&
              s.status === "delivered" &&
              !existingReturn &&
              !pendingReturn && (
                <Link className="button" href={"/returns/new?shipment=" + s.id}>
                  Create full return
                </Link>
              )}
          </section>
          <section className="card op-panel">
            <h2>Tracking timeline</h2>
            <p className="field-help">
              Occurrence and receipt times are shown separately. Ignored events
              are retained for diagnosis.
            </p>
            <ol className="event-list">
              {events.map((e) => (
                <li key={String(e.id)}>
                  <Badge status={String(e.status)} />
                  <strong> {String(e.location)}</strong>
                  <time>
                    Occurred{" "}
                    {new Date(Number(e.occurred_at)).toLocaleString("en-IN", {
                      timeZone: "Asia/Kolkata",
                    })}{" "}
                    IST
                  </time>
                  <time>
                    Received{" "}
                    {new Date(Number(e.received_at)).toLocaleString("en-IN", {
                      timeZone: "Asia/Kolkata",
                    })}{" "}
                    IST
                  </time>
                  <p>{String(e.note)}</p>
                  <small>
                    {String(e.event_key)} · {String(e.disposition)}
                  </small>
                </li>
              ))}
            </ol>
            {!events.length && <p>No operational tracking events.</p>}
          </section>
          <section className="card op-panel">
            <h2>Delivery proof</h2>
            {proofs.map((p) => (
              <article key={String(p.id)} className="proof-card">
                <Badge status={String(p.status)} />
                <p>
                  {String(p.filename)} ·{" "}
                  {new Date(Number(p.created_at)).toLocaleString("en-IN", {
                    timeZone: "Asia/Kolkata",
                  })}{" "}
                  IST
                </p>
                <a
                  href={"/api/proofs/" + p.id}
                  target="_blank"
                  rel="noreferrer"
                >
                  Open private proof image
                </a>
                <p>{String(p.review_note)}</p>
                {isStaff && p.status === "pending" && (
                  <ReviewForm
                    id={String(p.id)}
                    revision={Number(p.revision)}
                    kind="pod"
                  />
                )}
              </article>
            ))}
            {!proofs.length && <p>No delivery proof uploaded.</p>}
            {editable && s.mode === "simulator" && s.status === "delivered" && (
              <ProofUpload shipmentId={s.id} />
            )}
          </section>
          <section className="card op-panel">
            <h2>Internal shipment notes ({notes.length})</h2>
            {notes.length === 0 ? (
              <p className="muted">
                No internal notes yet. Add notes from the shipment inspector
                drawer on the Shipments worklist.
              </p>
            ) : (
              <ul className="drawer-notes-list">
                {notes.map((n) => (
                  <li key={n.id} className="drawer-note-card">
                    <p>{n.note}</p>
                    <small className="muted">
                      {n.author_name} ({n.author_role}) ·{" "}
                      {new Date(n.created_at).toLocaleString("en-IN", {
                        timeZone: "Asia/Kolkata",
                      })}{" "}
                      IST
                    </small>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <div>
          {s.mode === "simulator" &&
            !["delivered", "rto", "cancelled"].includes(s.status) && (
              <section className="card op-panel">
                <h2>Failed-delivery & pickup follow-up</h2>
                {openCases.length > 0 ? (
                  <ul className="event-list">
                    {openCases.map((c) => (
                      <li key={c.id}>
                        <Badge status={c.status} />{" "}
                        <strong>{c.kind.toUpperCase()}</strong> · {c.reason}
                        {c.follow_up_date && (
                          <small>Follow-up: {c.follow_up_date}</small>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="muted">
                    No open NDR or NPR cases for this shipment. Tracking
                    exceptions open cases automatically.
                  </p>
                )}
                <div className="op-actions">
                  <Link
                    className="button button-secondary"
                    href={
                      s.status === "info_received"
                        ? "/exceptions?queue=npr"
                        : "/exceptions?queue=ndr"
                    }
                  >
                    Open{" "}
                    {s.status === "info_received"
                      ? "NPR pickup follow-up"
                      : "NDR delivery follow-up"}{" "}
                    →
                  </Link>
                </div>
              </section>
            )}
          {editable &&
            s.mode === "simulator" &&
            s.status === "info_received" && <ShipmentCancel shipment={s} />}
          {s.direction === "reverse" && (
            <section className="card op-panel">
              <h2>Return quality check</h2>
              <Badge status={s.qa_status} />
              <p>
                {s.qa_note ||
                  "Review becomes available after the return is received (delivered)."}
              </p>
              {isStaff && s.qa_status === "pending" && (
                <ReviewForm id={s.id} revision={s.revision} kind="return" />
              )}
            </section>
          )}
          {isStaff && s.mode === "simulator" && <TrackingReplay shipment={s} />}
          <section className="card op-panel">
            <h2>Audit history</h2>
            <ul className="event-list">
              {history.map((e, i) => (
                <li key={i}>
                  <strong>{String(e.action).replaceAll("_", " ")}</strong>
                  <time>
                    {new Date(Number(e.created_at)).toLocaleString("en-IN", {
                      timeZone: "Asia/Kolkata",
                    })}{" "}
                    IST
                  </time>
                  <p>{String(e.note)}</p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}
