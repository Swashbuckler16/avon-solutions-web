"use client";

import { useEffect, useRef } from "react";
import { quickDates } from "@/lib/quick-dates";
import styles from "./worklist-shortcuts.module.css";

export function WorklistShortcuts() {
  const group = useRef<HTMLDivElement>(null);
  useEffect(() => {
    function focusSearch(event: KeyboardEvent) {
      if (event.key !== "/" || event.defaultPrevented || event.isComposing ||
          event.ctrlKey || event.metaKey || event.altKey || event.shiftKey ||
          document.querySelector('[role="dialog"], dialog[open]') ||
          (event.target instanceof Element &&
            event.target.closest('input, select, textarea, [contenteditable], [role="textbox"]'))) return;
      const search = group.current?.closest("form")?.querySelector<HTMLInputElement>('input[name="q"]');
      if (!search) return;
      event.preventDefault();
      search.focus();
      search.select();
    }
    document.addEventListener("keydown", focusSearch);
    return () => document.removeEventListener("keydown", focusSearch);
  }, []);

  function apply(days: 1 | 7 | 30 | null) {
    const form = group.current?.closest("form");
    if (!form) return;
    const range = days ? quickDates(days) : { from: "", to: "" };
    for (const key of ["from", "to", "from_time", "to_time"] as const) {
      const field = form.elements.namedItem(key);
      if (field instanceof HTMLInputElement) {
        field.value = key === "from" || key === "to" ? range[key] : "";
      }
    }
    form.requestSubmit();
  }

  return (
    <div ref={group} className={styles.shortcuts} role="group" aria-label="Quick dates in IST">
      <span>Dates (IST)</span>
      {([1, 7, 30] as const).map((days) => (
        <button key={days} type="button" onClick={() => apply(days)}>
          {days === 1 ? "Today" : `Last ${days} days`}
        </button>
      ))}
      <button type="button" onClick={() => apply(null)}>Clear dates</button>
      <span className={styles.hint}><kbd>/</kbd> Focus search</span>
    </div>
  );
}
