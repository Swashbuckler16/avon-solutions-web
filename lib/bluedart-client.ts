import {
  alternateInstruction,
  awb,
  cancelPickup,
  cancelWaybill,
  check,
  pickupRequest,
  trackingRequest,
  updateEwaybill,
  type Draft,
} from "./bluedart.ts";
import {
  batchResults,
  importDrafts,
  laneResult,
  pdfBytes,
  pickupResult,
  resultState,
  transitResult,
  waybillResult,
} from "./bluedart-response.ts";
import { readTracking } from "./bluedart-tracking.ts";
import type { blueDartSession } from "./bluedart-session.ts";
import type { TrackingStatus } from "./shipping-format.ts";
import { date } from "./orders.ts";

// Exchange fixtures supply the inner response, not the version-specific
// APIGEE envelope. This client has no default transport, URLs or credentials.
export function blueDartClient(call: ReturnType<typeof blueDartSession>) {
  async function change(
    operation:
      | "CancelPickup"
      | "CancelWaybill"
      | "CustALTInstructionUpdate"
      | "UpdateEwayBill",
    request: object,
  ) {
    const { status, body } = await call(operation, request);
    if (
      "AWBNo" in request &&
      body &&
      typeof body === "object" &&
      "AWBNo" in body &&
      body.AWBNo !== request.AWBNo
    )
      return "unknown";
    return resultState(status, body);
  }
  return {
    async serviceability(draft: Draft) {
      const [from, to] = await Promise.all(
        [draft.origin, draft.destination].map((params) =>
          call("GetServicesforPincodeAndProduct", params),
        ),
      );
      return from.status === 200 && to.status === 200
        ? laneResult(draft, from.body, to.body)
        : "unknown";
    },
    async transit(draft: Draft, extended = false) {
      const reply = await call(
        extended
          ? "GetNewDomesticTransitTimeForPinCodeandProduct"
          : "GetDomesticTransitTimeForPinCodeandProduct",
        draft.transit,
      );
      return reply.status === 200 ? transitResult(reply.body) : null;
    },
    async products() {
      const { body, status } = await call("GetAllProductsAndSubProducts", {});
      if (
        resultState(status, body) !== "accepted" ||
        !body ||
        typeof body !== "object" ||
        !("ProductList" in body) ||
        !Array.isArray(body.ProductList)
      )
        return null;
      return body.ProductList.map((p: unknown) => {
        check(
          p &&
            typeof p === "object" &&
            "ProductName" in p &&
            typeof p.ProductName === "string" &&
            "SubProducts" in p &&
            Array.isArray(p.SubProducts) &&
            p.SubProducts.every((s) => typeof s === "string"),
          "Invalid product list.",
        );
        return { name: p.ProductName, subProducts: p.SubProducts as string[] };
      });
    },
    async pinChanges(since: string) {
      const { body, status } = await call("DownloadPinCodeMaster", {
        lastSynchDate: date(since, "Last sync"),
      });
      if (status !== 200 || !Array.isArray(body)) return null;
      return body.map((entry: unknown) => {
        check(
          entry &&
            typeof entry === "object" &&
            "PinCode" in entry &&
            /^[1-9]\d{5}$/.test(String(entry.PinCode)) &&
            "AreaCode" in entry &&
            typeof entry.AreaCode === "string",
          "Invalid PIN update.",
        );
        return { pin: String(entry.PinCode), area: entry.AreaCode };
      });
    },
    async book(draft: Draft) {
      const { body, status } = await call("GenerateWayBill", draft.waybill);
      const reference = draft.waybill.Services.CreditReferenceNo;
      if (
        body &&
        typeof body === "object" &&
        "CCRCRDREF" in body &&
        body.CCRCRDREF !== reference
      )
        return { state: "unknown" } as const;
      const result = waybillResult(
        status,
        body,
        draft.waybill.Services.RegisterPickup,
      );
      if (result.state !== "accepted") return result;
      const pdf =
        body && typeof body === "object" && "AWBPrintContent" in body
          ? pdfBytes(body.AWBPrintContent)
          : null;
      const parcelLabels =
        body && typeof body === "object" && "MPSLabelPrintContent" in body
          ? pdfBytes(body.MPSLabelPrintContent)
          : null;
      return { ...result, pdf, parcelLabels };
    },
    async batch(drafts: Draft[]) {
      const { body, status } = await call("ImportData", importDrafts(drafts));
      return batchResults(
        drafts,
        status === 200 && Array.isArray(body) ? body : [],
      );
    },
    async pickup(draft: Draft, number: string) {
      const { status, body } = await call(
        "RegisterPickup",
        pickupRequest(draft, number),
      );
      return pickupResult(status, body);
    },
    cancelPickup: (...args: Parameters<typeof cancelPickup>) =>
      change("CancelPickup", cancelPickup(...args)),
    cancelWaybill: (...args: Parameters<typeof cancelWaybill>) =>
      change("CancelWaybill", cancelWaybill(...args)),
    instruct: (...args: Parameters<typeof alternateInstruction>) =>
      change("CustALTInstructionUpdate", alternateInstruction(...args)),
    amend: (...args: Parameters<typeof updateEwaybill>) =>
      change("UpdateEwayBill", updateEwaybill(...args)),
    async track(
      number: string,
      history: boolean,
      codes: ReadonlyMap<string, TrackingStatus>,
    ) {
      const { status, body } = await call(
        history ? "ShipmentDetails" : "ShipmentStatus",
        trackingRequest(awb(number), history),
      );
      if (status !== 200 || typeof body !== "string") return null;
      return readTracking(body, number, codes);
    },
  };
}
