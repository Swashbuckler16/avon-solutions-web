# The Complete Beginner's Guide to How `app.eshipz.com` Works

**Who this guide is for:** Anyone with **zero logistics background** who wants to deeply understand both *how modern shipping operations actually work in the real world* and *how every single menu, screen, button, form, rule, and integration inside `app.eshipz.com` fits together*.

> [!NOTE]
> **How this guide was compiled:** Every screen, menu, dropdown, modal, and workflow described here was directly inspected in a **100% read-only walkthrough** of `app.eshipz.com` on 10–11 December 2026. No live orders, shipments, bookings, rules, or settings were modified. Real business records, personal details, waybills, and credentials are excluded; all examples are fictional. Where a screen or add-on was restricted by user role or subscription plan, that boundary is explicitly labeled.

---

## Part 1: Logistics 101 — What eShipz Actually Is

Before clicking a single menu, understand one foundational truth:

> **eShipz is NOT a courier company.** It does not own trucks, planes, or delivery riders.

Instead, **eShipz is an "Air Traffic Control Tower" (Multi-Carrier Shipping Software)** that sits in the middle between **a business** (like a D2C brand, manufacturer, or distributor) and **300+ courier companies** (like Blue Dart, Delhivery, Ekart, Smartr, CriticaLog, Aramex, UPS, etc.).

Without a platform like eShipz, a company shipping 500 packages a day would have to:
- Log into 5 different courier portals separately,
- Type customer addresses manually into each portal,
- Guess which courier is cheapest or fastest for each pincode,
- Print 5 different label formats,
- Open 5 websites to check which packages got stuck or refused, and
- Manually call couriers when pickups or deliveries fail.

**eShipz unifies all of that into one workspace:** orders come in → rules pick the right box, warehouse, and courier → labels and handover sheets print in clicks → live tracking updates flow back automatically → failed pickups/deliveries get fixed before packages come back → analytics show which courier is performing well or losing money.

### The Big Picture: Life of a Parcel Inside eShipz

```mermaid
flowchart TD
  S1["1. Setup Once (Settings): Carriers, Warehouses, Boxes, SKUs, Rules"]
  S2["2. Order Arrives (Fulfillment > Order): Single Entry, Bulk Excel, or Store Sync"]
  S3["3. Book Shipment (Create Shipment): Pick Courier via Rules, Rate Fetch, or Manual"]
  S4["4. Warehouse Handover: Print Pick List, Shipping Label, Invoice, Manifest & Schedule Pickup"]
  S5{"5. Did Courier Pick It Up?"}
  NPR["Exceptions > NPR (Non-Pickup): Re-Schedule, Edit & Re-Schedule, or Cancel"]
  S6["6. In Transit: Live Scans from Carrier (or Upload/Update Tracking for Offline Couriers)"]
  S7{"7. Did Customer Receive It?"}
  NDR["Exceptions > NDR (Non-Delivery): Before 11 AM -> Re-Attempt, Change Address/Phone, or RTO"]
  DEL["8a. Delivered! Optional Signed POD Verification & Customer NPS Rating"]
  RTO["8b. RTO (Return to Origin): Undelivered Parcel Travels Back to RTO Warehouse"]
  RET["8c. Return (Reverse Shipment): Customer Sends Item Back -> Warehouse QA Check"]
  ANA["9. Analytics (8 Dashboards) & Reports (CSV / Scheduled Email)"]

  S1 --> S2 --> S3 --> S4 --> S5
  S5 -->|"Pickup Failed"| NPR --> S5
  S5 -->|"Picked Up"| S6 --> S7
  S7 -->|"Delivery Failed"| NDR
  NDR -->|"Retry / Fix Details"| S7
  NDR -->|"Give Up"| RTO
  S7 -->|"Success"| DEL
  DEL -->|"Customer Requests Return"| RET
  DEL --> ANA
  RTO --> ANA
  RET --> ANA
```

### Plain-English Logistics Jargon Cheat Sheet

Every term you will see inside `app.eshipz.com`, translated into everyday English:

