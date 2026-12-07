"use client";

import { useEffect, useRef, useState } from "react";
import { useFocusTrap } from "./focus-trap";

/** Where a top-bar popover sits: just under its button, right edges lined up. */
export type Anchor = { top: number; right: number };

const EDGE = 12;

function anchorOf(button: HTMLElement | null, width: number): Anchor | null {
  const rect = button?.getBoundingClientRect();
  if (!rect) return null;
  const fits = Math.min(width, window.innerWidth - EDGE * 2);
  const right = Math.max(EDGE, window.innerWidth - rect.right);
  // Lined up with the button it would run off the left edge (phones), so keep it on screen.
  return { top: rect.bottom + 8, right: Math.min(right, window.innerWidth - fits - EDGE) };
}

/** True while a dialog (e.g. Remove member?) is open over the popover, so clicks and Escape go to it. */
const modalOpen = () => !!document.querySelector('[aria-modal="true"]');

/**
 * A popover opened from a top-bar button (Invite to Collab, Notifications).
 * It's drawn at the end of the page, so Tab would never reach it: focus moves
 * in, Tab stays inside, and focus goes back to the button on close. Clicking
 * outside or Escape closes it; it follows the button on scroll and resize.
 */
export function useTopBarPopover(width = 400) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const open = !!anchor;
  useFocusTrap(panelRef, open);

  useEffect(() => {
    if (!open) return;
    const close = () => setAnchor(null);
    const follow = () => setAnchor(anchorOf(buttonRef.current, width));
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (buttonRef.current?.contains(target) || panelRef.current?.contains(target) || modalOpen()) return;
      close();
    };
    const onKey = (event: KeyboardEvent) => {
      // A menu open inside (the Member / Owner picker) closes first, on its own.
      if (event.key !== "Escape" || modalOpen() || panelRef.current?.querySelector('[role="menu"]')) return;
      close();
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    window.addEventListener("resize", follow);
    window.addEventListener("scroll", follow, true);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", follow);
      window.removeEventListener("scroll", follow, true);
    };
  }, [open, width]);

  return {
    buttonRef,
    panelRef,
    anchor,
    open,
    toggle: () => setAnchor(open ? null : anchorOf(buttonRef.current, width)),
    close: () => setAnchor(null),
  };
}
