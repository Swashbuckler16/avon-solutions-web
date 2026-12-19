# P2 | Account access and customer scope

Step 1 contract for Antigravity. Base `0b569ef`, branch `codex/prod-p2`. See the [production roadmap](../production-roadmap-antigravity.md) for the sequential handoff. This is local development. Release gates do not authorize public deployment.

## Access matrix

A workspace account has a null customer ID. Preserve the existing workspace-wide staff model. **Assumption for Avon to confirm** — admins and operators may work across all customers, and workspace viewers may read across them. Use a customer-bound operator or viewer when access must be limited to one business. No arbitrary multi-business staff allowlist is configured. Customer-bound admins are forbidden. The same person keeps their actual user ID when working in a selected customer context.

The table describes server permissions. Every action is also subject to record state, validation and ownership. “Own” means a single business, including the current session's selection for switched staff. “Read” includes applicable document views. A signed-out or disabled user has no workspace access.

| Resource / action | Workspace admin | Workspace operator | Workspace viewer | Customer operator or switched staff | Customer viewer |
|---|---|---|---|---|---|
| Dashboard, lookup, order and shipment lists | Read all | Read all | Read all | Read own | Read own |
| Orders, bulk import, edits, holds and cancellations | Operate all | Operate all | Read | Operate own | Read own |
| Customer directory | Read and manage | Read and manage | Read | Read own | Read own |
| Warehouses | Manage all | Manage all | Read | Manage own | Read own |
| Rates, simulated bookings, returns, cancellations | Operate all | Operate all | Read | Operate own | Read own |
| Labels, waybills and proof documents | Read and generate | Read and generate | Read | Read and generate own | Read own |
| Proof upload and exception requests | Write | Write | Read | Write own | Read own |
| Tracking replay, return QA, proof review, exception closure | Operate | Operate | Read | Read own | Read own |
| Freight and reconciliation entries | Manage | Manage | Read | Read own | Read own |
| Feedback | Write | Write | Read | Write own | Read own |
| Orders CSV and live CSV/XLSX report downloads | All | All | All | Own | Own |
| Saved reports and local jobs | Own user and scope | Own user and scope | Read own runs only | Own user and scope | Read own runs only |
| Carrier and channel configuration writes | Yes | No | No | No | No |
| Personal name, theme and density | Self | Self | Self | Self | Self |
| Brand changes and account directory | Yes | No | No | No | No |
| Invite, reset, change role, disable, enable | Other accounts | No | No | No | No |
| Switch customer | Enter or leave | Enter or leave | No | Switched staff can leave | No |
| Real payments, delivery or live booking | Unavailable | Unavailable | Unavailable | Unavailable | Unavailable |

## Session and report rules

- The session cookie resolves the actor on the server. Client-supplied roles never grant access. Entering a customer context narrows that session to customer operator permissions. A second session remains independent. Return to the workspace before entering another customer. No impersonation or transfer of an account between businesses.
- An admin cannot manage their own account through these actions. Changes to role, password, enabled state, email or account customer revoke every session and outstanding setup code for the affected user. Customer archive also revokes switched sessions. Re-enabling does not restore old sessions.
- A report definition retains its original scope, including null for workspace. Lists, edit, run, ticking and snapshot downloads require the same owner and scope. The scheduler rechecks owner availability and active business before applying the stored scope. A scope switch does not transfer previous jobs. A role change or disable pauses scheduled definitions. Restored backups clear sessions and outstanding codes and pause schedules.
- Access history stores actor ID, target ID, customer ID, action, reason and timestamp. Reasons must describe the business purpose. Never enter passwords, codes or customer records in reasons. Only workspace admins see the latest 100 events.

## HTTP contract for Step 2

Use same-origin JSON requests with the session cookie. GET `/api/access` returns `{user, canSwitch, local, customers, history}`. The user includes effective role, `customer_id` and `switched`. A switched employee sees only the selected customer and must be able to leave that context. Administrators can GET `/api/admin/users` to read `id, name, email, role, customer_id, enabled, pending, access_revision`. SQLite flags are 0 or 1.

POST `/api/access` accepts one JSON object up to 8 KB. Include a short nonempty `reason` (maximum 200 characters) for every action except redemption. For existing accounts use numeric `revision` from the most recent `access_revision`.

| action | Other fields | Expected result |
|---|---|---|
| switch | from and customer_id, each a string ID or explicit null | Updated effective user. Null is workspace. |
| invite | name, email, role, customer_id | Pending account and local setup code. Send explicit null only for workspace staff. |
| reset | id, revision | Old password and sessions invalidated immediately. New local code replaces the previous one. Also use for lost or expired invitations. |
| role | id, revision, role | Updated account. Pending users need a new setup code after a role change. |
| disable or enable | id, revision | Updated account. A pending account needs a fresh reset after enable. |
| redeem | code, password | No login required. Single use. Choose 12–256 characters. Then sign in through the existing login page. |

Invite/reset responses include `id, code, expires_at, delivery: "local_only", sent: false`. Local codes expire in 30 minutes. The server stores a digest. Show the code only to the initiating admin in the local test delivery view. Do not log it, put it in a URL, persist it in browser storage, or claim a message was sent. Recovery is admin-assisted. A signed-out user contacts an authorized administrator for identity verification. A sole administrator needs a separate recovery policy before launch. The legacy direct customer-password action remains demo-only for compatibility. Replace that UI with invitations.

Handle 400 validation, 401 expired login, 403 denied, 404 unavailable, 409 stale state and 503 delivery unavailable. After switching clear drafts, pending selections, cached report links and filters, then hard-navigate to the dashboard. Synchronize open tabs or refresh them on focus. Show the selected customer in the header, order review and export area. Keep sign-out and leave-workspace actions reachable on mobile.

## Local and release configuration

- SQLite migration 012 runs on opening an existing development database. Back up with the matching prior version first. Do not downgrade a migrated database in place. Use a disposable copy for drills.
- Local development defaults to loopback demo mode. For a local production-build rehearsal set `$env:AVON_MODE="demo"` only in that terminal. HTTP and performance checks use their own disposable databases.
- A production build defaults to release mode. Require an explicit HTTPS origin, separate AVON_DB_PATH, no AVON_DEV_PASSWORD and no seeded database. Demo seed, direct credentials and local redemption are disabled. Real delivery and first administrator provisioning remain separate pre-launch work. Do not attach a live provider in Step 2.
- Run `npm.cmd run typecheck`, `npm.cmd test`, `npm.cmd run build`, then `npm.cmd run test:http`. Use synthetic records only. Extend the matrix with observed results in Step 2. CodeRabbit is deferred until after P5.
