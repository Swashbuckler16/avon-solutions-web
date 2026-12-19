# Local release guide

This is an independently built local working model, not a certified copy of every eShipz behavior. The reference audit records screens that could not be inspected. Carrier prices, waybills, tracking and labels are simulated; no real dispatch, payment, email or external callback is sent.

## Start and stop

Use Node 26.15.1, npm 11.20.0 and a private local folder. See the [P5 runbook](production/p5-runbook.md) before upgrading. From the repository root:

```powershell
npm ci
$env:AVON_MODE = "demo"
npm run db:setup
npm run build
npm run start
```

Open `http://127.0.0.1:3000`. Setup writes generated credentials to the ignored `.local/setup-credentials.txt`; rerunning setup preserves existing accounts and records. Admin creates customer accounts through Customers. Customer logins are scoped to their own records; staff operators handle shared operations; viewers are read-only. Only administrators configure local channels and provision customer logins. For source editing use `npm run dev` instead of `start`. Stop with Ctrl+C.

`.env.example` contains only safe defaults. The P5 commands read shell variables and use `.env.local` for unset values. Configure every terminal consistently. Local setup applies migrations 001–014. Built web and scheduler processes require an initialized current schema. Use `npm run db:migrate` after taking a matching backup to upgrade existing data. Do not edit applied migrations. Keep the source version with each backup.

Set `$env:AVON_MODE="demo"` and the same database path in another terminal. Use `npm run scheduler -- --watch` only when you want automatic local report generation; Ctrl+C stops it. Missed intervals coalesce. The scheduler processes at most 50 due jobs per tick with up to three attempts per occurrence. See [P4 data and recovery](production/p4-data.md). The app also has a Run due reports button. The private local outbox does not deliver email.

## Backup and restore drill

The database contains orders, customer information, password hashes, proof image blobs, audit trails and report CSVs. Backups are sensitive and unencrypted: keep them in private storage, outside Git. New POSIX backup directories are owner-only, and snapshot files retain only owner permissions allowed by the source. On Windows, folder ACL inheritance governs access; use a private destination folder. SQLite's [online backup API](https://nodejs.org/api/sqlite.html#sqlitebackupsourcedb-path-options) is used to include committed WAL data rather than copying a live main file. The source may remain open during backup; heavy continuous writes can delay it.

```powershell
npm run db:backup -- .local/backups/avon-2026-11-20.sqlite
npm run db:restore -- .local/backups/avon-2026-11-20.sqlite .local/avon-restored.sqlite
```

Both commands require a new destination filename and reject overwrites, mismatched schemas, corrupt databases and foreign-key violations. A checked temporary snapshot is published only after validation. Restore does not modify the source or current database; it creates a separate copy with sessions and setup links revoked, report leases cleared and schedules paused. Preserve the matching credential key separately and verify encrypted settings on a disposable restore before switching. Passwords remain those from the backup. Keep those credentials in a password manager; setup does not reset them.

After restore succeeds, stop the app and scheduler, then in the same PowerShell window:

```powershell
$env:AVON_DB_PATH = '.local/avon-restored.sqlite'
npm run start
```

Sign in again, verify an order, tracking history, proof image and report download, then re-enable desired schedules. For a persistent choice, update the ignored `.env.local` too; shell variables take precedence. To revert, stop the app, set `AVON_DB_PATH` back to the original database and restart. No database file needs to be deleted or overwritten. Backup copies data as of its snapshot; later writes remain only in the original.

## Release checks

```powershell
npm test
npm run typecheck
npm run build
npm run test:http
npm run test:performance
```

HTTP checks use temporary databases and loopback port 3011. Performance checks use a separate temporary database and port 3012 with 10,000 orders, 20,000 shipments, 100,000 tracking events and five customer sessions. Neither modifies workspace records. The benchmark writes timings to ignored `.local/stage-5-performance.json`, checks warm queries under 500 ms and five-user complete HTML responses under two seconds. HTTP timing is not browser paint timing or proof of concurrent write capacity. Temporary benchmark accounts cannot sign in with a password; sessions are generated inside the isolated test.

