import { BlueDartPreview } from "@/components/bluedart-preview";
import { businessDate, packageWeights } from "@/lib/order-format";
import { shippingLabel, shipmentEventText } from "@/lib/shipment-display";
import { CopyValue } from "@/components/copy-value";
import { shipmentLabel } from "@/lib/shipment-display";
import { pendingBookingForOrder } from "@/lib/shipping";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/auth-core";
import { getDb } from "@/lib/db";
import {
  SHIPMENT_PICKUP_STATUS_SQL,
  getOrder,
  orderEvents,
  InputError,
  type OrderData,
} from "@/lib/orders";
import { PageHeading, Badge } from "@/components/ui";
import { OrderAction } from "@/components/order-list";
import { ShippingDetailsSummary } from "@/components/shipping-details";
import {
  GenerateWaybillButton,
  PendingBookingNotice,
} from "@/components/shipping-controls";
export default async function Detail({
  params, searchParams,
}: {
  searchParams: Promise<{ saved?: string }>;
  params: Promise<{ id: string }>;
}) {
  const user = await requireUser(),
    db = getDb(),
    { id } = await params;
  let order;
  try {
    order = getOrder(db, user, id);
  } catch (error) {
    if (error instanceof InputError && error.status === 404) notFound();
    throw error;
  }
  const d = order.details as OrderData,
    editable = can(user.role, "operate"),
    activeShipment = db
      .prepare(
        `SELECT id,awb,carrier,service,status,mode,substatus,
          ${SHIPMENT_PICKUP_STATUS_SQL} AS pickup_status
         FROM shipments s WHERE order_id=? AND direction='forward' AND status<>'cancelled'
         ORDER BY created_at DESC,id DESC LIMIT 1`,
      )
      .get(id) as
      | {
          id: string;
          awb: string | null;
          carrier: string;
          service: string;
          status: string;
          mode: string;
          substatus: string;
          pickup_status: string;
        }
      | undefined,
    pendingBooking = pendingBookingForOrder(db, user, id),
    unbooked =
      ["new", "unprocessed"].includes(order.status) &&
      !activeShipment &&
      !pendingBooking;
  return (
    <>
      <PageHeading
        eyebrow="ORDER DETAILS"
        title={order.reference}
        description={`${order.customer} · ${order.created_date} IST · ${order.synthetic ? "Sample order" : "Order"}`}
      >
        <Link className="button button-secondary" href="/orders">
          Back to orders
        </Link>
        {editable && (
          <Link
            className="button button-secondary"
            href={`/orders/new?clone=${id}`}
          >
            Clone
          </Link>
        )}
        {editable && unbooked && (
          <Link className="button" href={`/orders/${id}/edit`}>
            {order.synthetic && !d.recipient ? "Complete order details" : "Edit order"}
          </Link>
        )}
      </PageHeading>
      {(await searchParams).saved === "1" && <p className="alert alert-success" role="status">Order saved successfully.</p>}
      {user.role === "admin" && !user.customer_id && unbooked && !order.synthetic && order.status === "new" && (
        <BlueDartPreview key={order.revision} orderId={id} tomorrow={businessDate(new Date(Date.now() + 86400000))} />
      )}
      {editable && pendingBooking && (
        <PendingBookingNotice orderId={id} pending={pendingBooking} />
      )}
      {editable && unbooked && order.status === "new" && d.recipient && (
        <div className="notice op-actions">
          <GenerateWaybillButton orderId={id} />
          <Link
            className="button button-secondary"
            href={"/shipments/new?order=" + id}
          >
            Compare services & book
          </Link>
          <span>
            Generate a Cloudhandz tracking number and draft waybill, or
            compare services first.
          </span>
        </div>
      )}
      {activeShipment && (
        <div className="notice op-actions">
          <strong>
            {activeShipment.mode === "fixture"
              ? "Historical sample · No printable waybill"
              : `Tracking No (AWB): ${activeShipment.awb || "Pending"} · ${shippingLabel(activeShipment.carrier)} ${shippingLabel(activeShipment.service || "")}`}
          </strong>
          {activeShipment.mode === "simulator" && (
            <Link
              className="button"
              href={`/shipments/${activeShipment.id}/documents?type=waybill`}
            >
              Print Waybill
            </Link>
          )}
          <Link
            className="button button-secondary"
            href={`/shipments/${activeShipment.id}`}
          >
            Open shipment
          </Link>
        </div>
      )}
      <p>
        <Link href={"/shipments?q=" + encodeURIComponent(order.reference)}>
          View this order’s shipments →
        </Link>
      </p>
      {editable && unbooked && (
        <p>
          <Link
            href={
              "/dispatch?customer=" +
              order.customer_id +
              "&q=" +
              encodeURIComponent(order.reference)
            }
          >
            Packing, split/merge and bulk preparation →
          </Link>
        </p>
      )}
      <ShippingDetailsSummary value={d.shipping} />
      {db
        .prepare(
          `SELECT l.kind,o.id,o.reference,CASE WHEN l.source_id=? THEN 'Replacement' ELSE 'Source' END relationship FROM order_links l JOIN orders o ON o.id=CASE WHEN l.source_id=? THEN l.target_id ELSE l.source_id END WHERE l.source_id=? OR l.target_id=?`,
        )
        .all(id, id, id, id)
        .map((link, i) => (
          <p key={i}>
            {String(link.kind)} · {String(link.relationship)}:{" "}
            <Link href={"/orders/" + link.id}>{String(link.reference)}</Link>
          </p>
        ))}
      <div className="order-detail-grid">
        <section className="card op-panel">
          {activeShipment && order.status === "shipped" ? (
            <Badge status={activeShipment.status} label={shipmentLabel(activeShipment)} />
          ) : (
            <Badge status={order.status} />
          )}
          <h2>Dispatch summary</h2>
          <dl className="op-details">
            <div>
              <dt>Order reference</dt>
              <dd>{order.reference}<CopyValue value={order.reference} label="order reference" /></dd>
            </div>
            <div>
              <dt>Parcel reference</dt>
              <dd>
                {order.parcel_reference || "Not assigned"}
                {order.parcel_reference && <CopyValue value={order.parcel_reference} label="parcel reference" />}
              </dd>
            </div>
            <div>
              <dt>Tracking No / AWB</dt>
              <dd>
                {activeShipment?.awb ? (
                  <>
                    <Link href={`/shipments/${activeShipment.id}`}>{activeShipment.awb}</Link>
                    <CopyValue value={activeShipment.awb} label="AWB" />
                  </>
                ) : (
                  d.external_awb || (order.synthetic && !d.recipient ? "Unavailable for this sample" : "Not generated yet")
                )}
              </dd>
            </div>
            <div>
              <dt>Order value</dt>
              <dd>
                {(order.amount_paise / 100).toLocaleString("en-IN", {
                  style: "currency",
                  currency: "INR",
                })}
              </dd>
            </div>
            <div>
              <dt>Payment</dt>
              <dd>{order.payment_mode}</dd>
            </div>
            <div>
              <dt>Shipment type, mode & store</dt>
              <dd>
                {d.shipment_type === "document" ? "Document" : "Parcel"}
                {d.shipment_mode && ` · ${d.shipment_mode}`}
                {d.store_name ? ` · ${d.store_name}` : ""}
              </dd>
            </div>
            <div>
              <dt>Carrier preference</dt>
              <dd>
                {d.carrier || "Not supplied"} · preference only; see shipment
                records for bookings
              </dd>
            </div>
            <div>
              <dt>Invoice reference</dt>
              <dd>
                {d.invoice_number || "Not supplied"} · {d.invoice_date || "—"}
              </dd>
            </div>
            {d.ewaybill_no && (
              <div>
                <dt>E-Waybill</dt>
                <dd>
                  {d.ewaybill_no}
                  {d.ewaybill_date ? ` · ${d.ewaybill_date}` : ""}
                </dd>
              </div>
            )}
          </dl>
          {d.recipient ? (
            <>
              <h3>Delivery address</h3>
              <address>
                {d.recipient.name}
                <br />
                {d.recipient.address}
                <br />
                {d.recipient.city}, {d.recipient.state} {d.recipient.pincode}
                <br />
                {d.recipient.phone}
              </address>
              <h3>Products</h3>
              <ul>
                {d.items.map((item, i) => (
                  <li key={i}>
                    {item.name} · {item.quantity} × ₹{item.price} · SKU{" "}
                    {item.sku || "—"} · HSN {item.hsn || "—"}
                  </li>
                ))}
              </ul>
              <h3>Packages</h3>
              <ul>
                {d.packages.map((p, i) => (
                  <li key={i}>
                    Box {p.box_no || i + 1} · Gross {p.weight} kg · {p.length} × {p.width} × {p.height} cm
                    {" "}· Volumetric {packageWeights([p]).volumetricKg.toFixed(3)} kg
                  </li>
                ))}
              </ul>
              <p>{d.notes}</p>
            </>
          ) : (
            <p className="notice">
              This sample is missing its delivery address, products and package details.
              {editable && (unbooked
                ? " Complete the order details before booking."
                : " Create a new order to try shipping.")}
            </p>
          )}
        </section>
        <div>
          {editable && unbooked && (
            <OrderAction id={id} revision={order.revision} />
          )}
          <section className="card op-panel">
            <h2>Activity history</h2>
            <ul className="event-list">
              {orderEvents(db, user, id).map((e, i) => (
                <li key={i}>
                  <strong>{String(e.action)}</strong>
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
            <p className="field-help">
              Historical sample records may have no operational events.
            </p>
          </section>
        </div>
      </div>
    </>
  );
}
