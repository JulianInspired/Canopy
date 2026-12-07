"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { dragHasFiles, extractImageFiles } from "@/lib/upload";

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/**
 * Global Cmd/Ctrl+V: hands pasted image files (screenshots, frames copied from
 * Figma/Photoshop) to `onFiles`. Ignores pastes into text fields.
 */
export function useImagePaste(onFiles: (files: File[]) => void, enabled = true) {
  const callback = useRef(onFiles);
  useEffect(() => {
    callback.current = onFiles;
  }, [onFiles]);

  useEffect(() => {
    if (!enabled) return;
    const onPaste = (event: ClipboardEvent) => {
      if (isEditableTarget(event.target)) return;
      const files = extractImageFiles(event.clipboardData);
      if (files.length === 0) return;
      event.preventDefault();
      callback.current(files);
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [enabled]);
}

/**
 * Window-level file drag tracking. Returns whether files are being dragged over
 * the page; dropping anywhere not handled by a more specific target calls `onFiles`.
 */
export function useWindowFileDrop(onFiles: (files: File[]) => void, enabled = true): boolean {
  const [dragging, setDragging] = useState(false);
  const depth = useRef(0);
  const callback = useRef(onFiles);
  useEffect(() => {
    callback.current = onFiles;
  }, [onFiles]);

  useEffect(() => {
    if (!enabled) return;
    const onEnter = (event: DragEvent) => {
      if (!dragHasFiles(event)) return;
      depth.current += 1;
      setDragging(true);
    };
    const onLeave = (event: DragEvent) => {
      if (!dragHasFiles(event)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    };
    const onOver = (event: DragEvent) => {
      if (dragHasFiles(event)) event.preventDefault();
    };
    const onDrop = (event: DragEvent) => {
      if (!dragHasFiles(event)) return;
      event.preventDefault();
      depth.current = 0;
      setDragging(false);
      if (event.defaultPrevented && (event as DragEvent & { canopyHandled?: boolean }).canopyHandled) return;
      const files = extractImageFiles(event.dataTransfer);
      if (files.length) callback.current(files);
    };
    window.addEventListener("dragenter", onEnter);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("dragover", onOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragenter", onEnter);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [enabled]);

  return dragging;
}

/** Mark a native drop event as handled so the window-level drop ignores it. */
export function markDropHandled(event: { nativeEvent: Event }) {
  (event.nativeEvent as Event & { canopyHandled?: boolean }).canopyHandled = true;
}

/** Re-render periodically so relative timestamps stay fresh. */
export function useNow(intervalMs = 60_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** Phone-sized: narrower than Tailwind's `md` (768px), where the phone shell takes over. */
const PHONE_QUERY = "(max-width: 767px)";
const subscribePhone = (onChange: () => void) => {
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
};

/**
 * True on phone-sized screens. For choices CSS can't make, like which Projects view to show;
 * use `max-md:` / `md:` classes for everything else. False while rendering on the server.
 */
export function useIsPhone(): boolean {
  return useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE_QUERY).matches, () => false);
}

/** "⌘" on Apple platforms, "Ctrl" elsewhere (resolved after hydration). */
export function useModKey(): string {
  const [key, setKey] = useState("⌘");
  useEffect(() => {
    const platform =
      (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ?? navigator.platform;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (!/mac|iphone|ipad/i.test(platform)) setKey("Ctrl");
  }, []);
  return key;
}
