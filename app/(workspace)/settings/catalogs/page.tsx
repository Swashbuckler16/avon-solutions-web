import { requireUser } from "@/lib/auth";
import { can } from "@/lib/auth-core";
import { getDb } from "@/lib/db";
import { customers } from "@/lib/orders";
import { listPackages, listSkus } from "@/lib/catalogs";
import { PageHeading } from "@/components/ui";
import { CatalogsManager } from "@/components/catalogs-manager";

export default async function CatalogsPage() {
  const user = await requireUser();
  const db = getDb();
  return (
    <>
      <PageHeading
        eyebrow="SHIPMENTS SETUP"
        title="Packages & SKU–HSN master"
        description="Configure reusable package dimensions, tare weights, defaults, and customer-isolated SKU-to-HSN classifications."
      />
      <CatalogsManager
        packages={listPackages(db, user)}
        skus={listSkus(db, user)}
        customers={customers(db, user)}
        editable={can(user.role, "operate")}
      />
    </>
  );
}
