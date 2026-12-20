# Avon Solutions | Operational Functionality Scorecard

**Roadmap:** `docs/operational-functionality-roadmap.md`
**Baseline comparison:** `docs/eshipz-avon-parity-2026-12-20.md`
**Starting commit SHA:** `dec923863e67d2f738fdb813f7bf0a32b0f7f8cd` (branch `main`)
**Phase 1 owner:** Antigravity (Neon and Hydrogen)
**Environment constraints:** Local SQLite (`migrations/`), offline simulator architecture, no live carrier calls, no external hosting or email delivery.

## Scoring Rules

- **Denominator:** **50** frozen local operational checks (audit IDs 1–60 minus 6 external-outcome checks and 4 reference-uncertainty checks).
- **Pass criteria:** Binary per check (`Pass` or `Pending` / `Partial` / `Gap`). No partial credit. A check moves to `Pass` only when all required local workflow behavior, customer isolation, validation, and regression tests pass and any external/later-phase dependency is accurately separated.
- **Target across Phases 1–5:** Minimum **45 / 50 (90%)**, target **48 / 50 (96%)**.

## Summary Snapshot

| Milestone | Starting SHA | Commit SHA | Local Pass (/50) | Share | Notes |
|---|---|---|---:|---:|---|
| Baseline before Phase 1 | `dec9238` | `dec9238` | 13 / 50 | 26.0% | Existing baseline from `eshipz-avon-parity-2026-12-20.md` |
| Operational Phase 1 (Completed) | `dec9238` | Pending commit | 17 / 50 | 34.0% | 9/12 Phase 1 IDs full Pass (`1, 3, 4, 6, 7, 8, 9, 26, 28`); 3/12 (`5, 10, 27`) implemented locally and held Pending on explicit Phase 2/3 dependencies |

---

## Frozen 50 Scored Local Checks

### Phase 1 — Worklists, Navigation, Bulk Search, Trips & AWB Drawer (12 IDs)

| ID | Check | Baseline (`dec9238`) | Phase 1 Status | Evidence & Notes |
|---:|---|---|---|---|
| 1 | Email and password sign-in & scoped roles | Local | **Pass** | Verified staff, customer, switched-staff, and read-only viewer enforcement across all new APIs and worklists (`tests/op-phase1.test.ts`, `test:http`, live SSR/API check). |
| 3 | Navigation, breadcrumbs, theme & customer scope | Local | **Pass** | Collapsible sidebar, breadcrumbs, light/dark toggle, accessible Quick Actions trigger, and active customer scope banner preserved (`components/shell.tsx`, `app/globals.css`). |
| 4 | Operational home dashboard & linked queues | Partial | **Pass** | Date-scoped Total orders, Total shipments, In-process, Delivered, NDR cases, and NPR cases cards plus clickable status breakdown rows reconcile 1:1 with filtered `/orders`, `/shipments`, and `/exceptions` queues (`lib/overview.ts`, `tests/op-phase1.test.ts`). |
| 5 | Global Quick Actions | Gap | **Pending (Phase 3)** | Role-aware Quick Actions menu implemented in `components/shell.tsx` (operator/admin write links, viewer read-only links, customer scope preserved). Held Pending until external AWB tracking enrollment (ID 36) arrives in Phase 3. |
| 6 | Order status presets/tabs (New, Unprocessed, Shipped, Cancelled, All, COD) | Local | **Pass** | Single-click status tabs with live counts matching active non-tab filters and URL-restorable presets (`app/(workspace)/orders/page.tsx`, `lib/orders.ts`). |
| 7 | Order list column preferences | Local | **Pass** | SQLite-backed `user_table_preferences` (`migrations/015-operational-phase1.sql`) persists per-user column visibility across reload and DB restart for operators, admins, and viewers (`lib/workspace.ts`, `tests/op-phase1.test.ts`). |
| 8 | Advanced order filters | Partial | **Pass** | UTC date/time, source, country, destination, state, payment, sender, receiver, SKU, store, customer, warehouse, tag, and trip filters unified in `listOrders`; counts, pagination, and `/api/orders/export` reconcile identically. |
| 9 | Bulk search (paste many IDs) & Trip management | Gap | **Pass** | Multi-Order ID and multi-Trip ID search (tested with 60+ IDs across 4 pages) reports matched, duplicate, invalid, unmatched, and identity-based ambiguous references with zero cross-customer disclosure; customer-scoped Trip CRUD, membership rules, and audit history implemented (`lib/trips.ts`, `components/trips-panel.tsx`). |
| 10 | Cross-page selection, merge review & Phase 2 batch handoff | Partial | **Pending (Phase 2)** | Explicit cross-page selection (scoped per user+customer, cleared on customer switch, capped at 200), per-row bulk actions, merge candidate preview (`previewMergeCandidates`), and Phase 2 batch selection contract implemented. Held Pending until Phase 2 Batch Shipping Composer (ID 22) consumes the contract. |
| 26 | Shipment lifecycle queues | Local | **Pass** | Grouped `In-process` preset alongside `All`, `Delivered`, `RTO`, `Cancelled`, plus detailed tracking milestone queues with live counts (`lib/shipping.ts`, `components/shipment-worklist.tsx`). |
| 27 | Shipment operational filters & persistent columns | Partial | **Pending (Phase 3)** | Multi-AWB paste search, carrier, payment, source, ETA, delivery attempts, applied-only tracking substatus, tags, label status, and SQLite-persisted per-user columns implemented. `manifest_status` honestly reports `Unmanifested (Phase 3)` (0 manifested); held Pending until Phase 3 handover manifests (ID 34) land. |
| 28 | AWB shipment detail drawer | Partial | **Pass** | Slide-over modal drawer (`components/shipment-drawer.tsx`, `GET /api/shipments/[id]`) with Details, Tracking, and Notes tabs, scoped note creation, Prev/Next navigation, modal focus trap, Escape close, preserved queue filters/scroll, and intact `/shipments/[id]` permalink. |

