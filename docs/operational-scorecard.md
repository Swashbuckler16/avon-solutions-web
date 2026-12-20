# Avon Solutions | Operational Functionality Scorecard

**Roadmap:** `docs/operational-functionality-roadmap.md`
**Baseline comparison:** `docs/eshipz-avon-parity-2026-12-20.md`
**Cycle base commit SHA:** `dec923863e67d2f738fdb813f7bf0a32b0f7f8cd` (branch `main`)
**Phase 1 verified commit SHA:** `35bff88f444375933e09d69c1ed1b3c227b925fa` (branch `main`)
**Environment constraints:** Local SQLite (`migrations/`), offline simulator architecture, no live carrier calls, no external hosting or email delivery.

## Scoring Rules & Progress Reconciliation

- **Denominator:** **50** frozen scored local checks (`12 + 12 + 11 + 8 + 7 = 50`), matching `docs/operational-functionality-roadmap.md` exactly.
- **Excluded (10 checks outside the denominator):**
  - 6 external outcomes: `2, 24, 25, 39, 47, 52`
  - 4 reference uncertainties: `49, 50, 55, 60`
- **Formula:** `Verified passed local checks / 50 × 100`
  - Minimum final target: **45 / 50 (90.0%)**
  - Stretch final target: **48 / 50 (96.0%)**
- **Strict verification rule:** A historical baseline label (`Local` in `eshipz-avon-parity-2026-12-20.md`) is recorded in **Baseline status** only and does **not** count as a verified pass until its defined operational acceptance criteria are explicitly demonstrated and evidenced. No partial credit and no double-counting.
- **Status taxonomy:** `Verified Pass` · `Partial` · `Pending dependency` · `Baseline only (untested)` · `Failed` · `Blocked` · `Untested`

## Summary Snapshot

| Milestone | Starting SHA | Commit SHA | Verified Pass (/50) | Share | Notes |
|---|---|---|---:|---:|---|
| Baseline before Phase 1 | `dec9238` | `dec9238` | 0 / 50 | 0.0% | 13 historical `Local` rows in read-only audit; 0 verified against new operational acceptance criteria |
| Operational Phase 1 (Reconciled) | `dec9238` | `35bff88f` | 9 / 50 | 18.0% | 9/12 Phase 1 checks verified (`1, 3, 4, 6, 7, 8, 9, 26, 28`); 3/12 (`5, 10, 27`) held `Pending dependency` (Phases 2/3). Corrects earlier `17/50` overcount that included 8 unverified Phase 2–5 baseline rows. |
| Operational Phase 2 (In Progress) | `35bff88f` | Pending | Pending | Pending | Phase 2 owns 12 checks (`11–22`) plus Phase 1 dependency ID `10`. |

---

## Frozen 50 Scored Local Checks

### Operational Phase 1 — Antigravity (12 Checks: `1, 3, 4, 5, 6, 7, 8, 9, 10, 26, 27, 28`)

