"use client";

import { useEffect, useRef } from "react";

// Keep the comparison in memory. Never persist a customer's draft in browser storage.
export function useDraftWarning(snapshot: string) {
  const initial = useRef(snapshot);
  const saved = useRef(false);
  const dirty = snapshot !== initial.current;
  useEffect(() => {
    if (!dirty) return;

    function beforeUnload(event: BeforeUnloadEvent) {
      if (saved.current) return;
      event.preventDefault();
      event.returnValue = true;
    }
    function followLink(event: MouseEvent) {
      if (saved.current || event.defaultPrevented || event.button !== 0 ||
          event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element && event.target.closest("a[href]");
      if (!(link instanceof HTMLAnchorElement) || link.hasAttribute("download") ||
          (link.target && link.target !== "_self")) return;
      const url = new URL(link.href);
      if (url.origin !== location.origin ||
          (url.pathname === location.pathname && url.search === location.search)) return;
      if (!window.confirm("Discard unsaved changes and leave this form?")) {
        event.preventDefault();
        event.stopPropagation();
      }
    }

    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", followLink, true);
    return () => {
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", followLink, true);
    };
  }, [dirty]);

  return { dirty, markSaved: () => { saved.current = true; } };
}
