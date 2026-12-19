# P4 Step 1 | Local workload, scheduling and recovery

Start from P3 `430f212`. Continue on `codex/prod-p4`. Avon requested measurements at 5, 15 and 30 sessions and left business capacity approval open. Keep SQLite, synthetic records, offline carriers and loopback servers. No database switch or hosting is authorized.

## Repeat the measurement

Use the [pinned release runtime](../local-release.md) and a clean checkout. Run each command separately, with no competing benchmark or server on ports 3011 and 3012. Save the results before repeating. Never point the workload at a business database.

~~~powershell
npm.cmd ci
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run test:http
npm.cmd run test:performance
npm.cmd run test:performance -- --sessions 5
npm.cmd run test:performance -- --sessions 15
npm.cmd run test:performance -- --sessions 30
~~~

The default performance command retains the existing engineering regression checks for ten warm query samples and five simultaneous page requests. The optional session commands collect timings without imposing those thresholds. They still enforce functional assertions, report errors and exit unsuccessfully for reconciliation failures. Results overwrite `.local/p4-5.json`, `.local/p4-15.json` and `.local/p4-30.json`. Keep only reviewed aggregate results in Git. Compare with [the Step 1 measurements](p4-baseline.csv).

### Workload settings

- Hardware for both runs was an AMD Ryzen 7 7445HS, 12 logical processors, approximately 15 GiB usable memory, Windows 10.0.26300 and Node 26.13.0. Both used a local Next production build. The P3 comparison used the same new measurement scripts against the prior implementation.
- Each command creates a fresh temporary database with 10,000 orders, 20,000 shipments and 100,000 events split over five fictional customers. Warm the standard queries and routes. Before timing, prepare one additional order and valid quote per booking. Cookies are distinct sessions distributed across the five customer operators.
- Ten synchronized waves, no think time. Each wave runs 20% dashboard reads, 20% order lists, 20% ten-row import previews plus commits, 20% simulated bookings and 20% customer CSV exports of 2,000 original orders. This is a 60/40 read/write mix by business action. A preview and commit count together. One additional due-report tick shares a session per wave and is excluded from action counts. Time includes waiting for this tick and checking its output.
- The client consumes complete responses. Times are loopback request durations without browser rendering or WAN latency. P95 uses nearest rank with 10, 30 or 60 samples per action. A separate connection probes BEGIN IMMEDIATE every 25 ms and rolls back. Acquisition includes driver overhead and can itself perturb timing. It samples available writer capacity, not individual request wait times. Queue lag measures scheduled due time to recorded start. The tick is explicitly requested, so a real minute-based scheduler may add polling delay.
- Compare order count, distinct references, order amounts in paise, shipped count and linked booking receipts, AWBs, prices and events. At 5/15/30 sessions expect 110/330/660 additional orders, 110,000/330,000/660,000 paise, 10/30/60 confirmed bookings and ten ready scheduled outputs per run. Each level starts independently.

### Step 1 results

| Sessions | Seconds | Actions/s | Dashboard p95 | List p95 | Import p95 | Booking p95 | Export p95 | Write probe p95 | Queue lag p95 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 5 | 1.598 | 31.29 | 190 | 190 | 189 | 148 | 148 | 30 | 138 |
| 15 | 4.618 | 32.48 | 510 | 511 | 509 | 376 | 376 | 78 | 348 |
| 30 | 9.392 | 31.94 | 1,167 | 1,166 | 1,163 | 905 | 903 | 32 | 826 |

P95 columns are milliseconds. All six before/after runs had zero recorded errors and reconciled. The dashboard now derives counts from one grouped query and uses the active forward shipment index for recent orders. The 30-session warm overview median fell from 390.6 to 171.2 ms. Dashboard HTTP p95 increased from 1,143 to 1,167 ms at that level. Write acquisition was variable, reaching 174 ms after tuning at 30 sessions. Throughput stayed close to 32 actions/s as concurrency increased. A short run on one computer cannot establish sustainable capacity, storage growth, long-running lock contention or attachment performance. Keep business limits, recovery time and acceptable data loss open.

## Scheduler and storage contract

SQLite retains foreign keys, WAL, a five-second busy timeout and one writer. Application transactions use BEGIN IMMEDIATE and nested savepoints. Use one connection per process. Avoid external work under a write lock. Review the duration of large file generation as concurrency increases.

