import { shippingLabel, shipmentEventText } from "@/lib/shipment-display";
import { CopyValue } from "@/components/copy-value";
import { shipmentLabel } from "@/lib/shipment-display";
import {ShipmentUpdates} from "@/components/shipment-updates";
import {shipmentUpdates} from "@/lib/updates";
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
import {
  effectiveShipmentInvoices,
  listDocumentHistory,
  listEwaybillAmendments,
} from "@/lib/warehouse-docs";
import { formatINR, trackingSubstatusLabel } from "@/lib/shipping-format";
import { PageHeading, Badge } from "@/components/ui";
import { ShippingDetailsSummary } from "@/components/shipping-details";
import {
  ShipmentCancel,
  TrackingReplay,
  ReviewForm,
  ProofUpload,
} from "@/components/shipping-controls";
import {
  CloneShipmentButton,
  DeclarationPanel,
  EwaybillAmendmentPanel,
} from "@/components/shipment-phase3-controls";
import { TrackingProgress } from "@/components/tracking-progress";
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
  const { shipment: s, events, proofs, history, notes, activeManifest, activePickup } = data,
    editable = user.role !== "viewer",
    isStaff = !user.customer_id && editable,
    effectiveInvoices = effectiveShipmentInvoices(db, user, s.id),
    amendments = listEwaybillAmendments(db, user, s.id),
    documents = listDocumentHistory(db, user, { shipment_id: s.id, limit: 25 }),
    declarations = listDocumentHistory(db, user, { shipment_id: s.id, doc_type: "declaration", limit: 25 }),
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
        description={`${shippingLabel(s.carrier)} · ${shippingLabel(s.service || "Historical sample")} · ${s.reference}`}
      >
        <Link
          className="button button-secondary"
          href={s.direction === "reverse" ? "/returns" : "/shipments"}
        >
          {s.direction === "reverse" ? "Back to returns" : "Back to shipments"}
        </Link>
        {s.mode === "simulator" && (
          <>
            <Link
              className="button"
              href={`/shipments/${s.id}/documents?type=waybill`}
            >
              Print waybill
            </Link>
            <Link
              className="button button-secondary"
              href={`/shipments/${s.id}/documents?type=invoice`}
            >
              Invoice summary
            </Link>
            <Link
              className="button button-secondary"
              href={`/shipments/${s.id}/documents?type=declaration`}
            >
              Declaration
            </Link>
            {editable && <CloneShipmentButton shipmentId={s.id} />}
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
      {s.mode !== "simulator" && <p className="notice">Historical sample. Tracking, documents and booking are unavailable.</p>}
      <div className="order-detail-grid">
        {s.direction === "forward" && (
          <ShippingDetailsSummary value={s.snapshot.order?.shipping} />
        )}
        {s.snapshot.pricing_source && (
          <p className="notice">Pricing basis: {s.snapshot.pricing_source}</p>
        )}
        <div>
          <section className="card op-panel">
            <Badge status={s.status} label={shipmentLabel({
                status: s.status, substatus: s.substatus, mode: s.mode,
                pickup_status: activePickup?.status,
              })} />
            <h2>{s.direction === "reverse" ? "Return" : "Dispatch"} summary</h2>
            <dl className="op-details">
              {s.awb && (
                <div>
                  <dt>Tracking number</dt>
                  <dd>{s.awb}<CopyValue value={s.awb} label="AWB" /></dd>
                </div>
              )}
              <div>
                <dt>Customer</dt>
                <dd>{s.customer}</dd>
              </div>
              <div>
                <dt>Order</dt>
                <dd>
                  <Link href={"/orders/" + s.order_id}>{s.reference}</Link>
                  <CopyValue value={s.reference} label="order reference" />
                </dd>
              </div>
              {s.snapshot.parcel_reference && (
                <div>
                  <dt>Parcel reference</dt>
                  <dd>{s.snapshot.parcel_reference}</dd>
                </div>
              )}
              <div>
                <dt>Confirmed charge</dt>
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
              <div>
                <dt>Handover manifest</dt>
                <dd>
                  {activeManifest ? (
                    <Link
                      className="text-link"
                      href={`/warehouse/manifests/${activeManifest.id}`}
                    >
                      {activeManifest.manifest_no} ({activeManifest.status})
                    </Link>
                  ) : (
                    <span className="muted">Unmanifested</span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Pickup request</dt>
                <dd>
                  {activePickup ? (
                    <Link className="text-link" href="/warehouse?tab=pickups">
                      {activePickup.pickup_ref} (
                      {activePickup.status.replace(/^simulated_/, "").replaceAll("_", " ")})
                    </Link>
                  ) : (
                    <span className="muted">Not scheduled</span>
                  )}
                </dd>
              </div>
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
                    View existing return (
                    {existingReturn.awb || existingReturn.status})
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
            <dl className="op-details">
              <div>
                <dt>Expected delivery · IST</dt>
                <dd>
                  {s.expected_delivery_at
                    ? new Date(s.expected_delivery_at).toLocaleDateString(
                        "en-IN",
                        { timeZone: "Asia/Kolkata" },
                      )
                    : "Unknown"}
                </dd>
              </div>
              <div>
                <dt>Actual / chargeable</dt>
                <dd>
                  {data.weights
                    ? data.weights.actualKg +
                      " / " +
                      data.weights.chargeableKg +
                      " kg"
                    : "Unknown"}
                </dd>
              </div>
              <div>
                <dt>Last scan</dt>
                <dd>
                  {s.last_scan_at
                    ? Math.max(
                        0,
                        Math.floor((Date.now() - s.last_scan_at) / 3600000),
                      ) +
                      "h ago · " +
                      new Date(s.last_scan_at).toLocaleString("en-IN", {
                        timeZone: "Asia/Kolkata",
                      }) +
                      " IST"
                    : "Unknown"}
                </dd>
              </div>
              <div>
                <dt>Delivery attempts</dt>
                <dd>{s.mode === "fixture" ? "Unknown" : data.attempts}</dd>
              </div>
            </dl>
            <TrackingProgress
              status={s.status}
              substatus={s.substatus}
              mode={s.mode}
              pickup_status={activePickup?.status}
              direction={s.direction}
              events={events}
            />
            <p className="field-help">
              Occurrence and receipt times are shown separately. Ignored events
              are retained for diagnosis.
            </p>
            <ol className="event-list">
              {events.map((e) => (
                <li key={String(e.id)}>
                  <Badge status={String(e.status)} />{" "}
                  <span className="pill-subtle">
                    {trackingSubstatusLabel(
                      String(e.substatus || ""),
                      String(e.status),
                    )}
                  </span>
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
                  <p>
                    {shipmentEventText(String(e.note))}
                    {e.reason ? ` · Reason: ${String(e.reason)}` : ""}
                  </p>
                  <small>
                    {String(e.event_key)} · {String(e.disposition)} · source:{" "}
                    {e.source_type === "simulator" ? "Workspace" : String(e.source_type || "manual")}
                    {e.source_status ? ` (${String(e.source_status)})` : ""}
                  </small>
                </li>
              ))}
            </ol>
            {!events.length && <p>No operational tracking events.</p>}
          </section>
          {s.mode === "simulator" && (
            <>
              <EwaybillAmendmentPanel
                shipmentId={s.id}
                shipmentRevision={s.revision}
                canAmend={
                  editable &&
                  !["cancelled", "delivered", "rto"].includes(s.status)
                }
                invoices={effectiveInvoices}
                amendments={amendments}
              />
              <DeclarationPanel
                shipmentId={s.id}
                editable={editable}
                declarations={declarations}
              />
              <section className="card op-panel">
                <h2>
                  Document generation &amp; reprint history ({documents.length})
                </h2>
                {documents.length === 0 ? (
                  <p className="muted">
                    No label, invoice, or declaration events recorded yet.
                  </p>
                ) : (
                  <ul>
                    {documents.map((doc) => (
                      <li key={doc.id}>
                        <strong>{doc.doc_type.replaceAll("_", " ")}</strong> ·{" "}
                        {doc.ref_code} v{doc.version} (
                        {doc.action.replaceAll("_", " ")}) ·{" "}
                        {doc.created_by_name} ·{" "}
                        {new Date(doc.created_at).toLocaleString("en-IN", {
                          timeZone: "Asia/Kolkata",
                        })}{" "}
                        IST
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
          {editable && s.mode==="simulator" && <ShipmentUpdates key={[s.id,user.id,user.customer_id,s.revision].join(":")} id={s.id} initial={shipmentUpdates(db,user,s.id)}/>}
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
                  <strong>{String(e.action).replaceAll("_", " ")}</strong> ·{" "}
                  {String(e.actor)}
                  <time>
                    {new Date(Number(e.created_at)).toLocaleString("en-IN", {
                      timeZone: "Asia/Kolkata",
                    })}{" "}
                    IST
                  </time>
                  <p>{shipmentEventText(String(e.note))}</p>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}
