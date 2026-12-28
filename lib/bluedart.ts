import { createHash } from "node:crypto";
import type { Dispatch } from "./carrier-provider.ts";
import {
  InputError,
  date,
  money,
  moneyTotal,
  text,
  type Address,
} from "./orders.ts";
import { packageWeights } from "./order-format.ts";

// Credential-free operation drafts. Wire envelopes and account entitlements
// are deliberately deferred until the subscribed API specs can be checked.
export type Product = "DomesticPriority" | "Apex" | "Ground";
const codes = { DomesticPriority: "D", Apex: "A", Ground: "E" } as const;
export type Options = {
  product: Product;
  day: string;
  time: string;
  registerPickup: boolean;
  originArea: string;
  customerCode: string;
};
export function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new InputError(message);
}
export function awb(value: string) {
  check(
    typeof value === "string" && /^\d{1,12}$/.test(value),
    "Expected a numeric Blue Dart waybill.",
  );
  return value;
}
function midnight(day: string) {
  return Date.parse(date(day, "Date") + "T00:00:00+05:30");
}
function lines(a: Address, role: string) {
  check(/^[1-9]\d{5}$/.test(a.pincode), role + " requires an Indian PIN.");
  check(/^\d{10}$/.test(a.phone), role + " requires a 10-digit phone.");
  text(a.name, role + " contact", 30);
  const street = text(a.address.replace(/\s+/g, " "), role + " street", 90);
  const parts = Array.from(street);
  return [0, 30, 60].map((i) => parts.slice(i, i + 30).join(""));
}

export function bookingReference(key: string) {
  text(key, "Booking reference", 200);
  return createHash("sha256")
    .update("bluedart:" + key)
    .digest("hex")
    .slice(0, 20)
    .toUpperCase();
}

