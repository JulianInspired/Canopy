import type {
  AssetStatus,
  AssetVersion,
  Comment,
  CommentThread,
  Project,
  ProjectPatch,
  ProjectPriority,
  ProjectStatus,
  ProjectTeam,
  SharePermission,
} from "@/lib/types";

/** Join class names, skipping falsy values. */
export function cn(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}

/**
 * Only allow same-origin relative redirects (prevents open redirects).
 * The path is parsed the way a browser would, because browsers drop tabs and
 * newlines and read `\` as `/`: `/\t/evil.com` looks like a path but goes to
 * evil.com. What comes back is the parsed path, so it can't change on the way.
 */
export function safeNextPath(next: string | null | undefined, fallback = "/home"): string {
  if (!next?.startsWith("/")) return fallback;
  const base = "http://canopy.invalid";
  let url: URL;
  try {
    url = new URL(next, base);
  } catch {
    return fallback;
  }
  const path = url.pathname + url.search + url.hash;
  // `/.//evil.com` parses to the path `//evil.com`, which would leave the site later.
  if (url.origin !== base || path.startsWith("//")) return fallback;
  return path;
}

/** Bright status palette: solid fill pills with a readable label color. */
export const STATUS_META: Record<AssetStatus, { label: string; dot: string; pill: string; ink: string }> = {
  draft: {
    label: "Draft",
    dot: "bg-status-draft",
    pill: "bg-status-draft text-status-draft-on",
    ink: "text-status-draft-ink",
  },
  in_review: {
    label: "In Review",
    dot: "bg-status-review",
    pill: "bg-status-review text-status-review-on",
    ink: "text-status-review-ink",
  },
  changes_requested: {
    label: "Changes Requested",
    dot: "bg-status-changes",
    pill: "bg-status-changes text-status-changes-on",
    ink: "text-status-changes-ink",
  },
  blocked: {
    label: "Blocked",
    dot: "bg-status-blocked",
    pill: "bg-status-blocked text-status-blocked-on",
    ink: "text-status-blocked-ink",
  },
  approved: {
    label: "Approved",
    dot: "bg-status-approved",
    pill: "bg-status-approved text-status-approved-on",
    ink: "text-status-approved-ink",
  },
};

/**
 * Project statuses share the canvas palette, so a colour means the same thing
 * everywhere (the full key is in globals.css): light grey not started, yellow
 * underway, blue in review, dark grey paused, green done.
 */
export const PROJECT_STATUS_META: Record<ProjectStatus, { label: string; dot: string; pill: string }> = {
  // Not started is a quiet grey: nothing is wrong yet, so it shouldn't look like an alert.
  not_started: { label: "Not started", dot: "bg-status-idle", pill: "bg-status-idle text-status-idle-on" },
  in_progress: { label: "In progress", dot: "bg-status-draft", pill: "bg-status-draft text-status-draft-on" },
  in_review: { label: "In review", dot: "bg-status-review", pill: "bg-status-review text-status-review-on" },
  // On hold is paused on purpose, not broken, so it's a darker grey rather than alarm red.
  on_hold: { label: "On hold", dot: "bg-status-paused", pill: "bg-status-paused text-status-paused-on" },
  done: { label: "Completed", dot: "bg-status-approved", pill: "bg-status-approved text-status-approved-on" },
};

/**
 * Teams get a coloured dot each. Marketing is Inspired Orange and Operations
 * yellow by choice. They share hues with statuses, so a team only ever shows as
 * a small dot beside its name (or the sidebar's lettered badge), never as a
 * filled pill, and can't be mistaken for one.
 * `on` is the text colour for a letter drawn on the team colour (the sidebar's
 * team badge): light colours need dark text.
 */
export const TEAM_META: Record<ProjectTeam, { label: string; dot: string; hex: string; on: string }> = {
  retail: { label: "Retail", dot: "bg-[#2f8f83]", hex: "#2f8f83", on: "text-white" },
  ecomm: { label: "EComm", dot: "bg-[#5867dd]", hex: "#5867dd", on: "text-white" },
  operations: { label: "Operations", dot: "bg-[#f5c400]", hex: "#f5c400", on: "text-ink" },
  marketing: { label: "Marketing", dot: "bg-inspired", hex: "#e5682e", on: "text-white" },
  catman: { label: "Cat. Man", dot: "bg-[#ff69b4]", hex: "#ff69b4", on: "text-ink" },
};

/**
 * Priorities are drawn as signal bars (PriorityIcon), not colours, so yellow
 * and orange only ever mean a status. `rank` also counts the lit bars.
 */
