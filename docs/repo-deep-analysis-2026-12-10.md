# Avon Solutions (`avonsolutions`) — Deep Repository Analysis

- **Analysis Date:** 10 December 2026
- **Baseline Commit:** `5440b1e` (`main`)
- **Local Untracked Planning Reference:** `docs/Avon-Commercial-Launch-Guide-2026-12-01.pdf` (30-page commercial transition guide baselined on `5440b1e`)
- **Runtime & Verification:** Node.js `v26.13.0`, Next.js `16.4.6`, React `19.3.1`, TypeScript `7.0.2` (`tsc --noEmit`: **0 errors**; `npm test`: **51/52 active tests pass** in restricted sandbox, 2 POSIX-only skipped on Windows, 1 sandbox hard-link `EPERM` noted below)

> [!IMPORTANT]
> This repository is a **complete, rigorously tested 7-stage local shipping operations model** inspired by `app.eshipz.com` workflows, not yet a live multi-user production carrier aggregator. All carrier quotes, `SIM-*` waybills, labels, tracking events, channel syncs, and scheduled report outboxes are **deliberately local/simulated** per [AGENTS.md](../AGENTS.md) and [carrier-integration-contract.md](carrier-integration-contract.md).

---

## 1. Executive Assessment

The codebase (~120 tracked files across `migrations/`, `lib/`, `app/`, `components/`, `scripts/`, `tests/`, and `docs/`) exhibits unusually strong engineering discipline:
- **Zero-bloat stack ("Ponytail" simplicity):** Only 10 runtime dependencies in [package.json](../package.json#L22-L33). Uses Node's built-in synchronous SQLite (`node:sqlite` `DatabaseSync`), native HTML forms/dialogs, self-hosted fonts (`@fontsource/dm-sans`, `@fontsource/manrope`), and a single cohesive CSS design-token stylesheet ([globals.css](../app/globals.css)).
- **Strong transactional & domain invariants:** Integer `paise` money storage, exact `BigInt` volumetric/actual weight arithmetic, optimistic concurrency (`revision` columns with HTTP `409` conflict checks), immutable booking and report snapshots, and `SAVEPOINT`-based dry-run file previews.
- **Iterative audit history:** Prior functionality and CodeRabbit audits through 30 November 2026 ([functionality-audit-2026-11-30.txt](functionality-audit-2026-11-30.txt), [high-medium-fixes-2026-11-30.txt](high-medium-fixes-2026-11-30.txt), [low-priority-fix-2026-11-30.txt](low-priority-fix-2026-11-30.txt)) resolved findings `A01`–`A06`.
- **Fresh audit outcome:** Our line-by-line inspection of commit `5440b1e` uncovered **11 previously undocumented bugs, isolation/margin leaks, and performance bottlenecks** (2 High, 6 Medium, 3 Low) detailed in **Section 4**.

---

## 2. System Architecture & Module Map

```mermaid
flowchart TD
  Browser["Browser Client (React 19 Client Components)"]
  RSC["Next.js 16 App Router RSC Pages (app/(workspace)/**)"]
  API["Route Handlers (app/api/**)"]
  Auth["Auth & Origin Layer (lib/auth.ts, lib/auth-core.ts)"]
  Domain["Domain Services (lib/orders.ts, shipping.ts, dispatch.ts, operations.ts, reconciliation.ts, reports.ts)"]
  Sim["Pricing & Simulators (lib/carrier-simulator.ts, lib/rate-cards.ts)"]
  DB["SQLite WAL Engine (lib/db.ts -> .local/avon.sqlite, Schema v9)"]
  CLI["Operational Scripts (scripts/setup.ts, backup.ts, scheduler.ts, http-check.ts, performance.ts)"]

  Browser -->|"GET Navigation / Filters"| RSC
  Browser -->|"POST JSON (<=2 MB) + Origin Header"| API
  RSC --> Auth
  API --> Auth
  RSC --> Domain
  API --> Domain
  Domain --> Sim
  Domain -->|"BEGIN IMMEDIATE / SAVEPOINT"| DB
  CLI --> Domain
  CLI --> DB
```

### Layer-by-Layer Breakdown

| Layer | Key Files | Design & Responsibilities |
| --- | --- | --- |
| **Persistence & Schema (v1–v9)** | [db.ts](../lib/db.ts), [001-foundation.sql](../migrations/001-foundation.sql) – [009-customer-references.sql](../migrations/009-customer-references.sql), [backup.ts](../lib/backup.ts) | Single `DatabaseSync` connection with `WAL` mode, `foreign_keys = ON`, `busy_timeout = 5000`, and `BEGIN IMMEDIATE` migration locks. **23 tables** covering users, sessions, customers, warehouses, orders, order links/events, quotes, booking attempts, shipments, tracking events, POD blobs, exceptions, rules, channels, freight entries/imports, feedback, reports, and branding/preferences. Online SQLite backup API + full `sqlite_schema` structural verification + atomic `linkSync` publication. |
| **Identity, RBAC & Tenant Scope** | [auth-core.ts](../lib/auth-core.ts), [auth.ts](../lib/auth.ts) | 3 roles (`admin`, `operator`, `viewer`) + optional `customer_id` foreign key on `users`. Avon staff have `customer_id = NULL`; customer accounts get `role = 'operator'` scoped to their `customer_id`. Archiving a customer (`active = 0`) immediately deletes their sessions and blocks `sessionUser()` / `authenticate()` via `EXISTS` subqueries. |
| **Orders, Imports & Dispatch** | [orders.ts](../lib/orders.ts), [imports.ts](../lib/imports.ts), [dispatch.ts](../lib/dispatch.ts), [rate-cards.ts](../lib/rate-cards.ts) | Domestic & international order validation (ISO country via `Intl.DisplayNames`, IANA timezones, HSN requirements, integer paise). Browser-chunked CSV/TSV/XLSX import up to 5 MB / 5,000 rows (250-row API batches). Deterministic SKU-to-box packing plans with SHA-256 preview tokens, atomic order split/merge with `order_links` lineage, manual rate cards, and cheapest/fastest/balanced bulk allocation. |
| **Shipping, Tracking, Returns & POD** | [shipping.ts](../lib/shipping.ts), [carrier-simulator.ts](../lib/carrier-simulator.ts), [shipping-format.ts](../lib/shipping-format.ts) | 15-minute `shipping_quotes` bound to order & warehouse `revision`s; idempotent `booking_attempts` (`(user_id, request_key)`) handling `fail_once` and `timeout_after_booking` lost-response recovery; partial unique indexes preventing duplicate active forward or reverse bookings; monotonic tracking milestone state machine preserving exception milestones; `sharp` PNG/JPEG sanitization stored as private SQLite BLOBs. |
| **Operations, Finance & Analytics** | [operations.ts](../lib/operations.ts), [reconciliation.ts](../lib/reconciliation.ts), [reports.ts](../lib/reports.ts), [performance.ts](../lib/performance.ts), [excel.ts](../lib/excel.ts) | NDR/NPR exception queues & history, priority shipping rules, idempotent local channel replay, freight quote-vs-invoice variance & dispute resolution, 0–10 NPS delivery feedback, schematic India regional tile map, saved CSV/XLSX report schedules with immutable JSON workbook snapshots. |
| **HTTP Endpoints & App Router UI** | [route.ts](../app/api/operations/route.ts) + 8 specialized API routes, 23 pages under `app/`, 13 components under `components/` | Unified RPC-style mutation gateway (`POST /api/operations`, 34 actions) enforcing auth, `Origin` check, `writable(user)`, and 2 MB stream cap, paired with RSC data-fetching pages and progressive client forms. |

---

## 3. Notable Engineering Strengths

1. **Precision Arithmetic & Snapshot Immutability:**
   - [carrier-simulator.ts](../lib/carrier-simulator.ts#L13-L20) computes actual and volumetric (`L × W × H / 5000`) weights in exact `BigInt` units of `1 / 5e12 kg` before ceiling to `0.5 kg` increments, avoiding floating-point boundary bugs.
   - [shipping.ts](../lib/shipping.ts#L176-L226) freezes sender, recipient, items, packages, country codes, and pricing provenance into `shipping_quotes.snapshot` and `shipments.snapshot`, preventing later warehouse or customer edits from rewriting historical shipping labels.
   - [reports.ts](../lib/reports.ts#L300-L317) freezes generated XLSX report runs as immutable JSON snapshots so historical outbox downloads never drift when live records change.
2. **Defense-in-Depth Security Controls:**
   - **Password & Session Hygiene:** `scrypt` with 16-byte random salts, `timingSafeEqual`, equal-cost dummy verification for unknown emails ([auth-core.ts](../lib/auth-core.ts#L97-L99)), SHA-256 hashed session tokens in SQLite, and `HttpOnly; SameSite=Strict` cookies.
   - **POD Upload Hardening:** [shipping.ts](../lib/shipping.ts#L635-L655) caps uploads at 1 MB / 16 MP, decodes and re-encodes pixels to clean PNG via `sharp(..., { failOn: "warning" })` (stripping polyglots/EXIF/SVG/HTML), deduplicates by SHA-256, and serves via [route.ts](../app/api/proofs/%5Bid%5D/route.ts#L14-L20) with `Content-Security-Policy: default-src 'none'; sandbox` and `X-Content-Type-Options: nosniff`.
   - **SQLite Backup Integrity:** [backup.ts](../lib/backup.ts#L32-L78) uses SQLite's online backup API, runs `PRAGMA integrity_check` and `PRAGMA foreign_key_check`, compares every object's DDL in `sqlite_schema` against a fresh in-memory migrated DB, revokes sessions and pauses schedules on restore, checkpoints WAL, and publishes via no-overwrite hard link.

---

## 4. Newly Discovered Bugs, Security/Isolation Gaps & Bottlenecks

None of the 11 findings below were listed in the 28–30 November audits; all exist on baseline commit `5440b1e`.

> [!WARNING]
> **Finding #1 (High)** causes an unrecoverable error-boundary crash on `/exceptions` for staff once cumulative simulator shipments exceed 5,000, and **Finding #2 (High — Commercial Isolation)** exposes internal staff carrier-invoice reconciliation figures and dispute notes to customer accounts.

### 4.1 High-Priority Findings

#### F1 — Unhandled crash on `/exceptions` for Avon staff once total simulator shipments exceed 5,000
- **Where:** [page.tsx](../app/(workspace)/exceptions/page.tsx#L16-L20) calling [reports.ts](../lib/reports.ts#L103-L109)
- **Root cause:** To populate the `"Open a local exception"` `<select>` dropdown for staff, `Exceptions()` calls `reportRows(db, user, { mode: "simulator" })` with `search = undefined`, no status filter, no date range, and **no `try / catch`**, filtering out terminal statuses (`delivered`, `rto`, `cancelled`) only *after* `reportRows` returns. Inside `reportRows`, `search === undefined` runs `LIMIT 5001` across **all** historical simulator shipments and throws `InputError("Report exceeds 5,000 shipments. Narrow the date range.")` whenever `rows.length > 5000` — even if 4,999 shipments are already delivered and only 2 are active.
- **Impact:** Unlike `/analytics` (which catches `InputError` and shows a filter warning) and `/insights` (which passes `search = q`, triggering `LIMIT 50`), `/exceptions` crashes straight into [error.tsx](../app/error.tsx) with no UI filter to recover, locking staff out of the Exception Desk on workspaces > 5,000 simulator shipments. ([performance.ts](../scripts/performance.ts#L158-L165) tested 20,000 shipments against 5 routes using customer cookies, missing `/exceptions` as staff.)
- **Fix direction:** Query active non-terminal simulator shipments directly with a bounded `LIMIT` (e.g., newest 200 active shipments without an open exception case) instead of loading the entire historical `reportRows` cohort.

#### F2 — Internal staff carrier-freight reconciliation amounts & dispute notes are exposed to customer logins
- **Where:** [reports.ts](../lib/reports.ts#L101-L102), [reports.ts](../lib/reports.ts#L160-L163), [reports.ts](../lib/reports.ts#L203-L208), [reports.ts](../lib/reports.ts#L441-L445), [page.tsx](../app/(workspace)/insights/page.tsx#L58-L70), [page.tsx](../app/(workspace)/analytics/page.tsx#L169)
- **Root cause:** All freight write actions (`saveFreight`, `resolveFreight`, `reconcileFile("freight")`) enforce `staffOnly(user)`. However, `reportRows()` unconditionally `LEFT JOIN`s `freight_entries` even when `user.customer_id` is set, returning `quoted_paise`, `invoiced_paise`, `invoice_ref`, `resolution`, and staff `resolution_note` to customer accounts across `/insights`, `/analytics`, CSV exports, and XLSX workbooks.
- **Impact:** If Avon operates under its own carrier accounts with a freight markup (the primary commercial model in the 1 December Commercial Launch Guide, pp. 6 & 23), exposing raw carrier invoice comparisons and internal dispute notes leaks Avon's wholesale carrier cost, margin, and internal finance notes to end customers.

---

### 4.2 Medium-Priority Findings

#### F3 — `warehouses.code` is globally `UNIQUE` across all customers instead of customer-scoped
- **Where:** [001-foundation.sql](../migrations/001-foundation.sql#L24), [orders.ts](../lib/orders.ts#L382-L392), [route.ts](../app/api/operations/route.ts#L297-L301)
- **Root cause:** Migration 009 scoped `orders.reference` to `(customer_id, reference COLLATE NOCASE)`, but left `warehouses.code TEXT NOT NULL UNIQUE` global. (Seeded global fixtures already claim `MUM-01`, `BLR-01`, and `DEL-01` in [seed.ts](../lib/seed.ts#L38-L40).)
- **Impact:** Two isolated customers cannot both use common warehouse codes like `MAIN`, `WH-01`, or `BLR-01`. Attempting to do so returns HTTP `409` (`"That reference, code or email is already in use."`), creating both a multi-tenant usability collision and a cross-tenant code-existence oracle.

#### F4 — CSV formula-escape helper corrupts negative numbers (e.g., negative `Variance INR`) into text strings
- **Where:** [order-format.ts](../lib/order-format.ts#L38-L42) called by [reports.ts](../lib/reports.ts#L205-L207)
- **Root cause:** `csv()` converts every cell to a string (`let s = String(value ?? "")`) before testing `if (/^[\s]*[=+@-]/.test(s)) s = "'" + s;`, without checking `typeof value === "number"`.
- **Impact:** Whenever `invoiced_paise < quoted_paise`, `Variance INR` is a finite negative number (e.g., `-25.5`), which `csv()` emits as `"'-25.5"` (an apostrophe-prefixed text cell) instead of `-25.5`. Spreadsheet `SUM()` formulas silently ignore or error on those cells, and CSV output disagrees with `.xlsx` output (which keeps numbers typed via `write-excel-file`).

#### F5 — Stale hidden selections survive `router.refresh()` in `DispatchWorkbench` (`selected` vs `picked` divergence)
- **Where:** [dispatch-workbench.tsx](../components/dispatch-workbench.tsx#L67-L70), [dispatch-workbench.tsx](../components/dispatch-workbench.tsx#L173), [dispatch-workbench.tsx](../components/dispatch-workbench.tsx#L365-L371), [dispatch-workbench.tsx](../components/dispatch-workbench.tsx#L418-L421)
- **Root cause:** `app/(workspace)/dispatch/page.tsx` keys `DispatchWorkbench` by `${customer}:${q}`, which resets state on filter changes, **but `bulk_book` (line 420) calls `router.refresh()` without changing URL params or clearing `selected`**. Booked orders drop out of the refreshed `orders` prop (`picked` shrinks), while `selected` still holds the already-booked order IDs.
- **Impact:** Line 173 displays `{selected.length} selected` (counting invisible booked orders), and clicking **"Prepare selected shipments"** for any remaining visible order submits `{ orders: selected, strategy }` instead of `picked.map(o => o.id)`, generating spurious `"Mark the order ready (new) before booking."` errors for orders no longer in the table.

#### F6 — Root cause of the 486.3 ms `overview()` bottleneck (`G03`): missing `shipments(order_id)` index & 8-query CTE fan-out
- **Where:** [overview.ts](../lib/overview.ts#L19-L96), [004-shipping.sql](../migrations/004-shipping.sql#L14)
- **Root cause:**
  1. `shipments` has no general `shipments(order_id)` index — only `shipment_date(created_date)` and partial unique index `active_forward_order(order_id) WHERE direction='forward' AND status<>'cancelled'`.
  2. `overview()` executes **8 separate SQL queries**, every one of which attaches a double CTE (`WITH orders AS (...), shipments AS (SELECT s.* FROM main.shipments s JOIN orders o ON o.id=s.order_id)`), even for `orders`-only counts.
  3. Query #7 (`activity`, line 74) correlates against the `shipments` CTE (`SELECT id FROM shipments WHERE order_id=o.id ...`) rather than `main.shipments`, preventing partial-index usage.
- **Impact:** Directly explains why `overview()` peaks at **486.3 ms** (barely under the 500 ms budget on 10k orders / 20k shipments) while `listOrders` takes **0.6 ms** and `listShipments` takes **12.2 ms**.

#### F7 — Domestic `declared_value` conservation asymmetry between `split` and `merge`
- **Where:** [dispatch.ts](../lib/dispatch.ts#L193-L206) vs [dispatch.ts](../lib/dispatch.ts#L238-L248)
- **Root cause:** Domestic (`country === "IN"`) orders can include `details.shipping` (e.g., appointment request + non-zero `declared_value`). `transformOrder("split")` only partitions `declared_value` when `data.shipping.country !== "IN"` (line 193), copying the full `data.shipping.declared_value` onto **both** child orders for domestic shipments. Meanwhile, `transformOrder("merge")` (line 238) sums `declared_value` across all sources whenever `sources.some(s => s.details.shipping)` regardless of country.
- **Impact:** Splitting a domestic order with a declared value duplicates the amount across both replacements, and merging them back doubles it.

#### F8 — Login rate limiting keys solely on email hash without IP/global throttling
- **Where:** [auth-core.ts](../lib/auth-core.ts#L71-L85), [route.ts](../app/api/login/route.ts#L26)
- **Root cause:** `consumeLoginAttempt(db, email)` tracks `attempts <= 10` per 15-minute window keyed only by `SHA-256(email)`.
- **Impact:** For any network-reachable deployment: (1) an attacker can trivially DoS/lock out known staff emails (`admin@avon.local`) every 15 minutes with 10 unauthenticated requests, and (2) password-spraying across thousands of distinct emails bypasses the counter completely while forcing full `scrypt` CPU work and unbounded `login_attempts` rows.

---

### 4.3 Low-Priority & Polish Findings

#### F9 — User directory (`Team & access` and `GET /api/admin/users`) mixes external customer logins with internal staff & omits `!user.customer_id`
- **Where:** [route.ts](../app/api/admin/users/route.ts#L9-L16), [page.tsx](../app/(workspace)/settings/page.tsx#L27-L31), [page.tsx](../app/(workspace)/settings/page.tsx#L180-L195)
- **Details:** Both query `users` without `customer_id`, rendering external customer logins in the internal **"Team & access"** table as `operator` / `Operations`. Neither checks `!user.customer_id` (unlike `saveWorkspace` and `account` provisioning) — safe today only because customer logins are hardcoded to `role = 'operator'`, but a cross-tenant leak hazard as soon as customer-organization admin roles are introduced.

#### F10 — `applyRule` preview (`rule_preview`) allows non-editable orders, and `/automation` candidate list includes uneditable Stage 1 fixtures
- **Where:** [operations.ts](../lib/operations.ts#L320-L367), [page.tsx](../app/(workspace)/automation/page.tsx#L19-L23), [page.tsx](../app/(workspace)/automation/page.tsx#L79-L88)
- **Details:** `applyRule(..., commit = false)` skips `editable(db, order)`, returning a misleading success preview on already-booked/shipped/cancelled orders that fail with `409` on `rule_apply`. Additionally, `/automation` selects `status IN ('new','unprocessed')` without filtering out Stage 1 empty-JSON sample fixtures (`details = '{}'`) or orders with active shipments, and its static `"Create a rule"` warehouse selector lists warehouses across all customers (including `NULL`-customer seed warehouses) without customer labels.

#### F11 — UI Keys, Import Error Messaging, Path Resolution & Documentation Drift
- **Blank import references misreported as duplicates:** [imports.ts](../lib/imports.ts#L37-L42) and [order-import.tsx](../components/order-import.tsx#L63-L74) add `""` to `seen` before `validateOrder`, causing the 2nd+ rows with empty references to report `"Duplicate reference within this file."` instead of `"Order reference is required..."`.
- **Unkeyed `OperationForm` on `freight_resolve`:** [page.tsx](../app/(workspace)/insights/page.tsx#L80-L101) omits `key={String(r.freight_revision)}` (unlike `freight_save` on line 108), leaving uncontrolled `defaultValue` inputs displaying stale `"resolved"` state in the DOM after an amended `freight_save` reopens the discrepancy.
- **Duplicate React keys:** [page.tsx](../app/(workspace)/dashboard/page.tsx#L281) keys cross-customer dashboard rows by `row.reference` (non-unique across customers since Migration 009), and [shipping-controls.tsx](../components/shipping-controls.tsx#L150) keys quotes by `q.carrier + q.service` instead of `q.id || ...` (non-unique when two active manual rate cards for a customer share carrier and service name).
- **CWD-relative migrations & doc drift:** [db.ts](../lib/db.ts#L55) uses `resolve("migrations", file)` (`process.cwd()`) instead of `import.meta.dirname`. Early sections of [README.md](../README.md#L33-L57) and [local-release.md](local-release.md#L18) still cite Stage 1–5 limits ("6 migrations", "1 MB / 500 orders", "split/merge excluded") superseded by Stage 7 (9 migrations, 5 MB / 5,000 orders, working split/merge).

> [!NOTE]
> **Sandbox Test Note (`backup.test.ts`):** Running `npm test` inside a restricted Windows sandbox fails 1 of 52 active tests (`WAL backup restores records...` at [backup.ts](../lib/backup.ts#L78)) with `EPERM: operation not permitted, link` in `%TEMP%` because the sandbox blocks `CreateHardLinkW` (`fs.linkSync`) in temp directories. In a normal Windows terminal on NTFS, all 52 active tests pass.

---

## 5. Commercial Readiness & Alignment with the 1 December Launch Guide

The local `docs/Avon-Commercial-Launch-Guide-2026-12-01.pdf` sets out an accurate, realistic 12–20 week transition plan from this local SQLite model to a hosted Indian commercial platform. Comparing the codebase directly against that blueprint highlights five structural transitions required when moving beyond local Stage 7:

| Area | Current Local Implementation (`5440b1e`) | Commercial Production Requirement |
| --- | --- | --- |
| **Database & Concurrency** | Single-process synchronous `node:sqlite` (`DatabaseSync`) with `BEGIN IMMEDIATE` global write lock and inline SQLite BLOBs for PODs & report snapshots. | Async pooled **PostgreSQL** (`pg` / Drizzle / Kysely) + **private object storage** (S3/R2) with short-lived authorized download flows + separate migration runner outside web startup. |
| **Carrier Execution Boundary** | Synchronous in-transaction `bookShipment()` against `carrier-simulator.ts` (`SIM-*` AWBs). | Outbox/lease state machine: commit pending booking intent → release DB lock → worker calls live carrier API (Blue Dart first) with bounded timeout → commit AWB/label or route timeout to unknown-outcome reconciliation queue. |
| **Account Lifecycle (`G02`)** | Admin generates one-time random passwords displayed onscreen; no password reset, invite emails, per-user deactivation, role changes, or staff MFA. | Single-use expiring email invitations, self-service password reset, per-user deactivation & session listing/revocation, customer sub-roles (`owner`, `dispatcher`, `finance`, `viewer`), and staff MFA. |
| **Financial & Billing Model** | Single `freight_entries` table comparing supplied quote vs invoice (visible to customers — see **F2**); no customer wallet/ledger, GST tax split, or COD remittance ledger. | Separate customer billing ledger vs Avon wholesale carrier-cost ledger (strictly staff-only), Razorpay/invoiced payment reconciliation, and COD collection/remittance tracking. |
| **Background Work & Comms** | CLI loop `scripts/scheduler.ts` (`setInterval` 60s) writing to local `report_runs` outbox; manual authenticated replay for tracking and channels. | Durable worker queue for scheduled reports, carrier polling/webhook signature verification, and transactional email/SMS/WhatsApp (SPF/DKIM/DMARC + TRAI DLT templates). |

---

## 6. Recommended Next Steps (Prioritized)

1. **Immediate Local Hardening Batch (Low risk, SQLite-compatible):**
   - Fix **F1** (`/exceptions` >5,000 simulator shipments crash), **F2** (hide internal `freight_entries` & dispute notes from customer sessions, or explicitly separate customer-facing vs staff-only freight views), **F3** (scope `warehouses.code` uniqueness per customer via Migration 010), **F4** (exempt finite numeric values from apostrophe prefixing in `csv()`), and **F5** (sync/filter `selected` against `orders` in `DispatchWorkbench` and pass `picked.map(o => o.id)` to `bulk_quotes`).
   - Add `CREATE INDEX shipment_order ON shipments(order_id)` and streamline [overview.ts](../lib/overview.ts) (**F6**) to drop dashboard warm-query latency well below the 500 ms ceiling.
   - Clean up **F7**, **F9**, **F10**, **F11**, and reconcile stale Stage 1–5 limits in [README.md](../README.md) and [local-release.md](local-release.md).
2. **Pre-Commercial Foundation (Requires separate user authorization per [AGENTS.md](../AGENTS.md)):**
   - Complete the user account lifecycle (`G02` + **F8** IP-aware rate limiting).
   - Stand up the PostgreSQL + worker + object-storage branch and implement the Blue Dart adapter contract once official Blue Dart API specifications and sandbox credentials are obtained.
