# P1 | Order accuracy release report

19 December 2026 · Local release · Base `cb55cfe` · Codex Step 1 `be09f5b` · Antigravity Step 2 `0c7c3f1`

## Scope

Codex verified the Step 2 commit against the handoff before starting Step 3. The phase covers local order entry, bulk preview, commit and recovery. SQLite schema and live carrier configuration are unchanged. Tests used disposable databases and synthetic records. No deployment or customer migration was performed.

## Acceptance evidence

| Check | Observed result |
|---|---|
| Source reconciliation | 255 data rows yielded 254 orders, 255 items, 255 boxes and 2,705,000 paise. Data rows 1 and 251 shared an order ID and retained sheet positions 2 and 252. A repeat preview found all 254 existing orders. |
| Rejection and retries | Conflicting destinations, payments, package details and values, invalid units and stale pickup revisions were rejected. Failed groups produced no partial orders. A lost response linked the scoped existing order. Another customer could reuse the same references without seeing the first order. |
| Capacity boundary | A separate in-memory run through the planner and importer previewed, saved and retried 5,000 synthetic orders in 20 batches. Final count 5,000, total 499,500,000 paise. A 0.2 m length converted to 20 cm. Tests reject 5,001 rows, 101 items, 21 boxes and a group exceeding the UTF-8 payload budget. |
| Chrome, 320 and 1366 px | Fresh production build with a temporary local database. Keyboard navigation preserved both drafts. A late generation response after a customer switch left the typed reference intact. Blank lines preserved physical CSV row positions. Confirmation was required to save two valid rows out of three. Only those two reached the write endpoint, producing one order, one package and 199,800 paise. Re-preview linked the existing order. No page overflow at either width after the breadcrumb fix. |

## Reproduction and review

Use the phase close commands in [the roadmap](../production-roadmap-antigravity.md). The committed regression fixtures are in `tests/orders.test.ts` and `tests/p1-import-regression.test.ts`. The additional Chrome and 5,000-order runs were local checks. Repeat with the bulk sample, distinct order and parcel IDs and a synthetic pickup location.

- Clean locked dependency installation, TypeScript, production build, HTTP checks, performance script and Git whitespace checks succeeded. The isolated copy inside the workspace triggered a Next.js multiple-lockfile warning. No app dependency was added.
- 82 automated tests, 80 passed and two POSIX permission checks skipped on Windows. HTTP coverage included admin, operator, viewer and unauthenticated flows.
- Benchmark with 10,000 orders, 20,000 shipments, 100,000 tracking events and five concurrent users measured 57 ms maximum for the order list and 451 ms for the dashboard. This single local measurement is insufficient for production capacity approval.
- Ponytail guided reuse of the existing transaction helper, grouped import planner and per-user mapper storage. No new service or database migration.
- CodeRabbit Step 1 reported zero confirmed findings. Step 2 reported three major and seven minor findings. Step 3 addressed the confirmed-only write set, stale preview state, generation lock, keyboard tabs, correction headings and mapping, package measurements, physical CSV lines, grouping instructions and filter controls.
- The five Step 2 questions were checked against the write filter, saved mapping JSON, metric conversion, duplicate retry planning and an explicit nonempty preview-key assertion. The integrated review raised four minor findings. Follow-up tests cover leading-dot measurements, invalid response rows, long generated descriptions and partial database failure. After the integrated review and follow-up fixes, the last incremental review was rate-limited. The user deferred further CodeRabbit checks until after P5.
- A forced SQLite failure on order two of three returned the first saved ID, an interrupted second order and an unattempted third. Exactly one order persisted. Retrying ungrouped duplicate rows in Chrome preserved the duplicate rejection.
- The seven integrated questions were checked against grouping before batching, the 60-field mapping cap (grouping metadata now excluded), preview array length, parcel persistence, required HTTP preview keys, optional HSN mapping and the request byte budget.

- The next CodeRabbit pass identified two major and two minor issues. The planner and server now count duplicate rows in parcel conflicts, and the browser stops on a structured interruption. Whole decimal quantities are accepted. All repeated box measurements go through the same validator. Pickup revisions are read before validation so a concurrent edit invalidates the preview on commit.
- In a 251-order Chrome rehearsal, a forced failure on the second order of the first 250-row request preserved the first order and stopped the remaining request. A saved mapper retained its disabled grouping choice after reload.

## Operational limits

A batch contains complete orders. The server cannot detect rows withheld before preview, so other clients must group the entire file as the Avon planner does. An existing reference identifies a conflict for review and does not certify identical contents. International rows require HS/HSN data. Add or map an HSN column alongside the 71-column template. Long generated descriptions summarize remaining items, so enter precise parcel contents for customs. Local carrier responses remain simulated. Reference parity outside the audited flows remains unverified.

If reverting, stop imports, back up local data and revert the phase changes together in a reviewed commit. Code rollback does not undo saved orders. Reconcile any affected records by customer and reference. Keep P2 pending separate authorization.
