"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";

// Keep the comparison in memory. Never persist a customer's draft in browser storage.
export function useDraftWarning(snapshot: string) {
  const pathname = usePathname();
  const search = useSearchParams();
  const initial = useRef(snapshot);
  const saved = useRef(false);
  const dirty = snapshot !== initial.current;
  useEffect(() => {
    if (!dirty) return;

    const message = "Discard unsaved changes and leave this form?";
    const editor = new URL(location.href);
    const editorState = history.state;
    const entry = window.navigation?.currentEntry;

    function leavesEditor(url: URL) {
      return url.pathname !== editor.pathname || url.search !== editor.search;
    }

    // Ask before the router sees a traversal, while the editor is still mounted.
    let approved = false;
    function navigate(event: NavigateEvent) {
      approved = false;
      if (saved.current || event.navigationType !== "traverse" ||
          !event.destination.sameDocument || !event.cancelable ||
          !leavesEditor(new URL(event.destination.url))) return;
      approved = window.confirm(message);
      if (!approved) event.preventDefault();
    }

    // Fallback for browsers without cancellable navigation events.
    // Intercept before the router unmounts the editor. The URL has already moved.
    function traverse(event: Event) {
      if (saved.current || approved || !leavesEditor(new URL(location.href))) return;
      if (window.confirm(message)) return;
      event.preventDefault();
      const current = window.navigation?.currentEntry;
      if (entry && current && entry.index >= 0 && entry.index !== current.index) {
        history.go(entry.index - current.index);
      } else {
        history.pushState(editorState, "", editor.href);
      }
    }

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
      if (!window.confirm(message)) {
        event.preventDefault();
        event.stopPropagation();
      }
    }

    window.navigation?.addEventListener("navigate", navigate);
    window.addEventListener("avon:before-history-restore", traverse);
    window.addEventListener("beforeunload", beforeUnload);
    document.addEventListener("click", followLink, true);
    return () => {
      window.navigation?.removeEventListener("navigate", navigate);
      window.removeEventListener("avon:before-history-restore", traverse);
      window.removeEventListener("beforeunload", beforeUnload);
      document.removeEventListener("click", followLink, true);
    };
  }, [dirty, pathname, search]);

  return { dirty, markSaved: () => { saved.current = true; } };
}
