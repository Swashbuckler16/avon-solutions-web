import type { ShippingSnapshot } from "./shipping.ts";
import type { TrackingStatus } from "./shipping-format.ts";

export type Rate = {
  carrier: string;
  service: string;
  available: boolean;
  reason: string;
  chargeable_kg: number;
  eta_days: number;
  price_paise: number;
  expires_at: number;
};
export type Dispatch = Readonly<{
  booking_ref: string;
  attempt: number;
  quote_id: string;
  carrier: string;
  service: string;
  price_paise: number;
  expires_at: number;
  snapshot: ShippingSnapshot;
  parent_awb: string | null;
}>;
export type Decision =
  | { state: "accepted"; awb: string; price_paise: number }
  | { state: "rejected" }
  | { state: "unknown" };
export type Scan = {
  event_key: string;
  occurred_at: string;
  status: TrackingStatus;
  location?: string;
  note?: string;
};

// Synchronous offline boundary. Lookup must never submit another booking.
export type CarrierOperations = {
  serviceability(snapshot: ShippingSnapshot): { available: boolean; reason: string };
  rates(snapshot: ShippingSnapshot): Rate[];
  book(input: Dispatch): Decision;
  lookup(booking_ref: string): Decision;
  pickup(awb: string, date: string): { accepted: boolean; reason: string };
  cancel(awb: string, reason: string): { accepted: boolean; reason: string };
  track(awb: string): Scan[];
  document(awb: string, format: "pdf" | "zpl"): Uint8Array | null;
  returns(input: Dispatch): Decision;
};
export type Capability = keyof CarrierOperations;
export type OfflineProvider = Pick<CarrierOperations, "book" | "lookup"> &
  Partial<CarrierOperations> & {
    capabilities: readonly Capability[];
    id: string;
    mode: "simulator";
  };
