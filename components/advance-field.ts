import type { KeyboardEvent } from "react";

// Limit Enter navigation to data-entry panels. Search, dialogs with custom
// shortcuts, multiline text, IME composition and action buttons stay native.
export function advanceField(event: KeyboardEvent) {
  const input = event.target;
  if (event.key !== "Enter" || event.defaultPrevented || event.nativeEvent.isComposing ||
      event.altKey || event.metaKey || event.ctrlKey || event.shiftKey ||
      !(input instanceof HTMLInputElement || input instanceof HTMLSelectElement) ||
      input.matches('[type=checkbox],[type=radio],[type=file],[type=submit],[type=button],[type=search],[role=combobox]')) return;
  const panel = input.closest("[data-entry], form.op-panel, form.trip-create-form, form.drawer-section-stack, form.access-invite-form, .workspace-preferences form");
  if (!panel || input.closest(".order-filters") || input.matches('[name="q"]')) return;
  event.preventDefault();
  if (event.repeat || !input.reportValidity()) return;
  const fields = Array.from(panel.querySelectorAll<HTMLElement>("input,select,textarea"))
    .filter(el => !el.matches(":disabled,[readonly],[type=hidden],[type=file],[type=button],[type=submit],[type=reset]") &&
      el.tabIndex >= 0 && el.getClientRects().length && getComputedStyle(el).visibility !== "hidden" && !el.closest("[inert]"));
  const index = fields.indexOf(input);
  if (index < 0) return;
  const next = fields[index + 1] ?? panel.querySelector<HTMLElement>('button[type=submit],button:not([type])');
  if (next && !next.matches(":disabled")) {
    next.focus({preventScroll:true});
    next.scrollIntoView({block:"nearest", inline:"nearest"});
  }
}