export function prepareBlueDart(
  input: Pick<Dispatch, "carrier" | "booking_ref" | "parent_awb" | "snapshot">,
  options: Options,
) {
  const { snapshot: s } = input;
  const o = s.order,
    from = s.pickup,
    to = s.recipient,
    back = s.rto ?? from;
  const reverse = s.direction === "reverse";
  check(input.carrier === "Blue Dart", "Select Blue Dart.");
  check(
    (s.pickup_country ?? "IN") === "IN" &&
      (s.recipient_country ?? "IN") === "IN" &&
      (o.shipping?.country ?? "IN") === "IN" &&
      (o.shipping?.currency ?? "INR") === "INR",
    "International orders require a verified export product and customs configuration.",
  );
  check(Object.hasOwn(codes, options.product), "Choose a domestic product.");
  check(
    /^[A-Z]{3}$/.test(options.originArea) &&
      /^[A-Z0-9]{6}$/.test(options.customerCode),
    "Check the origin area and customer code.",
  );
  check(
    /^([01]\d|2[0-3]):[0-5]\d$/.test(options.time),
    "Use a 24-hour pickup time.",
  );
  check(
    typeof options.registerPickup === "boolean",
    "Choose whether to request pickup.",
  );
  check(
    ["prepaid", "cod"].includes(o.payment_mode),
    "Unsupported payment mode.",
  );
  if (reverse) {
    check(o.payment_mode === "prepaid", "Reverse pickup must be prepaid.");
    awb(input.parent_awb ?? "");
  } else
    check(!input.parent_awb, "Forward shipment cannot have a parent waybill.");
  const cod = o.payment_mode === "cod";
  check(
    !cod || options.product !== "DomesticPriority",
    "Choose an e-commerce product for COD.",
  );
  check(
    (o.invoices?.length ?? 0) <= 1,
    "Multiple invoices require verified item-to-invoice mapping.",
  );
  check(
    !o.external_awb,
    "An external waybill already exists. Review it before booking.",
  );
  const invoice = text(o.invoice_number, "Invoice number", 20, false);
  check(
    !o.ewaybill_no || (/^\d{12}$/.test(o.ewaybill_no) && !!o.ewaybill_date),
    "Check the e-waybill number and date.",
  );
  const amount = cod && o.cod_amount ? moneyTotal(o.cod_amount) : s.total_paise;
  check(
    Number.isSafeInteger(s.total_paise) &&
      s.total_paise >= 0 &&
      (!cod || (amount > 0 && amount <= s.total_paise)),
    "Check declared value and COD collection amount.",
  );
  const [a, b, c] = lines(from, "Pickup"),
    [d, e, f] = lines(to, "Delivery"),
    [g, h, i] = lines(back, "Return");
  check(
    o.packages.length > 0 && o.packages.length <= 9999,
    "Check package count.",
  );
  const weights = packageWeights(o.packages);
  const Dimensions = o.packages.map((p) => {
    check(
      [p.length, p.width, p.height, p.weight].every(
        (v) => Number.isFinite(Number(v)) && Number(v) > 0,
      ),
      "Each package needs positive dimensions and weight.",
    );
    check(
      [p.length, p.width, p.height].every((v) =>
        /^\d{1,6}(\.\d{1,2}0*)?$/.test(v),
      ),
      "Blue Dart dimensions require at most two decimal places.",
    );
    return {
      Length: Number(p.length),
      Breadth: Number(p.width),
      Height: Number(p.height),
      Count: 1,
    };
  });
  check(
    weights.actualKg > 0 &&
      Number.isInteger(Math.round(weights.actualKg * 1000) / 10),
    "Confirm the carrier rounding rule for weights with more than two decimal places.",
  );
  const ProductCode = codes[options.product],
    SubProductCode = ProductCode === "D" ? "" : cod ? "C" : "P";
  const CreditReferenceNo = bookingReference(input.booking_ref);
  const PickupDate = midnight(options.day),
    PickupTime = options.time.replace(":", "");
  const Shipper = {
    OriginArea: options.originArea,
    CustomerCode: options.customerCode,
    CustomerName: from.name,
    CustomerAddress1: a,
    CustomerAddress2: b,
    CustomerAddress3: c,
    CustomerPincode: from.pincode,
    CustomerMobile: from.phone,
    CustomerEmailID: from.email || "",
    isToPayCustomer: false,
    ...(from.tax_id ? { CustomerGSTNumber: from.tax_id } : {}),
  };
  const ItemDtl = o.items.map((item) => ({
    ItemName: text(item.name, "Item name", 30),
    Itemquantity: item.quantity,
    SKUNumber: item.sku,
    HSCode: item.hsn,
    ItemValue: money(item.price) / 100,
    ...(invoice
      ? {
          InvoiceNumber: invoice,
          InvoiceDate: date(o.invoice_date, "Invoice date").replaceAll("-", ""),
        }
      : {}),
    ...(o.ewaybill_no
      ? {
          eWaybillNumber: o.ewaybill_no,
          eWaybillDate: date(o.ewaybill_date, "E-waybill date").replaceAll(
            "-",
            "",
          ),
        }
      : {}),
    ...(o.seller_override
      ? {
          SellerName: text(o.seller_override.name, "Seller name", 20),
          ...(o.seller_override.tax_id
            ? { SellerGSTNNumber: o.seller_override.tax_id }
            : {}),
        }
      : {}),
  }));
  const Services = {
    ProductCode,
    SubProductCode,
    ProductType: o.shipment_type === "document" ? 0 : 1,
    PieceCount: Dimensions.length,
    Dimensions,
    ActualWeight: weights.actualKg,
    CreditReferenceNo,
    PickupDate,
    PickupTime,
    RegisterPickup: options.registerPickup,
    PDFOutputNotRequired: false,
    DeclaredValue: s.total_paise / 100,
    ...(cod ? { CollactableAmount: amount / 100 } : {}),
    IsReversePickup: reverse,
    ...(reverse ? { ForwardAWBNo: input.parent_awb } : {}),
    ...(invoice && /^[A-Z0-9]{1,10}$/.test(invoice)
      ? { InvoiceNo: invoice }
      : {}),
    ItemDtl,
  };
  const waybill = {
    Shipper,
    Services,
    Consignee: {
      ConsigneeName: to.name,
      ConsigneeAddress1: d,
      ConsigneeAddress2: e,
      ConsigneeAddress3: f,
      ConsigneePincode: to.pincode,
      ConsigneeMobile: to.phone,
      ConsigneeEmailID: to.email || "",
      ConsigneeCityName: to.city,
      ...(to.tax_id ? { ConsigneeGSTNumber: to.tax_id } : {}),
    },
    Returnadds: {
      ReturnContact: back.name,
      ReturnAddress1: g,
      ReturnAddress2: h,
      ReturnAddress3: i,
      ReturnPincode: back.pincode,
      ReturnMobile: back.phone,
      ReturnEmailID: back.email || "",
    },
  };
  const route = { pProductCode: ProductCode, pSubProductCode: SubProductCode };
  return {
    customerId: o.customer_id,
    waybill,
    origin: { pinCode: from.pincode, ...route },
    destination: { pinCode: to.pincode, ...route },
    transit: {
      ...route,
      pPinCodeFrom: from.pincode,
      pPinCodeTo: to.pincode,
      pPudate: options.day.replaceAll("-", ""),
      pPickupTime: PickupTime,
    },
    pickup: {
      ProductCode,
      AreaCode: options.originArea,
      CustomerCode: options.customerCode,
      CustomerName: from.name,
      CustomerAddress1: a,
      CustomerAddress2: b,
      CustomerAddress3: c,
      CustomerPincode: from.pincode,
      ContactPersonName: from.name,
      MobileTelNo: from.phone,
      ShipmentPickupDate: PickupDate,
      ShipmentPickupTime: options.time,
      NumberofPieces: Dimensions.length,
      WeightofShipment: weights.actualKg,
      SubProducts: SubProductCode ? [SubProductCode] : [],
      ReferenceNo: CreditReferenceNo,
      IsReversePickup: reverse,
    },
    weights,
  };
}

