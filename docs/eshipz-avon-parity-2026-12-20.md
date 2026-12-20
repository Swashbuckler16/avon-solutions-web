# Avon Solutions and eShipz | Workflow comparison

20 December 2026 · Avon main [dec9238](https://github.com/Swashbuckler16/avon-solutions-web/commit/dec923863e67d2f738fdb813f7bf0a32b0f7f8cd) · Read-only product audit

[Findings](#findings) · [Evidence](#evidence) · [Scorecard](#scorecard) · [Delivery sequence](#delivery-sequence) · [Acceptance scenarios](#acceptance-scenarios)

## Findings

**Avon is ready for a local shipping demonstration. It cannot yet replace the eShipz account for a real dispatch shift.** The ordering and simulation loop works. The biggest shortfall lies between booking a parcel, handing it to a courier and resolving what happens after handover.

| Result | Checks | Share of 56 assessed checks |
|---|---:|---:|
| Local · the defined task can be completed in Avon | 13 | 23.2% |
| Partial · a material field, step or outcome is missing | 25 | 44.6% |
| Simulated · a local substitute stands in for an external result | 5 | 8.9% |
| Gap · no equivalent workflow located | 13 | 23.2% |
| Unverified · access or evidence insufficient | 4 | Excluded |

**43 of 56 assessed tasks (76.8%) have at least some implementation. 13 of 56 (23.2%) meet the narrow local task definition. 43 of 56 still require work**, comprising 25 partial, 5 simulated and 13 missing. The two groups of 43 overlap. Percentages are rounded. No partial-credit formula was used. The checks are equally counted and differ substantially in effort and business risk. These figures describe this sample of user tasks, not code completion, visual similarity, production readiness or engineering time. No live carrier was verified.

### What changes during a real shift

| Operator’s objective | Current Avon experience | Consequence |
|---|---|---|
| Find a batch of 60 orders from a dispatch run | Individual search, filters and page-level selection | Staff would recreate selections by hand. A trip needs a persistent identity and a scoped membership list. |
| Prepare several shipments in one pass | Orders, shipping rules, dispatch planning and booking are separate screens | A clerk must transfer context between pages. Carry selected IDs, customer, filters and validation results across steps. |
| Print the morning handover | Simulated waybill and order invoice summary per shipment | Staff cannot prove which parcels were tendered to which driver, or distinguish label generation from collection. |
| Monitor an AWB booked elsewhere | Import of scans requires an AWB already present in shipments | A carrier number entered on an order is metadata. It does not enroll an external consignment in tracking. |
| Recover a failed delivery | Case requests and notes are recorded locally | No external change is confirmed. A request, carrier acceptance and delivery scan need independent states. |
| Send a customer a recurring report | Local report snapshot and download history | A completed scheduler run proves only local file generation. No recipient has received a message. |

### Layout and workflow changes worth making

1. **Keep Avon’s own visual identity.** Reuse the operator’s sequence. Add Quick Actions in the header and link dashboard cards to their exact filtered queues. Keep the current customer scope prominent. A promotional carousel has low operational value.
2. **Prioritize lists over extra dashboard charts.** Add status presets, paste-many search, filter chips, column preferences and a selection toolbar above the table. Keep filter state and page when opening or closing a record.
3. **Offer a side panel for high-volume review.** Show Details, Tracking and Notes with previous/next. Keep full-page permalinks for deep work and use a full-screen view on narrow screens.
4. **Bring batch shipping into one flow.** Start from selected orders, preview pickup, packaging and carrier decisions, correct exceptions, confirm and display per-row outcomes. Keep one-click generation as an optional shortcut. Reuse the existing server-side validation and booking records.
5. **Make operating mode unmistakable.** Explicitly separate simulated, externally tracked and carrier-booked shipments. A generated PDF, carrier setting or locally recorded request must never be presented as carrier confirmation.

## Evidence

- **Live** means the authenticated [eShipz workspace](https://app.eshipz.com/) was inspected on 20 December. Inspected login, home, shortcuts, order tabs and filters, Single/Bulk, shipment toolbar, tracking upload, forward/reverse composers, NDR, analytics tabs, settings, allocation lists and report controls. No live order, booking, cancellation, report, invitation, settings change, email or pickup was submitted. Visible controls do not prove successful execution.
- **A** is `recordings/recording.mp4` (20:32). **B** is `recordings/recording_2.mp4` (02:36). **C** is `recordings/recording_3.mp4` (00:29). All three were decoded locally. 62 visual samples including closer repeats were reviewed across 23:37. Times below are approximate mm:ss. No audio analysis or frame-by-frame claim. No original footage, customer data or credentials are included here.
- **Earlier guide** refers to [the December walkthrough](eshipz-platform-guide-2026-12-11.md) and [the November reference audit](reference-audit.md). They support discovery when a screen was empty or restricted. Recheck prior-only details before implementing them. The recording’s POD gate, Advanced Reports denial and Hawk Eye overlay are important limits. A different role or plan may behave differently.
- **Avon** evidence includes workspace routes, form fields, server validation, SQLite operations and test cases. Fresh Node 26.15.1 run of `npm.cmd test` produced 112 passes, two POSIX-only skips and zero failures. The initial sandbox denied creation of backup hard links. The unrestricted local rerun passed. The earlier 125 route visits and accessibility checks belong to the prior audit, not this run. No current live carrier, load, payment or end-to-end email test was performed.
- A missing feature means no functional equivalent was located in the audited routes, actions, libraries and migrations. Exact UI matching, private APIs, hidden plans and proprietary algorithms are outside the evidence. No competitor implementation or assets are required.

### Important differences from the earlier walkthroughs

- **Bulk shipment upload has been retired on the live screen.** Follow the order import route. Avoid building a second spreadsheet entry path for shipment creation.
- **Upload Tracking and Update Tracking solve different tasks.** One registers external consignments. The other posts events to known records. The Avon import implements the second case for local shipments.
- **Eight analytics tabs are visible.** Hawk Eye describes embedded external dashboards. The displayed example data and gated recording cannot establish real account performance. Avon’s map and analytics serve a different purpose.
- **The accessible settings menu is narrower than the full advertised product.** Carrier integration was visible. Company and sales-channel shortcuts exist on Home. Permission limits cannot establish the detailed behavior of every setting.

## Scorecard

Each row measures one bounded task or related control group. Local means the stated task is possible in the local product. Suggestions following a local rating improve convenience or extend that task. File paths are relative to the repository root.

### 1. Access and workspace

Avon evidence · `components/shell.tsx` · `app/login/page.tsx` · `app/(workspace)/dashboard/page.tsx` · `lib/access.ts`

| # | Task | Result | Reference | Avon behavior and remaining work |
|---:|---|---|---|---|
| 1 | Email and password sign-in | **Local** | A 00:15 + live | Staff and customers can use scoped accounts. Keep separate identities and the read-only role. |
| 2 | Google login, forgotten password and verification resend | **Gap** | Live login | No equivalent self-service suite. Add recovery and verification with single-use expiry and revocation before optional Google sign-in. |
| 3 | Navigation and appearance | **Local** | A 01:07 + live | Collapsible navigation, breadcrumbs and theme choices cover the basic task. Keep Avon’s customer switch and scope indicator. |
| 4 | Operational home | **Partial** | C 00:02–00:29 + live | Avon shows trends, recent orders and 7/30-day views. Add explicit NPR/NDR request counts, linked queues and setup shortcuts. A credit tile requires a real ledger. |
| 5 | Global Quick Actions | **Gap** | Live home | Add role-aware links to upload orders, create shipment, enroll tracking and open NDR, preserving customer context. |

### 2. Order queue and search

Avon evidence · `app/(workspace)/orders/page.tsx` · `components/order-list.tsx` · `lib/orders.ts`

| # | Task | Result | Reference | Avon behavior and remaining work |
|---:|---|---|---|---|
| 6 | New, unprocessed, shipped, cancelled, all and COD views | **Local** | A 05:04–06:36 + live | Status and payment filters achieve the basic selection. Reference has single-click tabs. Add counts and shareable presets. |
| 7 | Order list column choice | **Local** | A 06:36 + live | Visible columns exist for orders. Persist preferences by user and screen if needed. |
| 8 | Detailed filters | **Partial** | A 02:51 + live | Avon supports dates, customer, pickup, payment, status, sorting and text. Add source, destination state/country, SKU, sender/receiver, store and tags. Define time-zone boundaries. |
| 9 | Paste many IDs and search trips | **Gap** | A 05:54 + live | Single search cannot replace order/trip lists with a time window. Return unmatched and ambiguous IDs, scoped by customer. |
| 10 | Batch operations and synchronization | **Partial** | Live order toolbar | Hold, ready and cancel are page-scoped. Dispatch planning is separate. No equivalent one-step automatic merge and ship or live store synchronization. |

### 3. Order data and imports

Avon evidence · `components/operations-forms.tsx` · `components/order-import.tsx` · `lib/imports.ts` · `lib/dispatch.ts`

| # | Task | Result | Reference | Avon behavior and remaining work |
|---:|---|---|---|---|
| 11 | Domestic single order | **Local** | A 07:11 + live | Customer, pickup, recipient, products, packages, payment, invoice and references persist. Avon derives item totals and asks for confirmation. |
| 12 | Seller, recipient and product detail | **Partial** | Live single order | Reference offers inline seller fields and item-level weight and dimensions. Avon relies on saved pickups and package measurements. Preserve separate item and parcel units. |
| 13 | Invoice breadth | **Partial** | Live single order | Reference offers repeatable invoice rows. Avon stores one invoice/date and e-waybill pair per order. Model multiple references and exact totals before extending imports. |
| 14 | Mapped bulk order import | **Local** | A 07:33 + live | Both advertise up to 5,000 rows. Avon supports preview and mappings with XLSX, CSV and TSV, 5 MB and 500-row requests. Reference instructions list CSV and XLS. Verify legacy XLS separately. |
| 15 | Reuse and prepare orders | **Local** | A order area + earlier guide §4 | Avon can clone, edit eligible orders and split or merge under validation. Preserve cancellation lineage, paise totals and unique replacement identifiers. |

### 4. Warehouses and allocation

Avon evidence · `app/(workspace)/warehouses` · `app/(workspace)/automation` · `lib/operations.ts` · `lib/rate-cards.ts`

| # | Task | Result | Reference | Avon behavior and remaining work |
|---:|---|---|---|---|
| 16 | Pickup, delivery and return address roles | **Partial** | A 18:45 + live shipment | Customer-linked pickups and return warehouses exist. Add an address book with role defaults, separate RTO address, address lines and tax fields with immutable booking copies. |
| 17 | Package dimension catalogue | **Partial** | A 19:05 + live setup | SKU packing profiles and manual package fields exist. Add named reusable boxes, defaults, tare and one-click selection independent of SKU rules. |
| 18 | Reusable SKU to HSN mapping | **Gap** | A 19:19 + live setup | HSN on a line and SKU packing rules do not provide a classification master. Add customer-scoped mapping, overrides and conflict previews. |
| 19 | Pre-shipment automation | **Partial** | A 17:03 + live rules | Avon previews SKU packing and warehouse choices. Reference separates package and warehouse priorities and shows owner/access. Add an explicit evaluation order and explanation per line. |
| 20 | Carrier allocation | **Partial** | A 17:58 + live rules | Manual rates, cost/speed/balanced proposals and payment/weight rules exist. Extend to invoice value, PIN, warehouse, fallback chains and rule version history. Advanced share allocation requires validation. |

### 5. Creating and booking shipments

Avon evidence · `app/(workspace)/shipments/new/page.tsx` · `components/shipping-controls.tsx` · `lib/shipping.ts` · `lib/dispatch.ts`

| # | Task | Result | Reference | Avon behavior and remaining work |
|---:|---|---|---|---|
| 21 | Order-to-shipment entry | **Partial** | A 11:31 + live | Avon’s selector lists new orders. Reference searches unshipped and unprocessed. Offer an explicit ready step for held orders while preserving validation. |
| 22 | Custom shipment composition | **Partial** | Live Create New Shipment | Reference shows editable shipment cards, Add Another Shipment, Bulk Updates, Ship with Rules and Custom Ship. Avon requires an order and a separate planning screen. Save drafts before batch confirmation. |
| 23 | Bulk order-first dispatch | **Local** | Live Bulk notice + A 07:33 | Reference explicitly retires direct shipment file upload. Keep Avon bulk order import followed by dispatch estimates and per-row confirmation. Improve the link between the two. |
| 24 | Service availability, price and ETA | **Simulated** | Live Custom Ship entry + earlier guide §5 | Avon uses manual estimates or fictional services from three carriers. Never interpret a fallback estimate as confirmed serviceability. Verify route, COD, weight and price with the carrier. |
| 25 | Booking, recovery and cancellation | **Simulated** | A 08:55 + live controls | Offline receipts, retry protection, reconciliation and cancellation exist. Real AWB allocation, status lookup after timeout and cancellation acknowledgement require carrier testing. |

### 6. Shipment list and detail

Avon evidence · `components/shipment-worklist.tsx` · `app/(workspace)/shipments/[id]/page.tsx` · `lib/shipping-format.ts`

| # | Task | Result | Reference | Avon behavior and remaining work |
|---:|---|---|---|---|
| 26 | Lifecycle queues | **Local** | A 08:23 + live | Avon has explicit transit, out-for-delivery, delivered, exception, RTO and cancelled views. Add a grouped In-Process preset for familiar navigation. |
| 27 | Operational shipment filters and columns | **Partial** | A 08:55 + live | Date, carrier, mode, status and text exist. Add expected delivery, payment, source, tags, attempts, substatus, label/manifest state, multi-AWB search and selectable columns. |
| 28 | AWB detail inspection | **Partial** | A 09:16 and 09:47 | Avon opens a full page with timeline, snapshot, documents and audit history. Add a quick drawer, notes, tracking link and previous/next while retaining queue context. |
| 29 | Clone shipment | **Partial** | A 08:55 | Order cloning supplies part of the workflow. Add a shipment action creating a fresh draft from the selected snapshot with no inherited AWB, scan, receipt or e-waybill. |
| 30 | Post-booking e-waybill amendment | **Gap** | A 08:55 and 09:47 | Order entry captures the number. Add a versioned amendment, reason, expiry validation and acknowledgement status. Never rewrite the original booking. |

### 7. Warehouse paperwork and handover

Avon evidence · `app/(workspace)/shipments/[id]/documents/page.tsx` · `lib/barcode.ts` · `lib/shipping.ts`

| # | Task | Result | Reference | Avon behavior and remaining work |
|---:|---|---|---|---|
| 31 | Pick list | **Gap** | Earlier guide §4.1 | Add a warehouse-scoped pick sheet grouped by SKU with quantities and references, plus an exception list for unassigned stock. Recheck the exact live entry point before UI work. |
| 32 | Label and barcode | **Simulated** | A 08:55 and 09:47 | Printable simulated waybill and tracking barcode work. Actual carrier-approved labels, reprints and file provenance require carrier responses. Record document generation separately from physical printing. |
| 33 | Invoice download | **Partial** | A 08:55 | Avon prints an invoice summary. Allow approved originals or versioned source documents and bulk retrieval. Avoid representing a summary as an issued invoice. |
| 34 | Declaration and manifest | **Gap** | A 08:55 | Add separate shipment declarations and carrier/pickup/date handover batches. Number, freeze, reprint, void and reconcile each manifest. Confirm required forms with carriers. |
| 35 | Schedule pickup | **Gap** | A 08:55 | No pickup job lifecycle. Model requested windows, pickup reference, reschedule, cancellation, acceptance, missed pickup and linkage to NPR. Appointment delivery addresses a different event. |

### 8. Tracking and external freight

Avon evidence · `lib/dispatch.ts trackingImport` · `lib/shipping.ts replayTracking` · `lib/shipping-format.ts`

| # | Task | Result | Reference | Avon behavior and remaining work |
|---:|---|---|---|---|
| 36 | Enroll external AWBs individually or in bulk | **Gap** | A 10:17–10:39 + live Upload Tracking | Reference accepts tracking number, carrier and order reference without booking. Avon looks up an existing shipment by AWB. Introduce a tracking-only record with carrier/account scope and optional order link. |
| 37 | Import scans for existing local shipments | **Local** | Live Update Tracking + earlier guide §5.4 | Avon supports file preview and row-level results for up to 1,000 tracking rows. Preserve event keys, strict timestamps, rollback, duplicate handling and terminal-state protection. |
| 38 | Tracking vocabulary | **Partial** | A 09:16 + live list + earlier guide §5.4 | Six primary scan statuses. Add picked-up, pickup registered, failed attempt reasons and RTO substages with carrier timestamps and raw descriptions. Keep cancelled separate. |
| 39 | Automated external tracking | **Gap** | Live Upload Tracking instructions | Add verified inbound events or provider polling, deduplication, retry/backoff, last-synced time, stale alerts and reconciliation. Manual file replay is insufficient. |
| 40 | Expected delivery and exceptions in context | **Partial** | A 09:47 + live shipment list | Avon captures estimated dates and overdue analytics. Show promise changes, actual versus charged weight, scan freshness, pickup reference and reason history beside the AWB. |

### 9. Non-delivery and pickup failures

Avon evidence · `lib/operations.ts` · `app/(workspace)/exceptions/page.tsx` · `components/operations-controls.tsx`

| # | Task | Result | Reference | Avon behavior and remaining work |
|---:|---|---|---|---|
| 41 | Separate NDR and NPR queues | **Local** | A 12:40 and 13:28 + live | Avon has distinct case queues, tracking-triggered cases, manual staff cases, history and customer requests. Preserve role checks. |
| 42 | Queue breakdown and follow-up | **Partial** | A 12:40–13:28 | Local dates, notes and selected-case actions exist. Add linked action-required/requested, pickup, delivered and RTO counts, attempt numbers and ageing. |
| 43 | Correct address or alternate phone | **Partial** | A 12:40 | Contact notes are insufficient. Capture a proposed correction with approval, operator identity and previous/new values visible only to authorized users. |
| 44 | Retry, RTO and carrier feedback | **Partial** | A 12:40 + earlier guide §6 | Avon records requests and case resolution. Add carrier acknowledgement, rejection and timed retry. Case closure must never fabricate delivery. |
| 45 | Batch action file | **Gap** | Live NDR Bulk upload + A 13:28 | Existing selected-page batch and tracking CSV solve different tasks. Add a validated action template, row previews, case revision checks and per-row receipts. |

### 10. Returns and proof

Avon evidence · `app/(workspace)/returns/new/page.tsx` · `components/shipping-controls.tsx` · `lib/shipping.ts`

| # | Task | Result | Reference | Avon behavior and remaining work |
|---:|---|---|---|---|
| 46 | Reverse shipment entry | **Partial** | A 12:00 + live Return → Create | Avon requires a delivered forward simulation for a full return. Reference shows an editable reverse composer. Confirm actual unlinked and partial return permissions before loosening eligibility. |
| 47 | Reverse pickup and reverse AWB | **Simulated** | Live reverse form + earlier guide §6 | Avon reverses addresses and books locally. Carrier pickup, status and label require real integration. Preserve the existing duplicate-return guard. |
| 48 | Return quality review | **Local** | Live QA tab + earlier guide §6 | Avon records post-receipt acceptance or rejection with QA state filters. Specific reference scoring and evidence requirements remain unverified. |
| 49 | Proof of delivery premium experience | **Unverified** | B 02:19 | The recording shows an activation gate. Avon supports private image upload and review. Carrier POD retrieval, premium verification and any automated assessment could not be compared. |
| 50 | Company settings and sales-channel permissions | **Unverified** | B 01:42–01:58 + live home | Permission dialogs appear in the recording. Exact entitlements and deeper setup are unresolved. Preserve Avon’s staff and customer isolation. |

### 11. Integrations and external effects

Avon evidence · `lib/carrier-catalog.ts` · `lib/carriers.ts` · `lib/carrier-provider.ts` · `app/(workspace)/integrations` · `lib/operations.ts`

| # | Task | Result | Reference | Avon behavior and remaining work |
|---:|---|---|---|---|
| 51 | Carrier account setup | **Partial** | A 15:51–16:43 + live Integration | Six Avon configuration profiles include Blue Dart, Delhivery, DTDC, FedEx, DHL Express and in-house. Configuration and readiness checks do not establish connectivity. |
| 52 | Store order ingestion | **Simulated** | Live Sync Sales Orders + home channel entry | Local channel events and batch replay exercise import and duplicate handling. Add one authorized store adapter, product mapping, cursor recovery and cancellation/fulfillment write-back. |
| 53 | External customer tracking link | **Gap** | A 09:16 + earlier guide §5.3 | Add an expiring, revocable view exposing only the intended shipment milestones. Do not expose staff routes or rely on guessing an AWB. |
| 54 | Customer notifications | **Gap** | Live single tracking additional details + earlier guide §6 | Introduce event preferences, opt-outs, templates and deduplicated delivery receipts. Test in a local outbox before activating any provider. |
| 55 | Postpaid and COD settlement | **Unverified** | Live postpaid tile and finance description | Payment type and freight discrepancies exist locally. No verified reference ledger workflow. Confirm billing ownership, reconciliation fields and settlement requirements before estimating accounting work. |

### 12. Analytics and reporting

Avon evidence · `lib/performance.ts` · `lib/reports.ts` · `lib/reconciliation.ts` · `app/(workspace)/analytics` · `app/(workspace)/insights`

| # | Task | Result | Reference | Avon behavior and remaining work |
|---:|---|---|---|---|
| 56 | Analytics navigation and drill-down | **Partial** | A 14:07–14:59 + live eight tabs | Avon has performance, region, daily, weight, payment, product, carrier and exception data across screens. Build linked Overview, Shipment, Order, NDR and NPR views with consistent cohorts. Confirm each tile matches its list. |
| 57 | Freight audit and NPS | **Partial** | Live tabs + earlier guide §7 | Avon imports invoice/quote differences and delivered-shipment feedback. It lacks external invoice retrieval and survey distribution. Verify score definitions against the reference before comparing percentages. |
| 58 | Report downloads, snapshots and scheduling | **Local** | A 19:57 + B 00:06–01:10 + live | CSV/XLSX, saved filters, rolling periods, private snapshots, history and local scheduler exist. Avon caps a shipment cohort at 5,000 and requires a running worker. |
| 59 | Report builder and email | **Partial** | B 00:06 + live Generate Report | Add creation versus delivery date, list-of-IDs, order source and recipient controls. Local outbox has no actual email delivery. Advanced editor permission was denied in B at 00:54. |
| 60 | Hawk Eye embedded analytics | **Unverified** | A 15:20 + live Hawk Eye | Recording shows an activation screen. Live copy describes external embedded dashboards. Do not count the sample metrics as account data or equate this with Avon’s regional tiles. |

## Delivery sequence

This is a recommended sequence for closing gaps. It does not authorize deployment or any provider connection.

| Order | Work package | Exit condition | External dependency |
|---|---|---|---|
| 1 | Search, trip grouping, status presets, columns and AWB drawer | An operator can search many references, inspect consecutive records and return to the same queue without losing selection. | None |
| 2 | Address roles, box defaults, SKU/HSN, multiple invoices and batch composer | A spreadsheet and a manually entered order produce the same reviewed shipment inputs. Holds and conflicting allocations cannot silently pass. | None for local validation |
| 3 | Warehouse handover and document history | Pick list, grouped labels, invoice attachment, numbered manifest, pickup request draft and amendments are traceable to a frozen batch. | Carrier forms and acknowledgement needed for real handover |
| 4 | External AWB enrollment, tracking milestones, NDR/NPR corrections and action files | Imported tracking-only records work without creating a booking. Late events, repeated imports and disputed requests remain auditable. | None for manual data. Automated tracking and live actions need providers |
| 5 | Analytics drill-down, report date basis, role-specific shortcuts and notification outbox | Operators can reconcile counts, export the same cohort and inspect delivery attempts without sending test messages. | Email/SMS/WhatsApp providers for actual delivery |
| 6 | Blue Dart first, then additional carriers and store connectors | Obtain official documents, account/service access and test credentials. Verify route, pricing, booking, lost response lookup, label, cancellation, pickup, tracking, exceptions, returns and POD individually. Document unsupported operations. | Provider access and approved testing environment |

**Separate release gates.** Agree the production data store and concurrency targets, verify isolation with multiple customers, rehearse restores and retries, monitor background jobs, define retention and renew secrets. Hosting and live carrier calls remain deferred. A hosted copy of a simulator still produces simulated receipts.

## Acceptance scenarios

Use synthetic customers A and B with deliberately overlapping order references. Never replay the recorded customer data into a test environment.

1. **Search and scope.** Paste 60 IDs including a duplicate, an unknown value and a reference shared by both customers. Verify explicit counts, zero cross-customer disclosure, stable pagination and accurate export after a customer switch. Reject selection from an obsolete scope.
2. **Batch dispatch.** Use one ready order, one held, one stale pickup and one oversize parcel. Preview reasons and costs, correct only rejected rows and retry. Each successfully booked order must have exactly one active shipment and one receipt. Recover lost responses before resubmitting.
3. **Document lifecycle.** Group shipments by carrier account, pickup and date. Prevent a parcel from joining two active manifests. Reprint without a second booking. Cancel one before pickup and preserve a void/amendment history. An e-waybill change must retain original and revised values.
4. **External tracking.** Enroll the same carrier/AWB twice, repeat the number under a different carrier, then submit picked-up, delivered and a late transit event. Avoid duplicate enrollment or a fabricated booking. Keep the late event in history without moving the parcel backwards. Reject ambiguous imports.
5. **Failed delivery.** Submit an alternate phone and a reattempt request for a failed delivery. Make a second operator update the same case. Reject stale edits. Show requested, acknowledged and failed separately. Only verified events advance the parcel.
6. **Reverse and POD.** A delivered parcel can enter one active full return. Confirm cancellation restores eligibility. Verify QA and proof access across two customers. Test reference eligibility for independent reverse pickups before introducing exceptions to this rule.
7. **Metrics.** Use a parcel created on one day and delivered on the next across midnight in India. Confirm creation and delivery cohorts differ appropriately, tiles match drill-down records and downloaded totals agree down to paise. An undelivered email must never be marked sent.

### Decisions before estimating remaining effort

- Confirm whether operators need external tracking without an Avon order on day one and which carrier accounts are in scope.
- Collect approved, redacted examples of the pick sheet, manifest, declaration, invoice and label for each service. Decide who owns amendments and pickup handover.
- Confirm which account permissions Avon actually needs for reports, POD, company setup, store sync and billing. Trial access or a supervised walkthrough would settle the four unverified checks.
- Measure dispatch volumes, batch sizes and staff time on the seven scenarios. Use these to estimate effort and release priority. No completion date can be inferred from a count of screen controls.
