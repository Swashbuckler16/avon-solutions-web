import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/auth-core";
import { getDb } from "@/lib/db";
import { customers } from "@/lib/orders";
import { listExternalShipments } from "@/lib/external-tracking";
import { PageHeading } from "@/components/ui";
import { TrackingWorkbench } from "@/components/tracking-workbench";

export default async function TrackingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const db = getDb();
  const params = await searchParams;
  const initialTab = params.tab === "update" ? "update" : "upload";

  const activeCustomers = customers(db, user).filter((c) => c.active);
  const externalShipments = listExternalShipments(db, user);
  const simRows = (
    db
      .prepare(
        `SELECT s.id, s.awb, s.carrier, s.status, COALESCE(s.substatus, s.status) AS substatus,
                o.reference, COALESCE(c.name, o.customer) AS customer_name
         FROM shipments s
         JOIN orders o ON o.id=s.order_id
         LEFT JOIN customers c ON c.id=o.customer_id
         WHERE s.direction='forward'
           AND s.mode='simulator'
           AND COALESCE(s.awb,'')<>''
           ${user.customer_id ? "AND o.customer_id=?" : ""}
         ORDER BY s.created_at DESC, s.id DESC
         LIMIT 200`,
      )
      .all(...(user.customer_id ? [user.customer_id] : [])) as Record<string, unknown>[]
  ).map((r) => ({
    id: String(r.id),
    awb: String(r.awb || ""),
    carrier: String(r.carrier || ""),
    reference: String(r.reference || ""),
    customer: String(r.customer_name || ""),
    status: String(r.status || ""),
    substatus: String(r.substatus || r.status || ""),
  }));

  return (
    <>
      <PageHeading
        eyebrow="TRACKING OPERATIONS"
        title="Upload external AWBs & update tracking."
        description="Separate tracking-only external AWB enrollment from manual and bulk scan updates across the extended milestone lifecycle."
      >
        <Link className="button button-secondary" href="/shipments">
          Shipments worklist
        </Link>
        <Link className="button button-secondary" href="/warehouse">
          Warehouse handover
        </Link>
      </PageHeading>
      <TrackingWorkbench
        initialTab={initialTab}
        editable={can(user.role, "operate")}
        isStaff={!user.customer_id && can(user.role, "operate")}
        customers={activeCustomers}
        externalShipments={externalShipments}
        simShipments={simRows}
      />
    </>
  );
}