export type Draft = ReturnType<typeof prepareBlueDart>;
export function pickupRequest(draft: Draft, number: string) {
  check(
    !draft.waybill.Services.RegisterPickup,
    "Reconcile the bundled pickup before requesting another.",
  );
  return { ...draft.pickup, AWBNo: [awb(number)] };
}
export function cancelPickup(token: number, day: string, reason: string) {
  check(
    Number.isSafeInteger(token) && token > 0 && token <= 99999999,
    "Invalid pickup token.",
  );
  return {
    TokenNo: token,
    PickupRegistrationDate: midnight(day),
    Remarks: text(reason, "Cancellation reason", 150),
  };
}
export function cancelWaybill(number: string, beforeInScan: boolean) {
  check(
    beforeInScan === true,
    "Confirm the shipment is still before carrier in-scan.",
  );
  return { AWBNo: awb(number) };
}
export function trackingRequest(number: string, history: boolean) {
  return { numbers: awb(number), format: "xml", scan: history ? "1" : "0" };
}
export function alternateInstruction(
  number: string,
  action: "DT" | "RTO" | "LM" | "AM" | "ED",
  value = "",
) {
  const base = { AWBNo: awb(number), AltInstRequestType: action };
  switch (action) {
    case "DT":
      return { ...base, PreferDate: midnight(value) };
    case "AM":
      check(/^\d{10}$/.test(value), "Use a ten-digit phone number.");
      return { ...base, MobileNo: value };
    case "LM":
      return { ...base, LandMark: text(value, "Landmark", 50) };
    case "ED":
    case "RTO":
      return base;
    default:
      throw new InputError("Unsupported delivery instruction.");
  }
}
export function updateEwaybill(
  number: string,
  gst: string,
  invoice: string,
  issued: string,
  eway: string,
  generated: string,
  rto: boolean,
) {
  check(
    /^[A-Z0-9]{15}$/.test(gst) && /^\d{12}$/.test(eway),
    "Check GSTIN and e-waybill number.",
  );
  check(
    midnight(generated) >= midnight(issued),
    "E-waybill cannot predate its invoice.",
  );
  return {
    Waybillnumber: awb(number),
    SellerGSTNo: gst,
    InvoiceNumber: text(invoice, "Invoice", 20),
    InvoiceDate: issued.replaceAll("-", ""),
    eWaybillNumber: eway,
    eWaybillDate: generated.replaceAll("-", ""),
    IsRTOEBN: rto,
  };
}
