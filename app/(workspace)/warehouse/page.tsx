import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/auth-core";
import { getDb } from "@/lib/db";
import { customers, warehouses } from "@/lib/orders";
import { listTrips } from "@/lib/trips";
import { listManifests, listPickupRequests } from "@/lib/handover";
import { listDocumentHistory } from "@/lib/warehouse-docs";
import { PageHeading } from "@/components/ui";
import {
  WarehouseWorkbench,
  type EligibleHandoverShipment,
} from "@/components/warehouse-workbench";

export default async function WarehousePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const db = getDb();
  const params = await searchParams;
  const tabParam = typeof params.tab === "string" ? params.tab : "picklists";
  const initialTab =
    tabParam === "manifests" || tabParam === "pickups" ? tabParam : "picklists";

  const activeCustomers = customers(db, user).filter((c) => c.active);
  const activeWarehouses = warehouses(db, user).filter((w) => w.active);
  const trips = listTrips(db, user);
  const manifests = listManifests(db, user);
  const pickups = listPickupRequests(db, user);
  const pickListHistory = listDocumentHistory(db, user, {
    doc_type: "pick_list",
    limit: 25,
  });

  // Load up to 200 active simulator shipments eligible for warehouse handover (not capped by page-1 20 rows).
  const simRows = db
    .prepare(
      `SELECT s.id, s.awb, s.carrier, s.service, s.status, s.created_date,
              o.reference, o.customer_id, o.payment_mode,
              COALESCE(c.name, o.customer) AS customer_name,
              COALESCE(NULLIF(s.effective_warehouse_id,''), o.warehouse_id) AS effective_warehouse_id,
              COALESCE(ew.name, '') AS effective_warehouse_name,
              COALESCE(
                (SELECT m.status FROM manifest_shipments ms
                 JOIN manifests m ON m.id=ms.manifest_id
                 WHERE ms.shipment_id=s.id AND ms.active=1 LIMIT 1),
                'unmanifested'
              ) AS manifest_status
       FROM shipments s
       JOIN orders o ON o.id=s.order_id
       LEFT JOIN customers c ON c.id=o.customer_id
       LEFT JOIN warehouses ew ON ew.id=COALESCE(NULLIF(s.effective_warehouse_id,''), o.warehouse_id)
       WHERE s.direction='forward'
         AND s.mode='simulator'
         AND COALESCE(s.awb,'')<>''
         AND s.status IN ('info_received','in_transit','out_for_delivery','exception')
         ${user.customer_id ? "AND o.customer_id=?" : ""}
       ORDER BY s.created_at DESC, s.id DESC
       LIMIT 200`,
    )
    .all(...(user.customer_id ? [user.customer_id] : [])) as Record<string, unknown>[];

  const shipments: EligibleHandoverShipment[] = simRows.map((r) => ({
    id: String(r.id),
    awb: String(r.awb || ""),
    reference: String(r.reference || ""),
    carrier: String(r.carrier || ""),
    service: String(r.service || ""),
    customer_id: String(r.customer_id || ""),
    customer: String(r.customer_name || ""),
    effective_warehouse_id: String(r.effective_warehouse_id || ""),
    effective_warehouse_name: String(r.effective_warehouse_name || ""),
    payment_mode: String(r.payment_mode || "prepaid"),
    status: String(r.status || ""),
    manifest_status: String(r.manifest_status || "unmanifested"),
    created_date: String(r.created_date || ""),
  }));

  return (
    <>
      <PageHeading
        eyebrow="WAREHOUSE HANDOVER"
        title="Pick lists, manifests & simulated pickups."
        description="Generate pickup-scoped SKU pick lists, freeze courier handover manifests, and manage local simulated pickup lifecycles."
      >
        <Link className="button button-secondary" href="/shipments">
          Shipments worklist
        </Link>
        <Link className="button button-secondary" href="/tracking">
          Tracking operations
        </Link>
      </PageHeading>
      <WarehouseWorkbench
        initialTab={initialTab}
        editable={can(user.role, "operate")}
        customers={activeCustomers}
        warehouses={activeWarehouses}
        trips={trips}
        shipments={shipments}
        manifests={manifests}
        pickups={pickups}
        pickListHistory={pickListHistory}
      />
    </>
  );
}