### Phase 2 — Order Depth, Masters, Rules & Batch Shipping Composer (12 IDs)

| ID | Check | Baseline (`dec9238`) | Status | Notes |
|---:|---|---|---|---|
| 11 | Domestic single order | Local | Pending (Phase 2) | Existing baseline local pass; preserve in Phase 1. |
| 12 | Seller, recipient and product detail | Partial | Pending (Phase 2) | Scheduled for Phase 2. |
| 13 | Invoice breadth (repeatable invoices) | Partial | Pending (Phase 2) | Scheduled for Phase 2. |
| 14 | Mapped bulk order import (up to 5,000 rows) | Local | Pending (Phase 2) | Existing baseline local pass; preserve in Phase 1. |
| 15 | Reuse and prepare orders (clone/edit/split/merge) | Local | Pending (Phase 2) | Existing baseline local pass; preserve in Phase 1. |
| 16 | Pickup, delivery and return address roles | Partial | Pending (Phase 2) | Scheduled for Phase 2. |
| 17 | Package dimension catalogue | Partial | Pending (Phase 2) | Scheduled for Phase 2. |
| 18 | Reusable SKU to HSN mapping | Gap | Pending (Phase 2) | Scheduled for Phase 2. |
| 19 | Pre-shipment automation | Partial | Pending (Phase 2) | Scheduled for Phase 2. |
| 20 | Carrier allocation rules | Partial | Pending (Phase 2) | Scheduled for Phase 2. |
| 21 | Order-to-shipment entry | Partial | Pending (Phase 2) | Scheduled for Phase 2. |
| 22 | Custom shipment composition & batch booking | Partial | Pending (Phase 2) | Scheduled for Phase 2. |

### Phase 3 — Warehouse Handover, Documents, External Tracking & Exceptions (18 IDs)

