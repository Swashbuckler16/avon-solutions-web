import { currentUser } from "@/lib/auth";
import { accountDirectory } from "@/lib/access";
import { getDb } from "@/lib/db";

export async function GET() {
  const user = await currentUser();
  if (!user)
    return Response.json({ error: "Sign in required" }, { status: 401 });
  const users = accountDirectory(getDb(), user);
  if (!users)
    return Response.json(
      { error: "Administrator access required" },
      { status: 403 },
    );
  return Response.json(
    users,
    { headers: { "Cache-Control": "no-store" } },
  );
}
