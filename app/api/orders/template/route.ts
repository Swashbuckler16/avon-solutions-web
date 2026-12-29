import { currentUser } from "@/lib/auth";
import { bulkOrderOptions, excel } from "@/lib/excel";
import {
  bulkExcelHeaders,
  bulkTemplateSampleRow,
  shipmentModes,
  templateReferenceCurrencies,
} from "@/lib/order-format";

export async function GET() {
  const user = await currentUser();
  if (!user) return new Response("Sign in required", { status: 401 });
  const buffer = await excel([
    {
      name: "bulk_upload",
      rows: [Array.from(bulkExcelHeaders), bulkTemplateSampleRow()],
    },
    {
      name: "Data",
      rows: [
        ["Reference values", "Shipment Mode", "Box instructions"],
        ...templateReferenceCurrencies.map((entry, i) => [
          entry, shipmentModes[i] ?? "", [
            "Use one shipment mode per Order ID.",
            "Use a different Box No for each box in the order.",
            "Repeat the Box No for products packed together.",
            "Enter volumetric weight in kg, up to three decimal places, regardless of Weight UOM.",
            "Blank weights use length × width × height in cm ÷ 5,000.",
          ][i] ?? "",
        ]),
      ],
    },
  ], bulkOrderOptions);
  return new Response(new Uint8Array(buffer), {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition":
        'attachment; filename="cloudhandz-bulk-order-template.xlsx"',
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
