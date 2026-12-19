# P3 Step 1 | Reliable shipping

Base `7d4f43f` on main. Continue on `codex/prod-p3` in the order specified by the [production roadmap](../production-roadmap-antigravity.md). Use synthetic orders and offline providers only.

## Booking contract

Send same-origin POST requests to `/api/operations` as an authenticated operator or admin. Put fields inside `data`. Omit `mode` for the existing local default or set it to `simulator`. Explicit `live` is unavailable (503). No external pickup, payment, carrier validation or label is implied.

| Action | Example data | Result |
|---|---|---|
| shipping_quote | `{order_id}` or `{order_id,parent_id,return_warehouse_id}` | Snapshot and service estimates. Unavailable rows have null IDs. Prices are integer paise. Expires after 15 minutes, in Unix milliseconds. |
| shipping_book | `{quote_id,request_key,scenario:"success"}` | Keep a single random UUID per confirmation. Preserve the whole request across retries. The server generates a separate stable booking_ref. |
| shipping_reconcile | `{request_key}` | Checks the signed-in actor's intent and current customer scope. Never calls book. |
| shipping_reconcile | `{order_id}` | Recovery after reload or handover. Finds a pending attempt first, otherwise the latest recorded attempt on the scoped order. Check shipment details for current status, including cancellations and returns. |
| bulk_book | `{rows:[{quote_id,request_key}]}` | Per-row results in input order. Preserve the order mapping. A booked row's id is the shipment ID. Errors and unresolved rows use the quote ID. |
| waybill_generate | `{order_id}` | Reuses the active forward shipment. A pending conflict needs reconciliation. |

- **booked** returns the shipment id and confirmed simulated price_paise. Open the shipment. A replay returns the original result even if the quote has since expired.
- **unknown** means unresolved. Disable new submissions and offer a status refresh. Keep the order ID available after navigation. A missing response or server error also warrants checking the original request. A new request key cannot bypass an outstanding intent.
- **retryable** means this lookup has no accepted result. If the original key was lost, check by order before acting. For a confirmed rejection retry the same request while valid, or get a fresh quote and key. Never automatically book on refresh.
- A stale quote, changed pickup, order revision, pending order or reused key with different input gives 409. Access checks still apply when switching customers. Clear drafts on scope changes.

## Offline provider boundary

[CarrierOperations](../../lib/carrier-provider.ts) defines serviceability, rates, booking, lookup, pickup, cancellation, tracking, documents and returns. Capabilities describe what an adapter actually implements. The built-in receipt adapter implements book, lookup and returns. Existing quote, cancellation, tracking and document workflows remain local application functions. Do not claim carrier support for them. No HTTP adapter is included.

For Step 2 implement a separate **OfflineProvider** in tests with a unique id other than reserved `local`. Pass it directly as the fifth argument to `bookShipment(db,user,input,now,provider)` and fourth to `reconcileBooking(db,user,input,provider)`. Use the same provider and reference across calls. The interface is synchronous for offline tests. A real asynchronous adapter will need an execution boundary outside SQLite transactions. Never accept provider objects from HTTP.

- Store one result per booking_ref. A lost response can throw after storing acceptance. Return unknown while waiting, rejected only for definitive refusal, or accepted with a unique AWB and non-negative integer price_paise. Lookup must have no booking side effects. Exercise optional capabilities directly in the independent fake, including refusal and unsupported formats.
- Use [shipping tests](../../tests/shipping.test.ts) for examples. Exercise rejected PIN 999999, expiry at the exact boundary, concurrent clicks, lost response, delayed confirmation, duplicate and late scans, refusal, a full return and an unsupported document. Verify zero external requests. Use separate SQLite connections for a genuine race.
- For the application simulator use fail_once and timeout_after_booking in addition to success. Verify one journal entry, one receipt, one shipment and one booking timeline event after reconciliation. Replay the same tracking event key twice and verify no duplicate. Retain late scans without reversing delivered, RTO or cancelled status.

## Persistence and recovery

