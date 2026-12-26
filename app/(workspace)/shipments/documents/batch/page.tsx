import { shippingLabel } from "@/lib/shipment-display";
import { Brand } from "@/components/ui";
import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { money } from "@/lib/orders";
import { batchDocumentsData } from "@/lib/warehouse-docs";
import { formatINR, simulatedLabelWarning } from "@/lib/shipping-format";
import { encodeCode128B } from "@/lib/barcode";
import { PrintDocument } from "@/components/shipping-controls";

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

export default async function BatchDocumentsPage({
  searchParams,
}: {
  searchParams: Promise<{
    ids?: string | string[];
    type?: string | string[];
    size?: string | string[];
  }>;
}) {
  const user = await requireUser();
  const db = getDb();
  const params = await searchParams;
  const rawIds = Array.isArray(params.ids) ? params.ids.join(",") : params.ids || "";
  const ids = rawIds
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  const rawType = Array.isArray(params.type) ? params.type[0] : params.type;
  const rawSize = Array.isArray(params.size) ? params.size[0] : params.size;
  const type = rawType === "invoice" ? "invoice" : "label";
  const size = rawSize === "4x6" ? "4x6" : "a4";

  const { eligible, skipped } = batchDocumentsData(db, user, ids);

  return (
    <>
      <div className="op-actions no-print">
        <Link className="button button-secondary" href="/shipments">
          Back to shipments
        </Link>
        <Link
          className="button button-secondary"
          href={`/shipments/documents/batch?ids=${encodeURIComponent(ids.join(","))}&type=${type === "label" ? "invoice" : "label"}&size=${size}`}
        >
          {type === "label" ? "Switch to Batch Invoice Summaries" : "Switch to Batch Labels"}
        </Link>
        {type === "label" && (
          <Link
            className="button button-secondary"
            href={`/shipments/documents/batch?ids=${encodeURIComponent(ids.join(","))}&type=label&size=${size === "a4" ? "4x6" : "a4"}`}
          >
            Layout: {size === "a4" ? "Switch to 4×6 Label" : "Switch to A4"}
          </Link>
        )}
        <PrintDocument />
      </div>

      {skipped.length > 0 && (
        <div className="notice no-print" role="status">
          <strong>{skipped.length} shipment(s) skipped:</strong>{" "}
          {skipped.map((x) => `${x.id} (${x.reason})`).join("; ")}
        </div>
      )}

      {eligible.length === 0 ? (
        <section className="card op-panel">
          <h1>No eligible shipments selected</h1>
          <p className="muted">
            Select one or more confirmed workspace shipments from the Shipments
            worklist to print batch labels or invoice summaries. Historical
            samples and external tracking-only records cannot produce
            labels.
          </p>
        </section>
      ) : (
        <div className={`batch-print-stack is-size-${size}`}>
          {eligible.map(({ shipment: s, invoices }) => {
            const d = s.snapshot;
            const totalWeightKg = d.order.packages.reduce(
              (sum, p) => sum + Number(p.weight || 0),
              0,
            );
            const rto = d.rto || d.pickup;
            const codPaise =
              d.order.payment_mode === "cod"
                ? d.order.cod_amount
                  ? Math.round(Number(d.order.cod_amount) * 100)
                  : d.total_paise
                : 0;
            return (
              <article
                key={s.id}
                className={`print-sheet batch-page-break is-size-${size}${type === "label" ? " dispatch-label" : ""}`}
              >
                <div className="print-warning">
                  {simulatedLabelWarning}
                  {s.status === "cancelled" ? " · CANCELLED" : ""}
                </div>
                <header>
                  <Brand />
                  <span>
                    {type === "label"
                      ? `Dispatch Label (${size.toUpperCase()})`
                      : "Batch Order Invoice Summary (Not a Tax Invoice)"}
                  </span>
                </header>

                {type === "label" ? (
                  <>
                    <div className="waybill-top">
                      <div>
                        <p className="waybill-carrier">
                          <strong>{shippingLabel(s.carrier)}</strong> · {shippingLabel(s.service)}
                        </p>
                        <p className="waybill-tags">
                          <span>{s.direction.toUpperCase()}</span>
                          <span>{d.order.payment_mode.toUpperCase()}</span>
                          {codPaise > 0 && <span>COD {formatINR(codPaise)}</span>}
                        </p>
                      </div>
                      <div className="waybill-routing">
                        <small>DEST PIN</small>
                        <strong>{d.recipient.pincode}</strong>
                        <span>{d.recipient.city}</span>
                      </div>
                    </div>

                    {s.awb && (
                      <section className="waybill-primary-barcode">
                        <small>AWB</small>
                        <BarcodeSvg value={s.awb} label={`AWB ${s.awb}`} height={60} />
                      </section>
                    )}

                    <div className="waybill-meta-grid">
                      <div>
                        <small>ORDER REF</small>
                        <strong>{d.reference}</strong>
                      </div>
                      <div>
                        <small>PARCEL REF</small>
                        <strong>{d.parcel_reference || "—"}</strong>
                      </div>
                      <div>
                        <small>PIECES &amp; WEIGHT</small>
                        <strong>
                          {d.order.packages.length} box · {totalWeightKg.toFixed(3)} kg
                        </strong>
                      </div>
                      <div>
                        <small>INVOICES ({invoices.length})</small>
                        <strong>
                          {invoices.map((i) => i.invoice_number).join(", ")}
                        </strong>
                      </div>
                    </div>

                    <div className="shipping-addresses">
                      <section>
                        <h2>SHIP TO (CONSIGNEE)</h2>
                        <address>
                          <strong>{d.recipient.name}</strong>
                          <br />
                          {d.recipient.address}, {d.recipient.city},{" "}
                          {d.recipient.state} {d.recipient.pincode}
                          <br />
                          {d.recipient.phone}
                        </address>
                      </section>
                      <section>
                        <h2>PICKUP &amp; RTO</h2>
                        <address>
                          <strong>Pickup:</strong> {d.pickup.name}, {d.pickup.city}{" "}
                          {d.pickup.pincode}
                          <br />
                          <strong>RTO:</strong> {rto.name}, {rto.address},{" "}
                          {rto.city} {rto.pincode}
                        </address>
                      </section>
                    </div>
                  </>
                ) : (
                  <>
                    <h2>
                      {s.awb} · Order {d.reference} · {d.customer}
                    </h2>
                    <table>
                      <thead>
                        <tr>
                          <th>Invoice #</th>
                          <th>Date</th>
                          <th>Value</th>
                          <th>Effective E-Waybill</th>
                          <th>Version</th>
                        </tr>
                      </thead>
                      <tbody>
                        {invoices.map((inv, idx) => (
                          <tr key={idx}>
                            <td><strong>{inv.invoice_number}</strong></td>
                            <td>{inv.invoice_date}</td>
                            <td>{inv.currency} {inv.amount}</td>
                            <td>
                              {inv.ewaybill_no
                                ? `${inv.ewaybill_no} (${inv.ewaybill_date || "—"})`
                                : "Not applicable"}
                            </td>
                            <td>
                              {inv.amended
                                ? `Amendment v${inv.amendment_version}`
                                : "Original snapshot"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <table>
                      <thead>
                        <tr>
                          <th>Product</th>
                          <th>SKU / HSN</th>
                          <th>Qty</th>
                          <th>Unit</th>
                          <th>Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        {d.order.items.map((item, idx) => (
                          <tr key={idx}>
                            <td>{item.name}</td>
                            <td>{item.sku || "—"} / {item.hsn || "—"}</td>
                            <td>{item.quantity}</td>
                            <td>{formatINR(money(item.price))}</td>
                            <td>{formatINR(money(item.price) * item.quantity)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p className="order-total">
                      Order accounting total: {formatINR(d.total_paise)}
                    </p>
                  </>
                )}

                <footer>
                  {s.awb} · Not valid for carrier dispatch or tax filing
                </footer>
              </article>
            );
          })}
        </div>
      )}
    </>
  );
}
