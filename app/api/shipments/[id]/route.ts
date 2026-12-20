import { currentUser, recheckUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { InputError } from "@/lib/orders";
import { activeReturnForShipment, shipmentDetail } from "@/lib/shipping";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const user = await currentUser();
  if (!user)
    return Response.json({ error: "Sign in required" }, { status: 401 });
  try {
    await recheckUser(user);
    const db = getDb();
    const { id } = await context.params;
    const detail = shipmentDetail(db, user, id);
    const openCases = db
      .prepare(
        "SELECT id, kind, status, reason, follow_up_date, created_at FROM exception_cases WHERE shipment_id=? ORDER BY status='resolved', created_at DESC, id DESC LIMIT 5",
      )
      .all(detail.shipment.id)
      .map((r) => ({ ...r }));
    const existingReturn =
      detail.shipment.direction === "forward"
        ? activeReturnForShipment(db, user, detail.shipment.id)
        : null;
    return Response.json(
      {
        ...detail,
        openCases,
        existingReturn,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    if (error instanceof InputError)
      return Response.json(
        { error: error.message },
        { status: error.status, headers: { "Cache-Control": "no-store" } },
      );
    throw error;
  }
}
