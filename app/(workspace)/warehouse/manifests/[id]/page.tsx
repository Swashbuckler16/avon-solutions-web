import { shippingLabel } from "@/lib/shipment-display";
import { Brand } from "@/components/ui";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { InputError } from "@/lib/orders";
import { getManifest } from "@/lib/handover";
import { formatINR, simulatedLabelWarning } from "@/lib/shipping-format";
import { encodeCode128B } from "@/lib/barcode";
import { PrintDocument } from "@/components/shipping-controls";
import { Badge } from "@/components/ui";

export default async function ManifestDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireUser();
  const db = getDb();
  let manifest;
  try {
    manifest = getManifest(db, user, (await params).id);
  } catch (err) {
    if (err instanceof InputError && err.status === 404) notFound();
    throw err;
  }

  const geom = encodeCode128B(manifest.manifest_no);
  const activeMembers = manifest.members.filter((m) => m.active === 1);
  const displayMembers = ["voided", "superseded"].includes(manifest.status) ? manifest.members : activeMembers;
  const whDetails = (manifest.snapshot?.warehouse as { details?: Record<string, string> })?.details;

  return (
    <>
      <div className="op-actions no-print">
        <Link className="button button-secondary" href="/warehouse?tab=manifests">
          Back to manifests
        </Link>
        <Link className="button button-secondary" href="/warehouse?tab=pickups">
          Schedule pickup
        </Link>
        <PrintDocument />
      </div>

      <article className="print-sheet">
        <div className="print-warning">
          {simulatedLabelWarning} · HANDOVER MANIFEST ({manifest.status.toUpperCase()})
        </div>

        <header>
          <Brand />
          <span>Courier Handover Manifest</span>
        </header>

        <div className="waybill-top">
          <div>
            <p className="waybill-carrier">
              <strong>{manifest.manifest_no}</strong> · {shippingLabel(manifest.carrier)}
            </p>
            <p className="waybill-tags">
              <span>{manifest.direction.toUpperCase()}</span>
              <span>{manifest.status.toUpperCase()}</span>
              <span>PICKUP {manifest.pickup_date}</span>
            </p>
          </div>
          <figure className="waybill-barcode" style={{ maxWidth: 260 }}>
            <svg
              viewBox={`0 0 ${geom.width} 48`}
              preserveAspectRatio="none"
              role="img"
              aria-label={`Manifest barcode: ${geom.value}`}
            >
              <rect x={0} y={0} width={geom.width} height={48} fill="#ffffff" />
              {geom.bars.map((bar, i) => (
                <rect key={i} x={bar.x} y={2} width={bar.w} height={44} fill="#111111" />
              ))}
            </svg>
            <figcaption>{geom.value}</figcaption>
          </figure>
        </div>

        <div className="waybill-meta-grid">
          <div>
            <small>CUSTOMER</small>
            <strong>{manifest.customer_name}</strong>
          </div>
          <div>
            <small>EFFECTIVE PICKUP WAREHOUSE</small>
            <strong>
              {manifest.warehouse_name} ({manifest.warehouse_code})
            </strong>
          </div>
          <div>
            <small>SHIPMENTS &amp; PARCELS</small>
            <strong>
              {manifest.shipment_count} shipment(s) · {manifest.parcel_count} parcel(s)
            </strong>
          </div>
          <div>
            <small>TOTAL WEIGHT</small>
            <strong>{manifest.total_weight_kg.toFixed(3)} kg</strong>
          </div>
          <div>
            <small>TOTAL COD COLLECTION</small>
            <strong>{formatINR(manifest.cod_paise)}</strong>
          </div>
          <div>
            <small>PREPARED BY</small>
            <strong>{manifest.created_by_name}</strong>
          </div>
        </div>

        {whDetails && (
          <p className="muted">
            Pickup address: {whDetails.name} · {whDetails.address}, {whDetails.city},{" "}
            {whDetails.state} {whDetails.pincode} · {whDetails.phone}
          </p>
        )}

        <h2>Manifested shipments ({displayMembers.length})</h2>
        <table>
          <thead>
            <tr>
              <th>#</th>
              <th>AWB</th>
              <th>Order / Parcel Ref</th>
              <th>Parcels</th>
              <th>Weight (kg)</th>
              <th>Payment</th>
              <th>COD</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {displayMembers.map((m, idx) => (
              <tr key={m.shipment_id}>
                <td>{idx + 1}</td>
                <td>
                  <strong>{m.awb}</strong>
                </td>
                <td>
                  {m.order_reference}
                  {m.parcel_reference ? ` · ${m.parcel_reference}` : ""}
                </td>
                <td>{m.parcel_count}</td>
                <td>{m.weight_kg.toFixed(3)}</td>
                <td>{m.payment_mode.toUpperCase()}</td>
                <td>{m.cod_paise > 0 ? formatINR(m.cod_paise) : "—"}</td>
                <td>
                  <Badge status={m.status} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="waybill-handover">
          <div>
            <small>WAREHOUSE DISPATCH SIGN &amp; TIMESTAMP</small>
            <div className="sign-line" />
          </div>
          <div>
            <small>COURIER EXECUTIVE SIGN, ID &amp; TIMESTAMP</small>
            <div className="sign-line" />
          </div>
        </div>

        <section className="no-print" style={{ marginTop: "1.25rem" }}>
          <h3>Manifest audit history ({manifest.history.length})</h3>
          <ul>
            {manifest.history.map((h) => (
              <li key={h.id}>
                <strong>{h.action.replaceAll("_", " ")}</strong> · {h.note} ·{" "}
                {h.user_name} ·{" "}
                {new Date(h.created_at).toLocaleString("en-IN", {
                  timeZone: "Asia/Kolkata",
                })}{" "}
                IST
              </li>
            ))}
          </ul>
        </section>

        <footer>
          Handover manifest {manifest.manifest_no} · Created{" "}
          {new Date(manifest.created_at).toLocaleString("en-IN", {
            timeZone: "Asia/Kolkata",
          })}{" "}
          IST
        </footer>
      </article>
    </>
  );
}
