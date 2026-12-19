# P5 Step 2 | Release Rehearsal Evidence & Reference Gaps

**Candidate SHA:** `528a3249f6d16697f1472d3c1d3a887983923651` (`codex/prod-p5`)

**Older Rollback SHA:** `abcb4bc8908fdec663a1f91dcb307beb6d3f2cf4` (P4 `main`, schema 014)

**Rehearsal Owner:** Antigravity (Neon and Hydrogen together — P5 Step 2 only)

**Date (UTC):** `2026-12-19T16:09:59Z`

**Scope:** Local loopback release rehearsal (`AVON_MODE=demo`, `127.0.0.1`), synthetic accounts and orders, offline simulated carriers, private disposable directories. No deployment, live carrier calls, interim CodeRabbit review, or commercial sign-off occurred. Business capacity approval remains open.

- **Employee Guide:** [docs/guides/employee-guide.md](../guides/employee-guide.md)
- **Customer Guide:** [docs/guides/customer-guide.md](../guides/customer-guide.md)
- **Runbook Followed:** [docs/production/p5-runbook.md](p5-runbook.md)

---

## 1. Environment & Clean-Checkout Build (Runbook Section 1)

Executed from a clean `git clone --no-hardlinks` checkout at exact SHA `528a3249f6d16697f1472d3c1d3a887983923651` inside a private unsynced temp folder (`git status --short` empty).

- **OS / Hardware:** Windows `10.0.26300`, AMD Ryzen 7 7445HS (12 logical CPUs), `15 GiB` RAM
- **Pinned Runtime:** Node `v26.13.0` (matches `.node-version`), npm `11.20.0` (matches `package.json`)

| Command | Duration | Result | Details |
|---|---:|---|---|
| `npm.cmd ci` | `10.52 s` | PASS | Clean install from committed `package-lock.json` |
| `npm.cmd run typecheck` | `0.94 s` | PASS | `0` TypeScript errors |
| `npm.cmd test` | `11.09 s` | PASS | **102 passed, 0 failed, 2 skipped** (2 POSIX-only file-permission tests skipped on Windows) |
| `npm.cmd run build` | `13.34 s` | PASS | Fresh Next.js 16.4.6 production build |
| `npm.cmd run test:http` | `6.87 s` | PASS | **13/13 HTTP groups passed** (including P5 startup/probe/request-ID group) |
| `npm.cmd run test:performance` | `4.61 s` | PASS | `ordersMedianMs: 2.8`, `shipmentsMedianMs: 8.5`, `overviewMedianMs: 117.5`, `dashboardFiveUserMaxMs: 206`, `analyticsFiveUserMaxMs: 259` |

---

## 2. Runbook Startup, Health Probes & Redacted Logs (Sections 2–3)

Using a sibling private data directory outside the checkout (`AVON_MODE=demo`, `AVON_HOST=127.0.0.1`, `AVON_PORT=3146`, `AVON_ORIGIN=http://127.0.0.1:3146`):

- `npm.cmd run db:migrate`: Passed, schema version `14`, `0` accounts created.
- `npm.cmd run db:setup`: Seeded synthetic demo accounts; credentials read privately from `.local/setup-credentials.txt` and file removed immediately per Runbook Section 2.
- Started `npm.cmd run start` (`scripts/web.ts`) and `npm.cmd run scheduler -- --watch` (`scripts/scheduler.ts`).
- `GET /api/health`: `200 {"ok":true}`
- `GET /api/ready`: `200 {"ok":true}`
- `GET /login`: `200` with UUID `X-Request-ID` correlated directly to structured JSON web logs (`event: "response"`, status, durationMs); logs verified to omit URLs, query strings, cookies, and credentials.

---

## 3. Employee & Customer Journey Evidence

Both journeys ran end-to-end against the built `npm.cmd run start` server (`http://127.0.0.1:3146`) using synthetic `Shop P5 Alpha` (with invited/redeemed Operator & Viewer accounts), `Shop P5 Beta` (isolation control), and staff Admin / Viewer accounts:

| Area | Tested Flow & Edge Cases | Observed Result |
|---|---|---|
| **Onboarding & Access** | Admin creates Alpha/Beta customers & hubs; invites Alpha Operator & Viewer via local one-use codes (`sent: false`); both redeem at `/api/access`; admin resets Viewer revoking live session (`307` -> `/login?error=expired`); Viewer write attempts denied (`403`) | PASS |
| **Empty States** | Fresh Customer Alpha opens `/orders`, `/shipments`, `/exceptions`, `/analytics` | PASS — explicit empty messages rendered (`No orders match`, `No shipments match`, `No matching cases`, `No shipments match these filters`) |
| **Single & Bulk Orders** | Invalid negative price rejected (`400`, `0` writes); Admin creates `P5-EMP-PRE-01` & `P5-EMP-COD-01`; bulk preview+commit imports `P5-BULK-PRE-01` & `P5-BULK-COD-01` while rejecting malformed `P5-BULK-BAD-01`; replay returns `existing_id` without overwriting; Customer Alpha creates `P5-CUST-COD-01`; Beta order hidden from Alpha (`notFound()` shell, zero Beta leakage) | PASS |
| **Simulated Booking, Expiry & Retry** | Immutable quote trigger blocks `UPDATE shipping_quotes`; order edit invalidates stale quote (`409`); 15-minute boundary expiry rejected; `fail_once` returns `retryable` then books cleanly on same `request_key`; `timeout_after_booking` returns `unknown` then `shipping_reconcile` recovers exact single shipment | PASS |
| **Printing & Labels** | `/shipments/[id]/documents?type=waybill`, `label`, `manifest` return `200` with `SIM-` AWB and prominent simulated/not-for-carrier watermark; `@media print` present in `app/globals.css`; Step 3 confirmed that label and manifest parameters both fall back to a waybill. Only invoice selects a different document. ZPL format rejected (`400`) in carrier settings | PASS |
| **Tracking, NDR/NPR & POD** | `in_transit` -> `exception` auto-opens NDR case; Customer Alpha requests reattempt; Admin resolves case (tracking unchanged); `delivered` + duplicate scan deduplicated; Customer Alpha uploads PNG POD & Admin marks `verified`; NPR case opened & `/exceptions?queue=npr&status=open` persists filter | PASS |
| **Returns & QA** | Customer Alpha quotes & books full reverse shipment on delivered `P5-EMP-PRE-01`; reverse `delivered` replayed; Admin accepts Return QA (`qa_status = 'accepted'`) | PASS |
| **Freight & Feedback** | Admin records supplied quote (`INR 150.00`) vs. invoice (`INR 185.00`) -> variance `+INR 35.00` (`+3,500` paise) & resolves discrepancy; Customer Alpha submits `9/10` feedback | PASS |
| **Support & Scoped Exports** | Admin switches into Alpha with audit reason -> downloads `/api/orders/export` (zero Beta rows) & `/api/reports?format=xlsx` (valid `PK` zip header) -> stale `X-Avon-Scope-Customer: workspace` rejected (`409`) -> returns to workspace | PASS |
| **Mobile, Keyboard & Print** | Verified `Skip to content`, `<nav>` pagination landmarks (`Orders pagination`), visible-page select-all labels, `@media (max-width: 420px)` & `@media print` rules in built HTML/CSS. *(Interactive Chrome DevTools rendering was not run in Step 2 because Chrome remote debugging is disabled on this machine; Step 3 may perform visual spot-checks if needed.)* | PASS (SSR/CSS verified; live Chrome skipped — see Gaps) |

### Totals Reconciliation (Synthetic `Shop P5 Alpha` Scope)

Every database aggregate matched the exact expected business arithmetic with zero missing, duplicate, or cross-customer records:

