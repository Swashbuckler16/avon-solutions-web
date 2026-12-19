"use client";
import { useRef, useState } from "react";
import Link from "next/link";
import {
  Check,
  Copy,
  KeyRound,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserPlus,
  X,
} from "lucide-react";
import {
  AccessApiError,
  fetchAccessContext,
  fetchAdminUsers,
  postAccess,
  type AccessCustomerOption,
  type AccessHistoryEntry,
  type AdminUserRecord,
  type IssuedAccessCode,
} from "@/lib/access-client";

type AccountActionKind = "role" | "reset" | "disable" | "enable";

type PendingAction = {
  account: AdminUserRecord;
  kind: AccountActionKind;
  nextRole: "admin" | "operator" | "viewer";
  reason: string;
};

type IssuedBanner = IssuedAccessCode & {
  email: string;
  name: string;
  purpose: "invite" | "reset";
};

function formatTime(ms: number) {
  try {
    return new Date(ms).toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return String(ms);
  }
}

export function AccessManager({
  currentUserId,
  localMode,
  initialUsers,
  customers,
  initialHistory,
}: {
  currentUserId: string;
  localMode: boolean;
  initialUsers: AdminUserRecord[];
  customers: AccessCustomerOption[];
  initialHistory: AccessHistoryEntry[];
}) {
  const [users, setUsers] = useState<AdminUserRecord[]>(initialUsers);
  const [history, setHistory] = useState<AccessHistoryEntry[]>(initialHistory);
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteCustomer, setInviteCustomer] = useState("");
  const [inviteRole, setInviteRole] = useState<"admin" | "operator" | "viewer">(
    "operator",
  );
  const [inviteReason, setInviteReason] = useState("");
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(
    null,
  );
  const [issued, setIssued] = useState<IssuedBanner | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");

  const customerNameById = new Map(customers.map((c) => [c.id, c.name]));
  const userLabelById = new Map(
    users.map((u) => [u.id, `${u.name} (${u.email})`]),
  );

  function handleApiError(err: unknown) {
    if (err instanceof AccessApiError) {
      if (err.status === 401) {
        window.location.assign("/login?error=expired");
        return;
      }
      setError(err.message);
      if (err.status === 409) {
        setPendingAction(null);
        setError("The directory changed. Review the refreshed account and choose the action again.");
        void refreshAll();
      }
      return;
    }
    setError("Account request failed. Reload and try again.");
  }

  const refreshSequence = useRef(0);
  async function refreshAll() {
    const sequence = ++refreshSequence.current;
    try {
      const [nextUsers, ctx] = await Promise.all([
        fetchAdminUsers(),
        fetchAccessContext(),
      ]);
      if (sequence !== refreshSequence.current) return;
      setUsers(nextUsers);
      setHistory(ctx.history);
    } catch (err) {
      if (sequence === refreshSequence.current) handleApiError(err);
    }
  }

  async function submitInvite(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setStatus("");
    setIssued(null);
    setCopied(false);
    setBusy(true);
    try {
      if (!inviteCustomer) throw new AccessApiError("Select an account scope.", 400);
      const customer_id = inviteCustomer === "workspace" ? null : inviteCustomer;
      const role = customer_id && inviteRole === "admin" ? "operator" : inviteRole;
      const result = await postAccess<IssuedAccessCode>({
        action: "invite",
        name: inviteName.trim(),
        email: inviteEmail.trim(),
        role,
        customer_id,
        reason: inviteReason.trim(),
      });
      setIssued({
        ...result,
        email: inviteEmail.trim().toLowerCase(),
        name: inviteName.trim(),
        purpose: "invite",
      });
      setInviteName("");
      setInviteEmail("");
      setInviteCustomer("");
      setInviteRole("operator");
      setInviteReason("");
      setStatus(
        "Pending account created. Hand the local setup code below to the user privately (no email was sent).",
      );
      await refreshAll();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  }

  async function submitRowAction(e: React.FormEvent) {
    e.preventDefault();
    if (!pendingAction) return;
    setError("");
    setStatus("");
    setIssued(null);
    setCopied(false);
    setBusy(true);
    const { account, kind, nextRole, reason } = pendingAction;
    try {
      const payload: Record<string, unknown> = {
        action: kind,
        id: account.id,
        revision: account.access_revision,
        reason: reason.trim(),
      };
      if (kind === "role") payload.role = nextRole;
      const res = await postAccess<IssuedAccessCode | { id: string; updated: true }>(
        payload,
      );
      if ("code" in res && kind === "reset") {
        setIssued({
          ...res,
          email: account.email,
          name: account.name,
          purpose: "reset",
        });
        setStatus(
          `Password and active sessions invalidated for ${account.email}. Hand the new local recovery code below to the user privately.`,
        );
      } else if (kind === "role") {
        setStatus(
          `Updated ${account.email} to ${nextRole}. Active sessions were revoked and schedules paused.${
            account.pending
              ? " Issue a fresh reset code so this pending user can complete setup."
              : ""
          }`,
        );
      } else if (kind === "disable") {
        setStatus(
          `Disabled ${account.email}. Active sessions and pending setup codes were revoked immediately.`,
        );
      } else {
        setStatus(
          `Enabled ${account.email}. Old sessions stay revoked; issue a reset code if the user needs recovery.`,
        );
      }
      setPendingAction(null);
      await refreshAll();
    } catch (err) {
      handleApiError(err);
    } finally {
      setBusy(false);
    }
  }

  const allowedInviteRoles: ("admin" | "operator" | "viewer")[] = inviteCustomer !== "workspace"
    ? ["operator", "viewer"]
    : ["admin", "operator", "viewer"];

  return (
    <div className="access-manager">
      {!localMode && (
        <div className="alert alert-error" role="alert">
          <ShieldAlert size={18} />
          <span>
            Invitations and password resets require a delivery service. You can still change roles and enable or disable accounts.
          </span>
        </div>
      )}

      {error && (
        <div className="alert alert-error" role="alert">
          <ShieldAlert size={17} />
          <span>{error}</span>
        </div>
      )}
      {status && (
        <div className="alert alert-success" role="status">
          <Check size={17} />
          <span>{status}</span>
        </div>
      )}

      {issued && (
        <section
          className="local-delivery-box"
          role="region"
          aria-label="Local test delivery code"
        >
          <div className="local-delivery-head">
            <div>
              <span className="delivery-pill">
                LOCAL TEST DELIVERY · NOT SENT
              </span>
              <h3>
                One-time {issued.purpose === "invite" ? "setup" : "recovery"}{" "}
                code for {issued.name} ({issued.email})
              </h3>
            </div>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                setIssued(null);
                setCopied(false);
              }}
            >
              <X size={15} /> Clear from screen
            </button>
          </div>
          <p className="muted">
            <strong>delivery:</strong> <code>{issued.delivery}</code> ·{" "}
            <strong>sent:</strong> <code>{String(issued.sent)}</code> ·{" "}
            <strong>expires:</strong> {formatTime(issued.expires_at)} (30 min).
            Shown once only to you; never saved in browser storage or URLs. Hand
            this code privately to the user so they can set a password at{" "}
            <Link href="/setup" className="text-link">
              /setup
            </Link>
            .
          </p>
          <div className="local-code-row">
            <code className="local-code-value">{issued.code}</code>
            <button
              type="button"
              className="button button-secondary"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(issued.code);
                  setCopied(true);
                } catch {
                  setCopied(false);
                }
              }}
            >
              <Copy size={15} /> {copied ? "Copied" : "Copy code"}
            </button>
          </div>
        </section>
      )}

      {localMode && <form className="access-invite-form" onSubmit={submitInvite}>
        <div className="access-subhead">
          <h3>
            <UserPlus size={17} /> Invite workspace or customer account
          </h3>
          <p className="muted">
            Creates a pending account with a one-time local setup code instead
            of setting a direct password. Customer-bound admins are forbidden.
          </p>
        </div>
        <div className="op-grid three">
          <label className="op-field">
            Full name *
            <input
              value={inviteName}
              required
              minLength={2}
              maxLength={80}
              disabled={busy}
              placeholder="e.g. Priya Nair"
              onChange={(e) => setInviteName(e.target.value)}
            />
          </label>
          <label className="op-field">
            Work email *
            <input
              type="email"
              value={inviteEmail}
              required
              maxLength={160}
              disabled={busy}
              placeholder="user@shop.example"
              onChange={(e) => setInviteEmail(e.target.value)}
            />
          </label>
          <label className="op-field">
            Account scope *
            <select
              required
              value={inviteCustomer}
              disabled={busy}
              onChange={(e) => {
                const next = e.target.value;
                setInviteCustomer(next);
                if (next !== "workspace" && inviteRole === "admin") setInviteRole("operator");
              }}
            >
              <option value="">Choose who this user may work with</option>
              <option value="workspace">Workspace staff (all customers)</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  Customer: {c.name}
                </option>
              ))}
            </select>
          </label>
          <label className="op-field">
            Role *
            <select
              value={inviteRole}
              disabled={busy}
              onChange={(e) =>
                setInviteRole(e.target.value as "admin" | "operator" | "viewer")
              }
            >
              {allowedInviteRoles.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
          <label className="op-field carrier-field-span">
            Business reason * (recorded in audit history — never enter secrets)
            <input
              value={inviteReason}
              required
              maxLength={200}
              disabled={busy}
              placeholder="e.g. Onboarding warehouse operator for Shop A"
              onChange={(e) => setInviteReason(e.target.value)}
            />
          </label>
        </div>
        <div className="op-actions">
          <button className="button" disabled={busy}>
            <UserPlus size={15} />
            {busy ? "Issuing code…" : "Create invite & local code"}
          </button>
          <button
            type="button"
            className="button button-secondary"
            disabled={busy}
            onClick={() => void refreshAll()}
          >
            <RefreshCw size={15} /> Refresh directory
          </button>
        </div>
      </form>}

      {pendingAction && (
        <form className="access-action-panel" onSubmit={submitRowAction}>
          <div className="access-subhead">
            <h3>
              {pendingAction.kind === "role"
                ? `Change role for ${pendingAction.account.name}`
                : pendingAction.kind === "reset"
                  ? `Issue recovery / reset code for ${pendingAction.account.name}`
                  : pendingAction.kind === "disable"
                    ? `Disable ${pendingAction.account.name}`
                    : `Enable ${pendingAction.account.name}`}
            </h3>
            <p className="muted">
              {pendingAction.kind === "reset"
                ? "Old password, active sessions, and any earlier setup code are invalidated immediately."
                : pendingAction.kind === "role"
                  ? "Role changes revoke all active sessions and pause scheduled reports for this user."
                  : pendingAction.kind === "disable"
                    ? "Disabling revokes active sessions and pauses scheduled reports immediately."
                    : "Enabling allows sign-in again without restoring old sessions. Pending accounts still need a reset code."}
            </p>
          </div>
          <div className="op-grid">
            {pendingAction.kind === "role" && (
              <label className="op-field">
                New role *
                <select
                  value={pendingAction.nextRole}
                  disabled={busy}
                  onChange={(e) =>
                    setPendingAction({
                      ...pendingAction,
                      nextRole: e.target.value as
                        | "admin"
                        | "operator"
                        | "viewer",
                    })
                  }
                >
                  {(pendingAction.account.customer_id
                    ? (["operator", "viewer"] as const)
                    : (["admin", "operator", "viewer"] as const)
                  ).map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="op-field carrier-field-span">
              Audit reason * (required, max 200 chars, no passwords or codes)
              <input
                value={pendingAction.reason}
                required
                maxLength={200}
                disabled={busy}
                placeholder="e.g. Identity verified on phone; issuing recovery code"
                onChange={(e) =>
                  setPendingAction({ ...pendingAction, reason: e.target.value })
                }
              />
            </label>
          </div>
          <div className="op-actions">
            <button className="button" disabled={busy}>
              {busy ? "Applying…" : "Confirm change"}
            </button>
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={() => setPendingAction(null)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="table-scroll">
        <table>
          <caption className="sr-only">Workspace and customer accounts</caption>
          <thead>
            <tr>
              <th>Account</th>
              <th>Scope</th>
              <th>Role</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => {
              const isSelf = u.id === currentUserId;
              const scopeLabel = u.customer_id
                ? customerNameById.get(u.customer_id) || `Customer (${u.customer_id})`
                : "Workspace";
              const statusLabel = !u.enabled
                ? "Disabled"
                : u.pending
                  ? "Pending setup"
                  : "Active";
              return (
                <tr key={u.id}>
                  <td>
                    <strong>{u.name}</strong>
                    <div className="muted">{u.email}</div>
                  </td>
                  <td>{scopeLabel}</td>
                  <td>
                    <span className="role-pill">{u.role}</span>
                  </td>
                  <td>
                    <span
                      className={`import-badge ${
                        !u.enabled
                          ? "is-error"
                          : u.pending
                            ? "is-existing"
                            : "is-imported"
                      }`}
                    >
                      {statusLabel}
                    </span>
                  </td>
                  <td>
                    {isSelf ? (
                      <span className="muted">Another admin required</span>
                    ) : (
                      <div className="carrier-btn-group">
                        <button
                          type="button"
                          className="card-action-btn"
                          disabled={busy}
                          onClick={() =>
                            setPendingAction({
                              account: u,
                              kind: "role",
                              nextRole:
                                u.role === "operator" ? "viewer" : "operator",
                              reason: "",
                            })
                          }
                        >
                          Role
                        </button>
                        <button
                          type="button"
                          className="card-action-btn"
                          disabled={busy || !u.enabled || !localMode}
                          onClick={() =>
                            setPendingAction({
                              account: u,
                              kind: "reset",
                              nextRole: u.role,
                              reason: "",
                            })
                          }
                        >
                          <KeyRound size={12} /> Reset
                        </button>
                        <button
                          type="button"
                          className={`card-action-btn ${u.enabled ? "danger" : ""}`}
                          disabled={busy}
                          onClick={() =>
                            setPendingAction({
                              account: u,
                              kind: u.enabled ? "disable" : "enable",
                              nextRole: u.role,
                              reason: "",
                            })
                          }
                        >
                          {u.enabled ? "Disable" : "Enable"}
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="access-history-block">
        <div className="access-subhead">
          <h3>
            <ShieldCheck size={17} /> Access audit history (latest 100 events)
          </h3>
          <p className="muted">
            Records actor, target, customer scope, action, and business reason.
            Passwords and setup codes are never stored here.
          </p>
        </div>
        {history.length === 0 ? (
          <p className="muted">No access changes recorded yet.</p>
        ) : (
          <div className="table-scroll">
            <table>
              <caption className="sr-only">Access audit history</caption>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Actor</th>
                  <th>Target</th>
                  <th>Customer</th>
                  <th>Action</th>
                  <th>Reason</th>
                </tr>
              </thead>
              <tbody>
                {history.map((h) => (
                  <tr key={h.id}>
                    <td>{formatTime(h.created_at)}</td>
                    <td>{userLabelById.get(h.actor_id) || h.actor_id}</td>
                    <td>{userLabelById.get(h.target_id) || h.target_id}</td>
                    <td>
                      {h.customer_id
                        ? customerNameById.get(h.customer_id) || h.customer_id
                        : "Workspace"}
                    </td>
                    <td>
                      <code>{h.action}</code>
                    </td>
                    <td>{h.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
