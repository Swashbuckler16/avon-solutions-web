# P5 | Avon local release rehearsal

**Scope.** This candidate is for a private loopback rehearsal using disposable accounts and offline carriers. Deployment is disabled. Do not point a tunnel, external reverse proxy, public listener, real payment provider or carrier at it. P5 does not establish production capacity or authorize live shipping.

[Install](#1-install-and-build) · [Start](#2-start-the-services) · [Check](#3-check-service-health) · [Configure](#4-configuration-and-storage) · [Recover](#5-upgrade-backup-and-rollback) · [Operate](#6-monitor-and-stop) · [Handoff](#7-release-ownership-and-evidence)

## 1. Install and build

Start with a clean checkout of the exact candidate SHA in a private, unsynced folder. Use a different folder from the regular workspace. Record the SHA and confirm there are no existing environment files or business records. Keep the prior release and backup available separately. Use Node **26.13.0** from `.node-version` and npm **11.20.0** from package.json. Use the committed lockfile. Reproducibility here means the same source, runtime, dependency tree and verification procedure. Framework build IDs may differ.

Run from the checkout root. The examples use PowerShell. On other platforms use npm and equivalent process environment settings. Stop at any nonzero exit.

~~~powershell
git status --short
git rev-parse HEAD
node --version
npm.cmd --version
npm.cmd ci
npm.cmd run typecheck
npm.cmd test
npm.cmd run build
npm.cmd run test:http
npm.cmd run test:performance
~~~

HTTP and performance checks use fresh synthetic databases and loopback ports 3011 and 3012. Keep those ports free. See [P4 measurements](p4-report.md) for workload variability. Run the [mixed workloads](p4-data.md) separately from other heavy work when comparing capacity. Leave capacity approval open.

## 2. Start the services

For a **new disposable rehearsal only**, choose a new private data directory. The following setup uses a sibling of the checkout, separate from .next. Keep a unique suffix per rehearsal. Reuse this exact directory for every terminal belonging to this run.

~~~powershell
$env:AVON_MODE = "demo"
$env:AVON_HOST = "127.0.0.1"
$env:AVON_PORT = "3000"
$env:AVON_ORIGIN = "http://127.0.0.1:3000"
$env:AVON_DB_PATH = [IO.Path]::GetFullPath((Join-Path (Get-Location) "../avon-p5-data/demo.sqlite"))
if (Test-Path -LiteralPath $env:AVON_DB_PATH) { throw "Choose a fresh rehearsal directory" }
npm.cmd run db:migrate
npm.cmd run db:setup
npm.cmd run start
~~~

Migration creates schema 001–014 with no accounts. Local setup adds fictional demo users and samples. Leave AVON_DEV_PASSWORD unset. Retrieve the generated sign-ins privately from `.local/setup-credentials.txt` in this checkout, save them in an approved private store, then remove that file. Do not share credentials or add them to evidence. For later restarts repeat the five environment assignments and run start without repeating the fresh-directory check, migration or setup.

In a second terminal at the same checkout repeat only the five environment assignments. Check that AVON_DB_PATH is identical. Run the one-shot scheduler first, then keep one watcher running for scheduled work.

~~~powershell
npm.cmd run scheduler
npm.cmd run scheduler -- --watch
~~~

The watcher checks once per minute. A tick processes at most 50 jobs. Missed intervals coalesce. Files remain in the local outbox. You can run the same commands through a process supervisor using the Node scripts in package.json. Do not run a second regular watcher.

## 3. Check service health

In a third terminal with the same settings run these commands, then open the configured origin and sign in.

~~~powershell
Invoke-RestMethod "$env:AVON_ORIGIN/api/health"
Invoke-RestMethod "$env:AVON_ORIGIN/api/ready"
(Invoke-WebRequest "$env:AVON_ORIGIN/login").Headers["X-Request-ID"]
~~~

| Check | Expected | Response to failure |
|---|---|---|
| GET /api/health | HTTP 200 and ok true when the web process is serving | Check process exit, runtime, binding and port conflicts. |
| GET /api/ready | HTTP 200 and ok true with readable current schema, required queries and accessible storage | On 503 stop new work. Check volume, permissions, migration ledger and database integrity. |
| Login | Sign-in form and a unique request ID | Confirm host, port and origin match. Verify cookies and user access without logging values. |
| Scheduler | JSON tick with ready, failed, retries and maxLagMs | Review failed reports, owner access, queue lag and lease expiry before retrying. |

The probes reveal no records and use no-store. Readiness checks local database access, not carrier readiness, available disk space, successful payment, job delivery or commercial availability. These endpoints are provided by the built web entry point. Development mode and a direct Next CLI start bypass that wrapper. Use npm run start for evidence.

## 4. Configuration and storage

Use explicit shell variables or a private ignored `.env.local` file with literal values. Existing shell values take precedence. Do not split settings across other environment files. Do not commit credentials, credential files, snapshots, real records, session cookies or generated exports.

| Setting | Rehearsal rule |
|---|---|
| AVON_MODE | Explicit demo for the built web service, migration and scheduler. The release validation path is reserved for later approval. |
| AVON_HOST / AVON_PORT | Default 127.0.0.1 and 3000. Only 127.0.0.1 or localhost and ports 1–65535 are accepted. Use 127.0.0.1 for consistent IPv4 behavior. |
| AVON_ORIGIN | Demo defaults to the canonical HTTP origin for that binding. When set, match exactly without path or trailing slash. Origin checks allow the corresponding localhost/127.0.0.1 alias on the same port. |
| AVON_DB_PATH | Demo defaults to .local/avon.sqlite. Prefer an absolute private path. Keep it outside build output, public assets, Git metadata and node_modules. Release validation requires an absolute path outside the checkout. |
| AVON_CREDENTIAL_KEY | Omit for ordinary offline samples. A local key may be generated beside the database when saving encrypted settings. For a key recovery drill provision separate synthetic key material. Release validation requires a separately supplied value of at least 32 characters. |
| AVON_DEV_PASSWORD | Leave unset. Never use in release. Local setup can reset existing demo passwords if deliberately supplied. |

Use one durable local filesystem with SQLite locking and hard-link support. Keep the database, WAL and shared-memory files together. On POSIX use an owner-only directory and files. On Windows restrict the directory ACL to the service identity and authorized operators. Keep credential.key in separate protected custody when backing up. Never put the key inside a database archive. A build directory can be replaced without replacing data. Ship the source, scripts, migrations, package manifests, runtime pin and build together when reproducing a local candidate.

A future hosted environment requires separate authorization. The hosting owner must select a provider and region, terminate TLS at an approved boundary, forward only trusted host and scheme information, restrict direct backend access and enforce one approved HTTPS origin. The release configuration rejects demo credentials and seeded data. No public bind, DNS, hosting pipeline, trusted proxy setup, initial live administrator, notification service or live carrier registration is provided here.

## 5. Upgrade, backup and rollback

1. Record source SHA, schema version, storage identity, snapshot time and the last accepted order reference using synthetic evidence. Stop incoming writes and the scheduler. Wait for active requests to complete. Preserve the original application and database together.
2. **Run backup from the matching prior version.** Set AVON_DB_PATH to the source. Choose private destinations that do not already exist. The example uses a new folder outside the checkout.

~~~powershell
npm.cmd run db:backup -- ../avon-p5-backups/before.sqlite
npm.cmd run db:restore -- ../avon-p5-backups/before.sqlite ../avon-p5-restored/candidate.sqlite
~~~

3. Restore from the actual backup into an empty location with the matching release. Verify the schema, integrity, foreign keys, counts, currency totals, reports, proofs, tracking and separately provisioned test key. Restore revokes sessions and setup links, clears leases and pauses schedules. Preserve the original file. Never copy the main SQLite file alone while WAL is active.
4. Point the candidate terminals at the restored copy. Run `npm.cmd run db:migrate` **once** before starting web or scheduler. Each version commits independently. Repeating migration on an up-to-date copy is safe. A gap, unknown newer version, unrelated database or schema mismatch must stop the rehearsal. Do not edit the ledger or use setup to repair it.
5. Verify health and readiness. Sign in afresh, check scoped access and reconcile pending booking references before new submissions. Confirm scheduled output ownership. Re-enable schedules deliberately after verification. If encrypted settings are locked, stop edits and provision the original key separately before restarting.
6. For rollback stop both candidate processes. Retain candidate writes for reconciliation. Use the former checkout and its compatible backup restored into another new path. Repeat startup and verification. If any writes occurred after the snapshot, reconcile every missing change before resuming. Do not switch back silently, downgrade a migrated file or overwrite either copy. Record elapsed recovery time and the actual last recovered marker. P4 reached the snapshot boundary only.

## 6. Monitor and stop

Application service logs emit UTC timestamps, service, event and generated IDs. Web response records include status and elapsed milliseconds. Match the response X-Request-ID to the log id. Do not record URLs, query strings, form content, request headers, secrets, user records or raw exports in incident tickets. Restrict access to framework diagnostics and operator terminals. Application log redaction does not sanitize arbitrary external logs.

| Alert or event | First action and owner |
|---|---|
| runtime_mismatch, invalid_binding, origin_mismatch, invalid_mode_or_origin | Release engineer checks the runtime pin, explicit mode, listening port and origin. |
| invalid_storage, database_missing, database_unready, startup_failed | Data owner verifies the path, private permissions, build, migration version and free space. Do not initialize a replacement to hide a missing volume. |
| invalid_key_config or locked carrier settings | Secret custodian verifies the matching key through a protected channel. Do not log it. |
| Repeated 5xx or 503, aborted responses, stalled job ticks, rising lag or a third failed attempt | Application owner pauses the affected workflow, collects correlation IDs and reviews the scoped local outbox. Check [lease recovery](p4-data.md) before retrying. |
| Missing backup, failed restore check, unintended scope access or inconsistent order, shipment or freight totals | Stop the rehearsal. Data owner preserves evidence and reconciles or restores. Release owner records the decision. |

To stop, first prevent new submissions. Send Ctrl+C once to the scheduler, then to the web service. Direct Node processes also handle SIGINT and SIGTERM. A supervisor with Node IPC can send the string `shutdown` on Windows. Wait for the scheduler's stopped event between synchronous ticks. The web server closes the listener, drains active HTTP work and closes the application and database. A 15-second shutdown timeout exits unsuccessfully. After a forced termination check leases and unresolved bookings before restarting. A killed process cannot guarantee graceful shutdown.

## 7. Release ownership and evidence

- Codex Step 1 owns the local runtime, checks and this runbook. The Step 1 base is P4 main `abcb4bc`. Ponytail favored the existing Next server handler, Node standard library and shared SQLite schema verification. No new dependencies were added.
- Antigravity Step 2 must start from the verified handoff commit in a clean checkout, follow this guide independently, document employee and customer journeys and reconcile totals. Verify missing configuration, interrupted jobs, recovery with and without matching key material, rollback, mobile, keyboard and print. Record exact SHA, test environment, commands, timings, failures, fixes and unresolved reference gaps. Stop after Step 2.
- Codex Step 3 repeats clean installation and rollback and records local, sandbox and live decisions separately. CodeRabbit remains deferred until immediately after P5. Review cumulative changes from `cb55cfe` as specified in AGENTS.md. Avon owns business limits, carrier approval, infrastructure, secret custody, commercial sign-off and any future go-live decision.