| Dimension | Expected | Observed in SQLite | Status |
|---|---:|---:|---|
| **Orders (count)** | `5` | `5` | Reconciled |
| **Orders (total value)** | `645,000` paise (`INR 6,450.00`) | `645,000` paise | Reconciled |
| **COD Orders (count)** | `3` | `3` | Reconciled |
| **COD Orders (value)** | `470,000` paise (`INR 4,700.00`) | `470,000` paise | Reconciled |
| **Forward Shipments** | `4` (`1` delivered, `3` `info_received`) | `4` (`1` delivered, `3` `info_received`) | Reconciled |
| **Return Shipments** | `1` (`delivered`, QA `accepted`) | `1` (`delivered`, QA `accepted`) | Reconciled |
| **Shipment Price vs. Simulator Receipts** | Equal (`34,500` paise) | `34,500` paise (`shipments` = `simulator_receipts`) | Reconciled |
| **Freight Comparisons** | `1` (`15,000` quoted / `18,500` invoiced / `+3,500` variance) | `1` (`15,000` / `18,500` / `+3,500` paise) | Reconciled |

---

## 4. Operational, Failure, Recovery & Rollback Drills

| Drill | Procedure | Timing & Observed Outcome |
|---|---|---|
| **Missing / Invalid Config** | Launched `scripts/web.ts` and `scripts/scheduler.ts` with missing `AVON_MODE`, missing DB file, `AVON_HOST=0.0.0.0`, mismatched `AVON_ORIGIN`, and short `AVON_CREDENTIAL_KEY` | All exited `1` with redacted JSON events (`invalid_mode_or_origin`, `database_missing`, `invalid_binding`, `origin_mismatch`, `invalid_key_config`); zero DB files created |
| **Graceful Shutdown** | Sent IPC `shutdown` to running scheduler watcher and web server | Scheduler emitted `stopped` (`exit 0`); web emitted `draining` -> `stopped` (`exit 0`) |
| **Restart Mid-Job** | Committed scheduled report claim, aborted finalization (`simulated_crash`), reopened DB in restarted worker | Lease fenced duplicate execution at `due + 299,999 ms` (`0` runs); recovered once at `due + 300,000 ms` (`attempt = 2`, `1` ready output) |
| **Backup & Restore (With Key)** | Saved encrypted Blue Dart settings under separately provisioned `AVON_CREDENTIAL_KEY`, ran `db:backup` (`367.4 ms`), wrote post-snapshot `P5-POST-SNAP-LOST`, restored into empty path A + `db:migrate` + `npm run start` (`3147`) | Start-to-usable verified service: **`1,295.0 ms`**; `/api/health` & `/api/ready` `200`; old session rejected `307`; encrypted Blue Dart `ready_for_adapter: true`; `5` Alpha orders intact; `P5-POST-SNAP-LOST` absent (**1 lost post-snapshot write**) |
| **Backup & Restore (Without Key -> Recovery)** | Restored same backup into empty path B without `AVON_CREDENTIAL_KEY`; checked readiness & attempted overwrite; then provisioned original key separately & restarted | Without key: `key_mismatch: true`, no `credential.key` auto-created, overwrite rejected `409`. After provisioning original key & restarting: `ready_for_adapter: true`, zero plaintext secret exposure (**`1,453.5 ms`** total) |
| **Rollback With Older Checkout (`abcb4bc`)** | Built P4 `main` (`abcb4bc`), created `P4-PRE-UPGRADE-01`, took P4 backup, upgraded copy to P5 `528a3249`, wrote `P5-CANDIDATE-DELTA`, stopped P5 gracefully, preserved P5 DB, restored P4 backup into a fresh path under `abcb4bc`, started `abcb4bc` | Start-to-usable rollback: **`908.5 ms`**; `P4-PRE-UPGRADE-01` restored under `abcb4bc`; `P5-CANDIDATE-DELTA` absent from rolled-back P4 DB and preserved intact in retained P5 DB for manual reconciliation |

### Failures Encountered & Retested