| Audit ID | Feature description | Responsible phase | Baseline status (`dec9238`) | Current verification status | Evidence | Remaining work | Dependency | Retest phase |
|---:|---|---|---|---|---|---|---|---|
| 1 | Email and password sign-in, logout, scoped sessions & read-only restrictions | Phase 1 (Antigravity) | Local | **Verified Pass** | `tests/op-phase1.test.ts`, `test:http` (13 groups), interactive Chrome check (admin/customer/viewer). | None | None | Phase 4 (Codex audit) |
| 3 | Sidebar, breadcrumbs, theme toggle & customer scope at desktop and narrow widths | Phase 1 (Antigravity) | Local | **Verified Pass** | Interactive Chrome check at `1366px` & `320px`, dark mode toggle, zero horizontal overflow, customer switch & return (`components/shell.tsx`). | None | None | Phase 4 (Codex audit) |
| 4 | Date-scoped shipment, delivery, NDR & NPR dashboard cards linking to filtered queues | Phase 1 (Antigravity) | Partial | **Verified Pass** | `lib/overview.ts`, `tests/op-phase1.test.ts`, interactive Chrome check reconciling 48 orders between dashboard KPI card and `/orders?from=...&to=...`. | None | None | Phase 4 (Codex audit) |
| 5 | Global role-aware Quick Actions preserving customer context | Phase 1 (Antigravity) | Gap | **Pending dependency** | Implemented in `components/shell.tsx`, Escape/focus & role menus verified in Chrome; links to upload, order, shipment, bulk/trips, local tracking, NDR. | Link external AWB enrollment shortcut once built. | Phase 3 ID `36` | Phase 3 |
| 6 | Order operational status presets/tabs (New, Unprocessed, Shipped, Cancelled, All, COD) with counts | Phase 1 (Antigravity) | Local | **Verified Pass** | `lib/orders.ts`, `app/(workspace)/orders/page.tsx`, `tests/op-phase1.test.ts`, interactive Chrome tab & reset check. | None | None | Phase 4 (Codex audit) |
| 7 | Per-user order list column preferences persisting across reload | Phase 1 (Antigravity) | Local | **Verified Pass** | `migrations/015-operational-phase1.sql` (`user_table_preferences`), `lib/workspace.ts`, `tests/op-phase1.test.ts`, Chrome reload persistence check. | None | None | Phase 4 (Codex audit) |
| 8 | Advanced order filters (date/time, source, country, destination, state, payment, sender/receiver, SKU, store, customer, warehouse, tags) aligned with counts & CSV export | Phase 1 (Antigravity) | Partial | **Verified Pass** | Unified `listOrders()` filter builder, `/api/orders/export`, `tests/op-phase1.test.ts` parity assertions. | None | None | Phase 4 (Codex audit) |
| 9 | Paste-many Order ID / Trip ID bulk search & customer-scoped Trip management | Phase 1 (Antigravity) | Gap | **Verified Pass** | `lib/trips.ts`, `components/trips-panel.tsx`, `tests/op-phase1.test.ts` (60+ IDs across 4 pages, duplicates/invalid/unmatched/ambiguous, zero cross-customer leak), Chrome trip create & history check. | None | None | Phase 4 (Codex audit) |
| 10 | Cross-page selection, merge candidate review & batch shipping handoff | Phase 1 (Antigravity) | Partial | **Pending dependency** | Cross-page selection (cleared on customer switch), merge preview, and `avon_phase2_batch_contract` verified in Chrome & unit tests. | Consume contract in Phase 2 multi-shipment composer and retest end-to-end. | Phase 2 ID `22` | Phase 2 |
| 26 | Shipment lifecycle queues (grouped In-Process + All, Delivered, RTO, Cancelled & detailed tracking statuses) | Phase 1 (Antigravity) | Local | **Verified Pass** | `lib/shipping.ts`, `components/shipment-worklist.tsx`, `tests/op-phase1.test.ts`, Chrome `/shipments?status=in_process` check. | None | None | Phase 4 (Codex audit) |
| 27 | Shipment operational filters (multi-AWB, carrier, payment, source, ETA, attempts, substatus, tags, label/manifest state) & persistent columns | Phase 1 (Antigravity) | Partial | **Pending dependency** | All Phase 1 filters and persistent columns implemented and tested (`lib/shipping.ts`, `components/shipment-table.tsx`); `manifest_status` honestly reports `Unmanifested (Phase 3)`. | Connect real manifest status filter once Phase 3 manifests exist. | Phase 3 ID `34` | Phase 3 |
| 28 | AWB shipment detail drawer (Details, Tracking, Notes, Prev/Next, preserved filters/scroll & full-page permalink) | Phase 1 (Antigravity) | Partial | **Verified Pass** | `components/shipment-drawer.tsx`, `GET /api/shipments/[id]`, `tests/op-phase1.test.ts`, interactive Chrome check (tabs, note creation, Prev/Next, Escape close, filter & scrollY preserved, 320px full-width drawer). | None | None | Phase 4 (Codex audit) |

### Operational Phase 2 — Antigravity (12 Checks: `11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22`)

