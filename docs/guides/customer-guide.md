# Avon Operations — Customer Guide

> **Local simulation notice:** This local workspace uses **simulated offline carriers**. Rates, `SIM-` tracking numbers, waybills, tracking milestones, and local reports are for rehearsal and workflow verification only — no real pickup, dispatch, email, or payment occurs. Do not attach a simulated label to a real package.

## 1. Account setup, sign-in & access scope

- **Activating your account (`/setup`):** Ask your Avon administrator for your one-use local setup code (valid for 30 minutes). Open `/setup`, enter your email, the code, and a password of 12–256 characters, then sign in at `/login`.
- **Forgotten password or expired session:** If your session expires or your administrator resets your account, you are redirected to `/login?error=expired`. Ask your Avon administrator for a new local recovery code and redeem it at `/setup`.
- **Your workspace boundary:** A banner at the top confirms your company name. You can only view and export your own orders, shipments, proofs, exception cases, and saved reports.
- **Customer roles:**
  - **Customer Operator:** Create/edit/import orders, compare simulated rates, book/cancel simulated shipments, print simulated documents, upload delivery proofs, request exception follow-ups, book full returns, submit delivery feedback, and run exports.
  - **Customer Viewer (`Read only` badge):** View lists, details, tracking, and reports; cannot create, edit, or book records.

## 2. Creating single & bulk orders

- **Single order (`/orders/new`):** Choose one of your active pickup locations, fill in recipient address, line items, package dimensions/weight, invoice details, and payment mode (`Prepaid` or `COD`), verify the final summary, and submit. Any invalid weight, price, date, or duplicate reference is highlighted inline so nothing half-saves.
- **Bulk Excel/CSV upload (`/orders/import`):**
  1. Click **Download Excel Template** (71-column format) and fill in your rows. Rows sharing the same Order ID are grouped into one multi-item/multi-box order.
  2. Upload `.xlsx`, `.csv`, or `.tsv` (up to 5 MB and 5,000 rows; max 100 items and 20 packages per order).
  3. Click **Preview** to check every order before saving. Review the summary counts (orders, items, boxes, errors).
  4. If some orders have errors, download the **Corrections** file, fix those rows, and re-upload — valid orders can be confirmed explicitly without duplicating already-saved references.
- **Finding & exporting orders (`/orders`):** Filter by search text, status, pickup, payment mode, or date range (filters stay in the URL when you bookmark or refresh). Lists show 20 rows per page. Bulk selection checkboxes apply **only to the current visible page**. Click **Export CSV** to watch download progress or click **Cancel** to abort cleanly with no partial file saved.

## 3. Booking simulated shipments & printing labels

- **Compare & book (`/shipments/new` or from an order):** Pick a ready (`new`) order to see simulated carrier estimates and delivery days. Quotes remain valid for **15 minutes** (and invalidate if you edit the order or pickup address — simply click to fetch a fresh quote).
- **If a booking response is delayed or interrupted:**
  - If the status shows **Retryable**, click **Retry safely** while the quote is still valid.
  - If the status shows **Pending / Unknown**, click **Refresh status** — never create a duplicate order or rebook until status refreshes.
- **Printing waybills & labels (`/shipments/[id]/documents`):** Open **Waybill**, **Label**, or **Manifest** and press `Ctrl+P` (or click **Print**). Print styles hide navigation and keep the barcode and address legible on standard paper. Every document displays a simulated-only watermark.
- **Cancelling a simulated shipment:** Available before pickup (`info_received`) from the shipment detail page. Cancelled orders return to editable status.

## 4. Tracking, delivery proof (POD), exceptions & returns

- **Tracking (`/shipments` & `/shipments/[id]`):** Filter by status tabs (`info_received`, `in_transit`, `out_for_delivery`, `delivered`, `exception`, `rto`, `cancelled`), carrier, or date range (20 rows/page). Open any shipment to inspect its full timestamped milestone timeline.
- **Uploading proof of delivery (`/pod` or `/shipments/[id]`):** Once a simulated shipment is `delivered`, upload a private PNG, JPEG, or WebP proof image. Avon staff review and mark each proof **Verified** or **Rejected**.
- **Failed delivery (NDR) & pickup delay (NPR) (`/exceptions`):** Filter cases by queue (`NDR` / `NPR`), status, or search term (25 cases/page). Select one or more visible cases on the current page and record a local follow-up request (**Request reattempt**, **Request customer contact**, or **Request return to origin**) with an optional reminder date.
- **Returns (`/returns`, `/returns/new`):** For any delivered forward shipment, book a full reverse shipment back to the original pickup warehouse and track its return milestones and staff Quality Check status (`pending`, `accepted`, `rejected`).
- **Delivery feedback (`/insights`):** On delivered forward shipments, submit or update a 0–10 delivery score and optional note.

## 5. Reports & local downloads

- **Analytics (`/analytics`):** Filter your shipment cohort (up to 5,000 shipments per query) to see delivery percentage, returns, open cases, verified proofs, and feedback score.
- **Exports & saved schedules:** Download CSV or Excel workbooks directly with progress and **Cancel**. You can also save filter sets and optional hourly schedules; generated snapshots stay privately in your **Local outbox & retry history** (up to 100 latest runs, showing whether a run was manual or scheduled and its attempt count `1–3`).

## 6. Empty states, accessibility & getting help

- **Empty views:** New accounts or narrow filters display clear empty-state guidance and a one-click **Reset / Clear filters** link.
- **Keyboard & mobile (`320 px`):** All menus, filters, tables, pagination controls, and export/cancel buttons support full keyboard navigation (`Tab`, `Enter`, `Space`, `Escape`) and adapt to narrow mobile screens (`320 px`).
- **Contacting Avon support:** Share your **Order Reference**, **Waybill / AWB**, the exact on-screen error message, and the time of the issue with Avon staff. Never share your password or setup code with anyone.
