import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { InputError, money } from "@/lib/orders";
import { getShipment } from "@/lib/shipping";
import { formatINR } from "@/lib/shipping-format";
import { encodeCode128B } from "@/lib/barcode";
import { PrintDocument } from "@/components/shipping-controls";
import { ShippingDetailsSummary } from "@/components/shipping-details";

function BarcodeSvg({
  value,
  label,
  height = 56,
}: {
  value: string;
  label: string;
  height?: number;
}) {
  const geom = encodeCode128B(value);
  return (
    <figure className="waybill-barcode">
      <svg
        viewBox={`0 0 ${geom.width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`${label}: ${geom.value}`}
      >
        <rect x={0} y={0} width={geom.width} height={height} fill="#ffffff" />
        {geom.bars.map((bar, i) => (
          <rect
            key={i}
            x={bar.x}
            y={2}
            width={bar.w}
            height={height - 4}
            fill="#111111"
          />
        ))}
      </svg>
      <figcaption>{geom.value}</figcaption>
    </figure>
  );
}

export default async function Documents({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ type?: string }>;
}) {
  const user = await requireUser();
  let s;
  try {
    s = getShipment(getDb(), user, (await params).id);
  } catch (error) {
    if (error instanceof InputError && error.status === 404) notFound();
    throw error;
  }
  if (s.mode !== "simulator")
    return <p>Documents are unavailable for historical fixtures.</p>;
  const rawType = (await searchParams).type;
  const kind = rawType === "invoice" ? "invoice" : "waybill",
    d = s.snapshot;
  const totalWeightKg = d.order.packages.reduce(
    (sum, p) => sum + Number(p.weight || 0),
    0,
  );
  const parcelRef = d.parcel_reference || "";
  const pickupCountry =
    d.pickup_country ||
    (s.direction === "reverse" ? d.order.shipping?.country || "IN" : "IN");
  const recipientCountry =
    d.recipient_country ||
    (s.direction === "forward" ? d.order.shipping?.country || "IN" : "IN");

  return (
    <>
      <div className="op-actions no-print">
        <Link className="button button-secondary" href={"/shipments/" + s.id}>
          Back to shipment
        </Link>
        <Link className="button button-secondary" href={"/orders/" + s.order_id}>
          Back to order
        </Link>
        <Link
          className="button button-secondary"
          href={`/shipments/${s.id}/documents?type=${kind === "invoice" ? "waybill" : "invoice"}`}
        >
          {kind === "invoice" ? "Switch to Waybill" : "Switch to Invoice summary"}
        </Link>
        <PrintDocument />
      </div>
      <article className="print-sheet">
        {s.direction === "forward" && (
          <ShippingDetailsSummary value={d.order.shipping} />
        )}
        <div className="print-warning">
          SIMULATION ONLY · {s.status === "cancelled" ? "CANCELLED · " : ""}NOT
          VALID FOR CARRIER HANDOVER
        </div>
        <header>
          <strong className="print-brand">avon.</strong>
          <span>
            {kind === "waybill"
              ? "Shipping Waybill & Dispatch Label"
              : "Order invoice summary"}
          </span>
        </header>

        {kind === "waybill" ? (
          <>
            <div className="waybill-top">
              <div>
                <p className="waybill-carrier">
                  <strong>{s.carrier}</strong> · {s.service}
                </p>
                <p className="waybill-tags">
                  <span>{s.direction === "reverse" ? "RETURN" : "FORWARD"}</span>
                  <span>
                    {d.order.shipment_type === "document"
                      ? "DOCUMENT"
                      : "PARCEL"}
                  </span>
                  <span>{d.order.payment_mode.toUpperCase()}</span>
                </p>
              </div>
              <div className="waybill-routing">
                <small>DESTINATION PIN</small>
                <strong>{d.recipient.pincode}</strong>
                <span>
                  {d.recipient.city} · {recipientCountry}
                </span>
              </div>
            </div>

            {s.awb && (
              <section className="waybill-primary-barcode">
                <small>TRACKING NO / AIR WAYBILL (AWB)</small>
                <BarcodeSvg
                  value={s.awb}
                  label="Tracking number barcode"
                  height={64}
                />
              </section>
            )}

            <div className="waybill-meta-grid">
              <div>
                <small>ORDER REFERENCE NO</small>
                <strong>{d.reference}</strong>
              </div>
              <div>
                <small>PARCEL REFERENCE NO</small>
                <strong>{parcelRef || "—"}</strong>
              </div>
              <div>
                <small>INVOICE NO & DATE</small>
                <strong>
                  {d.order.invoice_number} · {d.order.invoice_date}
                </strong>
              </div>
              <div>
                <small>E-WAYBILL NO</small>
                <strong>{d.order.ewaybill_no || "Not applicable"}</strong>
              </div>
              <div>
                <small>
                  {d.order.payment_mode === "cod"
                    ? "COD COLLECTION (TEST)"
                    : "DECLARED VALUE"}
                </small>
                <strong>{formatINR(d.total_paise)}</strong>
              </div>
              <div>
                <small>PIECES & WEIGHT</small>
                <strong>
                  {d.order.packages.length} box(es) ·{" "}
                  {totalWeightKg.toFixed(3).replace(/\.?0+$/, "")} kg
                </strong>
              </div>
            </div>

            {parcelRef && (
              <section className="waybill-secondary-barcode">
                <small>PARCEL REFERENCE BARCODE</small>
                <BarcodeSvg
                  value={parcelRef}
                  label="Parcel reference barcode"
                  height={40}
                />
              </section>
            )}
          </>
        ) : (
          <>
            <h1>{s.awb}</h1>
            <p>
              {s.carrier} · {s.service} ·{" "}
              {s.direction === "reverse" ? "RETURN" : "FORWARD"}
            </p>
            <p>
              Order {d.reference}
              {parcelRef ? ` · Parcel Ref ${parcelRef}` : ""} · Customer{" "}
              {d.customer}
            </p>
          </>
        )}

        <div className="shipping-addresses">
          {[
            ["FROM (SHIPPER)", d.pickup, pickupCountry],
            ["TO (CONSIGNEE)", d.recipient, recipientCountry],
          ].map(([label, entry, country]) => {
            const a = entry as typeof d.pickup;
            return (
              <section key={String(label)}>
                <h2>{String(label)}</h2>
                <address>
                  <strong>{a.name}</strong>
                  {a.company ? (
                    <>
                      <br />
                      {a.company}
                    </>
                  ) : null}
                  <br />
                  {a.address}
                  <br />
                  {a.city}, {a.state} {a.pincode}
                  <br />
                  {(() => {
                    try {
                      return (
                        new Intl.DisplayNames(["en"], {
                          type: "region",
                          fallback: "none",
                        }).of(String(country)) || String(country)
                      );
                    } catch {
                      return String(country);
                    }
                  })()}{" "}
                  · {a.phone}
                  {a.email ? ` · ${a.email}` : ""}
                </address>
              </section>
            );
          })}
        </div>

        {kind === "waybill" ? (
          <>
            <h2>Package & contents summary</h2>
            <table>
              <thead>
                <tr>
                  <th>Box</th>
                  <th>Box type</th>
                  <th>Weight (kg)</th>
                  <th>Dimensions (L × W × H cm)</th>
                </tr>
              </thead>
              <tbody>
                {d.order.packages.map((p, i) => (
                  <tr key={i}>
                    <td>{p.box_no || `#${i + 1}`}</td>
                    <td>{p.box_type || "Standard"}</td>
                    <td>{p.weight}</td>
                    <td>
                      {p.length} × {p.width} × {p.height}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="waybill-handover">
              <div>
                <small>SHIPPER HANDOVER SIGN & DATE</small>
                <div className="sign-line" />
              </div>
              <div>
                <small>COURIER PICKUP SIGN & TIMESTAMP</small>
                <div className="sign-line" />
              </div>
            </div>
            <p className="print-warning">
              Local test waybill only. No real carrier AWB, pickup request or
              official courier label has been issued.
            </p>
          </>
        ) : (
          <>
            <h2>Invoice reference: {d.order.invoice_number}</h2>
            <p>
              Date: {d.order.invoice_date}
              {d.order.ewaybill_no
                ? ` · E-Waybill: ${d.order.ewaybill_no}`
                : ""}
              . Summary of the customer-supplied invoice record, not a tax
              invoice or credit note issued by Avon.
            </p>
            <table>
              <thead>
                <tr>
                  <th>Product</th>
                  <th>SKU / HSN</th>
                  <th>Qty</th>
                  <th>Unit price</th>
                  <th>Line total</th>
                </tr>
              </thead>
              <tbody>
                {d.order.items.map((item, i) => (
                  <tr key={i}>
                    <td>{item.name}</td>
                    <td>
                      {item.sku || "—"} / {item.hsn || "—"}
                    </td>
                    <td>{item.quantity}</td>
                    <td>{formatINR(money(item.price))}</td>
                    <td>{formatINR(money(item.price) * item.quantity)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="order-total">
              Order total: {formatINR(d.total_paise)}
            </p>
            <p>
              Final unit prices include any customer-supplied tax. No tax split
              is calculated.
            </p>
          </>
        )}
        <footer>
          Original Avon local test document · Created{" "}
          {new Date(s.created_at).toLocaleString("en-IN", {
            timeZone: "Asia/Kolkata",
          })}{" "}
          IST
        </footer>
      </article>
    </>
  );
}
