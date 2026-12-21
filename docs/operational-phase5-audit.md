# Avon Solutions | Operational Phase 5 acceptance report

21 December 2026 · Local simulator · SQLite v19 · Branch `main`

[Scorecard by ID](operational-scorecard.md) · [Acceptance criteria](operational-functionality-roadmap.md#phase-5) · [Previous audit](operational-phase4-audit.md)

## Decision

The five phases cover **50 of 50 agreed local checks**, up from 43 at the Phase 4 close (`a9aa11d`). This exceeds the 45–48 local target. The score measures the frozen workflow checklist. It cannot establish full eShipz equivalence, live delivery success or commercial readiness. The scorecard records the original baseline, evidence, owner and exclusions for each ID.

| Owner and phase | Local checks passed | Final evidence |
|---|---:|---|
| Antigravity 1 | 12/12 | Worklists, navigation and customer scope. Dependencies 5, 10 and 27 closed in later phases. |
| Antigravity 2 | 12/12 | Composer, addresses, package selection, allocation and booking recovery |
| Antigravity 3 | 11/11 | Dispatch, manifest, pickup, tracking and exceptions |
| Codex 4 | 8/8 | Delivery, recovery, reverse logistics, proof and QA |
| Codex 5 | 7/7 | Checks 51, 53, 54 and 56–59 below |

## Final checks and operator walkthrough

Use a disposable demo database. Keep all identifiers and proofs synthetic.

| ID | Action | Observed result |
|---|---|---|
| 51 | Open carrier integrations and check a customer profile | Account scope and prerequisites appear. Even a configured profile stays disconnected. |
| 53 | Open a simulated shipment, issue a link and open it on the same computer without signing in | Only milestone names and times appear. Rotation, expiry, revocation and recovery invalidate old links on the next request. Other customers cannot issue them. |
| 54 | Select events, preview a template containing `{status}`, save, apply a scan and simulate processing | Preview creates no delivery. A repeated event queues once. Opting out cancels outstanding messages. Processing twice records one simulation. |
| 56 | Follow dashboard links to filtered queues and compare report groups | Order, shipment and case counts reconcile in their respective periods. Carrier, geography, weight, payment and delivery summaries use the selected cohort. Reverse payments use the prepaid snapshot. |
| 57 | Compare a 49.99 freight estimate with a 51.00 charge, dispute and resolve | Variance is 101 paise. Historical output stays unchanged. Missing feedback contributes no NPS response. |
| 58 | Save and download CSV and XLSX, restart the scheduler and repeat a due run | Stored snapshots remain scoped. One due occurrence produces one output. Recovery tests cover retry history and exhausted jobs. |
| 59 | Choose creation or applied delivery date, UTC or India time, customer, source and exact IDs | The report preview and export agree at the 18:30 UTC India date boundary. The owner recipient and local report outbox are visible. No mail leaves Avon. |

The scheduler must run locally to process due schedules and queued notifications automatically. Shipment settings also allow manual simulation. A tracking link contains a bearer secret in the URL fragment. Copy it only to the intended test browser. Avon stores a digest. Revocation cannot erase a page already viewed.

## End-to-end evidence

The OP5 shift in `tests/op-phase3.test.ts` uses one synthetic dataset across the following checkpoints. Separate tests in `tests/operations.test.ts` cover boundary dates, opt-out, link expiry and reconciliation. Browser checks cover selected journeys separately.

| Checkpoint | Expected and observed |
|---|---|
| Staff and customer | Sign in, switch scope, configure a warehouse and package. A second customer's data stays outside the selected scope. |
| Orders and booking | Prepaid and COD orders, mixed valid and invalid input, pasted IDs, trip, stale quote and lost response. Repeated lookup recovers one active booking per successful order. |
| Handover | Two shipments and four units reconcile to one manifest. Reprinting, amending a reference and retrying pickup preserve the receipt count. |
| Exceptions and return | External tracking and simulated scans exercise NPR and NDR. Contact correction and retry succeed. A late scan cannot reverse delivery. A full return reaches QA and private proof review. |
| Restart and restore | Repeated scheduler ticks preserve a single output and simulation. Restored IDs, amounts, quantities, bookings, events, permissions, proof and queue contents reconcile. Sessions and tracking links are invalidated and schedules pause. |

## Verification and review

- Ran `npm.cmd run typecheck`, `npm.cmd test`, `npm.cmd run build`, `npm.cmd run test:http` and `npm.cmd run test:performance` in an isolated copy. 142 tests passed, zero failed and two POSIX permissions tests skipped on Windows. All 13 HTTP groups passed.
- Chrome visited 31 routes under five roles. All 155 requests reached successful pages including expected redirects. Checked narrow and desktop layouts at 320 and 1366 pixels, dark mode, keyboard interaction, guest access and revocation. Selected automated accessibility checks found no violations on shipment updates, guest tracking and analytics. This sampling does not exercise every control or establish full accessibility conformance.
- Ponytail local review and CodeRabbit cumulative review from `dec9238` covered the operational cycle. CodeRabbit reported 87 reviewed files, nine minor findings and 12 unverified questions. Seven fixes addressed RTO country, storage failure during batch handoff, SKU suggestions, pick-list defaults, manifest state, order source preservation and immutable allocation rule type. Schema v19 and snapshot payment mode already matched the requested corrections in the working tree.
- The questions prompted three additional corrections for trip navigation, preserving manual RTO details and repeated pre-pickup failures. Checked the remaining questions against cross-page search, scope remounting, external filters, accepted replay milestones, dashboard status and case definitions, daily report grouping and exception migration tests. Final verification used local checks. No second clean CodeRabbit result is claimed.

## Synthetic load

Windows 10.0.26300, Ryzen 7 7445HS, 12 logical processors, 15 GiB reported memory, Node 26.15.1 and local SQLite. Seeded 10,000 orders, 20,000 shipments and 100,000 events. Ran `npm.cmd run test:performance -- --sessions N` separately at each level with ten waves and ten-row imports. Latencies are p95 milliseconds.

| Sessions | Seconds | Actions/s | Dashboard | Orders | Import | Booking | Export | Errors | Bookings / receipts |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 5 | 1.892 | 26.43 | 215.75 | 215.23 | 214.40 | 174.05 | 172.38 | 0 | 10 / 10 |
| 15 | 4.557 | 32.92 | 546.26 | 545.69 | 543.68 | 411.23 | 410.74 | 0 | 30 / 30 |
| 30 | 8.747 | 34.30 | 1019.43 | 1018.29 | 1006.45 | 784.44 | 781.80 | 0 | 60 / 60 |

All three samples reconciled. Capacity approval remains open. At 30 sessions dashboard and order p95 exceeded one second. Agree on acceptable latency and sustained workload, then repeat on the selected database and host with provider delays before setting a customer limit.

## Upgrade and recovery

1. Stop web and scheduler writers. Take and verify a complete pre-upgrade backup including private proof storage. Keep the matching application revision and recovery material separately.
2. Start the updated application against a copy first. Migration 019 adds shipment preferences, a local outbox and an applied-event trigger. Verify 19 ledger entries, scoped sign-in and an existing shipment. The isolated upgrade and rollback drill used a v18 copy.
3. For rollback, stop writers and retain the newer state for reconciliation. Restore the verified v18 copy with the Phase 4 application. Never remove ledger entries by hand. Reconcile any intervening writes before resuming.
4. After recovery verify totals, permissions, private files and outstanding work. Sign in again, issue replacement links when needed and inspect paused schedules before re-enabling them.

## Outside acceptance

External IDs 2, 24, 25, 39, 47 and 52 need identity or messaging services, live carrier access or store credentials. Reference IDs 49, 50, 55 and 60 remain unverified. These ten outcomes receive no local credit. Hosting, the long-term database choice, Blue Dart access, live notification delivery and workload approval remain separate decisions. No deployment or live transaction was performed.