| Term | What It Means in Plain English |
|---|---|
| **Order vs. Shipment** | An **Order** is a shopping request (*"Priya bought 2 shirts"*). A **Shipment** is the physical courier booking (*"Blue Dart is carrying 1 box under tracking #12345"*). One order can be split into multiple shipments, or multiple orders to the same buyer can be merged into one shipment. |
| **AWB (Air Waybill / Tracking Number)** | The unique barcode ID assigned by the courier company to track a box from pickup to delivery (just like a flight boarding pass number for a parcel). |
| **Carrier / Slug** | **Carrier** is the courier company (e.g., Blue Dart, Delhivery). **Slug** is just the software's short internal code name for that carrier. |
| **Prepaid vs. COD vs. To-Pay** | **Prepaid:** buyer already paid online. **COD (Cash on Delivery):** delivery rider collects cash/UPI at the doorstep and remits it to the seller later. **To-Pay:** the *receiver* pays the shipping freight charge upon delivery (common in B2B and some returns). |
| **Pick List** | A shopping checklist printed for warehouse workers telling them which shelves/items to grab and pack. |
| **Shipping Label** | The printed sticker taped onto the outside of the box showing the recipient address, sender address, COD amount, and scannable AWB barcode. |
| **Manifest** | A single master summary sheet listing all 50 boxes being handed over to a courier driver today. The driver signs it as legal proof that the courier accepted custody of those parcels. |
| **E-Way Bill** | An Indian GST government electronic transit permit generally required when moving goods valued above ₹50,000. Couriers can get stopped at highway checkpoints without it, so eShipz lets you attach and update it even mid-transit. |
| **SKU & HSN / HS Code** | **SKU** = the company's own product code (e.g., `SHIRT-BLUE-M`). **HSN** (India) / **HS Code** (International) = standardized government tax/customs product classification number (4–8 digits) used for GST and customs clearance. |
| **Declared vs. Volumetric vs. Scanned Weight** | **Declared Weight:** what you typed on the scale. **Volumetric Weight:** how much space the box takes in a truck/plane (`Length × Width × Height ÷ divisor`). Couriers charge whichever is *higher*! **Scanned Weight:** what the courier's automated belt scanner actually measured at their hub (if it's higher than your declared weight, they bill you extra — leading to a weight dispute). |
| **NPR (Non-Pickup Report)** | An alert raised when the courier driver failed to pick up the package from your warehouse (e.g., warehouse closed, rider didn't arrive, parcel not ready). |
| **NDR (Non-Delivery Report)** | An alert raised when the courier tried to deliver to the customer and failed (e.g., phone switched off, wrong address, house locked, customer refused COD). |
| **RTO vs. Return (Reverse)** | **RTO (Return to Origin):** delivery failed, so the courier sends the *undelivered* parcel back to your warehouse (you pay both forward and return freight!). **Return (Reverse Shipment):** the item *was* delivered, and later the customer asks to send it back (e.g., wrong size, defective). |
| **POD (Proof of Delivery)** | Digital or photographed evidence (signature, stamp, doorstep photo) proving the courier genuinely handed the parcel to the recipient. |
| **EDD / ETD** | **Estimated Delivery Date** / **Estimated Time of Delivery** — when the courier promises the parcel should arrive. |
| **S.O.B (Share of Business)** | A contract rule where a company distributes volume across couriers (e.g., *"Give 60% of monthly shipments to Blue Dart and 40% to Delhivery"*) to meet volume discounts and avoid depending on one courier. |
| **NPS (Net Promoter Score)** | A 0–10 customer satisfaction score (*"How likely are you to recommend us?"*) collected after delivery via eShipz's tracking page. |

---

## Part 2: Logging In, Workspace Layout & Permissions

### 2.1 The Login Screen (`/v1/login`)
- **Two ways to sign in:** **Email + Password** or **Sign in with Google (SSO)**, plus `Remember me`, `Forgot Password?`, and `Verify Email?`.
- **No self-serve public signup:** Because eShipz is a B2B enterprise platform, new companies click `TALK TO OUR EXPERTS` to get onboarded and provisioned rather than signing up directly.

### 2.2 Global Navigation Shell (Always Visible)
- **Left Sidebar (Collapsible):** Switches between a narrow icon rail and full labels. Contains 6 main areas:
  1. **Home** — Daily overview & quick setup shortcuts
  2. **Fulfillment** → **Order** & **Shipment** *(plus **POD**, which appears only when enabled on the company plan)*
  3. **Return** — Reverse pickups & return quality workflows
  4. **Exceptions** → **NDR** (delivery failures) & **NPR** (pickup failures)
  5. **Analytics** — 8 interactive BI dashboards
  6. **Settings** → **Integration**, **Shipments Setup**, **Reports and Finance**
- **Sidebar Footer:**
  - **Light / Dark theme toggle**
  - **Help & Support (Knowledge Hub):** Opens a floating search panel with built-in walkthrough guides (*Order Management Overview*, *Bulk Order Creation*, *Shipment Creation Guide*, etc.) and a **Raise a Support Ticket** button.
- **Top Header Bar:**
  - **Breadcrumbs** showing exactly where you are (e.g., `Fulfillment > Orders`).
  - **Quick Actions (`+` / lightning menu):** 1-click shortcuts to the 4 most frequent warehouse tasks: `Upload Orders`, `Create Shipment`, `Upload Tracking`, and `NDR`.
  - **What's New (rocket icon):** Opens the product changelog showing recently released features (such as WhatsApp/IVR automated NDR recovery, Trip ID bulk search, and redesigned shipping rules).
  - **Profile Menu (top right):** Shows company name, email, `Knowledge Base`, and `Log out`.

### 2.3 The Home Screen (`/v2/home`)
Think of Home as the morning manager's quick glance:
- **Billing Status Card:** Shows whether the account is **Postpaid** (invoiced periodically by eShipz) or **Prepaid** (deducting from a wallet credit balance).
- **Overview KPI Strip:** Switch between `Last 7`, `30`, `60`, or `90 days` to see 4 headline numbers: **Total Shipments**, **NPR Requested**, **NDR Requested**, and **Total Delivered** (with % trend).
- **Setup Shortcut Cards:** Quick jumps to **Company Settings**, **Carriers Integration**, **Sale Channels Integration**, and **Warehouse Management**.

### 2.4 How Access Control Works (Two Separate Locks!)
Understanding this explains why some screens say *"Permission Required"* while others say *"Upgrade to Access"*:

1. **Lock #1 — Company Subscription / Add-On Plan:** Controls what modules the *entire company* has paid for.
   - *Active on this company:* Multi-carrier booking & tracking, Shipping Rules, Upload Tracking, Branded Tracking Page, Tracking Widget, Webhooks, Postpaid Billing.
   - *Requires Plan Upgrade (`hello@eshipz.com`):* **POD & AI POD Verification**, **Freight Audit**, **Hawk Eye Analytics**, **Automated IVR Calling**, **WhatsApp/LimeChat NDR**, and **GoKwik**.
2. **Lock #2 — Individual User Role (RBAC):** Controls what *this specific staff login* is allowed to touch.
   - *Full operational control:* Creating/managing Orders, Forward & Reverse Shipments, Manifesting, NDR/NPR resolution, Carrier Configuration, Warehouses, Upload/Update Tracking.
   - *View-only:* Shipping Rules, SKU–HSN Mapping, Package Dimensions, Reports templates, Analytics.
   - *Admin-only (blocked with `Permission Required`):* **Company Settings** (billing, branding, team users & roles), **Sales Channels Integration**, **Webhooks / Branded Tracking setup**, and **COD Reconciliation / Finance**.

---

## Part 3: The Setup Foundation — Configure Once, Ship Fast Every Day

Before shipping a single box, an operations team configures 5 foundational pieces under **`Settings`**.

### 3.1 Carrier Integrations (`Settings > Integration > Carrier Configuration`)
- **How it works:** eShipz supports **"Bring Your Own Carrier" (BYOC)**. Your company negotiates rates and signs contracts directly with courier companies, gets API credentials from them, and plugs those credentials into eShipz.
- **Configured vs. Catalog:**
  - On this account, **5 carriers** are actively connected (`Blue Dart` with 34 service levels, `Ekart Logistics` with 4, `Delhivery` with 2, `CriticaLog` with 2, `Smartr Logistics` with 2).
  - Below them sits a searchable **Other Carriers catalog of 309 couriers** covering Indian express couriers, B2B heavy-freight/trucking (LTL like VRL, Gati KWE, V-Trans), hyperlocal, aggregators, and international couriers (UPS, USPS, Aramex, etc.).
- **4-Step Connection Wizard:** When connecting a new carrier, you enter:
  1. **Account Configuration:** Give it a nickname (`Alias name`) and choose **`Production`** (real live bookings) or **`Testing/Sandbox`** (safe test mode).
  2. **Credentials:** The carrier's API keys/account codes.
  3. **POC:** Point-of-contact details at the courier company.
  4. **Terms & Conditions.**
  - One courier account can expose multiple **Services** (e.g., *Ground/Surface* = slow & cheap by truck; *Air/Express/Apex/Domestic Priority* = fast & pricier by plane).

### 3.2 Warehouse Management (`Settings > Shipments Setup > Warehouse Management`)
In logistics, an address isn't just an address—it has a **role**. eShipz separates saved locations into **3 Warehouse Types**:
1. **Pickup Warehouse:** Where your stock sits and where courier drivers come to collect parcels.
2. **Receiver Warehouse:** Frequently shipped-to destinations (super useful in B2B when you ship every week to the same distributor branches or retail stores!).
3. **RTO Warehouse:** Where *undelivered/returned* parcels should be sent back to. *(Why separate? A company might ship from 5 small retail stores, but want all returned/damaged boxes sent back to 1 central inspection warehouse!)*

- **Primary Warehouses:** You can mark one warehouse as **Primary** for each type (`Pickup`, `Receiver`, `RTO`)—eShipz then auto-fills them on every new shipment so staff don't retype addresses.
- **Details stored per warehouse:** Auto-generated code (`WH-<CITY>-<PIN>-<CODE>`), `Alias Name`, `Tax ID / GSTIN`, `Company`, `Contact`, `Phone`, `Email`, `Address Lines 1–3`, `Country/State/City/Pincode`, `Business` vs `Residential` flag, `Fax`, and **`What3Words`** (a 3-word GPS grid location for tricky industrial estates with unclear street addresses). Supports `Bulk Upload` via spreadsheet too.

### 3.3 Package Dimension Settings (`Settings > Shipments Setup > Package Dimension Settings`)
- Lets you save your standard cardboard box sizes (e.g., *Small Mailer 20×15×5 cm*, *Medium Carton 40×30×20 cm*) with default empty/standard weights, and mark one as **Default**.
- **Why it matters:** Typing `L × W × H` on every single parcel slows down packing desks and causes typos that trigger surprise volumetric-weight surcharges from couriers. Presets let staff pick a box from a dropdown in 1 click.

### 3.4 Item SKU – HSN Mapping (`Settings > Shipments Setup > Item SKU - HSN Mapping`)
- A master product catalog linking every `SKU` to its `HSN` tax code, `GST (%)`, `Product Description`, standard `H × W × L (cm)`, and `Weight (kg)`.
- **Why it matters:** When orders arrive from a website or spreadsheet containing only a SKU and quantity, eShipz already knows the item's tax code, GST rate, and physical weight/size for invoices, E-Way bills, and automatic box selection.

### 3.5 Shipping Rule Allocation (`Settings > Shipments Setup > Shipping Rule Allocation`)
This is eShipz's **autopilot brain**. Instead of warehouse staff manually guessing which box, warehouse, or courier to use for each order, managers set up ordered priority rules split into **two stages**:

```mermaid
flowchart LR
  O["Incoming Order"] --> P1["Stage 1: Pre-Shipment Rules (Package & Warehouse Allocation)"]
  P1 --> P2["Stage 2: Carrier Allocation Rules (Visual v2 Nodes or Legacy v1 Presets)"]
  P2 --> R["Recommended Box + Pickup Warehouse + Best Carrier & Service"]
```

- **Stage 1 — Pre-Shipment Rules (runs *before* courier selection):**
  - **Package Rules:** Automatically assigns the right box/carton based on the items/SKUs in the order.
  - **Warehouse Rules:** Automatically picks *which* warehouse should fulfill the order (for example, routing North India pincodes to the Delhi warehouse and South India pincodes to Bengaluru to save shipping cost and delivery days).
- **Stage 2 — Carrier Allocation Rules (picks the courier & service):**
  - **`New Rules (v2)`:** A modern visual node-based rule builder matching custom conditions (`Criteria Match`) in priority order.
  - **`Legacy Rules (v1)` — 5 Drag-and-Drop Strategy Presets:**
    1. **Delivery Time & Freight Cost:** Automatically pick either the *cheapest* courier or the *fastest* courier for that lane.
    2. **S.O.B (Share of Business) by Shipment Weight:** Distribute total tonnage across carriers (e.g., *"Send 50% of total kg via Carrier A and 50% via Carrier B"*).
    3. **S.O.B (Share of Business) by Shipment Count:** Distribute number of parcels by percentage across carriers.
    4. **Payment & Weight with Ordered Priority:** Use specific rules like *"If COD and under 2 kg → try Blue Dart first, fallback to Delhivery."*
    5. **Payment Type & Weight Service Allocation:** Match payment mode + weight bracket to exact courier service tiers (e.g., *"Heavy boxes > 10 kg → Surface/Ground; light urgent boxes < 1 kg → Air Express"*).

---

## Part 4: Daily Operations Step 1 — Managing Orders (`Fulfillment > Order`)

An **Order** is the starting point before any courier is booked.

### 4.1 Navigating the Orders Worklist
- **6 Status Tabs:**
  - `New` — Freshly created/synced orders ready to review and ship.
  - `Unprocessed` — Orders waiting on missing info, hold, or failed auto-processing.
  - `Shipped` — Orders that already have a courier shipment booked.
  - `Cancelled` — Cancelled orders kept for audit history.
  - `All Orders` — Everything combined.
  - `COD Orders` — A bookmarked custom filter view (orange bookmark icon) showing Cash-on-Delivery orders specifically, because COD carries higher refusal/RTO risk and often needs phone confirmation before shipping!
- **Power Toolbar Tools:**
  - **`Sync Sales Orders`:** Pulls fresh orders from connected online stores/marketplaces (Shopify, Amazon, WooCommerce, ERP).
  - **`Auto Merge and Ship`:** If the same customer placed 2 separate orders to the same address on the same day, merging them into one box saves paying double courier charges, then ships them automatically via rules.
  - **`Bulk Search`:** Paste dozens or hundreds of **Order IDs** or **Trip IDs** (a Trip ID groups a batch/dispatch run) at once to find them instantly across up to the last 90 days.
  - **`Order Source` & `More Filter` (9 filters):** Filter by `Country`, `Destination`, `Payment Mode`, `Receiver Id`, `Sender Id`, `SKU`, `State`, `Store Id`, and `Tags` (like `Error` or `success`).
  - **`Columns` Configurator:** Drag-and-drop to show/hide and reorder table columns (**minimum 5, maximum 9 visible**).
- **Row Actions (`...` menu on each order):**
  1. `Create Shipment` — Sends this order straight into courier booking.
  2. `Pick List` — Prints the warehouse picking sheet so staff can pull items off shelves.
  3. `Clone` — Copies an existing order (great for repeat B2B orders!).
  4. `Edit` — Fix an address, quantity, or box detail before shipping.
  5. `Cancel` — Cancel the order.

### 4.2 Creating Orders (`+ Create Order`)
Two ways to enter orders manually:

1. **Single Order Form (6 clear blocks):**
   - *Order Details:* Reference ID, Parcel vs Document, Status, Prepaid vs COD, Total Value & Currency (`INR`, etc.).
   - *Seller Details:* Who is selling/dispatching.
   - *Customer Details:* Who is receiving (Name, Address, Country, Pincode, City, State, Phone, Email).
   - *Item Details:* Repeatable product lines (`Item Name`, `SKU`, `HS Code`, `Value`, `Quantity`, `Weight`, `L/W/H`) with automatic live rollups (`TOTAL QTY`, `TOTAL WT`, `TOTAL VALUE`).
   - *Invoice Details:* Repeatable invoice rows (`Invoice Number`, `Value`, `Date`, `eWayBill Number`)—supports B2B orders that ship multiple invoices in one consignment!
   - *Box Dimensions:* Repeatable cartons (`Package Type` preset or Custom, `Quantity`, `Weight`, `H × W × L`, `Case No`).
2. **Bulk Order Upload (`Bulk` toggle):**
   - Upload a `.csv` or `.xls` file with up to **5,000 orders at once**.
   - **What `Manage Mapper` does:** Real businesses export spreadsheets from Tally, SAP, or Shopify with their own column headings (like `Buyer_Mobile` instead of `Receiver Phone`). Instead of forcing you to manually rename columns in Excel every day, the **Mapper** lets you save a reusable translation template once (*"My Shopify Export → eShipz Fields"*) and select it on every future upload.

---

## Part 5: Daily Operations Step 2 — Booking & Tracking Shipments (`Fulfillment > Shipment`)

Once orders are ready, they turn into **Shipments**—actual courier bookings with AWBs and labels.

### 5.1 Creating Shipments (`Create` → `/v2/fulfillment/create-shipment`)

> [!IMPORTANT]
> **Critical eShipz workflow rule:** The old "Bulk Shipment Upload" button has been **discontinued**. If you have 500 shipments to create in bulk, the required flow is always: **Step 1 → Bulk Upload them under `Orders`**, then **Step 2 → Select them and ship in batch** (or use `Auto Merge and Ship`).

Inside **Create Shipment**, you can pull in existing unshipped orders (`Search Unshipped and Unprocessed Orders`) or build ad-hoc shipments (`Add Another Shipment`) in one multi-card queue:
- **Address Block:** Pre-fills your Primary Pickup Warehouse (`Shipper Details`) and Primary Receiver (`Receiver Details`). Checking **`Use a Different Return Address`** lets you pick an `RTO Warehouse` if undelivered boxes should return elsewhere.
- **Shipment Details:** Customer Reference, Parcel/Document, Purpose (`Commercial`, etc.), optional pre-assigned `AWB` (some couriers give pre-printed AWB number ranges), Parcel Description, Prepaid/COD, optional `Misc Details`, and **`Appointment Based Delivery`** (used when delivering to Amazon FBA, big-box retail malls, or hospital warehouses that only accept trucks during a booked time slot!).
- **Invoice Details, Box Dimensions, & International Line Items:** Same structure as Orders, plus a checkbox to include detailed **`Line Items Details (Recommended for International shipments)`** for customs paperwork.
- **How You Pick the Courier (3 Modes):**
  1. **`Ship with Rules`:** Select queued shipments and let your **Shipping Rules** automatically assign the winning courier & service.
  2. **`Fetch Now` (Rate Shopping):** Queries your connected couriers live and displays available services, rates, and estimated delivery dates so you can compare and pick manually.
  3. **`Custom Ship`:** Manually assign a specific courier/service across selected shipments (with `Bulk Updates` available to batch-edit shared fields on multiple queued cards at once).

### 5.2 Managing Shipments & Printing Warehouse Paperwork
The Shipments list is organized by lifecycle tabs: **`All`**, **`In-Process`**, **`Delivered`**, **`RTO`**, and **`Cancelled`**, with deep filters (`Payment Mode`, `Slug` [carrier], `Tracking Status`, `Order Source`, plus 9 `More Filter` options like `Appointment Delivery`, `Manifestation`, `Label Processed`, `Etd`, `Tracking Sub Status`, and `Delivery Attempts`).

Look at the **8 Row Overflow Actions (`...`)** — these map directly to physical warehouse steps:
1. **`Label Download`:** Generates the barcode sticker to paste on the box. (Once downloaded, eShipz tags the row `L. Download` so packers don't accidentally print/pack it twice!)
2. **`Invoice Download`:** Generates the commercial/order invoice to put inside the pouch on the box.
3. **`Declaration`:** Generates supporting transit/customs declaration paperwork when required.
4. **`Manifest`:** Bundles ready shipments into the courier handover sheet for the driver to sign at pickup.
5. **`Schedule Pickup`:** Sends a digital request to the courier telling them boxes are packed and ready for collection.
6. **`Update eWaybill`:** Lets you add or update a GST E-Way bill number *after* booking (vital if an E-Way bill expires during a transit delay or if a shipment value changes).
7. **`Clone Shipment`:** Duplicates a shipment for a quick re-dispatch.
8. **`Cancel`:** Cancels the booking with the courier before pickup.

### 5.3 The Shipment Detail Slide-Over Drawer (Click Any AWB)
Clicking any AWB opens a 3-tab side drawer (with `Previous` / `Next` arrows to step through shipments like an inbox):
- **Tab 1 — `Details`:** Complete summary — AWB, Carrier/Service, **Declared Weight vs. Scanned Weight** (so you immediately spot if the courier claims your box was heavier than you measured!), Shipping Cost, Invoice & E-Way Bill (with inline `Update E-waybill`), `Download Label`, `M` (Manifest), all 3 Address Cards (`Sender`, `Receiver`, `RTO`), plus Item, Invoice, and Box tables.
- **Tab 2 — `Tracking`:** A 5-step visual progress bar (`Info Received` → `Picked-Up` → `In-Transit` → `Out for Delivery` → `Delivered`) above a chronological scan-by-scan history table (`Date & Time`, `Location`, `Status`).
- **Tab 3 — `Notes`:** Internal notes left by staff for teammates.

### 5.4 Tracking External / Offline Couriers (`Upload Tracking` & `Update Tracking`)
What if your company booked 50 shipments directly on a local regional transport truck or India Post *outside* eShipz, but you still want them tracked in your dashboard and customer notifications?
- **`Upload Tracking` (`Fulfillment > Shipment > Upload Tracking`):** Upload AWBs (Single or Bulk Excel with Mapper) and pick the courier from eShipz's catalog:
  - **~290+ Auto-Tracked Carriers:** eShipz automatically fetches live tracking scans from those couriers!
  - **~17 Non-Auto-Tracked / Offline Carriers:** eShipz registers the shipment so you can update its status manually.
- **`Update Tracking` (`Settings > Shipments Setup > Update Tracking`):** Bulk-upload Excel sheets to push manual status updates for offline couriers. This screen also reveals **eShipz's exact universal tracking status model** (how messy, inconsistent text from 300 couriers gets standardized into 7 clean primary statuses):

| Primary Status | Standardized Sub-Statuses | What It Means in Plain English |
|---|---|---|
| **InfoReceived** | `InfoReceived`, `PickupRegistered`, `OutForPickup` | Label created; courier knows about it or driver is on the way to your warehouse. |
| **PickedUp** | `PickedUp` | Driver has physically collected the box from your warehouse. |
| **InTransit** | `InTransit` | Moving between cities/sorting hubs by truck or plane. |
| **OutForDelivery** | `OutForDelivery` | At the local destination hub and out with the delivery rider today. |
| **Delivered** | `Delivered` | Successfully handed over to the customer! |
| **Exception** | `Undelivered`, `PickupException`, `InTransitException`, `LostOrDamageOrShortage`, `PickupCancelled` | Something went wrong — pickup failed (NPR), delivery failed (NDR), stuck at hub, or lost/damaged. |
| **Return** | `RTOInitiated`, `RTOInTransit`, `RTOOutForDelivery`, `RTOUndelivered`, `RTODelivered`, `RTOPickedUp`, `RTOLostOrDamageOrShortage`, `RTOInTransitException` | Undelivered parcel is traveling all the way back to your RTO warehouse. |

---

## Part 6: When Things Go Wrong — Exceptions (`NPR` & `NDR`) & Returns

In Indian logistics (especially Cash-on-Delivery e-commerce), **recovering failed deliveries is where companies make or lose their entire profit margin**. Every avoided RTO saves two-way shipping charges plus lost sales.

```mermaid
flowchart LR
  P["Pickup Scheduled"] -->|"Driver fails to collect"| NPR["Exceptions > NPR"]
  NPR --> N1["Re-Schedule Pickup"]
  NPR --> N2["Edit & Re-Schedule"]
  NPR --> N3["Cancel Pickup"]

  D["Out For Delivery"] -->|"Delivery Attempt Fails"| NDR["Exceptions > NDR (Give Instruction Before 11 AM!)"]
  NDR --> A1["Re-Attempt (Pick New Date/Time)"]
  NDR --> A2["Change Details (Updated Address or Alt Phone)"]
  NDR --> A3["RTO (Stop Trying, Return to Origin)"]

  DEL["Delivered"] -->|"Customer Wants to Send Back"| RET["Return (Reverse Shipment) -> Warehouse QA"]
```

### 6.1 NPR — Non-Pickup Report (`Exceptions > NPR`)
When a courier fails to pick up a packed parcel from your warehouse (`PickupException`), it lands here.
- **Tabs & Counters:** `All`, `Action Required` (waiting on *you*), `Action Requested` (instructions sent to courier), `Picked Up` (recovered!).
- **How you resolve it (`NPR Action` button or `Bulk upload`):**
  1. **`Re-Schedule`:** Pick a new date/time and add comments for the courier.
  2. **`Edit & Re-Schedule`:** Correct pickup details (e.g., gate/contact info) and reschedule.
  3. **`Cancel`:** Abort the pickup altogether.

### 6.2 NDR — Non-Delivery Report (`Exceptions > NDR`)
When a delivery rider fails to hand over a parcel (customer didn't pick up phone, wrong flat number, shop closed), the courier holds the box at the local hub for a short window (usually 24–72 hours) waiting for instructions before triggering an expensive **RTO**.
- **Tabs & Counters:** `All`, `Action Required`, `Action Requested`, `Delivered` (successfully rescued!), `RTO` (could not be saved).
- **The Golden 11 AM Rule:** Inside the `NDR Action Request` modal, eShipz explicitly warns: *"Please give ALT Instruction Before 11 AM to maximize your delivery rate"* — because local riders load their delivery vans in the morning!
- **3 Resolution Actions (`NDR Action` button or `Bulk upload`):**
  1. **`Re-Attempt`:** Ask the courier to try delivering again on a chosen date/time + note (*"Customer available after 4 PM"*).
  2. **`Change Details`:** Supply a corrected **`Customer Address`** or an **`Alternative Phone Number`** (after your support team calls the buyer to confirm).
  3. **`RTO`:** Confirm the customer genuinely cancelled/refused, so return the parcel back to your RTO warehouse right away.
- **Automated Recovery (Higher-Tier Add-On):** Instead of staff calling every failed buyer by hand, eShipz supports **WhatsApp (LimeChat)** and **automated IVR voice calls** that instantly message the buyer (*"Your delivery failed — press 1 to re-attempt tomorrow, 2 to update address, 3 to cancel"*) and feed the answer straight back to the courier.

### 6.3 Returns — Reverse Shipments (`Return`)
Unlike an **RTO** (which happens *before* delivery), a **Return** happens *after* a customer receives the item and asks to send it back.
- **Tabs:** `All`, `In-Process`, `Delivered` (arrived back at your warehouse), `RTO`, `Cancelled`, and **`QA`** (tracks returned items undergoing Quality Assurance inspection before approving a customer refund!).
- **Booking a Return (`Create` → `/v2/return/create-shipment/reverse`):** Uses the same screen as Forward Shipments (with `Ship with Rules`, `Custom Ship`, `Fetch Now`), marked **`Reverse`**, plus a special **`To - Pay Shipment`** toggle for collect/receiver-paid reverse freight.

---

## Part 7: Proof, Visibility & Measuring Performance (`POD`, `Analytics`, & `Reports`)

### 7.1 POD — Proof of Delivery (`/v2/fulfillment/pod`)
- **What it solves:** In B2B deliveries (shipping ₹2 lakh of electronics to a distributor) or high-value D2C, buyers sometimes claim *"I never received it!"* even when tracking says `Delivered`. A **POD** is the signed delivery receipt or doorstep photo uploaded by the courier.
- **Status on this account:** **Upgrade-gated** (hidden from sidebar; requires `pod_view` add-on).
- **How it works when enabled:** Tracks 6 statuses (`Delivered`, `Total Available PODs`, `POD Unavailable`, `Manually Verified`, `Verification Pending`, `Rejected`). Its premium **AI POD Verification** scans incoming POD images automatically every 12 hours to check for a valid stamp/signature and assigns an **AI Confidence Score**, saving operations teams hours of manual inspection.

### 7.2 Analytics — All 8 Dashboards Explained (`Analytics`)
eShipz embeds an interactive BI suite (`dashboard.eshipz.com`). Two superpower features appear almost everywhere:
- **Clickable Drill-Downs:** Clicking almost any number (e.g., *"14 NDR Action Required"* or *"Blue Dart — In Transit: 42"*) opens the exact filtered list of those shipments!
- **One-Click Excel Export:** Almost every chart and table has **`Export as Excel`** for sharing in management decks.

| Dashboard Tab | What Questions It Answers for Management | Current Status |
|---|---|---|
| **1. Overview** | *"How are we doing overall?"* — Total Shipments/Orders/Delivered/Exceptions, mini-cards for NDR/NPR/POD/Freight, interactive **India State-wise Map**, **Carrier × Status matrix**, **Prepaid vs COD split**, and **Weight Slabs** (`0.2–2 kg`, `2–10 kg`, `10–500 kg`). | Active |
| **2. Shipment** | *"Which courier is slow or causing RTOs?"* — Forward vs Reverse breakdown, **Invoice Value** shipped vs returned, **RTO % by Carrier**, **Total Weight (kg)**, **Expected vs Actual Delivery (SLA adherence)**, and **Delivery Attempts** distribution. | Active |
| **3. Order** | *"How is sales demand trending?"* — Total Orders, Total Revenue (₹), Average Order Value (AOV), Prepaid vs COD revenue split, plus drag-and-drop reorderable charts for **Daily Revenue Trend**, **Order Source**, **Top Selling Products**, **Top Customers**, and **Channel Performance**. | Active |
| **4. NDR** | *"Why are our deliveries failing?"* — Total NDR vs Rescued (`Delivered`) vs `RTO`, actions taken, **Top 10 Non-Delivery Sub-Reasons**, and delivery attempts per courier. | Active |
| **5. NPR** | *"Which courier keeps missing our warehouse pickups?"* — Pickup failure totals, **Top 10 Pickup Exceptions**, carrier-wise pickup failures, and pickup attempts. | Active |
| **6. NPS** | *"Are end customers happy with our delivery experience?"* — Net Promoter Score, rating trends over time, product/custom ratings, textual customer comments, and page clicks/views captured from the Branded Tracking Page. | Active |
| **7. Freight Audit** | *"Are couriers overcharging us on weight or zone rates?"* — Compares contracted rate cards against actual courier bills to flag overcharges & raise disputes. | **Disabled on org** (add-on) |
| **8. Hawk Eye** | *"Executive performance scorecard"* — Deep embedded BI showing On-Time %, Zone A–D breakdowns, Average Delivery Days, and Lost/Damaged/Fake-Delivery summaries. | **Upgrade-gated** (add-on) |

### 7.3 Reports & Finance (`Settings > Reports and Finance`)
When teams need raw spreadsheet data (for Excel pivoting, accounting, or sharing with clients):
- **`Reports` (Standard On-Demand):** Click **`Generate Report`** to filter by `Date & Time`, `Shipment Mode`, **`Shipment Date Type`** (*by Creation date vs. by Delivery date* — huge difference for finance vs ops!), `Carrier`, `Tracking Status`, `Order Source`, `Report Type` (`General report` or custom templates), or specific AWBs.
  - **Delivery & Limits:** Either **`Download Report`** (CSV, link stays valid for **7 days**) or **`Send Report via Email`** (to yourself + up to **5 additional emails**). Capped at **5 downloads/day** on standard settings.
- **`Advanced Reports`:** Build custom-column templates (pick only the columns your finance or client team wants). *(View-only on this login.)*
- **`Scheduled Reports`:** Auto-email reports daily/weekly at a fixed time (e.g., *"Email yesterday's NDR list to operations every morning at 8 AM"*). *(View-only on this login.)*
- **Finance / COD Reconciliation *(Admin-only)*:** Tracks cash collected by couriers on COD orders vs. money actually deposited into the company's bank account (so missing COD remittances don't slip through the cracks).

---

## Part 8: Behind-the-Scenes Integrations & Company Controls

Some enterprise capabilities exist at the organization level (`enabled` on the company plan) even though they are locked to **Admin users** (not visible to this non-admin operational login):

1. **Sales Channels Integration (Storefronts / Marketplaces / ERP):** Connects Shopify, WooCommerce, Amazon, Magento, SAP, or custom ERPs so orders flow automatically into `Fulfillment > Order` (and trigger `Sync Sales Orders`), and AWB tracking numbers push back automatically to mark orders fulfilled in the store.
2. **Webhooks:** Real-time automated digital "pings" — every time a parcel changes status (`PickedUp`, `OutForDelivery`, `Delivered`, `Exception`), eShipz immediately pushes a JSON update to the company's own backend software.
3. **Branded Tracking Page & Tracking Widget:** Instead of sending customers to an ugly third-party courier website, eShipz hosts a tracking page with *your company's logo, colors, marketing banners*, and an embedded **NPS feedback survey** (which feeds directly into `Analytics > NPS`!).
4. **Company Settings *(Admin-only)*:** Company profile, GST/billing invoices, white-label branding, default label/manifest templates, and **Users & Roles** (controlling which staff members can only view vs. book vs. edit rules vs. access finance).

---

## Part 9: Putting It All Together — A Real-World Story of One Parcel

To see how every screen connects in real life, follow **one order** from start to finish:

> **The Scenario:** *Priya in Mumbai orders a ₹1,999 pair of running shoes from your online store, choosing **Cash on Delivery (COD)**.*

1. **Setup already in place (`Settings`):** You connected **Blue Dart** and **Delhivery**, set your **Bengaluru Warehouse** as Primary Pickup & RTO, saved your *Shoe Box (32×22×12 cm, 0.8 kg)* under **Package Dimensions**, mapped `SHOE-RUN-9` to its HSN/GST under **SKU-HSN Mapping**, and created a **Shipping Rule**: *"For COD orders under 2 kg to Mumbai → pick the fastest courier with lowest RTO."*
2. **Order arrives (`Fulfillment > Order`):** Your store syncs Priya's order via **`Sync Sales Orders`**. It appears under the **`New`** tab (and **`COD Orders`**).
3. **Warehouse picks & packs:** Your warehouse staff prints the **`Pick List`** from the order row, grabs `SHOE-RUN-9` off the shelf, and puts it in the shoe box.
4. **Shipment booked (`Create Shipment`):** Your operator selects Priya's order and clicks **`Ship with Rules`**. The rule engine chooses **Blue Dart — Express**, books it via API, and receives an **AWB** barcode.
5. **Handover to driver (`Fulfillment > Shipment`):** Staff clicks **`Label Download`** (tapes barcode sticker on box), **`Invoice Download`**, **`Schedule Pickup`**, and prints the **`Manifest`**. At 5 PM, the Blue Dart driver scans the box, signs the manifest, and status moves `InfoReceived` → **`PickedUp`** → **`InTransit`**. *(If the driver hadn't shown up, it would hit **`Exceptions > NPR`** for rescheduling.)*
6. **Delivery hiccup (`Exceptions > NDR`):** Two days later, the Mumbai rider calls Priya, her phone is switched off, and status turns **`Exception / Undelivered`**. It immediately pops into **`Exceptions > NDR > Action Required`**.
7. **Rescuing the sale:** Before the **11 AM cutoff**, your support agent calls Priya—she gives her office security desk's phone number. Your operator clicks **`NDR Action` → `Change Details` → `Alternative Phone Number`** and clicks `Confirm`.
8. **Delivered! (`Shipments`, `POD`, `Analytics`):** Next day, Blue Dart delivers the shoes and collects ₹1,999 COD. Status turns **`Delivered`**. Priya checks her branded tracking link and rates delivery **10/10** (feeding **`Analytics > NPS`**). Finance later checks COD remittance, operations monitors Blue Dart's SLA on **`Analytics > Shipment`**, and management receives the weekly CSV via **`Scheduled Reports`**.

---

## Quick Reference: Complete Menu Map of `app.eshipz.com`

| Top Menu | Sub-Menu / Tab | Primary Purpose | Access on Inspected Account |
|---|---|---|---|
| **Home** | Overview | 7–90d KPIs, Postpaid/Prepaid billing card, setup shortcuts | Active |
| **Fulfillment** | **Order** | Intake, sync, bulk upload (≤5,000 rows), merge, pick lists, filters | Active |
| **Fulfillment** | **Shipment** | Single/queue booking, rate fetch, rules, labels, manifests, tracking drawer, Upload Tracking | Active |
| **Fulfillment** | **POD** | Signed delivery proofs + 12-hr AI POD verification | Plan upgrade required |
| **Return** | All / QA / Create | Reverse pickups, To-Pay returns, return QA queue | Active |
| **Exceptions** | **NDR** | Fix failed deliveries before 11 AM (Re-Attempt / Change Details / RTO) | Active |
| **Exceptions** | **NPR** | Fix failed warehouse pickups (Re-Schedule / Edit / Cancel) | Active |
| **Analytics** | Overview, Shipment, Order, NDR, NPR, NPS | Interactive drill-down KPIs, India map, Excel exports | Active |
| **Analytics** | Freight Audit, Hawk Eye | Courier invoice dispute audit & executive BI | Plan add-on / upgrade required |
| **Settings** | **Integration** | Carrier Config (5 active + 309 catalog); Sales Channels & Webhooks | Carriers Active; Channels/Webhooks Admin-only |
| **Settings** | **Shipments Setup** | Shipping Rules (v2/v1), Update Tracking, Warehouses (Pickup/Receiver/RTO), Boxes, SKU–HSN | Warehouses/Tracking Active; Rules/SKU/Boxes View-only |
| **Settings** | **Reports and Finance** | Standard/Advanced/Scheduled CSV Reports (5/day, 7d expiry) & COD Finance | Standard Reports Active; Templates/Finance Restricted |
| **Settings** | **Company Settings** | Profile, Billing, Branding, Team Users & Roles | Admin-only (`Permission Required`) |
