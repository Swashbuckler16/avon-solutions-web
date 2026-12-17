import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/auth-core";
import { getDb } from "@/lib/db";
import { customers, warehouses } from "@/lib/orders";
import { PageHeading } from "@/components/ui";
import { CreateOrderWorkspace } from "@/components/create-order-tabs";

export default async function Import() {
  const user = await requireUser(),
    db = getDb();
  if (!can(user.role, "operate"))
    return <p>Read-only access. Import requires operational access.</p>;
  const mappings = db
    .prepare(
      "SELECT name,mapping FROM import_mappings WHERE user_id=? ORDER BY name",
    )
    .all(user.id)
    .map((r) => ({
      name: String(r.name),
      mapping: JSON.parse(String(r.mapping)),
    }));
  return (
    <>
      <PageHeading
        eyebrow="FULFILLMENT · ORDERS"
        title="Create New Order"
        description="Create and submit a single order manually or upload multiple orders in bulk using the Excel template."
      >
        <Link className="button button-secondary" href="/orders">
          Back to orders
        </Link>
      </PageHeading>
      <CreateOrderWorkspace
        initialMode="bulk"
        customers={customers(db, user)}
        warehouses={warehouses(db, user)}
        mappings={mappings}
      />
    </>
  );
}
