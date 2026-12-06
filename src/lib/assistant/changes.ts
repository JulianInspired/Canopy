"use client";

import { REQUESTS_CHANGED_EVENT } from "@/lib/requests";
import type { AssistantChange } from "./protocol";

/** Fired in this window after Ask Canopy saves a change the person confirmed. */
export const ASSISTANT_CHANGED_EVENT = "canopy:assistant-changed";

export function announceAssistantChange(change: AssistantChange) {
  window.dispatchEvent(new CustomEvent<AssistantChange>(ASSISTANT_CHANGED_EVENT, { detail: change }));
  if (change.kind === "request") window.dispatchEvent(new Event(REQUESTS_CHANGED_EVENT));
}

/** Calls `onChange` for each change Ask Canopy saves. Returns the cleanup. */
export function onAssistantChange(onChange: (change: AssistantChange) => void) {
  const listener = (event: Event) => onChange((event as CustomEvent<AssistantChange>).detail);
  window.addEventListener(ASSISTANT_CHANGED_EVENT, listener);
  return () => window.removeEventListener(ASSISTANT_CHANGED_EVENT, listener);
}
