import { cookies } from "next/headers";
import Link from "next/link";
import { Check, Database, ShieldCheck, Users, Warehouse } from "lucide-react";
import { COOKIE, requireUser } from "@/lib/auth";
import { can } from "@/lib/auth-core";
import { accessContext } from "@/lib/access";
import { getDb } from "@/lib/db";
import { PageHeading } from "@/components/ui";
import { workspace } from "@/lib/workspace";
import { carrierSummary } from "@/lib/carriers";
import { WorkspaceSettings } from "@/components/workspace-settings";
import { AccessManager } from "@/components/access-manager";
import type { AdminUserRecord } from "@/lib/access-client";

export default async function Settings({
  searchParams,
}: {
  searchParams: Promise<{ saved?: string; error?: string }>;
}) {
  const user = await requireUser();
  const params = await searchParams;
  const db = getDb();
  const warehouses = db
    .prepare(
      "SELECT name,city,code FROM warehouses WHERE customer_id=? OR ? IS NULL ORDER BY name",
    )
    .all(user.customer_id || null, user.customer_id || null) as {
    name: string;
    city: string;
    code: string;
  }[];
  const carriers = carrierSummary(db, user);
  const isWorkspaceAdmin = !user.customer_id && can(user.role, "manage_users");
  const users = isWorkspaceAdmin
    ? (
        db
          .prepare(
            "SELECT id,name,email,role,customer_id,enabled,access_revision,password_hash='pending' AS pending FROM users ORDER BY name",
          )
          .all() as Record<string, unknown>[]
      ).map(
        (u): AdminUserRecord => ({
          id: String(u.id),
          name: String(u.name),
          email: String(u.email),
          role: String(u.role) as AdminUserRecord["role"],
          customer_id: u.customer_id === null ? null : String(u.customer_id),
          enabled: Number(u.enabled),
          pending: Number(u.pending),
          access_revision: Number(u.access_revision),
        }),
      )
    : null;
  const token = (await cookies()).get(COOKIE)?.value ?? "";
  const access = isWorkspaceAdmin ? accessContext(db, token) : null;
  return (
    <>
      <PageHeading
        eyebrow="MAKE YOURSELF AT HOME"
        title="Workspace settings"
        description="Manage your profile and check local workspace information."
      />
      {params.saved && (
        <div className="alert alert-success" role="status">
          <Check size={18} />
          Your profile has been saved.
        </div>
      )}
      {params.error && (
        <div className="alert alert-error" role="alert">
          Use a name between 2 and 80 characters, without control characters.
        </div>
      )}
      <div className="settings-grid">
        <section className="card settings-card">
          <div className="card-heading">
            <div>
              <h2>Your profile</h2>
              <p className="muted">How you appear in this workspace</p>
            </div>
            <span className="settings-icon">
              <Users size={21} />
            </span>
          </div>
          <form action="/api/profile" method="post" className="profile-form">
            <label htmlFor="name">Display name</label>
            <input
              id="name"
              name="name"
              defaultValue={user.name}
              minLength={2}
              maxLength={80}
              required
            />
            <label htmlFor="profile-email">Email address</label>
            <input id="profile-email" value={user.email} readOnly />
            <div className="profile-role">
              <span>Workspace role</span>
              <span className="role-pill">
                {user.customer_id ? "Customer" : user.role}
              </span>
            </div>
            <p className="field-help">
              Role and email changes are managed by your administrator.
            </p>
            <button className="button">Save changes</button>
          </form>
        </section>
        <section className="card settings-card">
          <div className="card-heading">
            <div>
              <h2>Workspace details</h2>
              <p className="muted">
                Persistent local data and simulated shipping
              </p>
            </div>
            <span className="settings-icon">
              <Database size={21} />
            </span>
          </div>
          <dl className="details-list">
            <div>
              <dt>Organization</dt>
              <dd>Avon Solutions & Logistics</dd>
            </div>
            <div>
              <dt>Environment</dt>
              <dd>Local development</dd>
            </div>
            <div>
              <dt>Data source</dt>
              <dd>Persistent local records</dd>
            </div>
            <div>
              <dt>Carrier connections</dt>
              <dd>
                {carriers.activeCount > 0
                  ? `${carriers.activeCount} configured (${carriers.activeNames.join(", ")} · local vault)`
                  : "None configured"}{" "}
                ·{" "}
                <Link href="/integrations" className="text-link">
                  Configure carriers
                </Link>
              </dd>
            </div>
            <div>
              <dt>Session duration</dt>
              <dd>8 hours</dd>
            </div>
            <div>
              <dt>Current release</dt>
              <dd>Stage 7 · Local working model</dd>
            </div>
          </dl>
          <div className="notice">
            <ShieldCheck size={20} />
            <span>
              Role permissions are checked on the server. Signing out revokes
              this session immediately.
            </span>
          </div>
        </section>
      </div>
      <WorkspaceSettings
        settings={workspace(db, user)}
        admin={user.role === "admin" && !user.customer_id}
      />
      <section className="card">
        <div className="card-heading">
          <div>
            <h2>Pickup locations</h2>
            <p className="muted">
              <Link href="/warehouses">Manage pickup locations →</Link>
            </p>
          </div>
          <Warehouse size={22} />
        </div>
        <div className="warehouse-grid">
          {warehouses.map((w) => (
            <article key={w.code}>
              <span className="warehouse-code">{w.code}</span>
              <h3>{w.name}</h3>
              <p>{w.city}</p>
            </article>
          ))}
        </div>
      </section>
      <section className="card team-card">
        <div className="card-heading">
          <div>
            <h2>Team, customer accounts & access history</h2>
            <p className="muted">
              Invite workspace or customer users with one-time local setup
              codes, change roles, issue recovery resets, enable/disable
              accounts, and inspect access audit history.
            </p>
          </div>
          <span className="role-pill">Admin only</span>
        </div>
        {users && access ? (
          <AccessManager
            currentUserId={user.id}
            localMode={access.local}
            initialUsers={users}
            customers={(access.customers as Record<string, unknown>[]).map(
              (c) => ({ id: String(c.id), name: String(c.name) }),
            )}
            initialHistory={(access.history as Record<string, unknown>[]).map(
              (h) => ({
                id: Number(h.id),
                actor_id: String(h.actor_id),
                target_id: String(h.target_id),
                customer_id:
                  h.customer_id === null ? null : String(h.customer_id),
                action: String(h.action),
                reason: String(h.reason),
                created_at: Number(h.created_at),
              }),
            )}
          />
        ) : (
          <div className="restricted-state">
            <ShieldCheck size={26} />
            <div>
              <h3>Administrator access required</h3>
              <p>
                {user.switched
                  ? "You are currently viewing a customer context. Return to Workspace from the top bar to manage team and customer access."
                  : "Your profile is available above. Only workspace administrators can invite users, manage roles, or view access history."}
              </p>
            </div>
          </div>
        )}
      </section>
      <p className="settings-back">
        <Link href="/dashboard">← Back to overview</Link>
      </p>
    </>
  );
}
