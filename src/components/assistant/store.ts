"use client";

// Ask Canopy's chat, kept outside React so a reply keeps streaming while the
// person moves between pages (the sidebar pages and the full-screen canvas use
// different layouts, which remount their components). One chat per workspace,
// remembered for the browser tab in sessionStorage.

import { useSyncExternalStore } from "react";
import { announceAssistantChange } from "@/lib/assistant/changes";
import type { AssistantErrorCode, AssistantEvent, AssistantPageContext, AssistantRequest } from "@/lib/assistant/protocol";

export type ConfirmState = "pending" | "saving" | "done" | "cancelled" | "failed";

export type ChatItem =
  | { kind: "user"; id: string; text: string }
  | { kind: "reply"; id: string; text: string; streaming: boolean }
  | { kind: "tool"; id: string; label: string; failed?: boolean }
  | { kind: "confirm"; id: string; title: string; lines: string[]; state: ConfirmState; message?: string }
  | { kind: "notice"; id: string; text: string; tone: "info" | "error"; code?: AssistantErrorCode };

export interface ChatState {
  open: boolean;
  workspaceId: string | null;
  sessionId: string | null;
  items: ChatItem[];
  /** thinking/streaming: a reply is on its way. waiting: a change needs Confirm or Cancel. */
  status: "idle" | "thinking" | "streaming" | "waiting";
}

const STORAGE_PREFIX = "canopy.assistant.";
const KEEP_ITEMS = 120;

let state: ChatState = { open: false, workspaceId: null, sessionId: null, items: [], status: "idle" };
const listeners = new Set<() => void>();
/** Bumped by New chat or a workspace switch, so a stream still running is ignored. */
let generation = 0;
let saveTimer: number | undefined;

function set(next: Partial<ChatState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(save, 400);
}

function save() {
  if (!state.workspaceId) return;
  try {
    window.sessionStorage.setItem(
      STORAGE_PREFIX + state.workspaceId,
      JSON.stringify({ sessionId: state.sessionId, items: state.items.slice(-KEEP_ITEMS) }),
    );
  } catch {
    // Storage full or blocked; the chat still works for this page.
  }
}

function restore(workspaceId: string): Pick<ChatState, "sessionId" | "items"> {
  try {
    const raw = window.sessionStorage.getItem(STORAGE_PREFIX + workspaceId);
    if (!raw) return { sessionId: null, items: [] };
    const saved = JSON.parse(raw) as { sessionId?: string | null; items?: ChatItem[] };
    const items = (saved.items ?? []).flatMap<ChatItem>((item) => {
      // A reload mid-reply leaves half a message; keep what arrived.
      if (item.kind === "reply") return item.text ? [{ ...item, streaming: false }] : [];
      if (item.kind === "confirm" && item.state === "saving") return [{ ...item, state: "pending" }];
      return [item];
    });
    return { sessionId: saved.sessionId ?? null, items };
  } catch {
    return { sessionId: null, items: [] };
  }
}

