import { cookies } from "next/headers";
import { COOKIE, requireUser } from "@/lib/auth";
import { accessContext } from "@/lib/access";
import { Shell } from "@/components/shell";
import { getDb } from "@/lib/db";
import { workspace } from "@/lib/workspace";

export const dynamic = "force-dynamic";

export default async function WorkspaceLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await requireUser();
  const db = getDb();
  const token = (await cookies()).get(COOKIE)?.value ?? "";
  const ctx = accessContext(db, token);
  return (
    <Shell
      user={user}
      settings={workspace(db, user)}
      access={{
        canSwitch: ctx.canSwitch,
        local: ctx.local,
        customers: (ctx.customers as Record<string, unknown>[]).map((c) => ({
          id: String(c.id),
          name: String(c.name),
        })),
      }}
    >
      {children}
    </Shell>
  );
}
