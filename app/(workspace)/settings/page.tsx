import { demoMode } from "@/lib/runtime";
import Link from "next/link";
import { Check, Database, ShieldCheck, Users, Warehouse } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { accountDirectory, accessHistory, workspaceAccess } from "@/lib/access";
import { getDb } from "@/lib/db";
import { PageHeading } from "@/components/ui";
import { workspace } from "@/lib/workspace";
import { carrierSummary } from "@/lib/carriers";
import { expiredUnusedQuotesReport } from "@/lib/shipping";
import { WorkspaceSettings } from "@/components/workspace-settings";
import { AccessManager } from "@/components/access-manager";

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
  const users = accountDirectory(db, user);
  const access = users ? workspaceAccess(db, user) : null;
  const quoteDiag =
    !user.customer_id && user.role === "admin"
      ? expiredUnusedQuotesReport(db)
      : null;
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
              <dd>Cloudhandz Logistics Solutions Pvt Ltd</dd>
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
              <dt>Environment</dt>
              <dd>{demoMode() ? "Local demo" : "Release"}</dd>
            </div>
            {quoteDiag && (
              <div>
                <dt>Expired unused quotes</dt>
                <dd>
                  {quoteDiag.expired_unreferenced_count} unreferenced expired
                  snapshot{quoteDiag.expired_unreferenced_count === 1 ? "" : "s"}
                  {quoteDiag.oldest_expires_at
                    ? ` (oldest expired ${Math.floor(quoteDiag.oldest_age_ms / 3600_000)}h ago)`
                    : ""}{" "}
                  · Read-only diagnostic (cleanup disabled pending retention
                  policy)
                </dd>
              </div>
            )}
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
            customers={access.customers}
            initialHistory={accessHistory(db, user)}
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
