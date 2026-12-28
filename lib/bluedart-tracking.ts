import { Parser } from "saxen";
import { createHash } from "node:crypto";
import { awb, check } from "./bluedart.ts";
import { trackingStatuses, type TrackingStatus } from "./shipping-format.ts";
import type { Scan } from "./carrier-provider.ts";

const months =
  "January February March April May June July August September October November December".split(
    " ",
  );
function ist(day: string, time: string) {
  const parts = /^(\d{1,2})[- ]([A-Za-z]+)[- ](\d{4})$/.exec(day);
  check(
    parts && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time),
    "Invalid scan timestamp.",
  );
  const month =
    1 +
    months.findIndex((m) =>
      [m, m.slice(0, 3)].some(
        (n) => n.toLowerCase() === parts[2].toLowerCase(),
      ),
    );
  const iso =
    parts[3] +
    "-" +
    String(month).padStart(2, "0") +
    "-" +
    parts[1].padStart(2, "0");
  check(
    month &&
      Number.isFinite(Date.parse(iso)) &&
      new Date(iso).toISOString().startsWith(iso),
    "Invalid scan date.",
  );
  return new Date(iso + "T" + time + ":00+05:30").toISOString();
}

// Domestic only. Carrier scan codes must be confirmed separately. Unknown
// codes are surfaced for review, never inferred from free-form descriptions.
export function readTracking(
  xml: string,
  number: string,
  codes: ReadonlyMap<string, TrackingStatus>,
) {
  awb(number);
  const invalid = (): never => {
    throw new Error("Invalid Blue Dart tracking response.");
  };
  if (
    typeof xml !== "string" ||
    xml.length > 2_000_000 ||
    /<!DOCTYPE|<!ENTITY/i.test(xml)
  )
    invalid();
  const events = new Map<string, Scan>(),
    unknown = new Set<string>();
  const stack: string[] = [];
  let shipment = false,
    root = false,
    count = 0;
  const fields = new Map<string, string>();
  const parser = new Parser();
  parser.on("error", invalid);
  parser.on("warn", invalid);
  parser.on("attention", invalid);
  parser.on("openTag", (tag, attrs) => {
    if (stack.length > 24 || ++count > 50000) invalid();
    if (!stack.length) {
      if (root || tag !== "ShipmentData") invalid();
      root = true;
    }
    if (tag === "Shipment") {
      if (shipment || stack.length !== 1 || attrs().WaybillNo !== number)
        invalid();
      shipment = true;
    }
    if (
      tag === "ScanDetail" &&
      stack.join("/") !== "ShipmentData/Shipment/Scans"
    )
      invalid();
    stack.push(tag);
  });
  function capture(value: string) {
    const key = stack.at(-1)!;
    if (
      (stack.at(-2) === "ScanDetail" &&
        ["ScanCode", "ScanDate", "ScanTime", "ScannedLocation"].includes(
          key,
        )) ||
      (stack.at(-2) === "Shipment" &&
        ["StatusType", "StatusDate", "StatusTime"].includes(key))
    ) {
      const next = (fields.get(key) ?? "") + value;
      if (next.length > 256) invalid();
      fields.set(key, next);
    }
  }
  parser.on("text", (raw, decode) => capture(decode(raw)));
  parser.on("cdata", capture);
  function take(k: string) {
    const value = fields.get(k)?.trim() ?? "";
    fields.delete(k);
    return value;
  }
  function add(code: string, day: string, time: string, location: string) {
    if (!/^[\w-]{1,32}$/.test(code)) invalid();
    const status = codes.get(code);
    if (!status || !trackingStatuses.includes(status)) {
      unknown.add(code);
      return;
    }
    const occurred_at = ist(day, time);
    const event_key =
      "bd-" +
      createHash("sha256")
        .update(JSON.stringify([number, code, occurred_at, location]))
        .digest("hex")
        .slice(0, 32);
    events.set(event_key, { event_key, occurred_at, status, location });
  }
  parser.on("closeTag", (tag) => {
    if (stack.pop() !== tag) invalid();
    if (tag === "ScanDetail")
      add(
        take("ScanCode"),
        take("ScanDate"),
        take("ScanTime"),
        take("ScannedLocation"),
      );
    if (
      tag === "Shipment" &&
      !events.size &&
      !unknown.size &&
      fields.has("StatusType")
    )
      add(take("StatusType"), take("StatusDate"), take("StatusTime"), "");
  });
  try {
    parser.parse(xml);
  } catch {
    invalid();
  }
  if (stack.length || !shipment || (!events.size && !unknown.size)) invalid();
  return {
    scans: [...events.values()].sort((a, b) =>
      a.occurred_at.localeCompare(b.occurred_at),
    ),
    unmapped: [...unknown],
  };
}
