# Avon Solutions | Production engineering handoff

**Planning baseline** · main at `cb55cfe` · **Status** · Proposed, no phase started

Give this file to Google Antigravity. This roadmap follows local Stages 1–7. Use **P1–P5** for this new sequence. Each phase ends with one reviewed, integrated release committed and pushed to GitHub.

**Goal** · A shop operator can create an accurate order, select an eligible service, confirm a shipment once and resolve exceptions. Avon staff can help the right customer and explain every change. P5 delivers a locally rehearsed release candidate. Public hosting, live bookings and commercial launch remain separate decisions.

## One team at a time

Neon and Hydrogen operate together as **Antigravity**. Every phase uses three consecutive steps. Only the current owner may edit, run tests or review. The outgoing owner stops before the next owner starts. Never open two active work sessions for the same phase.

| Phase | Step 1 - Codex | Step 2 - Antigravity | Step 3 - Codex |
|---|---|---|---|
| [P1](#p1-order-accuracy) | Fix order integrity | Build import correction flow and regression suite | Reconcile saved orders and close |
| [P2](#p2-staff-and-customer-access) | Implement access rules | Build account flows and test isolation | Verify permissions and close |
| [P3](#p3-reliable-shipping) | Implement booking rules | Build shipping UI and offline failure tests | Verify booking outcomes and close |
| [P4](#p4-data-and-recovery) | Baseline and tune storage | Build large queues and run recovery drills | Compare measurements and close |
| [P5](#p5-release-rehearsal) | Package the candidate | Write manuals and rehearse release | Reproduce results and close |

## How to switch owners

1. **Codex starts the authorized phase.** Record the accepted main SHA and use one phase branch such as **codex/prod-p1**. Document the contract and test examples. Finish Step 1, review the batch, commit the intended files, provide the branch and SHA, then stop.
2. **Switch to Antigravity.** Give it the prompt below and the Step 1 handoff. Use the same checkout after Codex stops. For another machine, transfer the branch via Git or a patch and verify the starting revision. Leave unrelated local files untouched. Antigravity completes all of Step 2 in one session or consecutive sessions, commits the work and stops.
3. **Return to Codex.** Provide the Step 2 handoff and changes. Codex checks the revision and diff, reviews the batch with CodeRabbit, resolves issues, tests the integrated application and performs the phase close. If Antigravity must revise its work, Codex hands back a specific correction list and stops. Repeat Step 2 for those corrections, then return to Step 3.

A handoff commit is a checkpoint. The completed phase must be pushed and verified on GitHub. If the expected revision or changes are missing, pause and reconcile the handoff before editing.

## Paste into Antigravity after Step 1

> You are Antigravity working as one team on Avon Solutions. Read AGENTS.md and docs/production-roadmap-antigravity.md. Codex has stopped. Work only on [PHASE] Step 2 from [BRANCH] at [STEP 1 SHA]. Verify the starting revision and read the handoff. Complete both implementation and testing listed for your step. Use synthetic data and the agreed backend contract. Cover loading, empty, success, error, retry, keyboard and mobile states. Document backend gaps for Codex. Do not fake successful operations or weaken tests. Commit only your changes on the phase branch. Return the handoff template with results, failures and your commit SHA, then stop. Do not merge, deploy, call carriers or start another step.

## Paste into Codex after Step 2

> Antigravity has stopped. Resume [PHASE] Step 3 on [BRANCH] at [STEP 2 SHA]. Verify the handoff, review the changes, resolve issues and run the phase acceptance checks. Complete the GitHub close procedure below when the phase passes. Report the verified remote SHA and stop before the next phase.

## Rules for both owners

1. **Keep scope local.** Preserve the existing SQLite database. Use temporary databases for all destructive drills. No hosting accounts, external credentials, real customer records, real shipment requests, paid services or irreversible migrations. Keep test and live modes visibly distinct. Never invent provider specifications.
2. **Use both required tools.** Apply Ponytail to design, implementation and fixes. Reuse existing modules before adding dependencies or services. Codex runs CodeRabbit for each meaningful batch and final integrated diff with AGENTS.md. Record results, dispositions and reruns. Report unavailable tools immediately and leave the required review open. A manual review cannot replace CodeRabbit.
3. **Benchmark honestly.** Start from [reference audit](reference-audit.md), [platform guide](eshipz-platform-guide-2026-12-11.md) and [carrier contract](carrier-integration-contract.md). For each relevant eShipz or Shiprocket journey, record reference evidence, Avon behavior, deliberate improvement, test ID and remaining gap. Mark unseen behavior unverified. Use original UI and licensed assets.

## P1 Order accuracy

**Outcome** · The warehouse receives every intended item and box for the correct recipient, or a clear rejection for the whole order.

### Step 1 - Codex

Reproduce the known import failures before changing code. Recheck the prior review's 18 findings and 20 questions against the current base. Recover the report or rerun the scoped review and distinguish new results from historical counts. In `lib/imports.ts` and `lib/orders.ts`, agree on a normalized order key scoped by customer. Validate group consistency, currency, units, parcel identifiers, quantities and declared value. Honor a single explicit value and reject conflicting ones. A malformed sibling invalidates its group. Use one transaction per order and enforce uniqueness at write time. Revalidate on commit and surface changes since preview.

### Step 2 - Antigravity

- Create synthetic regression fixtures for one ID on data rows 1 and 251, mixed addresses, conflicting box measurements, an invalid weight unit in a later row, a later explicit international declared value and a repeated upload.
- In `components/order-import.tsx`, group the entire file before splitting requests, preserve original spreadsheet row numbers and enforce server group limits before upload. Make the server verify each complete group. Show totals for orders, items, boxes and rejected rows separately. Offer an error file and retry for failed groups. Show one final address, package and payment summary in manual entry too.

### Step 3 - Codex

Compare the saved database rows to the source spreadsheet and rerun all rejection and retry cases. Apply the acceptance criteria below and follow the phase close procedure.

**Integration decision.** Valid independent orders may proceed after the user confirms the partial file result. Never save part of one order. Keep a stable import identifier across retries and show an existing result after a lost response.

**Pass when** every fixture has matching preview and save results on unchanged data. A changed record triggers an explicit conflict. A failed group leaves zero order or item writes. Replaying a successful file creates zero duplicates. Verify the supported file maximum, an oversized group and two customers using the same reference. Record database counts and monetary totals.

## P2 Staff and customer access

**Outcome** · Customers see only their own work. Employees can act for permitted customers with a clear audit history.

### Step 1 - Codex

Inventory existing roles in `lib/auth-core.ts`, `lib/auth.ts` and the routes. Publish a role × resource × action table covering orders, warehouses, shipments, labels, exports, billing, settings and staff administration. Resolve access on the server for reads and writes. Recheck scope in background jobs and downloads. Specify who can invite, disable, reset or switch accounts. Revoke affected sessions on access changes. Separate demo defaults from release configuration.

### Step 2 - Antigravity

- Implement account setup, invitation acceptance, recovery and expired-session flows with a local test delivery adapter. Keep an employee's active customer visible during selection, confirmation and export. Clear stale selections on switching. Include read-only states, accessible errors and a history showing actor, time, affected customer and reason without secrets.
- Turn the matrix into positive and negative integration cases using two unrelated shops, permitted staff and disabled accounts. Test search, dashboard totals, exports, documents, old sessions and pending work after switching customers. Confirm denial produces no write or disclosure. Verify keyboard-only use and a 320 px layout.

### Step 3 - Codex

Check the access matrix against the integrated routes, UI and downloads. Apply the acceptance criteria below and follow the phase close procedure.

**Pass when** the matrix has a recorded result for every permitted and denied action. Cross-customer exposure is zero. Disabling a user invalidates their active sessions. Local recovery is clearly identified and the release configuration cannot use demo credentials or pretend a message was delivered.

## P3 Reliable shipping

**Outcome** · A booking has one traceable result, including when the carrier outcome is uncertain.

### Step 1 - Codex

Extend `lib/shipping.ts`, `lib/carrier-simulator.ts` and the existing booking journal. Define provider-neutral types for serviceability, rates, booking, lookup, pickup, cancellation, tracking, documents and returns. Use a capability list. Preserve immutable dispatch details, quote expiry, integer paise and one stable booking reference. Persist intent before external work. Reconcile uncertain outcomes before allowing another booking. Deduplicate tracking events and handle delayed events without reversing final states.

### Step 2 - Antigravity

- Build an offline fake provider from the agreed types, independent of the application simulator. Cover a rejected PIN, expired quote, lost response after acceptance, two simultaneous clicks, delayed confirmation, duplicate event, cancellation refusal, return and unsupported document. Assert that no real network calls occur.
- Build the flow from order selection through service comparison, pickup, final charge review, booking status, waybill, tracking and failed-delivery follow-up. Distinguish estimates from confirmed charges. Display pending reconciliation with a safe refresh action. Disable unimplemented formats such as ZPL unless output is actually generated. Label simulated documents prominently. Show per-order outcomes for bulk actions.

### Step 3 - Codex

Replay the offline scenarios and reconcile the booking journal, shipment records and timeline. Apply the acceptance criteria below and follow the phase close procedure.

**Pass when** concurrent attempts produce one simulated booking per eligible order, an uncertain outcome cannot silently rebook, and all test events reconcile with the timeline. Reject unavailable live mode explicitly. Never fall back to simulation for a requested live booking.

**Blue Dart handoff** · Document the adapter registration point, required configuration categories, credential rotation, capability mapping and sandbox test checklist. Leave endpoints, authentication fields, status codes, rate rules and webhook verification pending official documentation. DTDC and Delhivery follow the same interface only where supported.

## P4 Data and recovery

**Outcome** · The team knows what load the application can handle, how to recover it and where a shared database could be introduced.

### Step 1 - Codex

Baseline `scripts/performance.ts` with synthetic data. Proposed local test levels are 5, 15 and 30 concurrent sessions, not capacity promises. Record hardware, dataset, duration, read/write mix, throughput, p95 response time, errors, database lock waits and queue lag. Include simultaneous imports, booking, dashboard queries and exports. Agree on the target workload and budgets with Avon before judging the result. Save the baseline and workload settings for Antigravity. Review `lib/db.ts`, `lib/backup.ts` and `scripts/scheduler.ts`. Tune measured slow paths, bound list queries and make job claims durable across restarts. Prevent duplicate job execution and provide retry limits. Keep SQLite as the working default. Isolate transaction and query assumptions where needed. Document a future managed PostgreSQL migration covering schema mapping, unique constraints, money, timestamps, dry-run checks, write freeze, cutover and rollback. No database switch in this phase.

### Step 2 - Antigravity

- Add paginated or bounded work queues, filter persistence, accurate select-all scope, export progress, cancellation where safe, useful failure messages and a retry history. Verify that switching customers clears pending selections and hides other customers' downloads.
- Repeat the workload. Restore a synthetic backup into an empty location using separately provisioned test key material. Verify schema, totals, relationships, credential readability and job state. Repeat without the key and verify a clear recovery path. Never put a key in the backup archive or Git. Time the drill and record any data lost.

### Step 3 - Codex

Compare the two benchmark runs and verify the restored records and documented limits. Apply the acceptance criteria below and follow the phase close procedure.

**Pass when** zero orders are lost or duplicated, totals reconcile, recovery succeeds and the agreed load budgets are met. Document the measured operating limit, recovery time and recovery point. If no business target is available, report measurements and leave capacity approval open. Update stale schema, backup and import-limit documentation.

## P5 Release rehearsal

**Outcome** · Another engineer can install, run, monitor, restore and roll back the candidate locally using only documented instructions and disposable data.

### Step 1 - Codex

Produce a reproducible build with a pinned supported runtime, lockfile, placeholder-only environment example and startup validation. Define web and scheduler start commands, configurable binding with loopback as the local default, health/readiness checks, redacted logs, correlation IDs, graceful shutdown, migrations and rollback. Separate persistent data from build output. Provide a host-neutral runbook covering storage, secrets, TLS termination, allowed origins, backups, alerts and release ownership. Keep deployments disabled.

### Step 2 - Antigravity

- Deliver short employee and customer guides. Walk through onboarding, single and bulk orders, booking, label printing, tracking, non-delivery, returns, freight differences and support. Include empty lists, validation, expiry, retries, mobile layouts, keyboard navigation and print checks. Record unresolved reference gaps. Clearly identify simulated capabilities.
- Starting from a clean checkout, run the production build locally and execute both user journeys with synthetic accounts. Rehearse restart mid-job, missing config, backup recovery and rollback with compatible schema. Reconcile order, shipment, COD, return and freight totals. Record failures, test environment and the exact candidate SHA. Retest repaired cases.

### Step 3 - Codex

Repeat the clean install and rollback from the runbook. Record the release decision and outstanding live dependencies. Apply the acceptance criteria below and follow the phase close procedure.

**Pass when** a second operator can follow the runbook without undocumented steps. All critical journeys pass, no unresolved high-impact or data-integrity defect remains, and lower-impact exceptions have an owner and disposition. Deliver a release report with separate local, sandbox and live status. A local pass cannot authorize commercial traffic.

## Every phase ends here

Run from the integrated checkout with Node 24 or newer supported by the project. Use a clean worktree for build checks. Keep local user files and databases intact.

~~~powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run test:http
git diff --check
git status --short
~~~

Run `npm.cmd run test:performance` for P4, P5 and performance-sensitive changes. Add the phase-specific browser and failure cases above. Record skipped checks and their reasons. For committed integration work use `coderabbit review --agent -t committed --base-commit <BASE_SHA> -c AGENTS.md` after replacing the placeholder. Review uncommitted batches separately. Verify the actual reviewed files.

**Codex owns the phase close.** Resolve applicable findings, rerun affected checks and include `docs/production/pN-report.md` in the phase commit. Stage only intended paths. Check the staged diff for secrets, records, generated files and unrelated work. Commit and push every completed phase to GitHub. Integrate into main through the repository's allowed workflow. Never force-push. Verify the remote branch SHA with `git ls-remote origin refs/heads/<branch>`. If a PR awaits approval, report the branch as pushed and main as pending. Do not announce completion on a failed push. Start the next phase from the accepted integrated SHA after authorization.

### Contributor handoff template

~~~text
Phase / step / outgoing owner / branch / base SHA / delivered SHA
Files changed and contract changes
Reproduction steps and expected versus observed results
Commands, pass counts, skips and evidence locations
Ponytail decisions and CodeRabbit review scope, findings and status
Open risks, blocked dependencies and rollback steps
Next owner, precise action and confirmation that this session has stopped
Remote branch SHA and main integration status (phase close)
~~~

## After P5 | Decisions reserved for Avon

| Decision | Evidence required before live use |
|---|---|
| Carrier approval | Official Blue Dart documentation, authorized account, sandbox results, real label approval, cancellation and reconciliation sign-off |
| Hosting and database | Approved provider and region, workload, storage durability, deployment topology, database choice, restore drill and rollback owner |
| Commercial operations | Approved pricing, taxes, COD settlement, payment and notification providers as applicable, support and escalation procedures |
| Customer data and launch | Approved privacy and retention rules, access review, monitoring, recovery objectives, limited pilot, stop criteria and explicit go-live approval |

Until these decisions are made, use synthetic records and offline providers. Never represent a local waybill as carrier acceptance.
