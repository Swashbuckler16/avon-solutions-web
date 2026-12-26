import { currentUser, recheckUser } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { InputError } from "@/lib/orders";
import {
  reportCsv,
  reportDownload,
  reportWorkbook,
  savedWorkbook,
} from "@/lib/reports";
import { excel } from "@/lib/excel";
export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) return new Response("Sign in required", { status: 401 });
  const expectedScope = request.headers.get("x-avon-scope-customer");
  const actualScope = user.customer_id ?? "workspace";
  if (expectedScope && expectedScope !== actualScope) {
    return new Response(
      "Active customer changed since this page loaded. Reload to download for the current customer.",
      { status: 409, headers: { "Cache-Control": "no-store" } },
    );
  }
  try {
    const params = new URL(request.url).searchParams;
    if (params.get("format") === "xlsx") {
      const workbook = params.has("run")
        ? savedWorkbook(getDb(), user, params.get("run")!)
        : reportWorkbook(getDb(), user, Object.fromEntries(params));
      const bytes = new Uint8Array(await excel(workbook));
      await recheckUser(user);
      return new Response(bytes, {
        headers: {
          "Content-Type":
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": "attachment; filename=cloudhandz-report.xlsx",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    const content = params.has("run")
      ? reportDownload(getDb(), user, params.get("run")!)
      : reportCsv(getDb(), user, Object.fromEntries(params));
    await recheckUser(user);
    return new Response(content, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": "attachment; filename=cloudhandz-shipment-report.csv",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof InputError)
      return new Response(error.message, {
        status: error.status,
        headers: { "Cache-Control": "no-store" },
      });
    throw error;
  }
}