Migration 014 adds report claims and history indexes. Each tick finds at most 50 due definitions, ordered by next_run and id. A conditional update commits a five-minute lease before generation. Revision, due time, attempt and lease must still match when the worker starts. The generation, local file, history and advancement commit together per job. The unique ready output key is definition_id plus scheduled_for. Manual runs have no scheduled_for. There is no external delivery guarantee.

A crashed worker may leave a lease. Wait for expiry and run the scheduler again. Failures back off for one and then two minutes. An interrupted worker consumes its attempt. The third failure or expiry pauses the schedule until an operator corrects and saves it. Invalid owners pause immediately. Repeated missed intervals coalesce. Edits, access revocation and restore clear stale claims. Preserve the scope and ownership checks in lib/reports.ts, including switched staff. Saved definitions use 25 visible rows and one lookahead row. Outbox history returns 100 rows, including attempt and scheduled_for for Step 2. Use the operation result lag_ms and scheduler logs for diagnostics.

## Backup and restore rehearsal for Antigravity

1. Use a new private synthetic directory. Record matching source SHA, schema ledger, totals, current time and one pending and one complete job. Use independently provisioned temporary key material and fictional encrypted settings. Never include the credential key in the database archive or source control.
2. Set AVON_DB_PATH explicitly in the shell. Run `npm.cmd run db:backup -- <new-backup-file>`. The SQLite backup API includes committed WAL changes. It validates integrity, foreign keys, migration ledger and schema objects against a newly initialized database before publishing to a fresh path. Backups contain sensitive data and need separate protected storage.
3. Record the last committed marker before the snapshot and a second marker afterwards. Restore to an empty private location with `npm.cmd run db:restore -- <backup-file> <new-database-file>`. Time from start to usable verified service. Reopen in a fresh process with the matching test key. Verify totals, links, order state, tracking, documents, history, encrypted settings and revoked sessions and setup links. Verify schedules are paused with attempts and available_at zero. Reconcile pending bookings before resuming.
4. Repeat in a separate empty location and fresh process without the matching key. Schema validation alone cannot confirm credential readability. Verify a clear recovery message and prevent credential overwrite. Provision the original test key separately and restart before retrying. Do not regenerate or display secrets. Record elapsed time, missing markers and exact lost writes. Do not enable live integrations.
5. To roll back migration 014, stop writers and scheduler, preserve any later writes and return to the P3 application with its matching pre-upgrade backup. Never open migrated data under older code or overwrite the source file.

## Future managed PostgreSQL migration

This is a design for later approval. Provider, region, retention, recovery objectives and maintenance window remain Avon decisions.

1. Inventory migrations 001–014 and every later change at cutover. Keep text identifiers, including legacy IDs. Map SQLite BLOB to bytea, validated JSON to jsonb, flags to boolean and integer money to bigint paise. Preserve exact decimal parcel units and quote snapshots. Keep business dates as date and convert Unix millisecond instants to timestamptz with explicit UTC round-trip tests. Distinguish zero sentinels from real dates. Map foreign keys, audit history and ordering sequences before transferring data.
2. Recreate partial unique constraints for customer and legacy order and parcel references, active forward and reverse shipments, AWBs, user/request keys, pending orders, booking references, tracking event keys and scheduled outputs. Check case-folding and collation collisions first. Preserve triggers for session revocation, scope and immutable quotes. Replace MAX+1 allocations with sequences initialized above existing values.
3. Move synchronous SQLite calls behind tested query and transaction functions. Replace positional parameters, SQLite-specific JSON and date expressions, null comparisons and savepoint assumptions. Use pooled connections with a single transaction-bound client. Replace the global writer lock with row locks and conditional updates. Claim jobs with row locking and SKIP LOCKED while retaining leased attempt checks and unique outputs. Keep network calls outside transactions.
4. Dry-run a consistent snapshot import into an isolated target using least-privilege roles. Load parents before children, validate constraints and compare counts, per-customer totals, exact money, IDs, event order, documents and scoped access. Verify key availability independently. Exercise simultaneous bookings, retry recovery, the same workload, backup restore and rollback. Record timing and obtain operational sign-off.
5. Freeze web writes, imports and workers. Drain active requests, record pending references, take the final snapshot and reconcile deltas. Load and recheck the target. Switch one application configuration, invalidate previous sessions, test read-only access and approve before reopening writes. Start a single scheduler first. Monitor errors, lock waits, lag and totals.
6. Before any new target writes, rollback may point back to the unchanged SQLite source. After writes begin, freeze both systems, preserve target changes, reconcile and replay the delta with stable identifiers, then verify totals and pending work before reopening. Never run two independent writers or silently drop accepted orders.
