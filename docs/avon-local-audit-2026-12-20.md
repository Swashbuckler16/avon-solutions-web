# Avon Solutions | Local website audit and Antigravity repair guide

**20 December 2026** · Engineering handoff for Antigravity (Neon and Hydrogen working as one team)

**Follow-up review after repairs**

The findings below describe the original audit. The local fixes cover H01–H04, M01–M05 and L01–L02. For M06, Avon administrators can see expired, unused quotes in Settings. Deletion is blocked on persistent databases. Avon still needs to approve a retention period before cleanup can be enabled.

The follow-up used synthetic SQLite data and simulated carriers. The browser checks included 29 automated accessibility scans with no reported violations. These results do not establish readiness for live carrier bookings or commercial traffic.

**Original decision — Keep the workspace in local rehearsal.** Fix the four high-priority issues before employees use real shipment records. The most serious defects can change shipment data without the operator noticing. Existing automated checks passed, but they do not cover the combinations below.

[Scope and evidence](#scope-and-evidence) · [Start here](#start-here) · [High priority](#high-priority) · [Medium priority](#medium-priority) · [Low priority](#low-priority) · [Acceptance and handoff](#acceptance-and-handoff)

| ID | Priority | Problem | First place to look |
|---|---|---|---|
| H01 | High | Splitting duplicates identifiers and domestic declared value | `lib/dispatch.ts` |
| H02 | High | Merging incompatible orders silently drops shipment details | `lib/dispatch.ts` |
| H03 | High | An impossible tracking date can mark a shipment delivered | `lib/shipping.ts` |
| H04 | High | Identical order references make different customers indistinguishable in automation | `app/(workspace)/automation/page.tsx` |
| M01 | Medium | One-click waybill generation gets stuck after a recovered interruption | `lib/shipping.ts` |
| M02 | Medium | Applying a rule can use a different carrier from the preview | `lib/operations.ts` |
| M03 | Medium | A shipment already returned can still be selected for another return | `app/(workspace)/returns/new/page.tsx` |
| M04 | Medium | Dashboard rounds away paise | `app/(workspace)/dashboard/page.tsx` |
| M05 | Medium | Low text contrast across light and dark screens | `app/globals.css`, `app/avon.css` |
| M06 | Medium | Expired, unused quote snapshots accumulate indefinitely | `lib/shipping.ts` |
| L01 | Low | Dashboard uses a non-unique key for activity rows | `lib/overview.ts` |
| L02 | Low | Empty search results incorrectly suggest that there are no deliveries | `app/(workspace)/returns/new/page.tsx` |

## Scope and evidence

**Baseline.** Windows, Node 26.15.1, npm 11.21.3, local SQLite, production build in demo mode on loopback. Git base `d2fc05a872d13e2ee95ec09efc44aa38776537c6` plus the **uncommitted local redesign**. A fresh GitHub clone alone misses those changes. The project specifies npm 11.20.0. The audit used the npm installed alongside the local Node upgrade. Repeat release sign-off under the project pin.

**What ran**

| Check | Observation |
|---|---|
| Clean installation, TypeScript and build | Passed in a disposable checkout with the local UI files copied in |
| Automated tests | 103 passed, 0 failed, 2 POSIX permissions tests skipped on Windows |
| HTTP suite | 13 groups passed, including customer isolation, roles, order entry, Excel, quotes, recovery, tracking, returns, reports, carrier settings, session expiry and service shutdown |
| Chrome route sweep | 25 route patterns × 5 authenticated roles = 125 navigations. All finished at HTTP 200, including redirects to the dashboard and read-only explanations. This measures reachability only. |
| Layout | Admin and customer operator at 1366 and 320 CSS pixels. No page or main-container horizontal overflow measured. Scrollable tables were allowed. |
| Accessibility | axe-core 4.14.1 on 24 light screens and 5 dark variants. See M05. |
| Synthetic performance | 10,000 orders, 20,000 shipments, 100,000 tracking events, five concurrent users. Observed maxima in ms — dashboard 431, orders 138, shipments 185, insights 220, analytics 484. No capacity approval or 15/30-session retest implied. |

**Routes visited.** Root, login, setup, dashboard, customers, warehouses, orders, new order, import, detail, edit, dispatch, automation, shipments, new shipment, detail, documents, POD, exceptions, returns, new return, insights, analytics, integrations and settings. The signed-in roles were workspace admin, operator and viewer plus customer operator and viewer. Signed-out login and setup were scanned independently. The shipment document route used a simulated waybill. The price check also opened an invoice summary.

**Limits.** This is a functional and usability audit of the current local implementation. It does not certify every button, assistive technology, device, external provider or production load. No real dispatch, payment, message, hosting change, production data or comparison against a live eShipz account was involved. Carrier acceptance, real labels, settlement and notification delivery remain separate dependencies. No application fixes were made in this audit.

## Start here

1. Work sequentially. Stop other editors before changing the same files. Begin with `git status --short` and `git rev-parse HEAD`. Preserve the working copy. The redesign modifies `app/layout.tsx`, `app/login/page.tsx`, `app/setup/page.tsx`, `app/(workspace)/dashboard/page.tsx`, `components/shell.tsx`, `components/ui.tsx` and adds `app/avon.css` and `components/freight-scene.tsx`. Obtain those eight files from the current workspace if working on a separate computer. Do not reset, clean, overwrite or accidentally stage the unrelated launch PDF.
2. Read `AGENTS.md`, `docs/production/p5-runbook.md` and the existing tests listed below. Use Ponytail. Keep SQLite, current roles, customer boundaries, transaction handling, original styling and offline providers. Make small fixes by ID. Never change a test expectation solely to make a failing check pass.
3. Test in an isolated copy with a fresh database. No copied SQLite file, environment file, secret or personal record is needed. In PowerShell, run the following from the isolated project root. Never target the regular port 3000 workspace or its database. Use an available loopback port and keep the origin identical.

```powershell
npm.cmd ci
$qa = Join-Path $env:TEMP ("avon-qa-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $qa | Out-Null
$env:AVON_MODE = "demo"
$env:AVON_HOST = "127.0.0.1"
$env:AVON_PORT = "3174"
$env:AVON_ORIGIN = "http://127.0.0.1:3174"
$env:AVON_DB_PATH = Join-Path $qa "audit.sqlite"
npm.cmd run db:setup
npm.cmd run dev -- --port 3174
```

4. Use only generated local test logins. Create two active synthetic shops A and B, one active pickup per shop, and customers with operator and viewer access. Use valid domestic addresses, a 0.5 kg box measuring 20 × 15 × 10 cm, two units priced INR 100.25 each, a unique invoice unless testing a merge, and a current invoice date. Use fresh orders per scenario. For service-level tests, reuse the in-memory test fixtures and injected clocks. Never change the computer clock.
5. First reproduce the issue and add a failing test. Apply the smallest change, prove the expected result, then rerun the broader suite. Keep the tests. Proposed recovery and retention policies below are recommendations, not approved Avon business rules.

## High priority

### H01 — Splitting copies shipment identifiers and value

**Evidence.** Reproduced through `transformOrder` in `lib/dispatch.ts:140–208`. Create a domestic order with quantity two, external AWB `EXT-S`, e-waybill `EW-S` and declared value INR 200.50. Split one unit into each replacement with separate measured boxes. Both children carried `EXT-S`, `EW-S` and 200.50. The declared fields totalled 401.00. This is a metadata duplication defect. No doubled payment was observed.

**Repair**

1. Build each child with a fresh parcel reference. Explicitly remove the pre-assigned AWB and e-waybill number/date from the child draft. Retain them on the historical source. Show staff what needs reassignment. Until Avon confirms reuse rules, block the split if clearing a required document would leave an invalid record.
2. Apply the existing allocation check to **any positive declaration**, including domestic orders. In `components/dispatch-workbench.tsx` show both amount inputs for those cases. Use the existing money parser and integer minor units. Preserve the currency and validate each child before writing. Keep the current international requirements.
3. Keep replacement creation, lineage and source cancellation inside one transaction. Do not retroactively change prior records. Produce a read-only review list for already duplicated identifiers, scoped to the authorized customer.

**Pass when** 100.25 + 100.25 succeeds and neither child silently inherits the shared external ID. A one-paise mismatch or invalid second child leaves the source active with zero replacements and zero links. Test domestic, international, zero declaration and COD cases in `tests/dispatch.test.ts`.

### H02 — Merge silently chooses the first order's shipping details

**Evidence.** In `lib/dispatch.ts:208–260`, merge two otherwise compatible orders with the same customer, warehouse, recipient, payment and invoice. Give A shipment type document, Blue Dart, store Alpha, AWB EXT-A and e-waybill EW-A. Give B parcel, DTDC, Beta, EXT-B and EW-B. The merge succeeded with A's five values. B's information was absent from the new order. The originals remained in history.

**Repair.** Extend the compatibility checks before creating any rows. Normalize omitted shipment type to parcel and empty optional fields consistently. Compare shipment type, carrier preference, store and transport-document fields. Never choose a conflicting value by source order. Reject incompatible pairs with field-specific guidance. For assigned identifiers use the same explicit replacement policy as H01. Keep the existing notes, declared-value aggregation, line items, measured packages and customer checks. Show the conflict on the dispatch form without clearing the user's selection.

**Pass when** A+B and B+A produce the same rejection. Test each conflicting field separately and validate that a compatible merge still preserves totals, package count and lineage. A rejected merge must leave both sources unchanged.

### H03 — Impossible tracking dates become real delivery events

**Evidence.** `lib/dispatch.ts:365–420` checks the timestamp suffix. `lib/shipping.ts:618–646` parses the date with JavaScript. For a simulated shipment booked on 20 February 2026, a CSV event with status delivered and timestamp `2026-02-30T10:00:00Z` returned saved. SQLite recorded `2026-03-02T10:00:00.000Z`. Delivery is terminal, so a corrected scan cannot simply undo the mistake.

**Repair.** Use a shared strict timestamp validator before the existing replay transaction. Validate the calendar date in the supplied local offset before converting it to UTC. Reuse the existing calendar-date validator where applicable. Check hour, minute, second and offset ranges. Keep explicit Z or offset checks for CSV/TSV. Preserve supported UI timestamps, duplicate-event semantics, future tolerance, booking-time checks and event ordering. Return a field or row error. Do not silently normalize an invalid date.

**Pass when** preview and commit reject 30 February, 29 February in a non-leap year, 31 April and invalid clock values. Valid leap day and offset-crossing dates work. Invalid rows leave shipment status, QA, exception cases and event counts unchanged. Test both manual replay and file import in `tests/shipping.test.ts` and `tests/dispatch.test.ts`. Use fixed test clocks and include a valid sibling row.

### H04 — Automation cannot distinguish two customers' orders

**Evidence.** Both shops created a ready order called `ZZZ-SHARED`. In the workspace administrator's Automation screen, the two selectable summaries were both just `ZZZ-SHARED`. The query in `app/(workspace)/automation/page.tsx:19–23` loads only ID, reference and revision. The form sends the correct hidden ID, but a staff member can select the wrong order without realizing it. No cross-customer data disclosure was demonstrated.

**Repair.** Keep the existing ownership predicate. Include the corresponding business name, a short distinguishing customer or parcel reference, and destination in each result. Use the existing customer label helper where possible. The customer-scoped view must never list the other shop. Add a read-only link to the exact order and show its identity beside the Apply action. Keep the no-write viewer state. Combine this work with M02.

**Pass when** a keyboard user can distinguish both records before expanding the rows, open the correct detail and apply a rule only to A. Assert that B's order revision, packages and history remain unchanged. Repeat with two businesses having the same display name. Add an HTTP regression alongside the scoped order checks in `scripts/http-check.ts`.

## Medium priority

### M01 — One-click waybill retry fails after interruption

**Evidence.** Reproduced using an offline provider test double. `generateWaybill` computes a key from order ID and revision but requests a new quote every time. `bookShipment` correctly rejects an existing key bound to a different quote. After a lost send with no receipt, reconciliation reported retryable. Generating a waybill on the same revision then returned “Request key was already used for a different booking.” This is specific to the shortcut. It does not prove manual booking is unavailable.

**Reproduce and fix**

1. In `tests/p3-offline-provider.test.ts`, create a quote at a fixed time at least 30 seconds in the past. Use the default key construction from `lib/shipping.ts:509–516`. Inject a local simulator whose book method stops before writing a receipt. Confirm unknown, then reconcile by order and confirm retryable.
2. In `lib/shipping.ts`, inspect the current user's prior attempt for the intended order and key before requesting a fresh quote. A pending attempt must go through status reconciliation. An existing booked shipment must return the original document. A retryable attempt may reuse its original still-valid quote, key and scenario after the normal revision checks.
3. For an expired quote, offer a fresh estimate and require a clearly distinct confirmation before a fresh attempt. Do not silently rotate a key on an unknown outcome. Never remove the key/quote conflict check or bypass the one-pending-attempt constraint. Explain the recovery choice beside the action in `components/shipping-controls.tsx`.

**Pass when** retry after the no-receipt case creates exactly one receipt, shipment and booking event. A late reply, second click, expired quote, switched customer and cancelled shipment each have explicit test coverage. A pending attempt cannot generate a second dispatch.

### M02 — Rule applied differs from the reviewed rule

**Evidence.** Previewed an active rule called Preferred using DTDC. Changed the same rule to Delhivery without editing the order. Apply saved Delhivery with the old order revision. In `lib/operations.ts:384–444` both calls resolve the current first match independently. The page also exposes Apply before a preview. This is a confirmation gap even though the current button refers to the current match.

**Repair.** Pair Preview and Apply in a per-order control on the automation page. Return the order revision, winning rule ID and revision, pickup ID/revision and proposed carrier and dimensions. Show the proposed changes and require a preview before confirmation. At commit, resolve the winning rule again inside the transaction and compare it with the reviewed values. Return a conflict and clear confirmation if the winner, revision, pickup or proposed details differ. Do not trust proposed fields submitted by the client. Keep current authorization and priority tie-breaking.

**Pass when** changing the rule, changing its priority, inserting a new higher-priority match, disabling the pickup or editing the order invalidates the old preview. No mutation or applied event occurs until a fresh preview is accepted. An unchanged preview applies once. Update callers of `rule_apply` together and cover the behavior in `tests/operations.test.ts`.

### M03 — Return workflow offers an impossible second return

**Evidence.** Book and deliver a forward shipment, then book a full return. Chrome continued to show both **Create full return** on the forward detail and **Choose shipment** in the new-return list. The next quote correctly refused a second return. This wastes operator time. The existing backend guard prevented duplicates.

**Repair.** Share one eligibility condition between `app/(workspace)/returns/new/page.tsx`, `app/(workspace)/shipments/[id]/page.tsx` and the candidate query in `lib/shipping.ts`. Exclude forward shipments with a non-cancelled reverse child from both candidate count and rows **before** pagination. Keep ordinary shipment and POD lists unchanged. Show a scoped link to the existing return on the forward page. For a pending reverse attempt provide status recovery. Handle a stale deep link without presenting a second confirmation. Preserve the transactional guard in `eligibility`.

**Pass when** there is one eligible row before booking, none after booking, and eligibility returns following an allowed cancellation. Check counts across 21 records, deep links, a delivered reverse shipment and each viewer role. Repeated requests must never create two active returns.

### M04 — Dashboard displays an incorrect order value

**Evidence.** Two items at INR 100.25 appeared as INR 200.50 on Orders and the invoice summary but INR 201 on the dashboard. In `app/(workspace)/dashboard/page.tsx:295–301`, the formatter sets maximum fraction digits to zero. Stored paise were correct.

**Repair.** Use `formatINR(row.amount_paise)` from `lib/shipping-format.ts` directly. It already converts paise to rupees. Keep SQL, stored values, exports and financial calculations unchanged. Check the right-aligned column at narrow widths.

**Pass when** 1, 100, 20049, 20050 and 20099 paise display consistently between dashboard, order, invoice and export after accounting for CSV formatting. Include prepaid and COD records. Test numeric values or normalized display strings to avoid nonbreaking-space differences.

### M05 — Shared contrast failures reduce readability

**Evidence.** Counting repeated elements per page, axe reported 55 contrast violations across 24 light screens and 29 across five dark variants. These are 84 occurrences, not 84 distinct bugs. Sign-in was clean. Dark variants were tested by applying the existing dark theme attribute to the workspace in isolated Chrome. Account preference persistence was not part of that scan.

| Surface | Example | Measured ratio |
|---|---|---:|
| Dashboard, dark | Local workspace notice title | 1.91:1 |
| Orders, dark | Waybill link | 2.75:1 |
| Dashboard, light | Inactive 30-day range link | 3.41:1 |
| Orders and setup, light | Secondary text links | 3.43:1 |
| Dashboard, light | Table footer | 3.71:1 |
| Shared header, light | Avatar initials | 4.37:1 |

**Repair.** Start with the active cascade in `app/globals.css` and `app/avon.css`. Correct foreground/background token pairs for the sample banner, waybill links, period switch, text links, table footer, notice, avatar and role pill. Fix shared selectors first. Preserve accent choices and visible keyboard focus. Do not lower opacity on active links or suppress scanner results. Avoid changes to waybill print styles.

**Pass when** affected normal text reaches at least 4.5:1 on the actual background. Re-run axe with tags `wcag2a`, `wcag2aa`, `wcag21a` and `wcag21aa` after hydration, including setup, login and all workspace routes. Repeat dashboard, orders, new order, dispatch and settings in dark mode. Check focus, hover, filters and status chips by eye. Record residuals individually.

### M06 — Expired quote snapshots grow without a cleanup path

**Evidence.** On one domestic test order with default simulated services, 100 quote requests timed one hour earlier and one current request produced 606 rows, including 600 expired quotes. The snapshot fields alone held 641,148 characters. This is a measured growth risk, not evidence of production storage exhaustion. No cleanup path was found for `shipping_quotes`. A booking attempt references its original quote.

**Repair.** First add a read-only count of expired, unreferenced quotes and their age. Obtain Avon's retention decision before enabling deletion. Propose a bounded maintenance operation with a dry-run default, a configurable grace period and a stable expiry/ID ordering. Recheck expiry and absence of **any** referencing attempt inside the same write transaction. Never remove quotes for pending, retryable, failed or completed attempts. Do not modify immutable snapshots or disable foreign keys. Inspect the query plan before adding an index through a new numbered migration. Test against disposable storage only.

**Pass when** the preview and maintenance counts agree on a frozen fixture, fresh and referenced rows remain byte-identical, an interrupted run resumes safely, repeated runs do no further work and SQLite integrity and foreign-key checks pass. If retention is undecided, ship only the diagnostic and report the decision as open.

## Low priority

### L01 — Duplicate dashboard row identity

**Evidence.** Both `ZZZ-SHARED` orders were returned for a workspace search. `lib/overview.ts` omits the order ID and the dashboard uses `key={row.reference}`. References are unique within one customer only. Repeated keys are confirmed by the source and data. A visible row swap was not observed.

**Repair.** Add `o.id` to the activity SELECT and `id: string` to the activity type. Use `row.id` as the React key and a stable ID tie-breaker after date and reference in the query. Correct the table's screen-reader caption, which calls all activity synthetic even when customer orders are shown. Preserve the visible business reference, eight-row limit, scope and parameter binding.

**Pass when** two shops with the same reference and date retain distinct rows across search, clear, refresh and period switches, without duplicate-key warnings. Each customer still sees only its own row.

### L02 — Unmatched return search gives the wrong advice

**Evidence.** Source review of `app/(workspace)/returns/new/page.tsx`. The same zero-total message is rendered whether the workspace has no delivered records or a search simply matched nothing. The user is told to complete a forward journey even when deliveries exist.

**Repair.** Distinguish a nonempty search from an empty eligible queue. Offer a clear-search link to `/returns/new` for an unmatched query. With no query, explain the eligibility requirement, including the active-return restriction from M03. Avoid disclosing any number of other customers' deliveries.

**Pass when** a shop with an eligible delivery can search for a missing reference, clear it and select the existing shipment. A new shop gets appropriate first-use guidance. A shop whose deliveries have all been returned gets no duplicate booking prompt.

## Acceptance and handoff

**Recommended repair sequence**

| Batch | IDs | Evidence required before moving on |
|---|---|---|
| 1. Order transformations | H01, H02 | Source and replacement values, rollback on partial failure, lineage and identifier checks |
| 2. Tracking and returns | H03, M03, L02 | Invalid dates rejected, no accidental delivery, one active return, correct candidate pagination |
| 3. Customer and rule selection | H04, M02 | Same-reference customers distinguished, stale preview rejected, viewer and switched-account checks |
| 4. Booking recovery | M01 | Interrupted request reconciled, one receipt and one shipment |
| 5. Dashboard and accessibility | M04, L01, M05 | Exact paise, stable row identity, before/after contrast results, desktop and phone captures |
| 6. Storage | M06 | Measured dry run and a recorded decision on retention. Keep deletion disabled pending approval. |

**Run from the isolated checkout.** Stop the QA dev server first. Use a fresh PowerShell window without the QA environment variables. Keep ports 3011 and 3012 free. Run each command separately and stop on any failure. Never run a clean installation over a working server.

```powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run test:http
npm.cmd run test:performance
git diff --check
git status --short
```

- Baseline is 103 passes plus two platform skips. Expect new regression tests above that baseline. Explain any skip, reduction in coverage or changed result. Preserve all 13 HTTP groups. Repeat the POSIX permission tests on an appropriate system before deployment.
- In Chrome repeat the staff, customer operator and read-only journeys at minimum. Verify the same references in separate accounts, order creation, import preview, booking, waybill print preview, tracking, exception handling, POD, return QA, freight, report download and logout. Test mobile navigation at 320 and 390 pixels and desktop at 1366 pixels. Check light and dark themes. Preserve the simulator warnings.
- Compare each altered order with its shipment, invoice, reports and audit history. Check that rejection paths write no partial state. Review changes in numbered migrations separately. Never issue a real booking or send credentials, screenshots of customer data, SQLite files or logs containing session data.
- Return one completion table with **ID, reproduced result, files changed, test name, pass/fail, remaining decision**. Distinguish a verified fix from a policy-dependent item. Include the tested SHA, uncommitted UI state, command totals and rollback steps. Keep existing user edits separate. Stop after the handoff. Leave hosting and live integrations disabled.

**Rollback guidance.** Keep a verified backup of the isolated fixture before migration testing. Revert only the repair commits if needed. If a schema change is involved, follow the compatible checkout and restored-copy process in the P5 runbook. Preserve newer writes separately for reconciliation. Do not overwrite an active database or automatically rewrite previously split, merged or delivered records.

**Audit disposition.** These findings are open. This document authorizes no production deployment, data migration or carrier connection. It is the complete repair brief for the next engineering pass.
