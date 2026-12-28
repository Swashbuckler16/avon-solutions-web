import type { DatabaseSync } from "node:sqlite";
import type { User } from "./auth-core.ts";
import {
  address,
  getOrder,
  InputError,
  record,
  text,
  validateOrder,
  warehouseAddress,
} from "./orders.ts";
import { pendingBookingForOrder } from "./shipping.ts";
import { manualServices } from "./rate-cards.ts";
import { businessDate } from "./order-format.ts";
import { prepareBlueDart, check, type Product } from "./bluedart.ts";

// Never load secrets, persist a quote, create an intent or return addresses.
export function blueDartPreview(db: DatabaseSync, user: User, input: unknown) {
  if (user.role !== "admin" || user.customer_id)
    throw new InputError("Workspace administrator required.", 403);
  const v = record(input),
    id = text(v.order_id, "Order ID", 64),
    order = getOrder(db, user, id);
  check(
    order.status === "new" &&
      !order.synthetic &&
      !pendingBookingForOrder(db, user, id) &&
      !db
        .prepare(
          "SELECT 1 FROM shipments WHERE order_id=? AND direction='forward' AND status!='cancelled'",
        )
        .get(id),
    "Choose an unbooked order marked new.",
  );
  const { data, total } = validateOrder(db, user, order.details);
  const row = db
    .prepare("SELECT details FROM warehouses WHERE id=?")
    .get(data.warehouse_id);
  check(row, "Pickup warehouse is unavailable.");
  const pickup = address(warehouseAddress(String(row.details)));
  const day = text(v.day, "Pickup date", 10),
    time = text(v.time, "Pickup time", 5);
  const product = text(v.product, "Product", 32) as Product;
  const draft = prepareBlueDart(
    {
      booking_ref: "preview:" + id,
      carrier: "Blue Dart",
      parent_awb: null,
      snapshot: {
        order: data,
        pickup,
        recipient: data.recipient,
        rto: data.rto_address || pickup,
        total_paise: total,
        reference: order.reference,
        customer: order.customer,
        direction: "forward",
      },
    },
    {
      product,
      day,
      time,
      registerPickup: false,
      originArea: "TST",
      customerCode: "000000",
    },
  );
  check(
    day >= businessDate() &&
      Date.parse(day + "T" + time + ":00+05:30") > Date.now(),
    "Choose a future pickup time in India.",
  );
  const { Services } = draft.waybill;
  const estimates = manualServices(db, data, draft.weights.chargeableKg).filter(
    (r) => r.carrier === "Blue Dart",
  );
  return {
    product: Services.ProductCode,
    payment: Services.SubProductCode || "P",
    pieces: Services.PieceCount,
    kg: Services.ActualWeight,
    cod: Services.CollactableAmount ?? 0,
    estimates: estimates.map((r) => ({
      name: r.service,
      paise: r.price_paise,
    })),
  };
}