| ID | Check | Baseline (`dec9238`) | Status | Notes |
|---:|---|---|---|---|
| 23 | Bulk order-first dispatch | Local | Pending (Phase 3) | Existing baseline local pass; preserve in Phase 1. |
| 29 | Clone shipment | Partial | Pending (Phase 3) | Scheduled for Phase 3. |
| 30 | Post-booking e-waybill amendment | Gap | Pending (Phase 3) | Scheduled for Phase 3. |
| 31 | Pick list | Gap | Pending (Phase 3) | Scheduled for Phase 3. |
| 33 | Invoice download | Partial | Pending (Phase 3) | Scheduled for Phase 3. |
| 34 | Declaration and manifest | Gap | Pending (Phase 3) | Scheduled for Phase 3. |
| 35 | Schedule pickup | Gap | Pending (Phase 3) | Scheduled for Phase 3. |
| 36 | Enroll external AWBs individually or in bulk | Gap | Pending (Phase 3) | Scheduled for Phase 3. |
| 37 | Import scans for existing local shipments | Local | Pending (Phase 3) | Existing baseline local pass; preserve in Phase 1. |
| 38 | Tracking vocabulary | Partial | Pending (Phase 3) | Scheduled for Phase 3. |
| 40 | Expected delivery and exceptions in context | Partial | Pending (Phase 3) | Scheduled for Phase 3. |
| 41 | Separate NDR and NPR queues | Local | Pending (Phase 3) | Existing baseline local pass; preserve in Phase 1. |
| 42 | Queue breakdown and follow-up | Partial | Pending (Phase 3) | Scheduled for Phase 3. |
| 43 | Correct address or alternate phone | Partial | Pending (Phase 3) | Scheduled for Phase 3. |
| 44 | Retry, RTO and carrier feedback | Partial | Pending (Phase 3) | Scheduled for Phase 3. |
| 45 | Batch action file (NDR/NPR) | Gap | Pending (Phase 3) | Scheduled for Phase 3. |
| 46 | Reverse shipment entry | Partial | Pending (Phase 3) | Scheduled for Phase 3. |
| 48 | Return quality review | Local | Pending (Phase 3) | Existing baseline local pass; preserve in Phase 1. |

### Phase 4 — Analytics, Reporting, Public Tracking, Notifications & Account Recovery (8 IDs)

| ID | Check | Baseline (`dec9238`) | Status | Notes |
|---:|---|---|---|---|
| 2 | Forgotten password, verification & recovery | Gap | Pending (Phase 4) | Scheduled for Phase 4 (Google SSO remains external). |
| 51 | Carrier account setup | Partial | Pending (Phase 4) | Scheduled for Phase 4. |
| 53 | External customer tracking link | Gap | Pending (Phase 4) | Scheduled for Phase 4. |
| 54 | Customer notifications (local outbox) | Gap | Pending (Phase 4) | Scheduled for Phase 4. |
| 56 | Analytics navigation and drill-down | Partial | Pending (Phase 4) | Scheduled for Phase 4. |
| 57 | Freight audit and NPS | Partial | Pending (Phase 4) | Scheduled for Phase 4. |
| 58 | Report downloads, snapshots and scheduling | Local | Pending (Phase 4) | Existing baseline local pass; preserve in Phase 1. |
| 59 | Report builder and local email outbox | Partial | Pending (Phase 4) | Scheduled for Phase 4. |

---

## Excluded Checks (10 IDs — Outside the 50-Check Local Denominator)

### External Carrier / Store Outcomes (6 IDs — Cannot Pass Without Live Credentials)

| ID | Check | Baseline | Status | Reason Excluded |
|---:|---|---|---|---|
| 24 | Live carrier service availability, price & ETA | Simulated | Deferred | Requires live carrier APIs (Blue Dart first). |
| 25 | Live booking, recovery & cancellation | Simulated | Deferred | Requires live carrier APIs. |
| 32 | Carrier-approved label & barcode provenance | Simulated | Deferred | Requires live carrier label generation. |
| 39 | Automated external carrier tracking polling/webhooks | Gap | Deferred | Requires live carrier credentials/webhooks. |
| 47 | Live reverse pickup & reverse AWB | Simulated | Deferred | Requires live carrier APIs. |
| 52 | Live store order ingestion & write-back | Simulated | Deferred | Requires authorized live store credentials. |

### Reference Uncertainties (4 IDs — Gated or Unverified in Reference Account)

| ID | Check | Baseline | Status | Reason Excluded |
|---:|---|---|---|---|
| 49 | Proof of delivery premium / AI verification | Unverified | Excluded | Plan-gated on reference account. |
| 50 | Company settings & sales-channel entitlements | Unverified | Excluded | Admin-restricted on reference account. |
| 55 | Postpaid and COD financial settlement ledger | Unverified | Excluded | No verified reference ledger workflow. |
| 60 | Hawk Eye embedded analytics | Unverified | Excluded | Plan-gated on reference account. |
