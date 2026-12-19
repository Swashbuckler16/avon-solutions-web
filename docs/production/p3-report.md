# P3 | Reliable shipping verification

Local acceptance passed. Main base `7d4f43f`, Step 1 `9c65119`, Antigravity Step 2 `5b929d4`, branch `codex/prod-p3`. The [shipping contract](p3-shipping.md) covers the API and migration. All data and carrier responses used for verification were synthetic.

## Scenario results

| Check | Observed result |
|---|---|
| Same order, two competing submissions | Two worker threads opened independent SQLite connections and waited at a shared barrier. Distinct quotes and request keys produced one booking and one 409 conflict. The database contained one intent, one simulator receipt, one shipment and one booking event. |
| Rejected PIN and quote expiry | PIN 999999 was unavailable. A quote was valid at 899,999 ms and rejected at 900,000 ms. Replaying a completed booking returned its original result. |
| Lost acceptance and delayed confirmation | Pending blocked edits, other attempts and waybill generation. Lookup recovered the original reference and confirmed integer paise without another submission. A different customer could neither read nor reconcile it. |
| Local write interruption | A failed timeline insert rolled back the shipment while retaining the receipt. Reconciliation completed the shipment once. An interrupted local submission without a receipt required the fenced negative lookup before retry. |
| Tracking and returns | Duplicate scans were ignored. Late events remained in the timeline without reversing delivery. Full returns reversed the addresses and passed receipt QA. |
| Capability limits | The independent fake exercised pickup and cancellation refusal. ZPL was unavailable and rejected in label settings. Explicit live requests returned 503. The fake scenario recorded zero calls through the instrumented fetch and HTTP request functions. |
| Bulk recovery | A definitive failure allowed retry. A lost response allowed status lookup. Confirmed pricing and timeline counts matched the original booking. |

Reproduce with [offline provider tests](../../tests/p3-offline-provider.test.ts), [worker](../../tests/p3-booking-worker.ts), [shipping tests](../../tests/shipping.test.ts) and [HTTP checks](../../scripts/http-check.ts). The original two-connection test scheduled synchronous calls on one thread. Step 3 replaced that scheduling with worker threads.

## Browser walkthrough and corrections

In loopback demo mode, create a synthetic customer, warehouse and ready prepaid order. Select a service, choose the lost-response scenario and confirm by keyboard. Reload while pending and refresh status. Repeat for a full return after a delivered scan. Confirm the charge and open each shipment and waybill. In Dispatch, select two more orders, simulate lost responses and refresh each row separately.

An isolated Chrome run recovered all four bookings. At 320 CSS pixels the forward and reverse reviews, pending states, confirmations, shipments and waybills fit the viewport. Bulk results fit at 320 and 1366 pixels. The desktop order view also fit. The temporary browser runner was kept outside source control.

Step 3 fixed missing return recovery on reload, duplicate refresh controls and a 358 px waybill table on a 320 px screen. Bulk confirmation now preserves individual status checks on transport failure and avoids resending a mixed batch. Ponytail review consolidated the pending lookup into one customer-scoped server query.

## Checks and limits

- Node 26.13.0, isolated npm ci, typecheck and production build passed. Next.js warned about nested lockfiles in the temporary checkout.
- npm test ran 94 tests. 92 passed and two POSIX file permission checks skipped on Windows. All 12 HTTP groups passed.
- Performance rehearsal passed with 10,000 orders, 20,000 shipments, 100,000 events and five simulated users. The overview query median was 405.2 ms and maximum 458.3 ms against 500 ms. The five-user dashboard request maximum was 588 ms. An earlier Step 1 query run exceeded budget. Monitor the remaining margin during P4. This is not a production capacity estimate.
- Carrier pickup, tracking, documents, charges and cancellation remain offline. Existing ZPL preferences need a supported format on edit. CodeRabbit remains deferred until after P5.
- Before migration 013 back up with the matching P2 release. For rollback stop writes and restore that application and backup together. Review pending references before allowing further dispatch. No public deployment or live carrier integration was performed.
