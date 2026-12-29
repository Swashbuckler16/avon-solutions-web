export const shipmentModes = ["DP", "Train", "Surface", "Cargo"] as const;
export const carriers = [
  "No preference",
  "Blue Dart",
  "DTDC",
  "Delhivery",
] as const;
export function customerLabel(customer: { id: string; name: string; email: string }) {
  return `${customer.name} — ${customer.email} · ID: ${customer.id}`;
}
// Keep full identifiers available when names and business emails coincide.
export function customerOptions(customers: { id: string; name: string; email: string; active: number }[]) {
  const active = customers.filter((c) => c.active);
  const label = (c: (typeof active)[number]) => `${c.name.trim()} — ${c.email.trim()}`;
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const c of active) {
    const key = label(c).toLowerCase();
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  return active.map((c) => ({
    id: c.id,
    label: duplicates.has(label(c).toLowerCase()) ? customerLabel(c) : label(c),
  }));
}

export const importFields = [
  "reference",
  "recipient_name",
  "phone",
  "address",
  "city",
  "state",
  "pincode",
  "product",
  "sku",
  "hsn",
  "quantity",
  "price",
  "weight",
  "length",
  "width",
  "height",
  "invoice_number",
  "invoice_date",
  "payment_mode",
  "carrier",
] as const;

export const extendedImportFields = [
  ...importFields,
  "parcel_reference",
  "store_name",
  "recipient_last_name",
  "recipient_company",
  "recipient_email",
  "address2",
  "address3",
  "country",
  "product_id",
  "tax",
  "discount",
  "product_currency",
  "weight_uom",
  "dimensions_uom",
  "parcel_weight",
  "parcel_length",
  "parcel_width",
  "parcel_height",
  "box_no",
  "box_type",
  "ewaybill_no",
  "ewaybill_date",
  "shipment_type",
  "shipment_mode",
  "volumetric_kg",
  "courier_purpose",
  "parcel_contents",
  "currency",
  "declared_value",
  "awb",
  "cod_amount",
  "item_weight",
  "item_length",
  "item_width",
  "item_height",
  "item_description",
  "invoice_value",
  "invoice_currency",
  "package_code",
  "rto_address_label",
  "tags",
] as const;

export const bulkExcelHeaders = [
  "Store Name",
  "Order ID",
  "Product ID",
  "SKU",
  "Product Name",
  "Purchase Date",
  "Product Weight",
  "Weight UOM",
  "Product Price",
  "Product Tax",
  "Quantity",
  "Product Discount",
  "Product Length",
  "Product Width",
  "Product Height",
  "Dimensions UOM",
  "Product Currency",
  "Parcel Reference No",
  "Box No",
  "AWB",
  "Is COD Order",
  "Is Shipped",
  "COD Amount",
  "Order Total Amount",
  "Order Currency",
  "Order Tax",
  "Order Discount",
  "Invoice No",
  "Invoice Date",
  "eWaybill No",
  "eWaybill Date",
  "Status",
  "Shipper Last Name",
  "Shipper First Name",
  "Shipper Company",
  "Shipper Street1",
  "Shipper Street2",
  "Shipper Street3",
  "Shipper City",
  "Shipper State",
  "Shipper State Code",
  "Shipper Country",
  "Shipper Country Code",
  "Shipper Postal Code",
  "Shipper Contact No",
  "Shipper Email ID",
  "Shipper Warehouse ID",
  "Receiver Last Name",
  "Receiver First Name",
  "Receiver Company",
  "Receiver Street1",
  "Receiver Street2",
  "Receiver Street3",
  "Receiver City",
  "Receiver State",
  "Receiver State Code",
  "Receiver Country",
  "Receiver Country Code",
  "Receiver Postal Code",
  "Receiver Contact No",
  "Receiver Email ID",
  "Receiver Warehouse ID",
  "Shipment Type",
  "Courier Purpose",
  "Parcel Contents",
  "Is Appointment Based Delivery",
  "Parcel Weight",
  "Parcel Length",
  "Parcel Width",
  "Parcel Height",
  "Box Type",
  "Shipment Mode",
  "Volumetric Weight (kg)",
] as const;

export const bulkExcelPresetMapping: Record<string, string> = {
  reference: "Order ID",
  parcel_reference: "Parcel Reference No",
  store_name: "Store Name",
  recipient_name: "Receiver First Name",
  recipient_last_name: "Receiver Last Name",
  recipient_company: "Receiver Company",
  recipient_email: "Receiver Email ID",
  phone: "Receiver Contact No",
  address: "Receiver Street1",
  address2: "Receiver Street2",
  address3: "Receiver Street3",
  city: "Receiver City",
  state: "Receiver State",
  pincode: "Receiver Postal Code",
  country: "Receiver Country Code",
  product: "Product Name",
  product_id: "Product ID",
  sku: "SKU",
  hsn: "HSN",
  quantity: "Quantity",
  price: "Product Price",
  tax: "Product Tax",
  discount: "Product Discount",
  weight: "Product Weight",
  product_currency: "Product Currency",
  weight_uom: "Weight UOM",
  length: "Product Length",
  width: "Product Width",
  height: "Product Height",
  dimensions_uom: "Dimensions UOM",
  parcel_weight: "Parcel Weight",
  parcel_length: "Parcel Length",
  parcel_width: "Parcel Width",
  parcel_height: "Parcel Height",
  box_no: "Box No",
  box_type: "Box Type",
  invoice_number: "Invoice No",
  invoice_date: "Invoice Date",
  ewaybill_no: "eWaybill No",
  ewaybill_date: "eWaybill Date",
  payment_mode: "Is COD Order",
  shipment_type: "Shipment Type",
  shipment_mode: "Shipment Mode",
  volumetric_kg: "Volumetric Weight (kg)",
  courier_purpose: "Courier Purpose",
  parcel_contents: "Parcel Contents",
  currency: "Order Currency",
  declared_value: "Order Total Amount",
  awb: "AWB",
  cod_amount: "COD Amount",
  carrier: "",
};

