"use client";

import { Circle, Loader2, Plus } from "lucide-react";
import { useMemo, useState, type MouseEvent as ReactMouseEvent } from "react";
import { storedString } from "@/lib/stored";
import { PROJECT_STATUSES, type Folder, type Member, type Project, type ProjectPatch, type ProjectStatus } from "@/lib/types";
import { cn, dayFromNumber, parseDay, PRIORITY_META, PROJECT_STATUS_META } from "@/lib/utils";
import { ProjectStatusDot } from "./fields";

// Pieces shared by the Tasks views (list, board, timeline).

export type SortKey = "due" | "priority" | "name";
export const SORT_LABEL: Record<SortKey, string> = { due: "Due date", priority: "Priority", name: "Name" };

export function comparator(sort: SortKey): (a: Project, b: Project) => number {
  const byName = (a: Project, b: Project) => a.name.localeCompare(b.name);
  const byDue = (a: Project, b: Project) => {
    if (a.due_date === b.due_date) return 0;
    if (!a.due_date) return 1;
    if (!b.due_date) return -1;
    return a.due_date.localeCompare(b.due_date);
  };
  const rank = (p: Project) => (p.priority ? PRIORITY_META[p.priority].rank : 0);
  const byPriority = (a: Project, b: Project) => rank(b) - rank(a);
  if (sort === "name") return byName;
  if (sort === "priority") return (a, b) => byPriority(a, b) || byDue(a, b) || byName(a, b);
  return (a, b) => byDue(a, b) || byPriority(a, b) || byName(a, b);
}

/** What every view gets from the Projects page. */
export interface TaskViewProps {
  /** Already filtered (Everyone / Assigned to me). */
  projects: Project[];
  folders: Folder[];
  members: Member[];
  canvasCounts: Record<string, number>;
  /** Project id → cover image URL (latest upload), when known. */
  covers?: Record<string, string>;
  now: number;
  openId: string | null;
  /** Open a project's panel (or close it if it's already open). */
  onOpen: (id: string) => void;
  onUpdate: (id: string, patch: ProjectPatch) => void;
  /** Right-click on a project (when the page supplies a menu). */
  onContextMenu?: (event: ReactMouseEvent, project: Project) => void;
  /** Create a project with some fields set (status, assignee). */
  onAdd: (name: string, status: ProjectStatus) => Promise<unknown>;
  /** Create a project with any fields set (the calendar sets a due date). */
  onCreate: (name: string, fields: ProjectPatch) => Promise<unknown>;
  projectHref: (id: string) => string;
  sort: SortKey;
  /** Which group's "Add project" field is open. */
  adding: ProjectStatus | null;
  setAdding: (status: ProjectStatus | null) => void;
}

/** Day numbers count from 1970-01-01, a Thursday; this finds the Monday on or before. */
export const mondayOf = (n: number) => n - ((((n + 3) % 7) + 7) % 7);

/** "Dec 12" for a day number. */
export const shortDate = (n: number) => parseDay(dayFromNumber(n)).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** "Dec 12", or "Dec 12 to Dec 18" for a span. */
export const rangeLabel = (start: number, end: number) => (start === end ? shortDate(start) : `${shortDate(start)} to ${shortDate(end)}`);

export function folderNameOf(folders: Folder[], id: string | null): string | undefined {
  return id ? folders.find((f) => f.id === id)?.name : undefined;
}

