"use client";
import { useEffect, useRef, useState } from "react";
import { fetchAccessContext, subscribeScopeSync } from "@/lib/access-client";

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function filenameFromDisposition(header: string | null, fallback: string) {
  if (!header) return fallback;
  const match = /filename\*?=(?:UTF-8''|")?([^";\r\n"]+)/i.exec(header);
  return match?.[1]?.trim() || fallback;
}

export function ExportAction({
  url,
  filename,
  label,
  scopeCustomer,
  variant = "secondary",
}: {
  url: string;
  filename: string;
  label: string;
  scopeCustomer: string;
  variant?: "primary" | "secondary" | "link";
}) {
  const controllerRef = useRef<AbortController | null>(null);
  const [phase, setPhase] = useState<"idle" | "busy" | "done" | "cancelled" | "error">("idle");
  const [statusText, setStatusText] = useState("");
  const [errorText, setErrorText] = useState("");
  const [expired, setExpired] = useState(false);

  useEffect(() => {
    setPhase("idle");
    setStatusText("");
    setErrorText("");
    setExpired(false);
    return () => {
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, [scopeCustomer]);

  function cancelExport() {
    if (!controllerRef.current) return;
    controllerRef.current.abort();
    controllerRef.current = null;
    setPhase("cancelled");
    setErrorText("");
    setStatusText("Export cancelled. No file was downloaded.");
  }

  async function startExport() {
    if (controllerRef.current) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    // Focus changes ask the shell to recheck access. Only a switch broadcast
    // should immediately cancel the transfer.
    const unsubscribe = subscribeScopeSync(() => {
      if (controllerRef.current !== controller) return;
      cancelExport();
      setStatusText("Customer changed. Export cancelled.");
    }, false);
    controller.signal.addEventListener("abort", unsubscribe, { once: true });
    setPhase("busy");
    setErrorText("");
    setExpired(false);
    setStatusText("Preparing export…");
    try {
      const response = await fetch(url, {
        method: "GET",
        cache: "no-store",
        signal: controller.signal,
        headers: {
          "X-Avon-Scope-Customer": scopeCustomer,
        },
      });
      if (!response.ok) {
        const body = (await response.text().catch(() => "")).trim().slice(0, 260);
        if (controllerRef.current !== controller) return;
        if (response.status === 401) {
          setExpired(true);
          throw new Error("Your session expired. Sign in again to download this export.");
        }
        if (response.status === 403) {
          throw new Error(
            body || "You do not have permission to download this export in the current workspace.",
          );
        }
        if (response.status === 404) {
          throw new Error(
            body || "This export is unavailable in the current customer scope.",
          );
        }
        throw new Error(body || `Export failed (HTTP ${response.status}).`);
      }

      const contentLength = Number(response.headers.get("content-length") || 0);
      const chunks: BlobPart[] = [];
      let received = 0;
      const reader = response.body?.getReader();
      if (reader) {
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (controller.signal.aborted) {
              await reader.cancel().catch(() => {});
              return;
            }
            if (value) {
              chunks.push(new Uint8Array(value));
              received += value.byteLength;
              setStatusText(
                contentLength > 0
                  ? `Downloading… ${formatBytes(received)} of ${formatBytes(contentLength)}`
                  : `Downloading… ${formatBytes(received)}`,
              );
            }
          }
        } catch (readErr) {
          await reader.cancel().catch(() => {});
          throw readErr;
        }
      } else {
        const buffer = await response.arrayBuffer();
        received = buffer.byteLength;
        chunks.push(buffer);
      }

      if (controller.signal.aborted) return;
      // A switch can occur after response headers arrive or while this tab is asleep.
      const { user } = await fetchAccessContext(true);
      if (controller.signal.aborted) return;
      if ((user.customer_id ?? "workspace") !== scopeCustomer)
        throw new Error("Customer changed. Reload before exporting.");
      const blob = new Blob(chunks, {
        type: response.headers.get("content-type") || "application/octet-stream",
      });
      const resolvedName = filenameFromDisposition(
        response.headers.get("content-disposition"),
        filename,
      );
      const objectUrl = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = objectUrl;
      link.download = resolvedName;
      link.style.display = "none";
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
      setPhase("done");
      setStatusText(`Downloaded ${resolvedName} (${formatBytes(received)}).`);
    } catch (err) {
      if (controller.signal.aborted) return;
      setPhase("error");
      setStatusText("");
      setErrorText(
        err instanceof Error && err.message
          ? err.message
          : "Export failed because the server could not be reached. Retry when ready.",
      );
    } finally {
      unsubscribe();
      if (controllerRef.current === controller) {
        controllerRef.current = null;
      }
    }
  }

  const buttonClass =
    variant === "primary"
      ? "button"
      : variant === "link"
        ? "text-link export-link-btn"
        : "button button-secondary";

  return (
    <span className="export-action">
      <button
        type="button"
        className={buttonClass}
        disabled={phase === "busy"}
        aria-busy={phase === "busy"}
        onClick={() => void startExport()}
      >
        {phase === "busy" ? "Exporting…" : label}
      </button>
      {phase === "busy" && (
        <button
          type="button"
          className="button button-secondary export-cancel-btn"
          onClick={cancelExport}
        >
          Cancel
        </button>
      )}
      {statusText && (
        <span className="export-status" role="status" aria-live="polite">
          {statusText}
        </span>
      )}
      {errorText && (
        <span className="export-error" role="alert">
          {errorText}{" "}
          {expired && (
            <a className="text-link" href="/login?error=expired">
              Sign in again
            </a>
          )}
        </span>
      )}
    </span>
  );
}