On Windows, Turbopack needs permission to create junctions. If build reports access denied creating a junction, use an ordinary terminal with the necessary local permissions. Stop app processes before rebuilding. Do not expose the local server or database to the Internet.

## Completed local feature matrix

| Area                        | Working behavior and validation                                                                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Login and roles             | Salted password hashes, session expiry/logout, origin checks, customer ownership, viewer restrictions; automated and HTTP checks                             |
| Orders and pickup locations | Persistent create/edit/clone/cancel, items/packages/invoice references, validation, revisions and audit; automated and HTTP checks                           |
| Bulk data                   | CSV/TSV/XLSX mapping, preview, per-row errors, duplicate recovery, filters/paging/columns and formula-safe exports; automated, HTTP and prior browser checks |
| Shipping                    | Simulated service choice, booking retry/lost-response reconciliation, labels, cancellation; automated and HTTP journey                                       |
| Tracking/returns/POD        | Duplicate/late event handling, full reverse shipments, staff QA and private image review; automated and HTTP journey                                         |
| Exceptions and rules        | NDR/NPR requests, follow-up dates, bulk partial results, histories, priority rules, preview/apply; automated, HTTP and Stage 4 browser journey               |
| Reports                     | Scoped analytics, bounded CSV, saved schedules, local outbox and private downloads; automated, HTTP and browser checks                                       |
| Channels, freight, feedback | Authenticated create-only event replay, duplicate recovery, supplied cost comparison and stored feedback; automated and HTTP checks                          |
| Recovery and scale          | Checked backup/new-file restore, session revocation, paused schedules and reproducible benchmark                                                             |

## Explicit limits

- Blue Dart, DTDC and Delhivery names identify simulated service choices. Real rates, AWBs, booking, cancellation, tracking, POD and webhook signatures remain unverified until documentation/access is provided and integration is authorized.
- External storefront sync, outbound webhooks, email/SMS, live payments/COD settlement, credit notes, contract pricing, AI POD scoring and GPS are not implemented. Local channel replay and the local outbox are the tested equivalents within the reduced scope.
- Split/merge rules were never agreed and remain excluded. Clone creates an independent order; returns are full-shipment only.
- Imports: 5,000,000 bytes and 5,000 data rows per file, up to 500 rows per request and 100 items per grouped order; export: 10,000 orders. Reports: 5,000 shipments per filtered cohort, with an actionable filter error rather than silent truncation. Insight search: first 50 matches. Exception action selection: first 100 filtered cases. Rule candidates: newest 100 orders. Channel templates: newest 100 eligible orders per customer. Channel history: latest 50; report history: latest 100.
- One SQLite writer, one local organization, no public signup/reset or hosted multi-tenant service. Larger deployments, encryption-at-rest, external identity and operational monitoring require a separately authorized deployment review.
- Synthetic benchmark data exercises list/query volume, not realistic attachment storage, all mixed write workloads, or a live carrier. Accessibility validation covers selected keyboard and responsive workflows, not a WCAG certification.

Stage 5 does not authorize hosting, external bookings or Git publication.


### Medium-priority audit fixes (29 November 2026)

Schema version 9 scopes order references to each customer and preserves existing
order/shipment links. The application migrates automatically on startup. Backups
must match this release's schema; use the matching older release to restore older
snapshots before upgrading the restored database.

Backup publication uses an atomic, no-overwrite hard link in the destination
filesystem. Use a filesystem supporting hard links (such as NTFS or ext4).
Unsupported destinations fail without publishing a partial backup. The snapshot
is verified before publication; existing destination files are never replaced.

On POSIX systems, new database directories/files use owner-only modes 700/600.
Existing storage with group/other access is rejected with the affected path;
an administrator should restrict that directory to 700 and database/WAL/SHM
files to 600 before retrying. The application does not change existing file
permissions automatically. Windows access continues to use folder ACLs.

Returns let you select an active warehouse belonging to the shipment customer,
including when the original warehouse is archived. International returns stay
explicitly simulated; document countries follow each address's direction.
