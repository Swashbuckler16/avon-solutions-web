// One instance per account, credential revision and environment. The issuer
// and exchange are injected. No HTTP implementation is enabled in Step 1.
export type Token = { token: string; expiresAt?: number };
export type Reply = { status: number; body: unknown };
export const operations = [
  "GetServicesforPincode",
  "GetServicesforProduct",
  "GetServicesforPincodeAndProduct",
  "GetDomesticTransitTimeForPinCodeandProduct",
  "GetNewDomesticTransitTimeForPinCodeandProduct",
  "GetAllProductsAndSubProducts",
  "DownloadPinCodeMaster",
  "ShipmentDetails",
  "ShipmentStatus",
  "GenerateWayBill",
  "ImportData",
  "CancelWaybill",
  "RegisterPickup",
  "CancelPickup",
  "CustALTInstructionUpdate",
  "UpdateEwayBill",
] as const;
type Operation = (typeof operations)[number];
const writes = new Set<Operation>([
  "GenerateWayBill",
  "ImportData",
  "CancelWaybill",
  "RegisterPickup",
  "CancelPickup",
  "CustALTInstructionUpdate",
  "UpdateEwayBill",
]);
type Issue = (signal: AbortSignal) => Promise<Token>;
type Exchange = (
  operation: Operation,
  params: unknown,
  token: string,
  signal: AbortSignal,
) => Promise<Reply>;

async function bounded<T>(
  timeout: number,
  fn: (signal: AbortSignal) => Promise<T>,
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const expiry = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("Timeout"));
      }, timeout);
    });
    return await Promise.race([expiry, fn(controller.signal)]);
  } finally {
    clearTimeout(timer);
  }
}
export function blueDartSession(
  issue: Issue,
  exchange: Exchange,
  now = Date.now,
  timeout = 60000,
) {
  let cached: Token | undefined, pending: Promise<Token> | undefined;
  async function renew() {
    const start = now();
    const issued = await bounded(timeout, issue);
    const expiresAt = Math.min(start + 86400000, issued.expiresAt ?? Infinity);
    if (
      typeof issued.token !== "string" ||
      !issued.token.trim() ||
      /\s/.test(issued.token) ||
      !Number.isFinite(expiresAt) ||
      expiresAt <= now() + 60000
    )
      throw new Error("Invalid authentication response");
    cached = { token: issued.token, expiresAt };
    return cached;
  }
  async function access() {
    if (cached && cached.expiresAt! > now() + 60000) return cached;
    pending ??= renew().finally(() => {
      pending = undefined;
    });
    return pending;
  }
  return async function call(op: Operation, params: unknown): Promise<Reply> {
    if (!operations.includes(op)) throw new Error("Unknown operation");
    for (let attempt = 0; attempt < 2; attempt++) {
      let auth: Token;
      try {
        auth = await access();
      } catch {
        return { status: 401, body: null };
      }
      try {
        const response = await bounded(timeout, (signal) =>
          exchange(op, params, auth.token, signal),
        );
        if (response.status !== 401) return response;
        if (cached === auth) cached = undefined;
        if (writes.has(op)) break;
      } catch {
        return { status: 0, body: null };
      }
    }
    return { status: 401, body: null };
  };
}