export const compactCsvPresetMapping: Record<string, string> = Object.fromEntries(
  importFields.map((field) => [field, field]),
);

export const declaredCurrencies = ["INR", "USD", "EUR", "GBP", "AED", "SGD"];
export const templateReferenceCurrencies = [...declaredCurrencies, "TRUE", "FALSE"];

export function bulkTemplateSampleRow(today = businessDate()): (string | number)[] {
  return [
    "Cloudhandz Store",
    "AVN-1001",
    "PROD-01",
    "SHIRT-01",
    "Cotton Shirt",
    today,
    0.5,
    "kg",
    499.5,
    0,
    2,
    0,
    20,
    15,
    10,
    "cm",
    "INR",
    "PRC-1001",
    "1",
    "",
    "FALSE",
    "FALSE",
    "",
    999,
    "INR",
    0,
    0,
    "INV-1001",
    today,
    "",
    "",
    "new",
    "Operations",
    "Cloudhandz",
    "Cloudhandz Logistics Solutions",
    "12 Warehouse Road",
    "",
    "",
    "Chennai",
    "Tamil Nadu",
    "TN",
    "India",
    "IN",
    "600001",
    "9999999999",
    "dispatch@example.test",
    "",
    "Sharma",
    "Asha",
    "Sample Retail",
    "45 MG Road",
    "Indiranagar",
    "",
    "Bengaluru",
    "Karnataka",
    "KA",
    "India",
    "IN",
    "560001",
    "9888888888",
    "buyer@example.test",
    "",
    "Parcel",
    "sale",
    "Cotton apparel",
    "FALSE",
    0.5,
    20,
    15,
    10,
    "Custom",
    "Surface",
    0.6,
  ];
}

export function csv(rows: unknown[][]) {
  return (
    "\uFEFF" +
    rows
      .map((row) =>
        row
          .map((value) => {
            if (typeof value === "number" && Number.isFinite(value))
              return `"${String(value)}"`;
            let s = String(value ?? "");
            if (/^[\s]*[=+@-]/.test(s)) s = "'" + s;
            return '"' + s.replaceAll('"', '""') + '"';
          })
          .join(","),
      )
      .join("\r\n")
  );
}
export const IST_OFFSET_MS = 330 * 60_000;

export function isoWithZone(ms: number, zone = "IST") {
  if (zone === "UTC") return new Date(ms).toISOString();
  return new Date(ms + IST_OFFSET_MS).toISOString().replace("Z", "+05:30");
}

export function businessDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function packageWeights(
  packages: { weight: string; length: string; width: string; height: string; volumetric_kg?: string }[],
) {
  const toMilli = (raw: string) => {
    const n = Number(raw);
    if (!Number.isFinite(n * 1000) || n <= 0) return 0n;
    return BigInt(Math.round(n * 1000));
  };
  let actualMilli = 0n;
  let volUnits = 0n;
  let chargeableUnits = 0n;
  for (const p of packages) {
    const w = toMilli(p.weight);
    const l = toMilli(p.length);
    const wd = toMilli(p.width);
    const h = toMilli(p.height);
    actualMilli += w;
    const actualUnit = w * 5_000_000_000n;
    const dimensionUnit = l * wd * h;
    const volumeUnit = p.volumetric_kg
      ? toMilli(p.volumetric_kg) * 5_000_000_000n
      : dimensionUnit;
    volUnits += volumeUnit;
    // A declared weight must never lower the measured shipping charge.
    const measured = actualUnit > dimensionUnit ? actualUnit : dimensionUnit;
    chargeableUnits += measured > volumeUnit ? measured : volumeUnit;
  }
  const halfKilo = 2_500_000_000_000n;
  const actualKg = Number(actualMilli) / 1000;
  const volumetricKg =
    volUnits > 0n
      ? Number((volUnits + 4_999_999_999n) / 5_000_000_000n) / 1000
      : 0;
  const chargeableKg =
    chargeableUnits > 0n
      ? Number((chargeableUnits + halfKilo - 1n) / halfKilo) / 2
      : 0;
  return { actualKg, volumetricKg, chargeableKg };
}

export const ADDRESS_ROLES = [
  "pickup",
  "seller",
  "delivery",
  "return",
  "rto",
] as const;
export type AddressRole = (typeof ADDRESS_ROLES)[number];

export const PACKAGE_TYPES = [
  "box",
  "mailer",
  "pallet",
  "tube",
  "crate",
  "custom",
] as const;
export type PackageType = (typeof PACKAGE_TYPES)[number];

// One current-page snapshot drives bulk counts, confirmation and submitted revisions.
export function visibleOrderSelection<T extends { id: string; revision: number }>(
  rows: T[], selected: string[],
) {
  const ids = new Set(selected);
  return rows.filter(row => ids.has(row.id)).map(({ id, revision }) => ({ id, revision }));
}
