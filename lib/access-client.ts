"use client";

export type AccessUser = {
  id: string;
  email: string;
  name: string;
  role: "admin" | "operator" | "viewer";
  customer_id?: string | null;
  switched?: boolean;
};

export type AccessCustomerOption = {
  id: string;
  name: string;
};

export type AccessHistoryEntry = {
  id: number;
  actor_id: string;
  target_id: string;
  customer_id: string | null;
  action: string;
  reason: string;
  created_at: number;
};

export type AdminUserRecord = {
  id: string;
  name: string;
  email: string;
  role: "admin" | "operator" | "viewer";
  customer_id: string | null;
  enabled: number;
  pending: number;
  access_revision: number;
};

export type AccessContextPayload = {
  user: AccessUser;
  canSwitch: boolean;
  local: boolean;
  customers: AccessCustomerOption[];
  history: AccessHistoryEntry[];
};

export type IssuedAccessCode = {
  id: string;
  code: string;
  expires_at: number;
  delivery: "local_only";
  sent: false;
};

const CHANNEL_NAME = "avon-access-scope";
const STORAGE_KEY = "avon:scope-sync";

export function scopeFingerprint(user: Pick<AccessUser, "id" | "role" | "customer_id" | "switched">) {
  return `${user.id}:${user.role}:${user.customer_id ?? "workspace"}:${user.switched ? "1" : "0"}`;
}

export function broadcastScopeChange(fingerprint: string) {
  if (typeof window === "undefined") return;
  try {
    if ("BroadcastChannel" in window) {
      const channel = new BroadcastChannel(CHANNEL_NAME);
      channel.postMessage({ fingerprint, at: Date.now() });
      channel.close();
    }
  } catch {}
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ fingerprint, at: Date.now() }),
    );
  } catch {}
}

export function subscribeScopeSync(onNotify: () => void, includeFocus = true) {
  if (typeof window === "undefined") return () => {};
  let channel: BroadcastChannel | null = null;
  try {
    if ("BroadcastChannel" in window) {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = () => onNotify();
    }
  } catch {}
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY) onNotify();
  };
  const onFocus = () => onNotify();
  const onVisibility = () => {
    if (document.visibilityState === "visible") onNotify();
  };
  const onRestore = (event: PageTransitionEvent) => { if (event.persisted) onNotify(); };
  if (includeFocus) window.addEventListener("pageshow", onRestore);
  window.addEventListener("storage", onStorage);
  if (includeFocus) window.addEventListener("focus", onFocus);
  if (includeFocus) document.addEventListener("visibilitychange", onVisibility);
  return () => {
    channel?.close();
    window.removeEventListener("pageshow", onRestore);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener("focus", onFocus);
    document.removeEventListener("visibilitychange", onVisibility);
  };
}

export class AccessApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export async function postAccess<T = Record<string, unknown>>(
  body: Record<string, unknown>,
): Promise<T> {
  const response = await fetch("/api/access", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
  };
  if (!response.ok) {
    throw new AccessApiError(
      payload.error || "Account request failed.",
      response.status,
    );
  }
  return payload as T;
}

export function fetchAccessContext(): Promise<AccessContextPayload>;
export function fetchAccessContext(scopeOnly: true): Promise<{user: AccessUser}>;
export async function fetchAccessContext(scopeOnly = false) {
  const response = await fetch(scopeOnly ? "/api/access?scope" : "/api/access", {
    cache: "no-store",
  });
  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
  };
  if (!response.ok) {
    throw new AccessApiError(
      payload.error || "Sign in required.",
      response.status,
    );
  }
  return payload as AccessContextPayload;
}

export async function fetchAdminUsers(): Promise<AdminUserRecord[]> {
  const response = await fetch("/api/admin/users", {
    cache: "no-store",
  });
  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
  };
  if (!response.ok) {
    throw new AccessApiError(
      payload.error || "Administrator access required.",
      response.status,
    );
  }
  return payload as AdminUserRecord[];
}
