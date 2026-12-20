import { requireUser } from "@/lib/auth";
import { can } from "@/lib/auth-core";
import { getDb } from "@/lib/db";
import { customers, warehouses } from "@/lib/orders";
import { listAddresses } from "@/lib/catalogs";
import { PageHeading } from "@/components/ui";
import { DirectoryEditor } from "@/components/operations-forms";
import { AddressBookManager } from "@/components/address-book";
export default async function Warehouses() {
  const user = await requireUser(),
    db = getDb(),
    cs = customers(db, user),
    editable = can(user.role, "operate");
  return (
    <>
      <PageHeading
        eyebrow="WHERE EVERY JOURNEY STARTS"
        title="Pickup locations & address book"
        description="Manage customer pickup warehouses and reusable seller, delivery, return, and RTO addresses."
      />
      <DirectoryEditor
        kind="warehouse"
        customers={cs}
        warehouses={warehouses(db, user)}
        editable={editable}
      />
      <AddressBookManager
        addresses={listAddresses(db, user)}
        customers={cs}
        editable={editable}
      />
    </>
  );
}
