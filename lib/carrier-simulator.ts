import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { Decision, Dispatch, OfflineProvider } from "./carrier-provider.ts";
import { simulatorCarriers } from "./shipping-format.ts";
import { packageWeights } from "./order-format.ts";
import type { Address, Parcel } from "./orders.ts";

// Deliberately fictional service rules. Replace this boundary with a documented
// provider adapter; never treat these calculations as a Blue Dart rate card.
export function simulatedServices(
  pickup: Address,
  recipient: Address,
  packages: Parcel[],
) {
  const kg = packageWeights(packages).chargeableKg;
  const unavailable =
    recipient.pincode === "999999" || pickup.pincode === "999999" || kg > 100;
  return simulatorCarriers.flatMap((carrier, index) =>
    ["Surface", "Express"].map((name, serviceIndex) => ({
      carrier,
      service: `Simulated ${name}`,
      chargeable_kg: kg,
      eta_days: serviceIndex ? 2 : 4,
      price_paise: Math.round(
        (4500 + index * 500 + kg * 1600) * (serviceIndex ? 1.6 : 1),
      ),
      available: !unavailable,
      reason: unavailable
        ? "Service limit: PIN 999999 or chargeable weight above 100 kg."
        : "Fictional domestic test service",
    })),
  );
}

export function simulatorProvider(db: DatabaseSync): OfflineProvider {
  function lookup(ref: string): Decision {
    const receipt = db.prepare(
      "SELECT awb,price_paise FROM simulator_receipts WHERE booking_ref=?",
    ).get(ref);
    return receipt
      ? { state: "accepted", awb: String(receipt.awb), price_paise: Number(receipt.price_paise) }
      : { state: "unknown" };
  }

  function book(input: Dispatch): Decision {
    const ref = input.booking_ref;
    const awb = "SIM-" + randomUUID().replaceAll("-", "").slice(0, 16).toUpperCase();
    db.prepare(
      `INSERT INTO simulator_receipts(booking_ref,awb,price_paise)
       SELECT booking_ref,?,? FROM booking_attempts
       WHERE booking_ref=? AND outcome='pending' AND attempts=?
       ON CONFLICT(booking_ref) DO NOTHING`,
    ).run(awb, input.price_paise, ref, input.attempt);
    return lookup(ref);
  }

  return {
    id: "local",
    mode: "simulator",
    capabilities: ["book", "lookup", "returns"],
    book, lookup, returns: book,
  };
}
