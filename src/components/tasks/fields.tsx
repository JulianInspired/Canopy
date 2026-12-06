"use client";

import { CalendarDays, Check, ChevronDown, CircleDashed, Flag, Users, X } from "lucide-react";
import { useRef, type MouseEvent } from "react";
import { Avatar } from "@/components/ui/avatar";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import {
  PROJECT_PRIORITIES,
  PROJECT_STATUSES,
  PROJECT_TEAMS,
  type Member,
  type ProjectPriority,
  type ProjectStatus,
  type ProjectTeam,
} from "@/lib/types";
import { cn, dueTone, formatDue, PRIORITY_META, PROJECT_STATUS_META, TEAM_META } from "@/lib/utils";

// Shared pickers for the Tasks list and the Brief tab. Each one is read-only
// when no onChange is given.

const check = <Check className="size-3.5 text-ink" />;

export function memberName(member: Member | undefined): string {
  return member?.profile.full_name?.trim() || member?.profile.email || "Former member";
}

// ---------------------------------------------------------------------------
// Status
// ---------------------------------------------------------------------------
export function ProjectStatusDot({ status, className }: { status: ProjectStatus; className?: string }) {
  return <span className={cn("inline-block size-2 shrink-0 rounded-full", PROJECT_STATUS_META[status].dot, className)} />;
}

const pillClass = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] font-semibold whitespace-nowrap";

export function ProjectStatusSelect({
  status,
  onChange,
  align = "start",
}: {
  status: ProjectStatus;
  onChange?: (status: ProjectStatus) => void;
  align?: "start" | "end";
}) {
  const meta = PROJECT_STATUS_META[status];
  if (!onChange) return <span className={cn(pillClass, meta.pill)}>{meta.label}</span>;
  return (
    <Menu
      align={align}
      trigger={(props) => (
        <button
          type="button"
          {...props}
          className={cn(pillClass, "pr-1.5 transition-shadow hover:shadow-[inset_0_0_0_2px_rgba(0,0,0,0.12)]", meta.pill)}
        >
          {meta.label}
          <ChevronDown className="size-3 opacity-60" />
        </button>
      )}
    >
      {PROJECT_STATUSES.map((s) => (
        <MenuItem key={s} icon={<ProjectStatusDot status={s} />} onSelect={() => onChange(s)} hint={s === status ? check : undefined}>
          {PROJECT_STATUS_META[s].label}
        </MenuItem>
      ))}
    </Menu>
  );
}

// ---------------------------------------------------------------------------
// Priority
// ---------------------------------------------------------------------------
export function PriorityPill({ priority }: { priority: ProjectPriority }) {
  const meta = PRIORITY_META[priority];
  return <span className={cn(pillClass, "font-medium", meta.pill)}>{meta.label}</span>;
}

