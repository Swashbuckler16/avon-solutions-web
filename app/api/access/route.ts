import { cookies } from "next/headers";
import { accessContext, manageAccess, redeemAccess } from "@/lib/access";
import { COOKIE } from "@/lib/auth";
import { sessionUser, validOrigin } from "@/lib/auth-core";
import { getDb } from "@/lib/db";
import { InputError, record } from "@/lib/orders";

const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

async function handle(request: Request) {
  try {
    const token = (await cookies()).get(COOKIE)?.value ?? "";
    if (request.method === "GET") {
      if (new URL(request.url).searchParams.has("scope")) {
        const user = sessionUser(getDb(), token);
        return user ? json({ user }) : json({error:"Sign in required."},401);
      }
      return json(accessContext(getDb(), token));
    }
    if (!validOrigin(request.headers.get("origin"))) return json({error:"Invalid origin."},403);
    const length = Number(request.headers.get("content-length"));
    if (!length || length > 8192) throw new InputError("Use a JSON body up to 8 KB.",413);
    const body = record(await request.json().catch(() => null));
    if (body.action === "redeem") return json(await redeemAccess(getDb(), body));
    return json(manageAccess(getDb(), token, body));
  } catch (error) {
    if (error instanceof InputError) return json({error:error.message}, error.status);
    return json({error:"Account operation failed."},500);
  }
}
export const GET = handle;
export const POST = handle;
