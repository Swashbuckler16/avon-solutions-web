import { validOrigin } from "@/lib/auth-core";
import { getDb } from "@/lib/db";
import { publicTimeline } from "@/lib/updates";

export async function POST(req: Request) {
  const origin = req.headers.get("origin");
  const headers = { "Cache-Control": "private, no-store" };
  const valid =
    origin &&
    validOrigin(origin) &&
    ["localhost", "127.0.0.1"].includes(new URL(origin).hostname) &&
    new URL(origin).host === req.headers.get("host");
  const steps = valid
    ? publicTimeline(getDb(), req.headers.get("X-Tracking-Link") ?? "")
    : [];
  return Response.json(
    { steps },
    { status: steps.length ? 200 : 404, headers },
  );
}