Migration 013 backfills references, freezes quotes and limits pending attempts to one per order. Before upgrading an existing database make a backup with the matching P2 code. Roll back with that code and backup together. Never downgrade an active database in place.

The intent commits before submission. A separate simulator receipt survives failure of the shipment transaction. The shipment, timeline, order updates and completed journal result commit together. Only the built-in SQLite simulator can prove absence under a write lock after 30 seconds without a receipt. It fences the old attempt before retry. This timeout is **never** evidence of rejection for another provider.

## Antigravity handoff

Complete P3 Step 2 only. Build the comparison, pickup, charge review, pending refresh, simulated waybill, tracking, failed delivery and per-order bulk flow. Check keyboard and mobile behavior, including unavailable ZPL. Keep customer scope visible. Run typecheck, tests, build and HTTP checks. Use loopback demo mode for manual checks. Commit to the phase branch, return the SHA and evidence, then stop for Codex Step 3. Keep CodeRabbit deferred until after P5.

## Blue Dart handoff for a future authorized sandbox

**Registration point.** Start at the provider arguments to bookShipment and reconcileBooking in [shipping.ts](../../lib/shipping.ts). They default to the local simulator today. There is no live registry. When authorized, add server-side provider selection by environment, integration account and stable provider ID before these calls. Route bulk, one-click and reverse bookings through the same selection. Persist the original provider and account identity for lookup across retries and rotations. Keep secrets out of the journal. Replace the synchronous offline boundary with an asynchronous call between committed intent and settlement. Never hold a SQLite transaction across a remote call. Return unavailable if a requested provider or capability is missing.

**Configuration.** Treat the existing [carrier settings](../../lib/carriers.ts) as local configuration. A saved or enabled account does not prove carrier connectivity. Confirm the authorized environment, Avon account and customer restrictions, pickup locations, permitted services and lanes, currency and units, supported document formats, timeout and retry policies, notification channels and secret references. Separate sandbox and live settings. Obtain endpoints, authentication fields, status codes, rate rules and webhook verification exclusively from official documentation. All remain pending.

**Rotation.** Have an authorized administrator provision a new secret version through the approved secret store. Validate it against the sandbox and check lookup of an existing reference. Switch the account reference, monitor failures, then retire the prior version under the provider's overlap policy. If validation fails, keep new dispatch paused and restore the last authorized version if still valid. For suspected compromise revoke promptly and reconcile pending work before resuming. Record actor, account, version and time only. Never paste keys into Git, screenshots, test fixtures or logs.

| Capability | Enable only after sandbox verification |
|---|---|
| serviceability, rates | Supported PIN pairs, service codes, units, tax treatment, quote lifetime and rounding to paise |
| book, lookup | Stable reference, duplicate handling, confirmed charge and AWB recovery after a lost response |
| pickup, cancel | Explicit pickup confirmation, cutoff behavior and refusal without changing shipment status |
| track | Documented status mapping, event identity, timestamps, final states and verified callback delivery if supported |
| document | Generate and inspect actual output by format. Keep ZPL disabled until a valid printable artifact exists. |
| returns | Original AWB linkage, reverse pickup, destination warehouse and independent tracking |

**Sandbox approval checklist**

1. Obtain official documentation, authorized sandbox access and synthetic fixtures. Confirm the live environment remains inaccessible during tests.
2. Validate account isolation, inactive configuration, invalid credentials, credential rotation and explicit unsupported-capability responses.
3. Compare accepted and rejected routes, estimated and final charges, expiry and changed parcels against carrier evidence.
4. Race two submissions. Interrupt the response after acceptance and restart the worker. Recover by the original reference and compare one carrier record, one local shipment and one timeline entry. Leave ambiguous outcomes pending.
5. Exercise pickup, refusal, cancellation, duplicate and delayed tracking, failed delivery, return and document printing. Validate callback authenticity before accepting any external event.
6. Record redacted evidence, outstanding discrepancies and rollback steps. Obtain operational approval before any live request. Evaluate DTDC and Delhivery independently against the same capability checklist.
