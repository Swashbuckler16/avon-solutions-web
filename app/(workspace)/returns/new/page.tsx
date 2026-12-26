import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { InputError } from "@/lib/orders";
import {
  activeReturnForShipment,
  getShipment,
  listShipments,
  pendingBookingForOrder,
} from "@/lib/shipping";
import { PageHeading } from "@/components/ui";
import { BookingPanel } from "@/components/shipping-controls";
export default async function CreateReturn({
  searchParams,
}: {
  searchParams: Promise<{ shipment?: string; q?: string; page?: string }>;
}) {
  const user = await requireUser(),
    db = getDb(),
    params = await searchParams;
  if (user.role === "viewer") return <p>Read-only access.</p>;
  let shipment;
  if (typeof params.shipment === "string") {
    try {
      shipment = getShipment(db, user, params.shipment);
    } catch (error) {
      if (error instanceof InputError && error.status === 404) notFound();
      throw error;
    }
  }
  const q = typeof params.q === "string" ? params.q.trim() : "";
  const existingReturn = shipment
    ? activeReturnForShipment(db, user, shipment.id)
    : null;
  const shipmentEligible = Boolean(
    shipment &&
      shipment.mode === "simulator" &&
      shipment.direction === "forward" &&
      shipment.status === "delivered" &&
      !existingReturn,
  );
  const candidates = !shipment
    ? listShipments(
        db,
        user,
        new URLSearchParams({
          q,
          page: typeof params.page === "string" ? params.page : "1",
        }),
        "forward",
        { eligibleForReturn: true },
      )
    : null;
  return (
    <>
      <PageHeading
        eyebrow="REVERSE LOGISTICS"
        title="Create a return"
        description="Return the full shipment from its delivery address to an active customer warehouse. No refund or credit note is created."
      >
        <Link className="button button-secondary" href="/returns">
          Back to returns
        </Link>
      </PageHeading>
      {shipment ? (
        existingReturn ? (
          <section className="card op-panel" role="status">
            <h2>Return already exists</h2>
            <p>
              Shipment <strong>{shipment.awb || shipment.reference}</strong>{" "}
              already has an active return (
              <code>{existingReturn.awb || existingReturn.id}</code> ·{" "}
              {existingReturn.status.replaceAll("_", " ")}).
            </p>
            <div className="op-actions">
              <Link
                className="button"
                href={"/shipments/" + existingReturn.id}
              >
                Open existing return
              </Link>
              <Link className="button button-secondary" href="/returns/new">
                Choose another shipment
              </Link>
            </div>
          </section>
        ) : !shipmentEligible ? (
          <section className="card op-panel" role="alert">
            <h2>Shipment not eligible for return</h2>
            <p>
              Only delivered forward shipments without an active
              return can be returned.
            </p>
            <Link className="button button-secondary" href="/returns/new">
              Choose an eligible shipment
            </Link>
          </section>
        ) : (
          <BookingPanel
            key={shipment.id}
            orderId={shipment.order_id}
            parentId={shipment.id}
            customerName={shipment.customer}
            initialPending={pendingBookingForOrder(db, user, shipment.order_id)}
            returnPickup={shipment.snapshot.recipient}
            returnCountry={shipment.snapshot.recipient_country || shipment.snapshot.order.shipping?.country}
            originalWarehouseId={shipment.snapshot.order.warehouse_id}
            returnWarehouses={db
              .prepare(
                "SELECT id,name FROM warehouses WHERE customer_id=? AND active=1 ORDER BY name,id",
              )
              .all(shipment.customer_id)
              .map((w) => ({ id: String(w.id), name: String(w.name) }))}
          />
        )
      ) : (
        <section className="card op-panel">
          <form action="/returns/new" className="search-form">
            <label className="op-field">
              Search eligible delivered shipments
              <input
                name="q"
                defaultValue={q}
                placeholder="AWB, order reference or customer"
              />
            </label>
            <button className="button">Search</button>
            {q && (
              <Link className="text-link" href="/returns/new">
                Clear search
              </Link>
            )}
          </form>
          <ul className="booking-candidates">
            {candidates!.rows.map((s) => (
              <li key={String(s.id)}>
                <div>
                  <strong>{String(s.awb)}</strong>
                  <span>
                    {String(s.reference)} · {String(s.customer)}
                  </span>
                </div>
                <Link
                  className="button button-secondary"
                  href={"/returns/new?shipment=" + s.id}
                >
                  Choose shipment
                </Link>
              </li>
            ))}
          </ul>
          {!candidates!.total && (
            <div className="empty-state">
              {q ? (
                <>
                  <h3>No eligible shipments match &ldquo;{q}&rdquo;</h3>
                  <p>
                    Check the AWB or reference, or clear the search to view all
                    eligible delivered shipments.
                  </p>
                  <Link className="text-link" href="/returns/new">
                    Clear search
                  </Link>
                </>
              ) : (
                <>
                  <h3>No shipments eligible for return</h3>
                  <p>
                    Returns are available for delivered forward
                    shipments booked in Cloudhandz without an active return. Historical samples are excluded.
                  </p>
                </>
              )}
            </div>
          )}
          <div className="table-footer">
            <span className="queue-range">
              {candidates!.total} eligible · Page {candidates!.page} of{" "}
              {candidates!.pages}
            </span>
            <nav className="pagination" aria-label="Return candidates pagination">
              {candidates!.page > 1 && (
                <Link
                  href={`/returns/new?q=${encodeURIComponent(q)}&page=${candidates!.page - 1}`}
                >
                  ← Previous
                </Link>
              )}
              {candidates!.page < candidates!.pages && (
                <Link
                  href={`/returns/new?q=${encodeURIComponent(q)}&page=${candidates!.page + 1}`}
                >
                  Next →
                </Link>
              )}
            </nav>
          </div>
        </section>
      )}
    </>
  );
}