export const PRIORITY_META: Record<ProjectPriority, { label: string; rank: number }> = {
  urgent: { label: "Urgent", rank: 4 },
  high: { label: "High", rank: 3 },
  medium: { label: "Medium", rank: 2 },
  low: { label: "Low", rank: 1 },
};

/** A YYYY-MM-DD date as a local calendar day (never shifted by time zones). */
export function parseDay(day: string): Date {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

export function toDay(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Whole days from today to `day` (negative = overdue). */
export function daysUntil(day: string, now: number = Date.now()): number {
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return Math.round((parseDay(day).getTime() - today.getTime()) / 86_400_000);
}

/** "Today", "Tomorrow", "Yesterday", "Dec 12", or "Jan 8, 2027" outside this year. */
export function formatDue(day: string, now: number = Date.now()): string {
  const diff = daysUntil(day, now);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  const date = parseDay(day);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) });
}

/**
 * Keep a project's start on or before its due date. The field being changed
 * wins; the other one moves to match it.
 */
export function withDateOrder(project: Pick<Project, "start_date" | "due_date"> | undefined, patch: ProjectPatch): ProjectPatch {
  if (!project) return patch;
  const start = "start_date" in patch ? patch.start_date : project.start_date;
  const due = "due_date" in patch ? patch.due_date : project.due_date;
  if (!start || !due || start <= due) return patch;
  return "due_date" in patch ? { ...patch, start_date: due } : { ...patch, due_date: start };
}

/** Whole-day number for a YYYY-MM-DD date (UTC based, so daylight saving never shifts it). */
export function dayNumber(day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  return Math.round(Date.UTC(y, (m || 1) - 1, d || 1) / 86_400_000);
}

export function dayFromNumber(n: number): string {
  const date = new Date(n * 86_400_000);
  const pad = (v: number) => String(v).padStart(2, "0");
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/**
 * Completed and on-hold projects never show their due date as late or close:
 * nothing is expected of them right now (the same rule Fern and the overdue
 * counts use). Pass this as `done` to dueTone and DueDatePicker.
 */
export function deadlinePaused(status: ProjectStatus): boolean {
  return status === "done" || status === "on_hold";
}

/** Text colour for a due date: red when overdue, orange when due within two days. */
export function dueTone(day: string | null, done: boolean, now: number = Date.now()): string {
  if (!day || done) return "text-muted";
  const diff = daysUntil(day, now);
  if (diff < 0) return "text-danger font-medium";
  if (diff <= 1) return "text-accent-ink font-medium";
  return "text-ink";
}

export const PERMISSION_LABEL: Record<SharePermission, string> = {
  view: "View only",
  comment: "Can comment",
  approve: "Can approve",
};

const PERMISSION_RANK: Record<SharePermission, number> = { view: 0, comment: 1, approve: 2 };

export function permissionAtLeast(have: SharePermission, need: SharePermission): boolean {
  return PERMISSION_RANK[have] >= PERMISSION_RANK[need];
}

export function latestVersion(versions: AssetVersion[]): AssetVersion | undefined {
  return versions.reduce<AssetVersion | undefined>(
    (latest, v) => (!latest || v.version_number > latest.version_number ? v : latest),
    undefined,
  );
}

export function displayName(profile: { full_name: string | null } | null | undefined): string {
  return profile?.full_name?.trim() || "Someone";
}

export function initials(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

export function timeAgo(iso: string, now: number = Date.now()): string {
  const seconds = Math.round((new Date(iso).getTime() - now) / 1000);
  const abs = Math.abs(seconds);
  if (abs < 45) return "just now";
  if (abs < 3600) return rtf.format(Math.round(seconds / 60), "minute");
  if (abs < 86400) return rtf.format(Math.round(seconds / 3600), "hour");
  if (abs < 86400 * 7) return rtf.format(Math.round(seconds / 86400), "day");
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes) return "";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value < 10 && unit > 0 ? 1 : 0)} ${units[unit]}`;
}

/** Group flat comments into pin threads, ordered by pin number. */
export function buildThreads(comments: Comment[]): CommentThread[] {
  const roots = comments.filter((c) => !c.parent_id);
  const replies = new Map<string, Comment[]>();
  for (const c of comments) {
    if (!c.parent_id) continue;
    const list = replies.get(c.parent_id) ?? [];
    list.push(c);
    replies.set(c.parent_id, list);
  }
  return roots
    .sort((a, b) => (a.pin_number ?? 0) - (b.pin_number ?? 0))
    .map((root) => ({
      root,
      replies: (replies.get(root.id) ?? []).sort((a, b) => a.created_at.localeCompare(b.created_at)),
    }));
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function errorMessage(error: unknown, fallback = "Something went wrong"): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "object" && error && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  return fallback;
}

export function fileBaseName(name: string): string {
  return name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "Untitled";
}
