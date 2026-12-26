import { currentUser } from "@/lib/auth";
import { excel } from "@/lib/excel";
import {
  bulkExcelHeaders,
  bulkTemplateSampleRow,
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
        ["Reference values"],
        ...templateReferenceCurrencies.map((entry) => [entry]),
      ],
    },
  ]);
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