| Audit ID | Feature description | Responsible phase | Baseline status (`dec9238`) | Current verification status | Evidence | Remaining work | Dependency | Retest phase |
|---:|---|---|---|---|---|---|---|---|
| 11 | Domestic prepaid/COD single order creation with totals, address confirmation & unique references | Phase 2 (Antigravity) | Local | Baseline only (untested) | Pending Phase 2 verification. | Enhance review, confirmation, tags, addresses & retest. | None | Phase 2 |
| 12 | Seller & recipient details, item weights & dimensions separate from parcel measurements | Phase 2 (Antigravity) | Partial | Untested | Pending Phase 2 implementation. | Add inline seller override & item weight/dimensions. | None | Phase 2 |
| 13 | Multiple invoices & e-waybill support across order entry, editing, import, export & booking snapshots | Phase 2 (Antigravity) | Partial | Untested | Pending Phase 2 implementation. | Model multiple invoices in integer paise; migrate single invoices; extend split/merge. | None | Phase 2 |
| 14 | Mapped bulk order import (XLSX/CSV/TSV, 5,000 rows, 5 MB) with Phase 2 fields | Phase 2 (Antigravity) | Local | Baseline only (untested) | Pending Phase 2 extension & verification. | Support multi-invoice, SKU-HSN, item dims, box & RTO fields; maintain parity with manual orders. | None | Phase 2 |
| 15 | Reuse & prepare orders (clone, edit, split, merge) preserving totals, lineage & unique identifiers | Phase 2 (Antigravity) | Local | Baseline only (untested) | Pending Phase 2 multi-invoice extension & verification. | Extend split/merge validation & audit to multiple invoices. | None | Phase 2 |
| 16 | Reusable customer address roles (Pickup, Seller, Delivery, Return, RTO) with defaults & overrides | Phase 2 (Antigravity) | Partial | Untested | Pending Phase 2 implementation. | Build customer-scoped address book with role defaults, deactivation guard & immutable booking snapshots. | None | Phase 2 |
| 17 | Reusable package dimension catalogue (named boxes, tare, max weight, default box) | Phase 2 (Antigravity) | Partial | Untested | Pending Phase 2 implementation. | Add Settings package catalogue & integrate across order/shipment/rules without double-counting tare. | None | Phase 2 |
| 18 | Customer-scoped SKU-to-HSN mapping master with preview, conflicts & bulk import | Phase 2 (Antigravity) | Gap | Untested | Pending Phase 2 implementation. | Add Settings SKU-HSN master, conflict preview, leading-zero preservation & order/import integration. | None | Phase 2 |
| 19 | Prioritized package & warehouse pre-shipment rules with explanation & stale-preview rejection | Phase 2 (Antigravity) | Partial | Untested | Pending Phase 2 implementation. | Separate package & warehouse rule management, deterministic conflict explanations & revision checks. | None | Phase 2 |
| 20 | Advanced carrier allocation (PIN, value, pickup, payment, weight, fallbacks) with estimate provenance | Phase 2 (Antigravity) | Partial | Untested | Pending Phase 2 implementation. | Add rich rule conditions, ordered fallbacks, manual vs simulator provenance & expiry revalidation. | None | Phase 2 |
| 21 | Order-to-shipment search (new & held orders, trips) with explicit release of held orders | Phase 2 (Antigravity) | Partial | Untested | Pending Phase 2 implementation. | Support new, held, worklist & trip selection with explicit ready transition & eligibility reasons. | None | Phase 2 |
| 22 | Multi-shipment composer (single/multi-card drafts, bulk updates, Ship with Rules, Custom Ship, safe batch booking) | Phase 2 (Antigravity) | Partial | Untested | Pending Phase 2 implementation. | Build multi-card composer consuming Phase 1 selection contract, reusing existing booking/reconciliation. | Phase 1 ID `10` | Phase 2 |

### Operational Phase 3 — Antigravity (11 Checks: `23, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38`)

