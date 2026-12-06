// What the Ask Canopy panel and /api/assistant say to each other. The server
// answers with newline-delimited JSON, one AssistantEvent per line.

/** Where the person is and what day it is for them, sent with every message. */
export interface AssistantPageContext {
  /** The app path they have open, e.g. /projects/<id>. */
  path: string;
  /** Their local date, YYYY-MM-DD. */
  today: string;
  /** e.g. "Saturday, December 5, 2026". */
  todayLabel: string;
  timeZone: string;
  /** The workspace switcher's team filter. */
  team: string | null;
}

export type AssistantRequest =
  | { action: "send"; workspace_id: string; session_id: string | null; text: string; context: AssistantPageContext }
  | { action: "decide"; workspace_id: string; session_id: string; tool_use_id: string; approve: boolean }
  | { action: "stop"; workspace_id: string; session_id: string };

/** What a confirmed change touched, so the panel can refresh the right views. */
export type AssistantChange = { kind: "project" | "canvas"; projectId: string } | { kind: "request"; requestId: string };

export type AssistantEvent =
  /** A new chat started (or the old one expired and was replaced). */
  | { type: "session"; id: string; replaced?: boolean }
  /** Claude is working on a reply. */
  | { type: "thinking" }
  | { type: "text_start"; id: string }
  | { type: "text_delta"; id: string; text: string }
  /** The full text of a reply; replaces whatever streamed in for this id. */
  | { type: "text"; id: string; text: string }
  /** One model request ended; close any reply still streaming. */
  | { type: "model_end" }
  /** A lookup ran, e.g. "Searched projects". */
  | { type: "tool"; id: string; label: string; failed?: boolean }
  /** A change waiting for the person's Confirm or Cancel. */
  | { type: "confirm"; id: string; title: string; lines: string[] }
  | { type: "decided"; id: string; state: "done" | "cancelled" | "failed"; message: string; change?: AssistantChange }
  /** Paused until the person answers a confirmation card. */
  | { type: "waiting" }
  | { type: "done" }
  | { type: "error"; message: string; code?: AssistantErrorCode };

export type AssistantErrorCode = "not_configured" | "auth" | "rate_limited" | "budget" | "expired" | "busy" | "failed";

export const ASSISTANT_LIMITS = { message: 4000 } as const;

/** Ask Canopy is parked (2026-12-05): its buttons and ⌘J are hidden. Set to true to bring it back. */
export const ASK_CANOPY_ENABLED = false;
