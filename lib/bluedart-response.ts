import type { Decision } from "./carrier-provider.ts";
import { check, type Draft } from "./bluedart.ts";

type Row = Record<string, unknown>;
function row(input: unknown): input is Row {
  return !!input && typeof input === "object" && !Array.isArray(input);
}
export function resultState(status: number, result: unknown) {
  if (status === 401) return "unauthorized";
  if (status === 429) return "throttled";
  if (!row(result) || ![200, 400].includes(status)) return "unknown";
  if (result.IsError === true && !result.AWBNo && !result.TokenNumber)
    return "rejected";
  if (status === 200 && result.IsError === false) return "accepted";
  return "unknown";
}

// A valid waybill is independent of pickup and print success. Neither failure
// authorizes another booking. Prices must come from a verified quote elsewhere.
export function waybillResult(
  status: number,
  result: unknown,
  requestedPickup: boolean,
) {
  const state = resultState(status, result);
  if (state !== "accepted") return { state } as const;
  if (
    !row(result) ||
    typeof result.AWBNo !== "string" ||
    !/^\d{1,12}$/.test(result.AWBNo)
  )
    return { state: "unknown" } as const;
  const pickup = !requestedPickup
    ? "not_requested"
    : result.IsErrorInPU === true
      ? "failed"
      : result.IsErrorInPU === false && validToken(result.TokenNumber)
        ? "registered"
        : "unknown";
  return {
    state,
    awb: result.AWBNo,
    pickup,
    pickupToken:
      pickup === "registered" ? String(result.TokenNumber) : undefined,
  } as const;
}
function validToken(value: unknown) {
  return (
    (typeof value === "string" || typeof value === "number") &&
    /^\d{1,8}$/.test(String(value)) &&
    Number(value) > 0
  );
}
export function pickupResult(status: number, result: unknown) {
  const state = resultState(status, result);
  if (state !== "accepted") return { state };
  if (!row(result) || !validToken(result.TokenNumber))
    return { state: "unknown" };
  return { state, token: String(result.TokenNumber) };
}
export function pdfBytes(raw: unknown) {
  // Only a format/size check. Never publish carrier bytes as trusted content.
  const limit = 5 * 1024 * 1024;
  let data: Buffer;
  if (
    typeof raw === "string" &&
    raw.length <= Math.ceil(limit / 3) * 4 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(raw)
  ) {
    data = Buffer.from(raw, "base64");
    if (data.toString("base64") !== raw) return null;
  } else if (raw instanceof Uint8Array && raw.length <= limit) {
    data = Buffer.from(raw);
  } else if (
    Array.isArray(raw) &&
    raw.length <= limit &&
    raw.every((x) => Number.isInteger(x) && x >= 0 && x <= 255)
  )
    data = Buffer.from(raw);
  else return null;
  return data.length <= limit &&
    data.subarray(0, 5).toString("latin1") === "%PDF-" &&
    data.subarray(-16).toString("latin1").trimEnd().endsWith("%%EOF")
    ? data
    : null;
}

export function laneResult(
  draft: Draft,
  origin: unknown,
  destination: unknown,
) {
  const { ProductCode, SubProductCode } = draft.waybill.Services;
  function flag(data: unknown, pin: string, key: string) {
    if (
      !row(data) ||
      data.IsError !== false ||
      String(data.PinCode) !== pin ||
      data.Product !== ProductCode ||
      data.SubProduct !== SubProductCode
    )
      return null;
    return data[key] === "Y" ? true : data[key] === "N" ? false : null;
  }
  const pickup = flag(origin, draft.origin.pinCode, "PickupService");
  const delivery = flag(
    destination,
    draft.destination.pinCode,
    "DeliveryService",
  );
  return pickup === false || delivery === false
    ? "unavailable"
    : pickup && delivery
      ? "available"
      : "unknown";
}
export function transitResult(data: unknown) {
  if (
    !row(data) ||
    data.IsError !== false ||
    typeof data.ExpectedDateDelivery !== "string"
  )
    return null;
  // Consume the normalized ISO business date only. Do not guess locale on wire.
  const day = data.ExpectedDateDelivery;
  return /^\d{4}-\d\d-\d\d$/.test(day) &&
    Number.isFinite(Date.parse(day)) &&
    new Date(day).toISOString().slice(0, 10) === day
    ? day
    : null;
}

export function importDrafts(drafts: Draft[]) {
  const refs = drafts.map((d) => d.waybill.Services.CreditReferenceNo);
  check(
    refs.length > 0 && new Set(refs).size === refs.length,
    "Empty batch or duplicate booking reference.",
  );
  const first = drafts[0].waybill.Shipper;
  check(
    drafts.every(
      (d) =>
        d.customerId === drafts[0].customerId &&
        d.waybill.Shipper.CustomerCode === first.CustomerCode &&
        d.waybill.Shipper.OriginArea === first.OriginArea,
    ),
    "Use one customer, billing account and origin per batch.",
  );
  return drafts.map((d) => d.waybill);
}

// Only explicit, unique correlations can be settled. Never match by array position.
export function batchResults(drafts: Draft[], replies: unknown[]) {
  const requests = importDrafts(drafts);
  const byRef = new Map<string, Row | null>(),
    seen = new Set<string>(),
    duplicates = new Set<string>();
  for (const reply of replies) {
    if (!row(reply)) continue;
    if (typeof reply.AWBNo === "string") {
      if (seen.has(reply.AWBNo)) duplicates.add(reply.AWBNo);
      seen.add(reply.AWBNo);
    }
    const ref = reply.CCRCRDREF;
    if (typeof ref === "string") byRef.set(ref, byRef.has(ref) ? null : reply);
  }
  return requests.map(({ Services }) => {
    const ref = Services.CreditReferenceNo,
      response = byRef.get(ref);
    const result = waybillResult(200, response, Services.RegisterPickup);
    return {
      ref,
      result:
        result.state === "accepted" && duplicates.has(result.awb)
          ? { state: "unknown" as const }
          : result,
    };
  });
}

// Convert only after the caller has independently established a valid price.
// A timeout, invalid token or missing response is never proof of rejection.
export function bookingDecision(
  result: ReturnType<typeof waybillResult>,
  pricePaise: number,
): Decision {
  if (result.state === "rejected") return { state: "rejected" };
  if (
    result.state !== "accepted" ||
    !Number.isSafeInteger(pricePaise) ||
    pricePaise < 0
  )
    return { state: "unknown" };
  return { state: "accepted", awb: result.awb, price_paise: pricePaise };
}