| Audit ID | Feature description | Responsible phase | Baseline status (`dec9238`) | Current verification status | Evidence | Remaining work | Dependency | Retest phase |
|---:|---|---|---|---|---|---|---|---|
| 23 | Bulk order-first dispatch review & simulated batch confirmation with per-row receipts | Phase 3 (Antigravity) | Local | Baseline only (untested) | Pending Phase 3 end-to-end verification. | Complete order-first handover flow after Phase 2 composer. | Phase 2 ID `22` | Phase 3 |
| 29 | Clone shipment into fresh draft without inheriting AWB, scans, receipt or e-waybill | Phase 3 (Antigravity) | Partial | Untested | Scheduled for Phase 3. | Implement shipment clone draft action. | Phase 2 | Phase 3 |
| 30 | Post-booking e-waybill amendment with reason, expiry & version history | Phase 3 (Antigravity) | Gap | Untested | Scheduled for Phase 3. | Implement versioned amendment preserving original snapshot. | Phase 2 ID `13` | Phase 3 |
| 31 | Pickup-scoped warehouse pick list grouped by SKU | Phase 3 (Antigravity) | Gap | Untested | Scheduled for Phase 3. | Build pick list generator & unresolved stock report. | Phase 2 | Phase 3 |
| 32 | Single & batch simulated labels with readable barcodes, test markings & reprint history | Phase 3 (Antigravity) | Simulated | Untested | Scheduled for Phase 3 (local simulated label & reprint provenance; live carrier label remains external). | Add batch label printing & document generation/reprint history. | Phase 2 | Phase 3 |
| 33 | Authorized invoice summary & associated invoice retrieval individually or in batch | Phase 3 (Antigravity) | Partial | Untested | Scheduled for Phase 3. | Add batch invoice retrieval clearly identified as summaries. | Phase 2 ID `13` | Phase 3 |
| 34 | Separate shipment declarations & numbered handover manifests (freeze/reprint/void) | Phase 3 (Antigravity) | Gap | Untested | Scheduled for Phase 3. | Build manifest batches & connect Phase 1 ID `27` filter. | Phase 2 | Phase 3 |
| 35 | Local pickup scheduling lifecycle (request, reschedule, cancel, missed pickup -> NPR) | Phase 3 (Antigravity) | Gap | Untested | Scheduled for Phase 3. | Build local pickup lifecycle distinguishing request vs simulated ack. | Phase 3 ID `34` | Phase 3 |
| 36 | Enroll external tracking-only AWBs individually or in bulk without booking | Phase 3 (Antigravity) | Gap | Untested | Scheduled for Phase 3. | Build Upload Tracking & connect Phase 1 ID `5` shortcut. | None | Phase 3 |
| 37 | Import tracking scans for existing & tracking-only shipments with preview & validation | Phase 3 (Antigravity) | Local | Baseline only (untested) | Scheduled for Phase 3 extension & verification. | Extend Update Tracking to tracking-only records. | Phase 3 ID `36` | Phase 3 |
| 38 | Extended tracking vocabulary (pickup registered, picked up, transit, OFD, delivered, exceptions, RTO substages) | Phase 3 (Antigravity) | Partial | Untested | Scheduled for Phase 3. | Expand normalized scan vocabulary preserving terminal states. | None | Phase 3 |

### Operational Phase 4 — Codex (8 Checks: `40, 41, 42, 43, 44, 45, 46, 48`)

| Audit ID | Feature description | Responsible phase | Baseline status (`dec9238`) | Current verification status | Evidence | Remaining work | Dependency | Retest phase |
|---:|---|---|---|---|---|---|---|---|
| 40 | Shipment detail promise date, actual vs chargeable weight, scan freshness, pickup ref, attempts & reasons | Phase 4 (Codex) | Partial | Untested | Scheduled for Phase 4 (plus Phases 1–3 independent audit). | Expose full delivery context without fabricating unknowns. | Phases 1–3 | Phase 4 |
| 41 | Separate scoped NDR & NPR exception cases created once including replay | Phase 4 (Codex) | Local | Baseline only (untested) | Scheduled for Phase 4. | Retest & connect Phase 3 missed-pickup triggers. | Phase 3 ID `35` | Phase 4 |
| 42 | Exception queue breakdowns (action required/requested, picked up, delivered, RTO), ageing & follow-up | Phase 4 (Codex) | Partial | Untested | Scheduled for Phase 4. | Add linked queue counters, attempt numbers & ageing. | Phase 4 ID `41` | Phase 4 |
| 43 | Authorized address/phone correction workflow with reason, review & stale-edit protection | Phase 4 (Codex) | Partial | Untested | Scheduled for Phase 4. | Build structured correction proposal & audit trail. | Phase 4 ID `41` | Phase 4 |
| 44 | Reattempt & RTO requests with distinct pending, simulated acceptance, refusal & retry states | Phase 4 (Codex) | Partial | Untested | Scheduled for Phase 4. | Separate local request state from carrier/parcel events. | Phase 4 ID `41` | Phase 4 |
| 45 | Batch NDR/NPR action file with preview, row validation, revision checks & idempotent replay | Phase 4 (Codex) | Gap | Untested | Scheduled for Phase 4. | Build validated bulk exception action importer. | Phase 4 ID `41` | Phase 4 |
| 46 | Editable reverse shipment draft from eligible delivered shipment with one-active-return guard | Phase 4 (Codex) | Partial | Untested | Scheduled for Phase 4. | Extend reverse draft UX preserving full-return guard. | Phase 2 | Phase 4 |
| 48 | Return receipt quality review (accept/reject, reason, history, QA filters, cancellation eligibility) | Phase 4 (Codex) | Local | Baseline only (untested) | Scheduled for Phase 4. | Verify return QA & manual POD permissions end-to-end. | Phase 4 ID `46` | Phase 4 |