const localId = () => `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

function update(id: string, change: (item: ChatItem) => ChatItem | null) {
  set({ items: state.items.flatMap((item) => (item.id === id ? (change(item) ?? []) : [item])) });
}

function push(item: ChatItem) {
  set({ items: [...state.items, item] });
}

// ---------------------------------------------------------------------------
// Reading the server's events
// ---------------------------------------------------------------------------
function apply(event: AssistantEvent) {
  switch (event.type) {
    case "session":
      set({ sessionId: event.id });
      if (event.replaced) push({ kind: "notice", id: localId(), tone: "info", text: "The last chat ended, so this is a new one." });
      return;
    case "thinking":
      set({ status: "thinking" });
      return;
    case "text_start":
    case "text_delta": {
      const text = event.type === "text_delta" ? event.text : "";
      if (state.items.some((item) => item.id === event.id)) {
        update(event.id, (item) => (item.kind === "reply" ? { ...item, text: item.text + text, streaming: true } : item));
      } else push({ kind: "reply", id: event.id, text, streaming: true });
      set({ status: "streaming" });
      return;
    }
    case "text":
      if (state.items.some((item) => item.id === event.id)) {
        update(event.id, (item) => (item.kind === "reply" ? (event.text ? { ...item, text: event.text, streaming: false } : null) : item));
      } else if (event.text) push({ kind: "reply", id: event.id, text: event.text, streaming: false });
      return;
    case "model_end":
      set({
        items: state.items.flatMap((item) =>
          item.kind === "reply" && item.streaming ? (item.text ? [{ ...item, streaming: false }] : []) : [item],
        ),
        status: "thinking",
      });
      return;
    case "tool":
      push({ kind: "tool", id: event.id, label: event.label, failed: event.failed });
      return;
    case "confirm":
      if (state.items.some((item) => item.id === event.id)) return;
      push({ kind: "confirm", id: event.id, title: event.title, lines: event.lines, state: "pending" });
      return;
    case "decided":
      update(event.id, (item) => (item.kind === "confirm" ? { ...item, state: event.state, message: event.message } : item));
      if (event.state === "done" && event.change) announceAssistantChange(event.change);
      return;
    case "waiting":
      set({ status: "waiting" });
      return;
    case "done":
      set({ status: "idle" });
      return;
    case "error":
      push({ kind: "notice", id: localId(), tone: "error", text: event.message, code: event.code });
      set({ status: "idle" });
      return;
  }
}

async function call(body: AssistantRequest) {
  const mine = generation;
  const live = () => mine === generation;
  try {
    const response = await fetch("/api/assistant", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!response.body) throw new Error("no body");
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (!live()) {
        void reader.cancel();
        return;
      }
      if (value) buffer += value;
      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) apply(JSON.parse(line) as AssistantEvent);
      }
      if (done) break;
    }
    if (buffer.trim()) apply(JSON.parse(buffer) as AssistantEvent);
  } catch {
    if (live()) push({ kind: "notice", id: localId(), tone: "error", text: "Lost the connection to Ask Canopy. Check your network and try again." });
  }
  if (!live()) return;
  // Anything still marked as on its way didn't make it.
  if (state.status === "thinking" || state.status === "streaming") {
    set({
      status: state.items.some((item) => item.kind === "confirm" && item.state === "pending") ? "waiting" : "idle",
      items: state.items.map((item) => (item.kind === "reply" && item.streaming ? { ...item, streaming: false } : item)),
    });
  }
}

// ---------------------------------------------------------------------------
// What the panel calls
// ---------------------------------------------------------------------------
export const assistant = {
  getState: () => state,

  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },

  /** Switches to the chat for this workspace. */
  setWorkspace(workspaceId: string | null) {
    if (workspaceId === state.workspaceId) return;
    save();
    generation++;
    set({ workspaceId, ...(workspaceId ? restore(workspaceId) : { sessionId: null, items: [] }), status: "idle" });
  },

  setOpen(open: boolean) {
    if (open !== state.open) set({ open });
  },

  toggle() {
    set({ open: !state.open });
  },

  send(text: string, context: AssistantPageContext) {
    const trimmed = text.trim();
    if (!trimmed || !state.workspaceId || state.status !== "idle" || hasPendingConfirm()) return false;
    push({ kind: "user", id: localId(), text: trimmed });
    set({ status: "thinking" });
    void call({ action: "send", workspace_id: state.workspaceId, session_id: state.sessionId, text: trimmed, context });
    return true;
  },

  decide(id: string, approve: boolean) {
    const item = state.items.find((i) => i.id === id);
    if (!item || item.kind !== "confirm" || item.state !== "pending" || !state.workspaceId || !state.sessionId) return;
    update(id, (i) => (i.kind === "confirm" ? { ...i, state: approve ? "saving" : "cancelled" } : i));
    set({ status: "thinking" });
    void call({ action: "decide", workspace_id: state.workspaceId, session_id: state.sessionId, tool_use_id: id, approve });
  },

  stop() {
    if (!state.workspaceId || !state.sessionId) return;
    const before = generation;
    void fetch("/api/assistant", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "stop", workspace_id: state.workspaceId, session_id: state.sessionId } satisfies AssistantRequest),
    }).catch(() => {});
    // The reply's own stream normally ends right after; don't leave the panel stuck if it doesn't.
    window.setTimeout(() => {
      if (before === generation && (state.status === "thinking" || state.status === "streaming")) {
        generation++;
        set({ status: "idle", items: state.items.map((i) => (i.kind === "reply" && i.streaming ? { ...i, streaming: false } : i)) });
      }
    }, 8000);
  },

  newChat() {
    generation++;
    set({ sessionId: null, items: [], status: "idle" });
  },
};

export function hasPendingConfirm(items = state.items) {
  return items.some((item) => item.kind === "confirm" && (item.state === "pending" || item.state === "saving"));
}

export function useAssistant(): ChatState {
  return useSyncExternalStore(assistant.subscribe, assistant.getState, () => SERVER_STATE);
}

const SERVER_STATE: ChatState = { open: false, workspaceId: null, sessionId: null, items: [], status: "idle" };
