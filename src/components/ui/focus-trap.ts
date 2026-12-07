"use client";

import { useEffect, useRef, type RefObject } from "react";

// Keyboard focus for pop-ups (dialogs, viewers, popovers), the way the WAI-ARIA
// dialog pattern asks:
// - on open, focus moves into the pop-up (unless something in it already took
//   focus, like an autoFocus field);
// - Tab and Shift+Tab cycle inside it, and focus that wanders out (tabbing out
//   of an iframe, say) is brought back;
// - on close, focus goes back to whatever had it before, usually the button
//   that opened it.
// Pop-ups can stack (a confirm over the Share dialog): only the top one traps
// focus and handles Escape.

const FOCUSABLE = [
  "a[href]",
  "button:not([disabled])",
  'input:not([disabled]):not([type="hidden"])',
  "select:not([disabled])",
  "textarea:not([disabled])",
  "iframe",
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(",");

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.getClientRects().length > 0 && !el.closest("[inert]") && getComputedStyle(el).visibility !== "hidden",
  );
}

/**
 * The last focus move: where it went and where it came from. A field with
 * autoFocus takes focus as the pop-up mounts, before the trap starts, so this
 * is how the trap still knows what had focus before (the button that opened it).
 */
let lastMove: { to: Element; from: Element | null } | null = null;
if (typeof document !== "undefined") {
  document.addEventListener(
    "focusin",
    (event) => {
      if (event.target instanceof Element) lastMove = { to: event.target, from: event.relatedTarget instanceof Element ? event.relatedTarget : null };
    },
    true,
  );
}

function focusBefore(root: HTMLElement): HTMLElement | null {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body) return null;
  if (!root.contains(active)) return active;
  const from = lastMove && root.contains(lastMove.to) ? lastMove.from : null;
  return from instanceof HTMLElement && !root.contains(from) ? from : null;
}

/** Open pop-ups, oldest first. */
const stack: symbol[] = [];
const isTop = (id: symbol) => stack[stack.length - 1] === id;

/** Elements focus may visit without being pulled back: menus opened from inside, which render elsewhere. */
const outsideButAllowed = (el: Element) => !!el.closest('[role="menu"], [data-focus-trap-allow]');

interface FocusTrapOptions {
  /** Called on Escape when this is the top pop-up (and no menu inside it is open). Leave out if the pop-up handles Escape itself. */
  onEscape?: () => void;
  /** Move focus in on open. Off when the pop-up places focus itself (the Request form's iframe). */
  autoFocus?: boolean;
  /** Give focus back on close. Off when the pop-up does that itself. */
  restoreFocus?: boolean;
}

export function useFocusTrap(
  ref: RefObject<HTMLElement | null>,
  active: boolean,
  { onEscape, autoFocus = true, restoreFocus = true }: FocusTrapOptions = {},
) {
  const escape = useRef(onEscape);
  useEffect(() => {
    escape.current = onEscape;
  });

  useEffect(() => {
    const root = ref.current;
    if (!active || !root) return;
    const id = Symbol("pop-up");
    stack.push(id);
    const previous = focusBefore(root);

    // The first field or button, skipping a header ✕ so typing can start straight away.
    const first = () =>
      root.querySelector<HTMLElement>("[data-autofocus]") ?? focusables(root).find((el) => !el.hasAttribute("data-dialog-close")) ?? root;

    if (autoFocus && !root.contains(document.activeElement)) first().focus({ preventScroll: true });

    const onKey = (event: KeyboardEvent) => {
      if (!isTop(id)) return;
      if (event.key === "Escape") {
        // An open menu inside closes first, on its own.
        if (!escape.current || event.defaultPrevented || root.querySelector('[role="menu"]')) return;
        event.preventDefault();
        escape.current();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables(root);
      if (!items.length) {
        event.preventDefault();
        root.focus({ preventScroll: true });
        return;
      }
      const head = items[0];
      const tail = items[items.length - 1];
      const current = document.activeElement;
      if (!current || !root.contains(current)) {
        event.preventDefault();
        (event.shiftKey ? tail : head).focus();
      } else if (event.shiftKey && (current === head || current === root)) {
        event.preventDefault();
        tail.focus();
      } else if (!event.shiftKey && current === tail) {
        event.preventDefault();
        head.focus();
      }
    };

    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as Element | null;
      if (!isTop(id) || !target || root.contains(target) || outsideButAllowed(target)) return;
      first().focus({ preventScroll: true });
    };

    document.addEventListener("keydown", onKey);
    document.addEventListener("focusin", onFocusIn);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("focusin", onFocusIn);
      const at = stack.indexOf(id);
      if (at >= 0) stack.splice(at, 1);
      // Only if focus was still in the pop-up (or lost with it): never pull it from where someone clicked.
      const now = document.activeElement;
      const lost = !now || now === document.body || root.contains(now);
      if (restoreFocus && lost && previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [active, autoFocus, ref, restoreFocus]);
}