### Operational Phase 5 — Codex (7 Checks: `51, 53, 54, 56, 57, 58, 59`)

| Audit ID | Feature description | Responsible phase | Baseline status (`dec9238`) | Current verification status | Evidence | Remaining work | Dependency | Retest phase |
|---:|---|---|---|---|---|---|---|---|
| 51 | Carrier account configuration & readiness diagnostics showing scope & disconnected status | Phase 5 (Codex) | Partial | Untested | Scheduled for Phase 5. | Verify readiness diagnostics never imply live access. | None | Phase 5 |
| 53 | Revocable, expiring local customer tracking link exposing only permitted milestones | Phase 5 (Codex) | Gap | Untested | Scheduled for Phase 5. | Implement tokenized loopback tracking view & revocation. | Phase 3 ID `38` | Phase 5 |
| 54 | Local notification preferences, opt-outs, templates & deduplicated outbox (no real delivery) | Phase 5 (Codex) | Gap | Untested | Scheduled for Phase 5. | Build offline notification outbox & preview workflow. | Phase 4 | Phase 5 |
| 56 | Linked analytics dashboards (Overview, Shipment, Order, NDR, NPR) reconciling with queues | Phase 5 (Codex) | Partial | Untested | Scheduled for Phase 5. | Unify date basis, cohorts & drill-downs across analytics. | Phases 1–4 | Phase 5 |
| 57 | Freight audit discrepancies, dispute outcomes & feedback/NPS reconciliation | Phase 5 (Codex) | Partial | Untested | Scheduled for Phase 5. | Reconcile freight audit & NPS against controlled samples. | Phase 5 ID `56` | Phase 5 |
| 58 | Report downloads (CSV/XLSX), immutable snapshots, retry history & recurring local schedules | Phase 5 (Codex) | Local | Baseline only (untested) | Scheduled for Phase 5. | Retest full report lifecycle & restart recovery. | None | Phase 5 |
| 59 | Report builder (creation vs delivery date, source, ID lists, customer) & local email outbox | Phase 5 (Codex) | Partial | Untested | Scheduled for Phase 5. | Add date basis, ID lists & recipient preview in local outbox. | Phase 5 ID `58` | Phase 5 |

---

## Excluded Checks (10 IDs — Outside the 50-Check Local Denominator)

### External Outcomes (6 IDs: `2, 24, 25, 39, 47, 52`)

| Audit ID | Feature description | Baseline status | Status | Reason excluded from 50-check denominator |
|---:|---|---|---|---|
| 2 | Identity provider (Google SSO) & external account recovery/verification delivery | Gap | Excluded (External) | Requires external identity provider / real email delivery. |
| 24 | Live carrier service availability, real-time rates & ETA | Simulated | Excluded (External) | Requires live carrier APIs (Blue Dart first). |
| 25 | Live carrier booking, AWB allocation, timeout lookup & cancellation acknowledgement | Simulated | Excluded (External) | Requires live carrier APIs. |
| 39 | Automated external carrier tracking polling & webhooks | Gap | Excluded (External) | Requires live carrier APIs / webhooks. |
| 47 | Live reverse pickup & reverse AWB allocation | Simulated | Excluded (External) | Requires live carrier APIs. |
| 52 | Live store order ingestion & fulfillment write-back | Simulated | Excluded (External) | Requires authorized live store credentials. |

### Reference Uncertainties (4 IDs: `49, 50, 55, 60`)

| Audit ID | Feature description | Baseline status | Status | Reason excluded from 50-check denominator |
|---:|---|---|---|---|
| 49 | Proof of delivery premium / AI verification | Unverified | Excluded (Uncertainty) | Plan-gated on reference account (manual private POD retested in Phase 4). |
| 50 | Company settings & sales-channel admin entitlements | Unverified | Excluded (Uncertainty) | Admin-restricted on reference account. |
| 55 | Postpaid & COD financial settlement ledger | Unverified | Excluded (Uncertainty) | No verified reference settlement ledger workflow. |
| 60 | Hawk Eye embedded external analytics | Unverified | Excluded (Uncertainty) | Plan-gated on reference account. |
