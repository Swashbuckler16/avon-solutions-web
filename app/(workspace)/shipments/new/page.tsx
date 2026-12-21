import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import {
  customers,
  getOrder,
  InputError,
  listOrders,
  warehouses,
} from "@/lib/orders";
import { listAddresses, listPackages } from "@/lib/catalogs";
import { listTrips } from "@/lib/trips";
import { PageHeading } from "@/components/ui";
import { pendingBookingForOrder } from "@/lib/shipping";
import { BookingPanel } from "@/components/shipping-controls";
import { ShipmentComposer } from "@/components/shipment-composer";

export default async function CreateShipment({
  searchParams,
}: {
  searchParams: Promise<{
    order?: string;
    q?: string;
    page?: string;
    batch?: string;
    trip?: string;
  }>;
}) {
  const user = await requireUser(),
    db = getDb(),
    params = await searchParams;
  if (user.role === "viewer")
    return (
      <p>
        Read-only access. <Link href="/shipments">View shipments</Link>
      </p>
    );

  let order;
  if (typeof params.order === "string") {
    try {
      order = getOrder(db, user, params.order);
    } catch (error) {
      if (error instanceof InputError && error.status === 404) notFound();
      throw error;
    }
  }

  if (order) {
    return (
      <>
        <PageHeading
          eyebrow="ORDER TO SHIPMENT"
          title={"Ship " + order.reference}
          description="Review addresses and packages, compare simulated services, then confirm booking."
        >
          <Link className="button button-secondary" href="/shipments/new">
            Multi-shipment composer
          </Link>
          <Link className="button button-secondary" href="/shipments">
            Back to shipments
          </Link>
        </PageHeading>
        <p className="notice">
          Order {order.reference} · {order.customer}.{" "}
          <Link href={"/orders/" + order.id}>Review order details →</Link>
        </p>
        <BookingPanel
          key={`${user.customer_id || "workspace"}:${order.id}`}
          orderId={order.id}
          customerName={order.customer}
          initialPending={pendingBookingForOrder(db, user, order.id)}
        />
      </>
    );
  }

  const allCustomers = customers(db, user);
  const activeCustomer = user.customer_id
    ? allCustomers.find((c) => c.id === user.customer_id)
    : undefined;
  const scopeCustomer = user.customer_id ?? "workspace";
  const scopeLabel = activeCustomer
    ? activeCustomer.name
    : user.customer_id
      ? user.customer_id
      : "Workspace (all customers)";

  const newOrders = listOrders(
    db,
    user,
    new URLSearchParams({ status: "new", page: "1" }),
  ).rows;
  const heldOrders = listOrders(
    db,
    user,
    new URLSearchParams({ status: "unprocessed", page: "1" }),
  ).rows;
  const candidates = [...newOrders, ...heldOrders].map((o) => ({
    id: o.id,
    reference: o.reference,
    customer: o.customer,
    customer_id: o.customer_id,
    destination: o.destination,
    status: o.status,
    payment_mode: o.payment_mode,
    amount_paise: o.amount_paise,
    synthetic: o.synthetic,
  }));

  return (
    <>
      <PageHeading
        eyebrow="MULTI-SHIPMENT COMPOSER"
        title="Create shipments in one pass."
        description="Load selected orders or trips, release held orders, apply bulk updates, run Ship with Rules or Custom Ship, and confirm simulated bookings safely."
      >
        <Link className="button button-secondary" href="/orders">
          Orders worklist
        </Link>
        <Link className="button button-secondary" href="/shipments">
          Back to shipments
        </Link>
      </PageHeading>
      <ShipmentComposer
        key={`${user.id}:${scopeCustomer}:${params.trip || ""}:${params.batch || ""}`}
        userId={user.id}
        scopeCustomer={scopeCustomer}
        scopeLabel={scopeLabel}
        candidates={candidates}
        trips={listTrips(db, user)}
        customers={allCustomers}
        warehouses={warehouses(db, user)}
        addresses={listAddresses(db, user, { activeOnly: true })}
        packageProfiles={listPackages(db, user, { activeOnly: true })}
        autoLoadContract={params.batch === "1"}
        initialTripId={typeof params.trip === "string" ? params.trip : ""}
      />
    </>
  );
}