/** "Add project" button that turns into a name field. Enter creates, Escape closes. */
export function AddRow({
  active,
  onStart,
  onCancel,
  onSubmit,
  variant = "row",
}: {
  active: boolean;
  onStart: () => void;
  onCancel: () => void;
  onSubmit: (name: string) => Promise<unknown>;
  /** "row" sits at the bottom of a list group; "card" at the bottom of a board column. */
  variant?: "row" | "card";
}) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  if (!active) {
    return (
      <button
        type="button"
        onClick={onStart}
        className={cn(
          "flex w-full items-center gap-2 text-[12.5px] text-faint transition-colors hover:text-ink",
          variant === "row" ? "h-9 px-3.5 hover:bg-hover/70" : "h-9 rounded-lg px-2.5 hover:bg-hover",
        )}
      >
        <Plus className="size-3.5" /> Add project
      </button>
    );
  }

  const submit = async () => {
    const value = name.trim();
    if (!value || busy) return;
    setBusy(true);
    try {
      await onSubmit(value);
      setName("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className={cn(
        "flex items-center gap-2.5",
        variant === "row" ? "h-11 bg-hover/50 px-3" : "rounded-lg border border-line bg-surface px-2.5 py-2 shadow-soft",
      )}
    >
      {busy ? (
        <Loader2 className="size-4 shrink-0 animate-spin text-faint" />
      ) : (
        <Circle className="size-4 shrink-0 text-faint" strokeWidth={1.5} />
      )}
      <input
        autoFocus
        value={name}
        maxLength={120}
        placeholder="Project name, then Enter"
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") void submit();
          if (event.key === "Escape") onCancel();
        }}
        onBlur={() => {
          if (!name.trim() && !busy) onCancel();
        }}
        className="min-w-0 flex-1 bg-transparent text-[13px] outline-none placeholder:text-faint"
      />
      {variant === "row" && <span className="text-[11.5px] text-faint">Esc to close</span>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Status chips: a colour legend that also filters (Timeline and Calendar)
// ---------------------------------------------------------------------------

/**
 * Statuses a view hides (comma separated), remembered on this device under `key`.
 * `initial` is what's hidden until the person picks for themselves on this device.
 */
export function hiddenStatusesStore(key: string, initial = "") {
  return storedString<string>(key, (raw) => raw ?? initial, initial);
}

/** Pass the view's stored value, e.g. `useStatusFilter(useHiddenStatuses(), projects)`. */
export function useStatusFilter([raw, setRaw]: [string, (value: string) => void], projects: Project[]) {
  const hidden = useMemo(
    () => new Set(raw.split(",").filter((s): s is ProjectStatus => PROJECT_STATUSES.includes(s as ProjectStatus))),
    [raw],
  );
  const setHidden = (next: Set<ProjectStatus>) => setRaw([...next].join(","));
  const toggle = (status: ProjectStatus) => {
    const next = new Set(hidden);
    if (next.has(status)) next.delete(status);
    else next.add(status);
    setHidden(next);
  };
  const counts = useMemo(() => {
    const out = Object.fromEntries(PROJECT_STATUSES.map((s) => [s, 0])) as Record<ProjectStatus, number>;
    for (const p of projects) out[p.status] += 1;
    return out;
  }, [projects]);
  const shown = useMemo(() => (hidden.size ? projects.filter((p) => !hidden.has(p.status)) : projects), [hidden, projects]);
  return { hidden, setHidden, toggle, counts, shown };
}

export function StatusChips({
  hidden,
  counts,
  onToggle,
  onShowAll,
}: {
  hidden: Set<ProjectStatus>;
  counts: Record<ProjectStatus, number>;
  onToggle: (status: ProjectStatus) => void;
  onShowAll: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Show projects by status">
      {PROJECT_STATUSES.map((status) => {
        const on = !hidden.has(status);
        const label = PROJECT_STATUS_META[status].label;
        return (
          <button
            key={status}
            type="button"
            aria-pressed={on}
            title={on ? `Hide ${label.toLowerCase()} projects` : `Show ${label.toLowerCase()} projects`}
            onClick={() => onToggle(status)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-[3px] text-[12px] font-medium transition",
              on ? "border-line bg-surface text-ink shadow-soft" : "border-dashed border-line text-faint hover:text-muted",
            )}
          >
            <ProjectStatusDot status={status} className={cn(!on && "opacity-35")} />
            {label}
            <span className="font-normal text-faint tabular-nums">{counts[status]}</span>
          </button>
        );
      })}
      {hidden.size > 0 && (
        <button type="button" onClick={onShowAll} className="rounded-md px-1.5 py-0.5 text-[12px] text-muted hl">
          Show all
        </button>
      )}
    </div>
  );
}
