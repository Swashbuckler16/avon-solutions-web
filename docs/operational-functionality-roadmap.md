# Avon Solutions | Operational functionality roadmap

**Planning only. No phase has started.** This document is the instruction set for the next five phases. Wait for Avon to authorize each phase separately.

[Ownership](#ownership) · [Target](#target) · [Working agreement](#working-agreement) · [Phase 1](#phase-1) · [Phase 2](#phase-2) · [Phase 3](#phase-3) · [Phase 4](#phase-4) · [Phase 5](#phase-5) · [Phase close](#phase-close) · [Handoff](#handoff)

## Ownership

| Phase | Sole implementation owner | Deliverable | Scored checks |
|---|---|---|---:|
| 1 | Antigravity | Find, inspect and group orders and shipments | 12 |
| 2 | Antigravity | Prepare accurate orders and dispatch in batches | 12 |
| 3 | Antigravity | Produce warehouse documents, manage handover and enroll external shipments | 11 |
| 4 | Codex | Audit and repair Phases 1–3, then complete exceptions, returns and tracking visibility | 8 |
| 5 | Codex | Finish reporting and communications, resolve remaining defects and verify the complete journey | 7 |

**Antigravity means Neon and Hydrogen operating as one team.** Codex provides these instructions in advance. Antigravity implements, tests, reviews, commits and pushes each of the first three phases. Codex takes over after the Phase 3 handoff and owns every remaining correction, including defects originating in Phases 1–3. No simultaneous work and no mid-phase interleaving.

This is a new operational cycle. The earlier production P1–P5 roadmap is historical context. Use this ownership order for the new cycle, retaining the repository’s engineering safeguards. Avon may authorize an earlier Codex intervention if Antigravity is blocked. In that case record the exact checkpoint and stop before switching owners.

## Target

Aim for **90–95% local operational coverage** against the [20 December comparison](eshipz-avon-parity-2026-12-20.md). The planning baseline was `dec9238`. The reference audit may exist only on the original workstation. This plan includes the tasks and pass conditions so it can be handed over independently.

**Score = passed local checks ÷ 50 × 100.** Each numbered check in the phase tables counts once. The minimum is **45/50 (90%)**. Aim for **48/50 (96%)** to clear the upper target because 95% falls between two whole checks. Continue through all planned work even if the minimum is reached early. Report every outstanding item.

- Freeze these 50 checks before implementation. Record a fresh baseline in Phase 1. The earlier 43/56 figure included partial and simulated features and cannot serve as the starting pass rate.
- Pass only when the specified local behavior works, evidence is recorded and the relevant permission and error paths pass. Partial, failed, blocked and untested checks each score zero. Existing features must be demonstrated again. A visible button alone earns no credit.
- The ID is the original audit row. Some rows have a narrower local outcome here. For example, check 35 tests a pickup request lifecycle with a simulated response. Only an acknowledged carrier call could prove a real pickup. Record the local result and the external dependency separately.
- **Excluded from the denominator** are six external outcomes (2 identity provider and account recovery delivery, 24 live quotes, 25 real booking and cancellation, 39 live tracking synchronization, 47 real reverse bookings, 52 live store synchronization) and four reference uncertainties (49 premium POD, 50 restricted settings, 55 postpaid/COD settlement, 60 Hawk Eye). Retest the existing local substitutes and manual POD separately. Do not silently add credit or remove checks.
- This measures a defined sample of operator tasks. It cannot certify full eShipz equivalence, engineering effort, commercial readiness or availability of any carrier.

**Mandatory gates.** Even a perfect score cannot clear an unresolved customer isolation failure, incorrect money or quantities, duplicate active booking, invented provider confirmation, loss of history, failed restore, or broken core dispatch journey. Record the result as blocked until corrected and retested.

## Working agreement

1. Read `AGENTS.md`, this plan and the previous handoff. Check the current branch, working tree, base commit and remote before editing. Existing unrelated files stay untouched. Use the same checkout or transfer the exact pushed revision. Reconcile mismatches first.
2. Keep SQLite. PostgreSQL is a candidate. Preserve existing data through numbered migrations, test upgrades against disposable copies and keep database-specific operations in the data layer. No database switch, hosting, deployment or external service connections.
3. Keep the current Avon design and original assets. Use the observed eShipz workflow as a reference. Reuse the existing forms, services, audit trail, reports, offline provider and validation. Apply Ponytail throughout. Avoid parallel implementations of booking, tracking or authorization.
4. Use synthetic data, including two customers with overlapping references. Test staff admin, operator, viewer, customer operator, customer viewer and staff switching customer. Enforce scope on the server for every read, write, download, bulk job and cached selection. A newly added control must support keyboard use, mobile layouts, empty states, errors and safe retries.
5. Keep existing simulator, fixture and new tracking-only records distinguishable. No real credentials, API calls, emails, messages, customer data, recordings or proprietary materials in commits. Blue Dart remains the first future integration. Do not invent its API fields or promise serviceability.
6. Every owner fixes failures found during their own work. Log any remaining discrepancy with a reproducible example. Do not pass unresolved critical defects to the next phase as completed work. Use the phase-close procedure below, return a private handoff and stop.

## Phase 1

**Antigravity · Worklists, navigation and trip management**

Start with `components/shell.tsx`, `app/(workspace)/dashboard/page.tsx`, `app/(workspace)/orders/page.tsx`, `components/order-list.tsx`, `components/shipment-worklist.tsx`, `lib/orders.ts` and `lib/shipping.ts`.

1. Record the baseline and protect current sign-in, scope switching and saved preferences. Define one consistent set of filters for each list, its count, pagination and export. Use India business dates consistently with documented UTC boundaries.
2. Add customer-scoped trip records, membership and indexed lookup. Keep trips distinct from signed warehouse manifests. Define how a held, cancelled or already booked order affects membership.
3. Build the queue toolbar, paste-many search, saved columns, status presets and shipment preview. Link dashboards and shortcuts to real destinations. Hide unfinished shortcuts until their target exists.
4. Handoff the filter names, trip membership rules, selection limits and drawer navigation contract for later phases.

| ID | Pass condition |
|---:|---|
| 1 | Staff and customer sign-in, logout, scoped sessions and read-only restrictions still work. |
| 3 | Sidebar, breadcrumbs, theme and customer scope work at narrow and desktop widths. |
| 4 | Date-scoped shipment, delivery, NDR and NPR cards open matching queues with reconcilable totals. |
| 5 | Role-aware shortcuts reach order upload, shipment creation, tracking enrollment and NDR. Recheck tracking after Phase 3. |
| 6 | New, unprocessed, cancelled, shipped, all and COD presets are selectable and restorable through navigation. |
| 7 | Order column preferences survive reload for the correct user. |
| 8 | Combine source, destination, SKU, sender/receiver, store, tags, payment and dates. Results agree with exports. |
| 9 | Paste order IDs or trip IDs, identify duplicate, missing and ambiguous references and prevent cross-customer disclosure. |
| 10 | Preserve explicit selection across pages, review eligible merge candidates and show per-row outcomes. Connect to the Phase 2 booking flow before final credit. |
| 26 | Group in-process shipments and retain explicit delivered, RTO, cancelled and detailed status queues. |
| 27 | Shipment filters include multi-AWB, source, payment, ETA, attempts, tags, substatus, label and manifest state. Persist chosen columns. Complete dependent filters in Phase 3. |
| 28 | AWB drawer shows details, tracking and scoped notes. Previous/next and closing preserve filters, scroll and page. Retain full-page links. |

**Prove it.** Search 60 references spanning pages, one duplicate, an unknown ID and a shared reference. Switch customers with a selection open. No stale selection may act under the new scope. Reconcile dashboard, list and export totals. Mark dependent checks pending with the destination phase.

**Paste into Antigravity only after Phase 1 approval**

> Codex has stopped. You own Operational Phase 1 only. Read this roadmap and AGENTS.md. Verify the starting revision, establish the 50-check baseline, implement Phase 1 in order, run its tests and phase close, then return the private handoff and stop. Do not begin Phase 2.

## Phase 2

**Antigravity · Order accuracy, reusable setup and batch shipping**

Start with `components/operations-forms.tsx`, `components/order-import.tsx`, `components/dispatch-workbench.tsx`, `components/shipping-controls.tsx`, `lib/orders.ts`, `lib/imports.ts`, `lib/dispatch.ts`, `lib/rate-cards.ts` and `lib/operations.ts`.

1. Add reusable address roles, box profiles and customer SKU classifications. Preserve manually entered values when no default applies. Keep historical bookings unchanged when a default changes.
2. Extend order records, editor, import mappings, exports, review and shipment snapshots together. Migrate existing single invoices without losing dates, values or identifiers. Use integer paise and explicit measurement units.
3. Connect Phase 1 selection to a draft composer. Allow one or several shipment cards, per-card corrections, bulk updates and manual or rule-assisted choices. Keep an underlying draft/order for every shipment. Do not build a second direct bulk shipment spreadsheet importer.
4. Revalidate order, warehouse, rules and estimates on confirmation. Preserve idempotency and reconcile uncertain attempts before repeating. Hand off frozen shipment data and the batch outcome format.

| ID | Pass condition |
|---:|---|
| 11 | Create a domestic prepaid or COD order with correct totals, address confirmation and unique references. |
| 12 | Capture seller and recipient details, item weights and dimensions separately from measured parcel dimensions. |
| 13 | Multiple invoices and associated e-waybill details survive editing, import, export and booking. Amounts reconcile exactly. |
| 14 | Existing mapped XLSX/CSV/TSV import limits, validation, row feedback and safe retries still work with the new fields. |
| 15 | Clone, split and merge eligible orders without duplicate AWBs, reused e-waybills, lost value or broken lineage. Reject ambiguous invoice allocation. |
| 16 | Pickup, delivery and return-to-origin addresses support distinct defaults, contact details and authorized overrides. |
| 17 | Named package types, dimensions, tare and default box selection are reusable and editable. |
| 18 | Customer-specific SKU-to-HSN mapping supports overrides, conflict reporting and import preview. |
| 19 | Prioritized box and pickup rules explain matches, ownership and conflicts. Reject changes made after preview. |
| 20 | Carrier proposals support PIN, invoice value, pickup, payment, weight and ordered fallbacks. Show estimate provenance and manual override. |
| 21 | Search new and held orders. Require explicit release of a held order before booking. |
| 22 | Single and multi-card drafts allow additional shipments, bulk edits, review and correction without losing valid data. |

**Prove it.** Process ready, held, stale-pickup and oversize orders together. Simulate a lost response, refresh and retry. Confirm one receipt per successful shipment. Compare manually entered and imported versions of the same synthetic order. Recheck ID 10.

**Paste into Antigravity only after Phase 2 approval**

> Codex remains stopped. Verify the Phase 1 handoff and pushed SHA. Complete Operational Phase 2 only, including the Phase 1 batch selection link, migration checks, tests and phase close. Return the private handoff and stop before Phase 3.

## Phase 3

**Antigravity · Warehouse handover, documents and external tracking**

Start with `app/(workspace)/shipments/[id]/documents/page.tsx`, `components/shipment-worklist.tsx`, `lib/barcode.ts`, `lib/dispatch.ts`, `lib/shipping.ts` and `lib/shipping-format.ts`.

1. Finish the order-first batch flow. Build documents from immutable snapshots. Record who generated which version and when. A document download does not prove physical printing or pickup.
2. Create handover batches by customer, carrier account, origin and pickup date. Add manifest numbering, membership, freezing, reprinting, voiding and replacement history. Allow a pickup request against an eligible batch.
3. Separate **Upload Tracking** (register an existing external AWB) from **Update Tracking** (add events). Use carrier, account and customer scope when matching. Never create an unintended booking or charge.
4. Extend the event timeline and hand off the normalized events, pickup states, document revisions and exception triggers. Complete the Phase 1 shortcuts and filters.

| ID | Pass condition |
|---:|---|
| 23 | Mapped orders flow into dispatch review and simulated batch confirmation with per-row receipts and safe retry of failed rows. |
| 29 | Clone a shipment into a new draft without transferring AWB, receipt, scans or e-waybill. |
| 30 | Amend an e-waybill after booking with reason, date checks, version history and explicit local status. Original snapshot remains intact. |
| 31 | Generate a pickup-scoped pick list grouped by SKU with correct quantities, order references and unresolved items. |
| 32 | Print single and batch simulated labels with readable barcodes, visible test markings and reprint history. |
| 33 | Retrieve authorized invoice summaries and associated invoice references individually or in a batch. Identify summaries as such. |
| 34 | Produce separate draft declarations and numbered manifests. Block duplicate active membership and retain cancelled or replaced versions. |
| 35 | Request, reschedule, cancel or record a missed pickup locally. Distinguish simulated acknowledgement from request submission. Missed pickups feed NPR. |
| 36 | Enroll tracking-only AWBs individually or from a mapped file with preview, duplicate detection and explicit ownership. No booking is created. |
| 37 | Import scans for existing and tracking-only records. Reject ambiguous matches, invalid dates and unauthorized rows. Preview has no side effects. |
| 38 | Represent pickup registration, picked-up, transit, out for delivery, delivery, exceptions and RTO substages with original reason and timestamps. Preserve terminal states. |

**Prove it.** Reprint an already manifested label, void a manifest, replace one parcel, amend an e-waybill and miss a pickup. Enroll the same number under two carriers, import a duplicate and a late scan, verify history and exact counts. Recheck IDs 5 and 27. Include a consolidated Phase 1–3 issue list and all three commit ranges for Codex.

**Paste into Antigravity only after Phase 3 approval**

> Codex remains stopped. Verify the Phase 2 handoff and pushed SHA. Complete Operational Phase 3 only. Recheck outstanding Phase 1–2 links, test and close the phase, then give Avon a consolidated three-phase handoff for Codex. Stop completely. Do not begin Phase 4.

## Phase 4

**Codex · Independent review and repairs, then delivery operations**

Start with the three Antigravity handoffs, their actual Git diffs, `lib/operations.ts`, `lib/shipping.ts`, `components/operations-controls.tsx`, and the exceptions, returns and POD pages.

1. **Review before adding features.** Verify the three remote revisions and inspect all changes from the operational starting SHA through Phase 3. Reproduce the 35 earlier checks against fresh and upgraded disposable databases. Review unresolved CodeRabbit items, role isolation, cross-page selection, monetary rounding, stale previews, duplicate retries, migration integrity, mobile layouts and print output.
2. **Codex owns repairs.** Record each defect with severity, source phase, reproduction, expected result, repair and regression test. Fix outstanding defects from all three phases, including promised cross-phase links. Keep repair commits distinct from new feature commits. Resolve critical blockers before proceeding. Carry any external limitation explicitly into the final report.
3. Connect tracking and pickup events to queues. Keep a local request, simulated acknowledgement and actual parcel event distinct. Implement structured corrections, bulk action previews, reverse drafts and quality review. Preserve the current full-return guard. Treat partial or unlinked returns as unresolved business policy until confirmed.
4. Verify private manual delivery-proof upload, review and download permissions. Do not infer premium proof capabilities from the gated reference screen.

| ID | Pass condition |
|---:|---|
| 40 | Shipment detail shows promise date, actual and chargeable weights, scan freshness, pickup reference, attempts and reasons. Unknown fields stay unknown. |
| 41 | Failed delivery (NDR) and failed pickup (NPR) create separate scoped cases exactly once, including under event replay. |
| 42 | Action required, requested, picked up, delivered and RTO breakdowns link to consistent records. Show ageing and follow-up dates. |
| 43 | Address or phone corrections require authorization, reason, review and stale-edit protection. Protect personal details from unrelated users and logs. |
| 44 | Reattempt and RTO requests expose pending, simulated acceptance, refusal and retry outcomes. Closing a case never fabricates a delivery scan. |
| 45 | Bulk action files support preview, per-row validation, revision checks and receipts. Replaying the file cannot duplicate actions. |
| 46 | Eligible delivered shipments open an editable reverse draft with correct address roles and clear eligibility reasons. Enforce one active full return. |
| 48 | Receipt precedes quality acceptance or rejection, with reason, reviewer, history and QA filters. Cancellation restores eligible records. |

**Prove it.** Race two edits to a failed delivery, submit a duplicate retry, simulate a refused correction and process a return with private proof. Confirm case histories and role permissions. Supply the repaired 35-check matrix, eight new results and outstanding issues.

**Resume prompt for Codex after Phase 4 approval**

> Antigravity has stopped. Verify all three handoffs and GitHub revisions. Independently review and repair Phases 1–3 before implementing Operational Phase 4. Own all corrections, run the phase close and return a private handoff. Stop before Phase 5.

## Phase 5

**Codex · Analytics, customer communication and final acceptance**

Start with `lib/reports.ts`, `lib/performance.ts`, `lib/reconciliation.ts`, `lib/carriers.ts`, analytics, integrations, insights and the existing scheduler.

1. Derive every metric from scoped operational records. Use a consistent timezone, date basis, filters and status definitions across dashboard, list, saved report and export. Keep unknown or unavailable metrics explicit.
2. Complete local tracking views, event preferences and notification previews. Keep the worker offline and make retries idempotent. Do not expose the local server to the internet.
3. Run the complete audit across all five phases. Fix every remaining reproducible in-scope defect, including any Phase 1–3 regression. Review the cumulative diff with CodeRabbit, verify each relevant finding, rerun checks and report any review blocker truthfully.
4. Publish the final evidence report in the repository as part of the phase close. Include the score by phase, a row for each ID, initial and final results, unresolved decisions, external dependencies and release blockers. Keep private handoffs separate.

| ID | Pass condition |
|---:|---|
| 51 | Carrier configuration and readiness checks show account scope, missing prerequisites and disconnected status. No stored profile is treated as proof of live access. |
| 53 | A revocable, expiring tracking link works on loopback with only permitted milestones. Reject expired or revoked links. No staff page, unrelated record or secret is exposed. |
| 54 | Local notification preferences, opt-out, templates and deduplicated outbox entries work. Preview, queued and simulated delivery are distinct. |
| 56 | Overview, shipments, orders, NDR and NPR have consistent date filters and drill-downs. Reconcile carrier, geography, weight, payment and delivery metrics. |
| 57 | Freight discrepancies, dispute outcomes and feedback/NPS totals reconcile against controlled samples, including missing responses. |
| 58 | CSV and XLSX exports, immutable snapshots, retry history and recurring schedules survive restart with no duplicate outputs. |
| 59 | Builder supports creation versus delivery date, source, ID lists, customer and recipient preview. Verify the local email outbox without sending. |

### Final demonstration and acceptance

Run one uninterrupted shift with synthetic data. Record expected and actual results at each checkpoint.

1. Sign in as staff. Switch customer, prepare pickup and box defaults, import a mixed batch and add a manual prepaid and COD order. Verify a second customer cannot see them.
2. Find the batch by trip and pasted IDs. Review allocation, reject a stale quote, confirm corrected rows and recover a lost booking response. Verify exactly one active shipment per successful order.
3. Pick, label, manifest and request a simulated pickup. Amend one reference, reprint and reconcile the handover. Confirm no duplicate receipt or manifest entry.
4. Enroll an external AWB, post scans, trigger NPR and NDR, correct a contact and retry. Confirm a late event cannot reverse delivery. Process a full return, QA and proof review.
5. Check a customer tracking link, revoke it, generate local notifications, compare analytics with exported rows across midnight in India and verify report recovery after restart.
6. Restore a disposable backup and compare IDs, quantities, monetary totals, active bookings, event history, permissions and queued work. Measure 5, 15 and 30 synthetic sessions using the existing workload tools. Report timings, errors and test conditions separately. Capacity approval is still open.

**Resume prompt for Codex after Phase 5 approval**

> Verify the Phase 4 close. Complete Operational Phase 5, retest all 50 checks and mandatory gates, fix remaining in-scope issues across Phases 1–5 and submit the final scorecard. Commit and push reviewed work, verify GitHub and stop. No hosting, database switch or live integration.

## Phase close

Apply these steps after each authorized phase. The phase owner carries them out.

1. Update a shared, sanitized scorecard in `docs/operational-scorecard.md` during development. For each ID record baseline, current result, evidence, test data description, owner, remaining gap and retest phase. Include deferred dependencies rather than hiding them. The plan itself creates no scorecard or tasks in the app.
2. Run type checking, unit and integration tests, production build and HTTP checks in an isolated copy with synthetic databases. Use a separate local port. Verify migration, restore and rollback when storage changes. Never reset the working database.

```powershell
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run test:http
npm.cmd run test:performance
```

3. Exercise the phase journey in a browser, including failure, keyboard, narrow-screen and dark-mode states. Check the exact customer-switch, refresh and retry behavior. Retain only sanitized test evidence. Use Ponytail for local review and CodeRabbit on each phase diff. If a tool is unavailable, disclose the blocker and keep review pending for Codex. Do not claim a skipped check passed.
4. Review the diff and staged files. Exclude unrelated work, secrets, data, recordings, generated logs and private handoffs. On the agreed branch, use focused commits, push the completed phase to GitHub and compare `git rev-parse HEAD` with `git ls-remote origin refs/heads/<branch>` using the actual branch name. Record whether main contains the change. Never force-push or merge unrelated work. A blocked run is a checkpoint, not a completed phase.
5. Send Avon the private handoff below in chat. Stop until the next phase is authorized. No deployment or real carrier activity follows from a successful phase.

## Handoff

Copy into chat after each phase. Do not commit this filled-in handoff.

```text
Operational phase and owner
Base SHA, branch, delivered SHA, verified GitHub SHA and main status
Changed screens, data contracts and migrations
Demonstration steps with synthetic inputs and expected outcomes
Check IDs passed, pending, failed or blocked and reasons
Commands, results, skips, browser evidence and review status
Known defects, reproduction, severity, rollback and required corrections
Next owner, exact starting point and dependencies
Confirmation that work has stopped
```
