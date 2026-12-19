# P4 | Data and recovery verification

Local integration checks passed. Avon chose to leave production capacity and business recovery targets open. P3 base `430f212`, Step 1 `cecd115`, Antigravity Step 2 `a3831f8`, branch `codex/prod-p4`. SQLite remains the database. No deployment or carrier connection occurred.

## Mixed workload comparison

See [reproduction settings](p4-data.md) and [complete measurements](p4-baseline.csv). The same synthetic workload ran on a Windows laptop with Node 26.13.0 and a loopback production build. Each level used ten waves across five customer operators. Actions included imports, bookings, dashboard and order queries, and exports, with a scheduled report tick per wave.

| Sessions | Step 1 actions/s | Step 2 actions/s | Step 3 actions/s | Dashboard p95 in ms across Steps 1 / 2 / 3 | Step 3 errors |
|---|---:|---:|---:|---|---:|
| 5 | 31.29 | 35.99 | 24.40 | 190 / 167 / 256 | 0 |
| 15 | 32.48 | 39.76 | 28.67 | 510 / 415 / 592 | 0 |
| 30 | 31.94 | 42.99 | 21.11 | 1,167 / 799 / 1,864 | 0 |

The first Step 3 run at 30 sessions took 14.214 seconds. Other local test preparation overlapped the end of that benchmark process. An isolated repeat took 10.278 seconds, reached 29.19 actions/s and recorded 1,098 ms dashboard p95. Peak write probe waits were 439 and 328 ms respectively. Scheduled start lag p95 was 1,390 and 710 ms. The runs show substantial variability. No single cause was established.

The highest tested level was 30 sessions. Each 30-session run reconciled 660 distinct new order references, 660,000 paise, 60 booked shipments with matching simulator receipts and booking events, and ten scheduled outputs. Corresponding 5/15-session runs reconciled 110/330 additional orders and 10/30 bookings. No missing or duplicate orders were observed during the workloads. These are short bursts with no WAN or carrier latency. Repeat sustained tests with an agreed business mix, storage size and latency budget before setting an operating limit.

## Recovery evidence

Antigravity's timed CLI rehearsal measured 352.6 ms for backup and 379.4 ms for the keyed restore. From restore start to verified usable local service took 967.2 ms with the matching test key. Restoring without it, checking the locked state, provisioning the original key separately and restarting took 1,478.1 ms. These timings apply only to the tiny fixture. Step 3 independently reran the database checks in [the recovery suite](../../tests/p4-recovery-and-queues.test.ts).

- Integrity and foreign keys passed on schema 001–014. Both pre-snapshot orders and 75,000 paise were present. The source retained all three orders. The restored copy lacked exactly the one 19,900-paise order committed after the snapshot. Recovery reached the snapshot boundary. Time-based data loss depends on the backup interval and actual writes.
- The report CSV matched its original contents. The synthetic proof bytes linked to the expected order. Recovery retained tracking and reconciled the pending simulator acceptance twice to the same shipment, with one matching AWB, price, receipt and booking event.
- Old sessions and setup links were cleared. Schedules and leases were paused or reset. Missing key inspection created no replacement file. Wrong-key edits with partial secrets and activation were rejected. Supplying the original test key restored local readability.
- For rollback stop writers and scheduler, preserve later changes and restore the matching P3 application and pre-014 backup together. Keep key material outside the database archive. Reconcile pending work before scheduling again.

## UI and regression checks

Chrome reproduced a false export cancellation when the window regained focus. Step 3 restricted immediate cancellation to actual switch broadcasts, subscribed only during transfers and rechecked customer scope before saving. Repeated browser checks covered the following.

- At 320 CSS pixels, orders, dispatch, exceptions, shipments and analytics fit the viewport. Dispatch and order selection covered only 25 and 20 visible rows respectively. Clearing and keyboard paging reset selections and retained search. Saved report pagination retained the delivery filter.
- CSV and Excel downloads completed. Manual cancellation produced no file. An ordinary focus event preserved the transfer. At desktop width a second tab changed customer, cancelling the pending transfer and clearing selection. Stale scope headers returned 409 on order CSV and both live report formats. Cancellation stops browser delivery and may leave server-side generation running.
- Clean isolated npm ci, typecheck, production build, all 12 HTTP groups and default performance checks passed. The nested test checkout caused a lockfile-root warning. Of 101 tests, 99 passed and two POSIX permission checks were skipped on Windows. The temporary Chrome runner and databases were excluded from Git.
- Ponytail review reused the scope endpoint and existing subscription helper. CodeRabbit remains deferred until immediately after P5. No P5 work is included.
