"use client";
import { Brand } from "@/components/ui";
import { useEffect, useState } from "react";
import { trackingSubstatusLabel } from "@/lib/shipping-format";

export default function Track() {
  const [steps, setSteps] = useState<{ step: string; at: number }[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    let current: AbortController;
    async function refresh() {
      current?.abort();
      const controller = (current = new AbortController());
      setSteps(undefined);
      setError("");
      try {
        const res = await fetch("/api/track", {
          method: "POST",
          credentials: "omit",
          cache: "no-store",
          headers: { "X-Tracking-Link": location.hash.slice(1) },
          signal: controller.signal,
        });
        const data = await res.json();
        if (!controller.signal.aborted) setSteps(data.steps || []);
      } catch {
        if (!controller.signal.aborted)
          setError("Unable to check this link. Refresh the page to try again.");
      }
    }
    void refresh();
    window.addEventListener("hashchange", refresh);
    window.addEventListener("pageshow", refresh);
    return () => {
      current.abort();
      window.removeEventListener("hashchange", refresh);
      window.removeEventListener("pageshow", refresh);
    };
  }, []);
  return (
    <main className="public-tracking">
      <Brand />
      <p className="eyebrow">Local simulation</p>
      <h1>Track your shipment</h1>
      {error ? (
        <p role="alert">{error}</p>
      ) : !steps ? (
        <p role="status">Checking link…</p>
      ) : !steps.length ? (
        <p role="alert">This tracking link is invalid, expired or revoked.</p>
      ) : (
        <>
          <section className="card op-panel">
            <p>Latest update</p>
            <h2>{trackingSubstatusLabel(steps[0].step)}</h2>
            <ol className="event-list">
              {steps.map((s, i) => (
                <li key={i}>
                  <strong>{trackingSubstatusLabel(s.step)}</strong>
                  <p>
                    {new Date(s.at).toLocaleString("en-IN", {
                      timeZone: "Asia/Kolkata",
                    })}{" "}
                    IST
                  </p>
                </li>
              ))}
            </ol>
          </section>
          <p>Refresh to see new updates. Keep this link private.</p>
        </>
      )}
    </main>
  );
}
