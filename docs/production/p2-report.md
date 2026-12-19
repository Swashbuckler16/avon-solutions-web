# P2 | Staff and customer access verification

Codex closed the integrated review of Step 1 `b81e118` and Antigravity Step 2 `d46a98e` on `codex/prod-p2` against main `0b569ef`. Local acceptance passed with synthetic records. No external delivery, payment, hosting or carrier connection was exercised.

## Permission results

Each row passed against the [access contract](p2-access.md). The cells record the scope allowed. Other operations in that row are denied. “Own” limits access to the active business. Switched staff have customer operator permissions even when the original account is an administrator. Signed-out and disabled users have no workspace access.

| Action | Admin | Staff operator | Staff viewer | Customer operator / switched | Customer viewer |
|---|---|---|---|---|---|
| Dashboard, lookup, orders and shipments | Read all | Read all | Read all | Read own | Read own |
| Orders, imports, edits, holds, cancellations | Write all | Write all | Read | Write own | Read own |
| Customer directory | Manage | Manage | Read | Read own | Read own |
| Warehouses | Manage | Manage | Read | Manage own | Read own |
| Rates, simulated booking, returns and cancellation | Operate | Operate | Read | Operate own | Read own |
| Labels, waybills and proof documents | Generate/read | Generate/read | Read | Generate/read own | Read own |
| Proof upload and exception requests | Write | Write | Read | Write own | Read own |
| Tracking replay, return QA, proof review and exception closure | Operate | Operate | Read | Read own | Read own |
| Freight and reconciliation | Manage | Manage | Read | Read own | Read own |
| Feedback | Write | Write | Read | Write own | Read own |
| Order CSV and live CSV/XLSX | All | All | All | Own | Own |
| Saved reports and local jobs | Self + scope | Self + scope | Read own runs | Self + scope | Read own runs |
| Carrier and channel configuration writes | Yes | No | No | No | No |
| Name, theme and density | Self | Self | Self | Self | Self |
| Branding changes and account directory | Yes | No | No | No | No |
| Invite, reset, role changes, disable and enable | Others | No | No | No | No |
| Customer switching | Enter/leave | Enter/leave | No | Switched staff may leave | No |
| Live booking, delivery and payments | No | No | No | No | No |

Evidence combines route and UI review with automated checks in [matrix tests](../../tests/p2-matrix.test.ts), [access tests](../../tests/p2-access.test.ts) and [HTTP checks](../../scripts/http-check.ts). The browser walkthrough sampled flows across roles. It did not click every role/action combination. No cross-customer records appeared in the tested views, downloads or jobs.

## Reproduction and fixes

1. Run a local production build in loopback demo mode with a disposable SQLite database. As admin, choose a scope explicitly, invite a viewer, then redeem in a separate browser session. The local code is shown to the administrator and no message is sent. Release mode disables local delivery and demo credentials.
2. Use the old account revision to reset or disable after redemption. Previously the stale form remained open. A conflict now closes the action and refreshes the account list. Select again and confirm. Disabling invalidates the existing session, which returns to login on focus.
3. Open a draft in a second tab. Open the switch dialog and press Escape. Focus now returns to the trigger. Reopen, choose a customer and confirm by keyboard. Verify the dashboard, selected scope and cleared draft in both tabs. Return to the workspace in both tabs. Focus checks use GET /api/access?scope for the effective user only. Navigation is guarded against competing refreshes.
4. Chrome checks passed at 320 and 1366 CSS pixels. Account setup, settings and switching fit the tested widths. The walkthrough used a temporary local runner.

## Checks and limits

- Isolated installation, typecheck and production build passed. The nested build reported multiple lockfiles during root detection.
- npm test ran 88 tests. 86 passed, zero failed and two POSIX-only checks skipped on Windows. All 12 HTTP groups passed.
- Performance rehearsal used 10,000 orders, 20,000 shipments, 100,000 tracking events and five concurrent users. Sampled maxima were 642 ms for dashboard, 80 ms for orders, 121 ms for shipments, 360 ms for analytics and 137 ms for insights. Production capacity remains unmeasured.
- Ponytail review favored existing server access helpers and one scope query over a second directory or client-side permissions system. CodeRabbit remains deferred until after P5.
- Avon must confirm workspace-wide staff read access. Use customer-bound roles for single-business access. First-admin provisioning, sole-admin recovery and outbound delivery remain launch dependencies.
- Before applying migration 012, back up the prior database. For rollback, stop writes and restore the matching prior application and backup together. Verify login, customer scope and paused schedules before resuming. Do not downgrade migrated data in place.
