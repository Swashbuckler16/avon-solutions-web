# P5 release decision | 19 December 2026

| Environment | Decision | Scope and owner |
| --- | --- | --- |
| Local | Pass for rehearsal | Engineering can repeat the [runbook](p5-runbook.md) on loopback with disposable SQLite data and offline carriers. |
| Carrier sandbox | Blocked | Avon needs official Blue Dart documentation, approved test access and acceptance cases for rates, booking, documents, tracking, cancellation and reconciliation. |
| Live | No go | Avon must approve hosting, storage and database topology, workload limits, recovery objectives, monitoring, key custody, data retention, commercial terms, settlement, support and a controlled pilot. No deployment authorized. |

## Independent verification

Step 2 exercised the employee and customer journeys at `528a324`. See the [rehearsal record](p5-rehearsal-evidence.md) for restart, missing configuration, recovery, freight and COD checks. The five synthetic orders totalled 645,000 paise, including 470,000 COD. Four forward bookings and one return reconciled. Simulated charges totalled 34,500 paise. The supplied freight invoice exceeded the quote by 3,500 paise.

Step 3 used separate fresh checkouts of `fa0343c` and P4 `abcb4bc` on Windows with Node 26.13.0 and npm 11.20.0. The Step 2 changes were documentation only.

- Both checkouts passed clean npm installation and production builds. P5 passed typecheck, 102 tests, HTTP scenarios and the default performance check. Two POSIX file permission tests skipped on Windows. Engineering must repeat them on the target OS. Capacity approval remains open for the 5, 15 and 30 session measurements in [P4](p4-report.md).
- In headless Chrome at 320 CSS pixels, Orders, waybill and invoice summary fit the viewport. Tab and Enter on Skip to content reached the main target. Both documents showed a simulator reference, hid the action bar in print mode and produced A4 PDFs in memory. These spot checks leave physical printing and broader device accessibility checks to QA before pilot.
- The [customer](../guides/customer-guide.md) and [employee](../guides/employee-guide.md) guides now reflect the actual setup, recovery, proof formats and booking actions. A successful response for label or manifest parameters renders the default waybill. Avon must decide separate document requirements with the carrier.

## Rollback evidence

1. Seed an isolated P4 database, create a marker order, stop writers and take a verified backup. Restore to a new path for P5, migrate to schema 014 and compare totals.
2. Create one more synthetic order and book it offline. Check readiness, sign in, open the original marker and print the new shipment documents. Drain the candidate and retain its database separately.
3. Restore the original backup to another new path using P4. Verify SQLite quick check and foreign keys, the original totals and absence of both candidate-only IDs. Start the P4 build, sign in and read the original order.

| Checkpoint | Orders | Order value in paise | Shipments |
| --- | ---: | ---: | ---: |
| P4 backup and migrated P5 copy | 49 | 9,968,050 | 39 |
| After candidate writes | 50 | 9,988,100 | 40 |
| Restored P4 | 49 | 9,968,050 | 39 |

Two runs took 1.27 and 1.29 seconds from restore through login, marker read and shutdown. Recovery ended at the backup. The one later order worth 20,050 paise and its shipment were deliberately excluded and accounted for in the separate candidate copy. No traffic resumed. The data owner must reconcile post-backup changes before reopening any real service.

## Post-P5 CodeRabbit review and retest

The committed review from `cb55cfe` through `69a3d1b` completed on main. The CLI file list matched all 105 paths in the cumulative Git diff. It returned two major and ten minor findings, plus 38 questions marked unverified. The fixes below were checked locally. The service did not review the follow-up commit.

- **Runtime** — Use **Node 26.15.1** and npm 11.20.0 for subsequent rehearsals, including rollback. The [Node release advisory](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability) supersedes the original Node pin. Earlier version numbers above describe historical measurements.
- **Booking recovery** — Submitted attempts retain their keys while the operator changes drafts. Chrome exercised a lost response, changed selection, allocation strategy and simulator behavior, confirmed a second batch and recovered the earlier shipment. Two distinct results remained. The final synthetic database contained 51 orders and 42 shipments, exactly three more shipments than the backup. P4 restored the original 49 orders and 39 shipments in 1.37 seconds including login and shutdown. This is a local observation only.
- **Minor findings** — Guarded directory refresh and cancelled exports, locked pending invite, switch and order controls, corrected incomplete address and unreadable response handling, aligned runtime instructions, timed report backoff from failure and checked every oversized import row.
- **Additional checks** — Fixed interrupted previews, visible dispatch selection, scope refresh, historical waybill handling, unresolved case priority, profile form size checks, response shutdown and scheduler test environment. Added guidance for HSN and older ZPL profiles. Report paging uses a 25-row stride with lookahead, shipment pages clamp to the last page, nested report writes use savepoints and the simulator checks pending attempt numbers. Local account setup requires demo mode.
- **Remaining verification** — The 38 questions were review prompts, not 38 confirmed failures. Engineering should exercise dropped connections during proof processing, cross-tab races and receipt recovery with any future provider before pilot. Infrastructure must set request limits and deadlines. No independent verification of every timing scenario is claimed.
- **Final checks** — Isolated Node 26.15.1 installation, typecheck, build, 103 passing tests, zero failures, two Windows skips, 13 HTTP groups, default performance check, Chrome and rollback passed. Local rehearsal remains approved. Sandbox and live remain blocked.
