# Avon Operations — Employee Guide

> **Local simulation notice:** In this local release candidate, carrier rates, `SIM-` waybills, labels, tracking replays, and local outbox reports are **simulated offline**. No live carrier API calls, external emails, SMS alerts, real payments, or COD settlements occur. Never hand a simulated waybill to a real carrier.

## 1. Roles & onboarding

| Role | Scope | Permissions |
|---|---|---|
| **Workspace Admin** | All customers (or switched to one customer) | Full read/write, customer & warehouse setup, user invites/resets/disabling, carrier configuration, rules, channels, freight resolution, branding |
| **Workspace Operator** | All customers (or switched to one customer) | Operational read/write (orders, dispatch, simulated bookings, exceptions, returns, reports); cannot manage users or carrier accounts |
| **Workspace Viewer** | All customers (cannot switch) | Read-only across workspace pages; write controls are hidden and write APIs return `403` |

- **Inviting users (Admin → `/settings`):** Enter the name, email, role and business reason. Choose workspace access for staff or assign one customer for a customer account. Verify the scope before confirming. The app displays a **one-use local setup code** once (30-minute expiry). Share it privately; no email is sent and codes are never re-displayed. The user redeems it at `/setup`.
- **Password reset & disabling (Admin → `/settings`):** Resetting or disabling an account immediately revokes all active sessions. If a user's session expires or is revoked, the app redirects to `/login?error=expired`.
- **Customer switching (Admin / Operator → topbar `Switch customer`):** Enter one active customer with a brief business reason (no secrets). While switched, you act with customer-operator privileges, a visible scope banner appears, and all lists, selections, drafts, and exports are restricted to that customer. Switching clears selections and aborts any in-flight export in other tabs. Click **Return to workspace** with a reason when done. Every switch is logged in the access history.

## 2. Customers, pickup locations & orders

- **Setup (`/customers`, `/warehouses`):** Create active customer accounts and at least one pickup location per customer before creating orders. Archiving a customer revokes its customer-bound sessions.
- **Single order (`/orders/new`):** Select customer and pickup warehouse, enter recipient, items, boxes, invoice, and payment (`prepaid` or `cod`), review the final summary, and confirm. Validation rejects invalid amounts, missing required fields, and duplicate references per customer without writing partial rows.
- **Bulk import (`/orders/import`):** Download the 71-column Excel template, map columns (optional custom mappers saved per user), and upload CSV/TSV/XLSX (up to 5 MB, 5,000 rows/file, 100 items and 20 packages per order). Multi-row orders are grouped across the whole file by trimmed lowercase Order ID before upload. Always **Preview** first: any conflicting address, box, payment, or unit invalidates the whole order (zero partial writes). Export the error file to fix rejected rows and retry safely — replaying an already-imported order returns its existing record rather than duplicating it.
- **Orders worklist (`/orders`):** Bounded to 20 rows per page with URL-persisted filters (`q`, `status`, `customer`, `warehouse`, `payment`, `from`, `to`, `sort`). Select-all applies **only to the visible page**; use **Clear selection** before changing tasks. Click **Export CSV** to stream with live progress and a **Cancel** button (cancelling writes no partial file).

## 3. Dispatch, simulated booking & printing

- **Single booking (`/shipments/new` or order detail):** Compare simulated services (Blue Dart, DTDC, Delhivery, or matching manual rate cards from `/dispatch`). Quotes expire after **15 minutes** and lock to order/warehouse revisions — if either changes or the quote expires, request a fresh quote. PIN `999999` and chargeable weights above 100 kg return unavailable.
- **Safe retries & lost responses:**
  - `booked`: One shipment, `SIM-` AWB, and confirmed simulated charge (paise) are recorded.
  - `retryable`: Safe to click **Retry same booking safely** with the same request while the quote is valid.
  - `unknown` (lost response): Do **not** start a second booking. Click **Refresh booking status** (`shipping_reconcile`) to recover the existing booking reference and prevent duplicates.
- **Bulk dispatch (`/dispatch`):** Bounded to 25 unbooked orders per page with URL-persisted customer and search filters. Supports SKU packing preview/apply, split/merge (cancelling source orders with lineage), and per-order bulk booking results.
- **Printing (`/shipments/[id]/documents`):** Open the waybill or invoice summary and use **Print / save as PDF** (`Ctrl+P`). Every document is clearly stamped as a local simulation. ZPL thermal output remains disabled until a real carrier adapter generates valid ZPL.

## 4. Tracking, exceptions (NDR/NPR), returns & POD

- **Tracking (`/shipments/[id]` or `/dispatch` tracking upload):** Replay single events or import CSV/TSV (up to 1,000 rows). Duplicate event keys are idempotent; late/out-of-order scans are stored for audit without rolling back terminal states (`delivered`, `rto`, `cancelled`).
- **Exceptions (`/exceptions`):** Applied tracking exceptions auto-open an NDR case; staff may also open NPR (pickup) or NDR (delivery) cases manually. The queue is bounded to 25 cases/page with URL-persisted search, queue, and status filters. Staff can record actions, set local follow-up reminders, resolve, or reopen cases. Closing an exception does **not** alter shipment tracking status.
- **Delivery proofs (`/pod` & `/shipments/[id]`):** Review uploaded private PNG or JPEG proofs (up to 1 MB and 16 megapixels) and mark them **Verified** or **Rejected**.
- **Returns (`/returns`, `/returns/new`):** Book a full reverse shipment for a delivered forward shipment. After reverse delivery, staff record Quality Check (`accepted` / `rejected`). No automated refund or credit note is created.

## 5. Freight differences, feedback & reports

- **Freight & feedback (`/insights`):** Record or bulk-import supplied carrier quote vs. invoice amounts (INR) to compute variance (`invoice − quote`), and track discrepancies (`open`, `disputed`, `resolved`). View customer NPS scores (0–10) for delivered forward shipments.
- **Analytics & local outbox (`/analytics`):** Filter shipments (max 5,000 rows per cohort; narrow dates if exceeded) and export CSV or Excel (`.xlsx`) with live progress and **Cancel**. Save definitions (paginated at 25/page) and schedules; the local scheduler retries failed runs up to 3 attempts (1 min, then 2 min backoff) before pausing automatically. Inspect **Local outbox & retry history** (`Attempt X of 3` and `Scheduled for`) to diagnose paused schedules, then edit and save to resume.

## 6. Empty states, keyboard, mobile & support

- **Empty states** — Check the active customer and clear filters before creating a new record.
- **Keyboard and mobile** — Press Tab and then Enter on **Skip to content**. On narrow screens, open the navigation menu to change sections. Check the selected rows again before a bulk action.
- **Support & escalation:** If an action fails, note the visible error message, the active customer banner, the affected order/waybill reference, and the response `X-Request-ID` header (from browser DevTools) for the operator running the local server. Never paste passwords, session cookies, or `AVON_CREDENTIAL_KEY` values into tickets.
- **Carrier settings (`/integrations` — Admin only):** Stored carrier credentials are encrypted locally with AES-256-GCM and checked offline only. If a restored database reports **Encryption key required**, do **not** overwrite credentials — ask the secret custodian to provision the original `AVON_CREDENTIAL_KEY` and restart.
