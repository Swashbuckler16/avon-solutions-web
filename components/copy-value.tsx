"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import styles from "./copy-value.module.css";

export function CopyValue({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  useEffect(() => {
    setState("idle");
  }, [value]);
  useEffect(() => {
    if (state !== "copied") return;
    const timer = setTimeout(() => setState("idle"), 2200);
    return () => clearTimeout(timer);
  }, [state]);

  return (
    <span className={styles.copy}>
      <button
        type="button"
        className={styles.button}
        title={`Copy ${label}`}
        aria-label={`Copy ${label}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setState("copied");
          } catch {
            setState("manual");
          }
        }}
      >
        {state === "copied" ? <Check size={15} /> : <Copy size={15} />}
      </button>
      <span role="status">
        {state === "copied" && "Copied"}
        {state === "manual" && "Select and copy manually"}
      </span>
      {state === "manual" && (
        <input readOnly value={value} aria-label={label} onFocus={(e) => e.target.select()} />
      )}
    </span>
  );
}
