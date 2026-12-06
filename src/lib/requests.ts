// Shared by the Request form (browser) and /api/requests (server), so both
// check a request the same way.

import { PROJECT_TEAMS, type ProjectTeam, type RequestAttachment, type RequestChannel, type RequestDelivery } from "@/lib/types";

export const REQUEST_LIMITS = { title: 200, details: 5000, name: 120, email: 254 } as const;

/** Reference images: how many, how big and which kinds. */
export const REQUEST_ATTACHMENTS = {
  max: 6,
  maxBytes: 10 * 1024 * 1024,
  types: { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif" } as Record<string, string>,
} as const;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === "string" && UUID.test(value);

/** Where a request's reference images live in the creatives bucket. */
export function requestFolder(workspaceId: string, requestId: string) {
  return `${workspaceId}/requests/${requestId}`;
}

/** A fresh storage path for one reference image. */
export function attachmentPath(workspaceId: string, requestId: string, type: string) {
  return `${requestFolder(workspaceId, requestId)}/${crypto.randomUUID()}.${REQUEST_ATTACHMENTS.types[type] ?? "bin"}`;
}

/** Why a file can't be attached, or null when it can. */
export function attachmentProblem(file: { name?: string; type: string; size: number }): string | null {
  const name = file.name || "That file";
  if (!REQUEST_ATTACHMENTS.types[file.type]) return `${name} isn't a PNG, JPG, WebP or GIF.`;
  if (file.size > REQUEST_ATTACHMENTS.maxBytes) return `${name} is over 10 MB.`;
  return null;
}

/** True when every attachment sits in this request's own folder. */
export function attachmentsBelongTo(attachments: RequestAttachment[], workspaceId: string, requestId: string) {
  const folder = `${requestFolder(workspaceId, requestId)}/`;
  return attachments.every((a) => a.path.startsWith(folder) && !a.path.slice(folder.length).includes("/"));
}

export interface RequestInput {
  title: string;
  details: string;
  team: ProjectTeam | null;
  needed_by: string | null;
  channel: RequestChannel;
  /** Embedded forms only: who is asking, so the team can reply. */
  name: string;
  email: string;
  /** Chosen by the form so reference images can upload before it's sent. */
  id: string | null;
  attachments: RequestAttachment[];
}

export type RequestField = keyof RequestInput;
export type ParsedRequest = { ok: true; value: RequestInput } | { ok: false; error: string; field?: RequestField };

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** Validate a request. `needContact` asks for a name and email (embedded forms). */
export function parseRequest(raw: unknown, { needContact }: { needContact: boolean }): ParsedRequest {
  const body = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const title = text(body.title);
  const details = text(body.details);
  const name = text(body.name);
  const email = text(body.email).toLowerCase();
  const team = PROJECT_TEAMS.includes(body.team as ProjectTeam) ? (body.team as ProjectTeam) : null;
  const neededBy = text(body.needed_by);
  const channel = body.channel === "email" ? "email" : body.channel === "slack" ? "slack" : null;
  const id = isUuid(body.id) ? body.id.toLowerCase() : null;
  const attachments = parseAttachments(body.attachments, id);

  if (!title) return { ok: false, field: "title", error: "Say what you need in a few words." };
  if (title.length > REQUEST_LIMITS.title) return { ok: false, field: "title", error: "Keep the title under 200 characters." };
  if (details.length > REQUEST_LIMITS.details) return { ok: false, field: "details", error: "Details are limited to 5,000 characters." };
  if (neededBy && (!DAY.test(neededBy) || Number.isNaN(Date.parse(neededBy)))) {
    return { ok: false, field: "needed_by", error: "Pick a date." };
  }
  if (!channel) return { ok: false, field: "channel", error: "Choose Slack or Email." };
  if (!attachments) return { ok: false, field: "attachments", error: "Those reference images didn't upload properly. Remove them and try again." };
  if (needContact) {
    if (!name) return { ok: false, field: "name", error: "Add your name." };
    if (name.length > REQUEST_LIMITS.name) return { ok: false, field: "name", error: "That name is too long." };
    if (!EMAIL.test(email) || email.length > REQUEST_LIMITS.email) {
      return { ok: false, field: "email", error: "Add an email the team can reply to." };
    }
  }
  return {
    ok: true,
    value: { title, details, team, needed_by: neededBy || null, channel, name: name.slice(0, REQUEST_LIMITS.name), email, id, attachments },
  };
}

/** Check the attachment list's shape; null when it's malformed. */
function parseAttachments(raw: unknown, id: string | null): RequestAttachment[] | null {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > REQUEST_ATTACHMENTS.max) return null;
  if (raw.length && !id) return null;
  const out: RequestAttachment[] = [];
  for (const item of raw) {
    const a = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    const path = typeof a.path === "string" ? a.path : "";
    const type = typeof a.type === "string" ? a.type : "";
    const size = typeof a.size === "number" ? a.size : -1;
    const dim = (v: unknown) => (typeof v === "number" && Number.isInteger(v) && v > 0 && v < 100_000 ? v : null);
    const file = path.split("/").pop() ?? "";
    const ext = REQUEST_ATTACHMENTS.types[type];
    if (!ext || !new RegExp(`^[0-9a-f-]{36}\\.${ext}$`).test(file) || !path.includes(`/requests/${id}/`)) return null;
    if (size < 0 || size > REQUEST_ATTACHMENTS.maxBytes) return null;
    out.push({ path, name: text(a.name).slice(0, 200) || "Image", type, size, width: dim(a.width), height: dim(a.height) });
  }
  return out;
}

/** What /api/requests answers. */
export type RequestResponse =
  | { ok: true; id: string; delivery: RequestDelivery }
  | { ok: false; error: string; field?: RequestField };

/**
 * Messages the form posts to the page that frames it: Canopy's request panel,
 * or a site with the embed code.
 */
export const REQUEST_FRAME_MESSAGE = "canopy-request";
export type RequestFrameMessage =
  | { type: typeof REQUEST_FRAME_MESSAGE; event: "close" }
  | { type: typeof REQUEST_FRAME_MESSAGE; event: "submitted"; id: string; delivery: RequestDelivery };

/** Window event the app fires when a request comes in or changes, so counts refresh. */
export const REQUESTS_CHANGED_EVENT = "canopy:requests-changed";
