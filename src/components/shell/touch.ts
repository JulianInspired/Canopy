"use client";

import { useEffect } from "react";

/** How long a finger has to rest, and how far it may drift, before it counts as a long-press. */
const HOLD_MS = 480;
const SLOP_PX = 10;

/**
 * Touch screens have no right-click. Holding a finger still on something for about half a
 * second sends it a `contextmenu` event, so every right-click menu in Canopy (projects,
 * canvases, requests, items on a canvas) also opens with a long-press. iPhones never send
 * that event themselves; Android Chrome does, so when its own arrives first ours stands
 * down, and when ours fired first its duplicate is dropped. Mounted once, by AppShell.
 */
export function useLongPressMenus() {
  useEffect(() => {
    let timer = 0;
    let start: { x: number; y: number; target: HTMLElement } | null = null;
    /** Set when a long-press opened a menu, so lifting the finger doesn't also click. */
    let fired = false;
    /** Until when to drop Android's own contextmenu, after ours fired. */
    let swallowUntil = 0;

    const cancel = () => {
      window.clearTimeout(timer);
      start = null;
    };

    const onDown = (event: PointerEvent) => {
      fired = false;
      if (event.pointerType !== "touch" || !event.isPrimary) return;
      const target = event.target as HTMLElement;
      // Text fields keep the phone's own press-and-hold (select, paste).
      if (target.closest("input, textarea, select, [contenteditable='true'], [data-no-long-press]")) return;
      cancel();
      start = { x: event.clientX, y: event.clientY, target };
      timer = window.setTimeout(() => {
        if (!start) return;
        fired = true;
        swallowUntil = Date.now() + 1000;
        start.target.dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, cancelable: true, view: window, clientX: start.x, clientY: start.y }),
        );
        navigator.vibrate?.(8);
        start = null;
      }, HOLD_MS);
    };

    const onMove = (event: PointerEvent) => {
      if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > SLOP_PX) cancel();
    };

    const onClick = (event: MouseEvent) => {
      if (!fired) return;
      fired = false;
      event.preventDefault();
      event.stopPropagation();
    };

    const onNativeMenu = (event: MouseEvent) => {
      if (!event.isTrusted) return;
      if (Date.now() < swallowUntil) {
        event.preventDefault();
        event.stopPropagation();
      } else if (start) {
        cancel(); // Android got there first; let its event through.
      }
    };

    document.addEventListener("pointerdown", onDown, { passive: true });
    document.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerup", cancel);
    document.addEventListener("pointercancel", cancel);
    document.addEventListener("click", onClick, true);
    document.addEventListener("contextmenu", onNativeMenu, true);
    window.addEventListener("scroll", cancel, true);
    return () => {
      cancel();
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerup", cancel);
      document.removeEventListener("pointercancel", cancel);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("contextmenu", onNativeMenu, true);
      window.removeEventListener("scroll", cancel, true);
    };
  }, []);
}