- **Application defects found during rehearsal:** `0`.
- **Rehearsal harness adjustments (retested to 100% pass):** Aligned harness fixture parsing to the two-line `.local/setup-credentials.txt` format, supplied optimistic `revision` on `access reset` and `return_qa`, matched Next.js streamed-shell `notFound()` verification (identical to `scripts/http-check.ts`), verified `lib/imports.ts` duplicate replay (`status: "error"` + `existing_id`), and tested quote immutability + stale revision + boundary expiry directly rather than mutating the immutable `shipping_quotes` table.

---

## 5. Honest Reference Benchmark & Unresolved Gaps

Benchmarked against [docs/reference-audit.md](../reference-audit.md), [docs/eshipz-platform-guide-2026-12-11.md](../eshipz-platform-guide-2026-12-11.md), and [docs/carrier-integration-contract.md](../carrier-integration-contract.md):

| Area | Reference Evidence | Avon Behavior & Improvement | Unresolved Gap / Owner |
|---|---|---|---|
| **Authentication & Invites** | Login inspected; Google OAuth & email recovery unseen | Local salted passwords, one-use 30-min local codes, immediate session revocation on disable/reset/archive, customer switching with audit log | External email/SMS delivery, SSO/Google OAuth, and initial hosted admin bootstrap remain pending hosting approval (Avon) |
| **Orders & Bulk Import** | Shipped worklist, single order form & 5,000-row bulk uploader inspected; submission unverified | Full single & 71-column Excel/CSV/TSV import with whole-file grouping, atomic per-order writes, error CSV export, safe replay, URL-persisted filters, visible-page select-all | External marketplace/storefront live sync (Shopify/WooCommerce webhooks) not connected — local authenticated channel replay only (Avon) |
| **Carrier Booking & Labels** | Carrier catalog & Create Shipment form inspected; live rate/book/print unverified | Offline deterministic simulator, immutable quotes, 15-min expiry, intent-first booking journal, `shipping_reconcile` recovery, simulated printable waybills and invoice summaries | **Live Blue Dart (and DTDC/Delhivery) API adapters** pending official API docs & sandbox access; Separate manifests and labels unavailable. ZPL thermal generation disabled until real adapter exists (Avon) |
| **Tracking, POD & Exceptions** | NDR/NPR queues & POD counters inspected; AI POD claim unverified | Deduplicated tracking replay/CSV upload, auto-opened NDR cases, bounded 25/page NDR/NPR queues with URL filters, private PNG/JPEG POD upload & manual staff review | Carrier tracking webhooks/polling, carrier-side NDR/NPR dispatch, and automated AI POD scoring are not implemented (Avon) |
| **Returns, Freight & Analytics** | Returns QA, Freight Audit, NPS, Reports & Hawk Eye listed/inspected; Hawk Eye blocked | Full reverse booking & staff QA, supplied quote-vs-invoice variance reconciliation, customer NPS, bounded CSV/XLSX exports with progress/cancel & local scheduled outbox (three attempts total) | Partial-item returns, automated refunds/credit notes, carrier COD remittance/postpaid wallets, scheduled email delivery, and embedded Hawk Eye BI remain out of local scope (Avon) |
| **Capacity & Hosting** | Not applicable to local SQLite | Verified 5/15/30 short local mixed bursts in P4 (`p4-report.md`); pinned runtime, health/ready probes, redacted logs, backup/restore & rollback | Production concurrency budget, RPO/RTO targets, managed PostgreSQL migration, TLS proxy, secret manager, and commercial go-live approval remain open (Avon) |

---

## 6. Release Status Boundary

- **Local Rehearsal:** **PASS** on candidate `528a3249f6d16697f1472d3c1d3a887983923651` (subject to Step 3 verification and post-P5 cumulative CodeRabbit review).
- **Carrier Sandbox:** **NOT STARTED** (blocked on official Blue Dart API documentation and authorized sandbox credentials).
- **Commercial / Live Launch:** **NOT AUTHORIZED** (requires Avon sign-off on carrier approval, hosting/database, commercial operations, and customer-data governance per `docs/production-roadmap-antigravity.md`).
