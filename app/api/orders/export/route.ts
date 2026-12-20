import { currentUser, recheckUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { InputError, listOrders } from "@/lib/orders";
import { csv } from "@/lib/imports";
export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) return new Response("Sign in required", { status: 401 });
  const expectedScope = request.headers.get("x-avon-scope-customer");
  const actualScope = user.customer_id ?? "workspace";
  if (expectedScope && expectedScope !== actualScope) {
    return new Response(
      "Active customer changed since this page loaded. Reload to export for the current customer.",
      { status: 409, headers: { "Cache-Control": "no-store" } },
    );
  }
  try {
    const { rows } = listOrders(
      getDb(),
      user,
      new URL(request.url).searchParams,
      true,
    );
    await recheckUser(user);
    return new Response(
      csv([
        [
          "Reference",
          "Parcel reference",
          "Tracking No / AWB",
          "Customer",
          "Destination",
          "Status",
          "Payment",
          "Value INR",
          "Created",
          "Warehouse",
          "Carrier preference",
          "Source",
          "Trips",
          "Tags",
          "Invoices",
          "Invoice total",
          "E-Waybills",
        ],
        ...rows.map((r) => {
          const det = r.details as {
            carrier?: string;
            invoice_number?: string;
            ewaybill_no?: string;
            invoices?: {
              invoice_number: string;
              amount?: string;
              amount_paise?: number;
              ewaybill_no?: string;
            }[];
          };
          const invs = det.invoices?.length ? det.invoices : [];
          const invNumbers = invs.length
            ? invs.map((i) => i.invoice_number).join("; ")
            : det.invoice_number || "";
          const invTotal = invs.length
            ? invs.reduce(
                (s, i) =>
                  s +
                  (typeof i.amount_paise === "number"
                    ? i.amount_paise
                    : Math.round(Number(i.amount || 0) * 100)),
                0,
              ) / 100
            : Number(r.amount_paise) / 100;
          const ewbs = invs.length
            ? [...new Set(invs.map((i) => i.ewaybill_no).filter(Boolean))].join("; ")
            : det.ewaybill_no || "";
          return [
            r.reference,
            r.parcel_reference || "",
            r.awb || "",
            r.customer,
            r.destination,
            r.status,
            r.payment_mode,
            Number(r.amount_paise) / 100,
            r.created_date,
            r.warehouse,
            det.carrier || "",
            r.order_source || "manual",
            r.trips.map((t) => t.code).join("; "),
            r.tags.join("; "),
            invNumbers,
            invTotal,
            ewbs,
          ];
        }),
      ]),
      {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": "attachment; filename=avon-orders.csv",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      },
    );
  } catch (error) {
    if (error instanceof InputError)
      return new Response(error.message, {
        status: error.status,
        headers: { "Cache-Control": "no-store" },
      });
    throw error;
  }
}
