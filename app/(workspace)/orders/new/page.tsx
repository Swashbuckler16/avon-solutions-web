import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/auth-core";
import { getDb } from "@/lib/db";
import { customers, warehouses, getOrder, InputError } from "@/lib/orders";
import { listAddresses, listPackages, listSkus } from "@/lib/catalogs";
import { PageHeading } from "@/components/ui";
import { CreateOrderWorkspace } from "@/components/create-order-tabs";

export default async function NewOrder({
  searchParams,
}: {
  searchParams: Promise<{ clone?: string; mode?: string }>;
}) {
  const user = await requireUser(),
    db = getDb();
  if (!can(user.role, "operate"))
    return (
      <p>
        Read-only access. <Link href="/orders">View orders</Link>
      </p>
    );
  const params = await searchParams;
  let source;
  try {
    source =
      typeof params.clone === "string"
        ? getOrder(db, user, params.clone)
        : undefined;
  } catch (error) {
    if (error instanceof InputError && error.status === 404) notFound();
    throw error;
  }
  const mappings = db
    .prepare(
      "SELECT name,mapping FROM import_mappings WHERE user_id=? ORDER BY name",
    )
    .all(user.id)
    .map((r) => ({
      name: String(r.name),
      mapping: JSON.parse(String(r.mapping)),
    }));
  const initialMode = params.mode === "bulk" && !source ? "bulk" : "single";
  return (
    <>
      <PageHeading
        eyebrow="FULFILLMENT · ORDERS"
        title={source ? "Clone order" : "Create New Order"}
        description={
          source
            ? "A new reference creates a separate order with a fresh parcel reference. No shipment or waybill is copied."
            : "Create and submit a single order manually or upload multiple orders in bulk using the Excel template."
        }
      >
        <Link className="button button-secondary" href="/orders">
          Back to orders
        </Link>
      </PageHeading>
      <CreateOrderWorkspace
        initialMode={initialMode}
        customers={customers(db, user)}
        warehouses={warehouses(db, user)}
        addresses={listAddresses(db, user, { activeOnly: true })}
        packageProfiles={listPackages(db, user, { activeOnly: true })}
        skuMappings={listSkus(db, user, { activeOnly: true })}
        mappings={mappings}
        order={source}
        clone={!!source}
      />
    </>
  );
}
