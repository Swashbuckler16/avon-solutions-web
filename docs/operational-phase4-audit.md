# Avon operational audit and Phase 4 verification

21 December 2026 · Codex · Local SQLite · Synthetic data

[Scorecard](operational-scorecard.md) · [Acceptance criteria](operational-functionality-roadmap.md#phase-4) · [Repairs](#repairs) · [Verification](#verification) · [Recovery](#recovery)

**43 of 50 local checks verified (86%).** The denominator measures the agreed local workflows. It excludes six external outcomes and four unverified reference features. This percentage does not measure production readiness, throughput or equivalence to the full eShipz service.

## Review boundary

The Phase 3 handoff matched GitHub main at `d3d3705`. The cumulative review covered the 68-file change from `dec9238` through the Phase 1, 2 and 3 deliveries at `35bff88`, `337d9cc` and `d3d3705`. Earlier-phase fixes are isolated in `432f350` and `cd726ac`. See the [individual evidence rows](operational-scorecard.md#frozen-50-scored-local-checks) for the original baseline and owner.

| Checks retained | Independent retest |
|---|---|
| 1, 3–5 | Role-based navigation, authentication, date and scope controls. HTTP and browser runs included staff and customer views. |
| 6–10 | Order filters, preferences, bulk identifiers, cross-page selection and merge compatibility. Phase 1 and Phase 2 regression suites. |
| 26–28 | Shipment totals, in-process filter, external search, revisions, attempts and detail panels. Shipment list tests and narrow-screen browser checks. |
| 11–18 | Manual and imported orders, invoice precision, references, address roles, packages and SKU data. Phase 2, order and import tests. |
| 19–23 | Allocation, composer, mixed eligibility, expired quote recovery and dispatch. Rule preview and application now agree on the recommended carrier. |
| 29–34 | Cloning, amendments, effective pickup warehouse, pick lists, labels, summaries and declarations. Document history tests and browser print output. |
| 35–38 | Concurrent manifest edits, pickup requests, scoped external enrollment, ambiguous waybills, replay and terminal states. Phase 3 regression suite. |

## Repairs

Severity reflects operational impact. Each row describes how to reproduce the issue and what to verify after the change. UI checks marked manual are repeatable instructions, with browser coverage reported separately below.

| Phase and severity | Reproduction | Expected result and repair | Regression check |
|---|---|---|---|
| 1 · Medium | Mount OrderList without a column preference. | Use a stable empty array so the effect can settle. | Manual. Open orders with default preferences, toggle columns and refresh. |
| 2 · High | Apply a quote-based allocation where the winning carrier differs from the initial preference. | Recompute with quotes and compare carrier, service and price in the preview fingerprint. | Phase 2 no-preference allocation and stale preview tests. |
| 2 · High | Requote an expired composer row with rule-assigned pickup or packaging. | Reuse the batch rule path and replace the entire quote row. Summaries use proposed packages. | Phase 2 expired quote, effective warehouse and allocation checks. |
| 2 · High | Supply zero COD on a COD order, a positive collection on prepaid, or leave a foreign invoice amount blank in the editor. | Reject invalid collections and require explicit foreign amounts in the editor. A blank COD override uses the normal order total. Prepaid zero remains compatible with older spreadsheets. | Phase 2 invalid import cases, Excel round-trip and currency tests. Manually change invoice currency and check the amount clears. |
| 2 · High | Merge orders with different seller or return destinations. | Include both fields in grouping and commit validation to prevent silent loss. | Split/merge tests. Manual negative check with two different return contacts. |
| 2–3 · Medium | Switch rule types or edit criteria during an outstanding allocation, catalog, composer or tracking preview. | Send only applicable conditions. Ignore stale results and unlock controls when the request finishes. | Manual. Delay the request, edit the field, then run a new preview. |
| 3 · High | Submit a carrier account with a simulator AWB, or submit a second manual scan. | Exclude simulator matches for external accounts and refresh the scan time after success. | Phase 3 wrong-account and ambiguity cases. Manual second scan check. |
| 3 · High | Schedule another pickup after collection, cancel an active pickup's parcel, or mark a partly collected group missed. | Block invalid changes. Create pickup cases only for waiting parcels. A pickup failure contributes zero delivery attempts. | Phase 3 collected, cancellation, partial pickup and attempt tests. |
| 3 · High | Return a delivered COD order to another warehouse. | Clear the collection override on the prepaid reverse leg. Preserve the original collection and delivery. | Phase 3 COD return regression with a changed pickup address. |
| 3 · Medium | Reprint a declaration, generate many labels or print a manifest with removed members. | Select declaration payloads independently of print events, retain export fallback and restrict inactive manifest history to archived versions. | Phase 3 document history, manifest replacement and print checks. |
| 3 · Medium | Open a shipment with invoices at 320 px using the keyboard. | Allow the grid to shrink, focus the invoice scroller and give the current milestone readable theme contrast. | Browser width and accessibility checks below. |
| 4 · High | Upgrade a requested case, edit from two sessions or replay an action file. | Preserve the legacy request and history, require the current revision and exclude failed preview rows from commit. | OP4 migration, two-connection and batch replay tests. |
| Test tooling · Medium | Repeat the HTTP suite with status-only requests followed by shutdown. | Consume each response body before proceeding. An earlier failed run logged an aborted response and a pending handler. Preserve the in-flight request check and timeout. | Repeat the HTTP suite against the production build. |

## Verification

- CodeRabbit completed a 68-file review of earlier phases and a 22-file review of the working changes. The eight and two findings respectively were addressed. The service also raised 20 and five unverified questions. Local inspection and tests informed the repairs above. These runs preceded final edits and do not constitute a clean final-SHA review.
- In a separate checkout run `npm.cmd run typecheck`, `npm.cmd test`, `npm.cmd run build`, `npm.cmd run test:http` and `npm.cmd run test:performance`. The automated suite passed 138 tests. Two POSIX permission tests skipped on Windows. Type checking and the production build passed. All 13 HTTP groups passed three consecutive times after the test client change. Performance checks passed with 10,000 orders, 20,000 shipments and 100,000 tracking events. Synthetic timings are diagnostics only.
- Browser checks used a disposable local server, fresh and upgraded SQLite databases, and five roles. All 29 route checks per role returned HTTP 200 on both database paths, including allowed redirects. Route checks cover navigation and rendering. They do not exercise every button. Desktop and 320 px layout checks included an administrator and customer operator.
- For 40–44, replay a missed pickup followed by collection and failed delivery. Check both queues. Submit a correction, refuse it as staff and retry. Confirm that an accepted request does not advance tracking. A second connection with an older revision fails. Viewer projections omit proposed personal details.
- For 45, download the template, retain case IDs and revisions, provide actions and reasons, preview and confirm. Test duplicate, stale and out-of-scope rows. Only valid rows can be saved. Preview uses a rolled-back transaction.
- For 46 and 48, edit the pickup before requesting a simulated full return. Check the booked snapshot and original delivery, receive the return and review quality. The browser run uploaded a synthetic PNG and retrieved it with authorization. An unrelated customer received HTTP 404. Separate tests cover QA rejection, cancellation eligibility and manual proof review.
- Chrome exercised keyboard activation, simulated refusal, CSV confirmation, return booking, receipt, QA and waybill PDF rendering. Automated accessibility scans on the exception, return draft and received shipment screens found no violations in the selected WCAG A/AA rules after the contrast fix. This is limited coverage.

## Recovery

Schema 18 preserves original case IDs, history, follow-up dates and revisions. Each case references either a booked shipment or one external tracking record. One active case per record and failure type is enforced in SQLite.

Before upgrading a working installation, stop writers and back up with the matching release using the repository backup procedure. Verify the copy before starting the new version. For rollback, stop the new processes, retain the newer database for reconciliation and restore the pre-upgrade backup under the old release to a separate path. Verify the ledger, integrity, foreign keys, case history and totals before reopening. Changes after the backup require reconciliation. Never delete migration ledger entries to downgrade. Disposable tests covered v17 recovery and v18 backup and restore. The working database was excluded.

## Outstanding scope

Phase 5 retains IDs 51, 53, 54 and 56–59. Partial or unlinked returns require business approval. Corrections are proposals in the local case history. No external address changes, carrier calls, emails, public hosting or database migration to another engine were performed. Keep sensitive details out of free-text notes and use synthetic records for demonstrations.