export function PrioritySelect({
  priority,
  onChange,
  align = "start",
}: {
  priority: ProjectPriority | null;
  onChange?: (priority: ProjectPriority | null) => void;
  align?: "start" | "end";
}) {
  const empty = (
    <span className="inline-flex items-center gap-1 text-[12.5px] text-faint">
      <Flag className="size-3.5" /> Priority
    </span>
  );
  if (!onChange) return priority ? <PriorityPill priority={priority} /> : empty;
  return (
    <Menu
      align={align}
      trigger={(props) => (
        <button
          type="button"
          {...props}
          className={cn(
            "inline-flex items-center rounded-full transition-shadow",
            priority ? "hover:shadow-[inset_0_0_0_2px_rgba(0,0,0,0.08)]" : "rounded-md px-1 py-0.5 hl",
          )}
        >
          {priority ? <PriorityPill priority={priority} /> : empty}
        </button>
      )}
    >
      {PROJECT_PRIORITIES.map((p) => (
        <MenuItem key={p} onSelect={() => onChange(p)} hint={p === priority ? check : undefined}>
          <PriorityPill priority={p} />
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem icon={<X className="size-3.5" />} onSelect={() => onChange(null)} hint={priority === null ? check : undefined}>
        No priority
      </MenuItem>
    </Menu>
  );
}

// ---------------------------------------------------------------------------
// Team
// ---------------------------------------------------------------------------
export function TeamDot({ team, className }: { team: ProjectTeam; className?: string }) {
  return <span className={cn("inline-block size-2 shrink-0 rounded-full", TEAM_META[team].dot, className)} />;
}

export function TeamPill({ team }: { team: ProjectTeam }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-hover px-2 py-0.5 text-[11.5px] font-medium whitespace-nowrap text-ink">
      <TeamDot team={team} className="size-1.5" />
      {TEAM_META[team].label}
    </span>
  );
}

export function TeamSelect({
  team,
  onChange,
  align = "start",
}: {
  team: ProjectTeam | null;
  onChange?: (team: ProjectTeam | null) => void;
  align?: "start" | "end";
}) {
  const empty = (
    <span className="inline-flex items-center gap-1 text-[12.5px] text-faint">
      <Users className="size-3.5" /> Team
    </span>
  );
  if (!onChange) return team ? <TeamPill team={team} /> : empty;
  return (
    <Menu
      align={align}
      trigger={(props) => (
        <button
          type="button"
          {...props}
          className={cn(
            "inline-flex items-center rounded-full transition-shadow",
            team ? "hover:shadow-[inset_0_0_0_2px_rgba(0,0,0,0.08)]" : "rounded-md px-1 py-0.5 hl",
          )}
        >
          {team ? <TeamPill team={team} /> : empty}
        </button>
      )}
    >
      <MenuLabel>Team</MenuLabel>
      {PROJECT_TEAMS.map((t) => (
        <MenuItem key={t} icon={<TeamDot team={t} />} onSelect={() => onChange(t)} hint={t === team ? check : undefined}>
          {TEAM_META[t].label}
        </MenuItem>
      ))}
      <MenuSeparator />
      <MenuItem icon={<X className="size-3.5" />} onSelect={() => onChange(null)} hint={team === null ? check : undefined}>
        No team
      </MenuItem>
    </Menu>
  );
}

// ---------------------------------------------------------------------------
// Assignee
// ---------------------------------------------------------------------------
export function AssigneeSelect({
  assigneeId,
  members,
  onChange,
  showName = false,
  align = "start",
}: {
  assigneeId: string | null;
  members: Member[];
  onChange?: (userId: string | null) => void;
  /** Show the name next to the avatar (detail views); the list shows the avatar only. */
  showName?: boolean;
  align?: "start" | "end";
}) {
  const current = assigneeId ? members.find((m) => m.user_id === assigneeId) : undefined;
  const face = assigneeId ? (
    <span className="inline-flex min-w-0 items-center gap-2" title={memberName(current)}>
      <Avatar profile={current?.profile} size={22} />
      {showName && <span className="truncate text-[13px] text-ink">{memberName(current)}</span>}
    </span>
  ) : (
    <span className="inline-flex items-center gap-2 text-[12.5px] text-faint" title="Unassigned">
      <CircleDashed className="size-[22px]" strokeWidth={1.25} />
      {showName && "Unassigned"}
    </span>
  );
  if (!onChange) return face;
  return (
    <Menu
      align={align}
      className="w-60"
      trigger={(props) => (
        <button type="button" {...props} className="inline-flex max-w-full items-center rounded-full p-0.5 pr-1.5 hl">
          {face}
        </button>
      )}
    >
      <MenuLabel>Assign to</MenuLabel>
      {members.map((m) => (
        <MenuItem
          key={m.user_id}
          icon={<Avatar profile={m.profile} size={18} />}
          onSelect={() => onChange(m.user_id)}
          hint={m.user_id === assigneeId ? check : undefined}
        >
          {memberName(m)}
        </MenuItem>
      ))}
      {members.length <= 1 && (
        <p className="px-2.5 py-1.5 text-[11.5px] leading-snug text-faint">Teammates show up here once they join this workspace.</p>
      )}
      <MenuSeparator />
      <MenuItem icon={<X className="size-3.5" />} onSelect={() => onChange(null)} hint={assigneeId === null ? check : undefined}>
        Unassigned
      </MenuItem>
    </Menu>
  );
}

// ---------------------------------------------------------------------------
// Due date
// ---------------------------------------------------------------------------
type PickerInput = HTMLInputElement & { showPicker?: () => void };

/** A friendly date label that opens the browser's own calendar. */
export function DueDatePicker({
  value,
  onChange,
  done = false,
  now,
  clearable = false,
  placeholder = "Due date",
  deadline = true,
}: {
  value: string | null;
  onChange?: (day: string | null) => void;
  /** Done projects never show as overdue. */
  done?: boolean;
  now: number;
  clearable?: boolean;
  placeholder?: string;
  /** Colour the date when it's close or past (due dates). Off for start dates. */
  deadline?: boolean;
}) {
  const input = useRef<PickerInput>(null);
  const label = (
    <>
      <CalendarDays className="size-3.5 shrink-0 opacity-70" />
      {value ? formatDue(value, now) : placeholder}
    </>
  );
  const tone = !value ? "text-faint" : deadline ? dueTone(value, done, now) : "text-ink";
  if (!onChange) return <span className={cn("inline-flex items-center gap-1.5 text-[12.5px]", tone)}>{label}</span>;

  const open = (event: MouseEvent) => {
    event.stopPropagation();
    const el = input.current;
    if (!el) return;
    try {
      el.showPicker?.();
    } catch {
      el.focus();
    }
  };

  return (
    <span className="group/due relative inline-flex items-center">
      <button
        type="button"
        onClick={open}
        className={cn("inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 text-[12.5px] whitespace-nowrap hl", tone)}
      >
        {label}
      </button>
      <input
        ref={input}
        type="date"
        tabIndex={-1}
        aria-label={placeholder}
        value={value ?? ""}
        onChange={(event) => onChange(event.target.value || null)}
        onClick={(event) => event.stopPropagation()}
        className="pointer-events-none absolute inset-0 opacity-0"
      />
      {clearable && value && (
        <button
          type="button"
          aria-label={`Clear ${placeholder.toLowerCase()}`}
          onClick={(event) => {
            event.stopPropagation();
            onChange(null);
          }}
          className="ml-0.5 rounded p-0.5 text-faint opacity-0 transition group-hover/due:opacity-100 pointer-coarse:opacity-100 hover:text-ink focus-visible:opacity-100"
        >
          <X className="size-3" />
        </button>
      )}
    </span>
  );
}
