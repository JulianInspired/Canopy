"use client";

import { ChevronLeft, ChevronRight, LocateFixed, Loader2, Plus } from "lucide-react";
import { useMemo, useRef, useState, type DragEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Button, IconButton } from "@/components/ui/button";
import { Menu, MenuItem, MenuLabel } from "@/components/ui/menu";
import type { Project, ProjectPatch } from "@/lib/types";
import { cn, dayFromNumber, dayNumber, parseDay, PROJECT_STATUS_META, toDay } from "@/lib/utils";
import { ProjectStatusDot } from "./fields";
import { AddRow, hiddenStatusesStore, mondayOf, rangeLabel, StatusChips, useStatusFilter, type TaskViewProps } from "./task-shared";

// The Tasks calendar: a month grid, Monday first. Each project is a bar from
// its start date to its due date (just the due date when it has no start).
// Drag a bar to another day to move it, drop projects from the "No due date"
// tray onto a day to schedule them, or use + on a day to add one due then.

/** Statuses hidden on the calendar, remembered on this device. */
const useHiddenStatuses = hiddenStatusesStore("canopy.calendar.hidden");

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const HEAD_H = 30;
const LANE_H = 24;
/** Bars shown per week before the rest fold into "+N more". */
const LANES = 3;
const MORE_H = 22;
const WEEK_H = HEAD_H + LANES * LANE_H + MORE_H;

/** First day of the month holding day `n`, moved `offset` months. */
function monthStart(n: number, offset = 0): number {
  const date = parseDay(dayFromNumber(n));
  return dayNumber(toDay(new Date(date.getFullYear(), date.getMonth() + offset, 1)));
}

const longDate = (n: number) =>
  parseDay(dayFromNumber(n)).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

interface Item {
  project: Project;
  start: number;
  end: number;
}

interface Segment {
  item: Item;
  lane: number;
  /** Columns 0 (Monday) to 6 (Sunday) this week. */
  from: number;
  to: number;
}

/** Stack the week's bars into lanes, earliest and longest first. */
function layoutWeek(items: Item[], w0: number) {
  const segments: Segment[] = [];
  const laneEnds: number[] = [];
  for (const item of items) {
    if (item.end < w0 || item.start > w0 + 6) continue;
    const from = Math.max(item.start, w0) - w0;
    const to = Math.min(item.end, w0 + 6) - w0;
    let lane = laneEnds.findIndex((end) => end < from);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(to);
    } else laneEnds[lane] = to;
    segments.push({ item, lane, from, to });
  }
  const byDay = Array.from({ length: 7 }, (_, col) =>
    segments.filter((s) => s.from <= col && s.to >= col).sort((a, b) => a.lane - b.lane),
  );
  return { segments, byDay };
}

/** A project being dragged; `grab` is the day under the pointer when it was picked up (null from the tray). */
interface Drag {
  id: string;
  grab: number | null;
  start: number;
  end: number;
}

export function TaskCalendar({ projects, now, openId, onOpen, onUpdate, onContextMenu, onAdd, onCreate, adding, setAdding }: TaskViewProps) {
  const today = dayNumber(toDay(new Date(now)));
  const [month, setMonth] = useState(() => monthStart(today));
  const [drag, setDrag] = useState<Drag | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const [trayOver, setTrayOver] = useState(false);
  const [addingDay, setAddingDay] = useState<number | null>(null);
  /** Where the pointer went down on a bar: dragstart only fires once it has moved, sometimes a day away. */
  const pressX = useRef<number | null>(null);

  const { hidden, setHidden, toggle, counts, shown } = useStatusFilter(useHiddenStatuses(), projects);
  const unhideNotStarted = () => {
    if (hidden.has("not_started")) setHidden(new Set([...hidden].filter((s) => s !== "not_started")));
  };

  const { items, undated } = useMemo(() => {
    const items: Item[] = [];
    const undated: Project[] = [];
    for (const project of shown) {
      if (!project.due_date) {
        undated.push(project);
        continue;
      }
      const end = dayNumber(project.due_date);
      const start = project.start_date ? Math.min(dayNumber(project.start_date), end) : end;
      items.push({ project, start, end });
    }
    items.sort((a, b) => a.start - b.start || b.end - b.start - (a.end - a.start) || a.project.name.localeCompare(b.project.name));
    undated.sort((a, b) => a.name.localeCompare(b.name));
    return { items, undated };
  }, [shown]);

  const weeks = useMemo(() => {
    const first = mondayOf(month);
    const last = monthStart(month, 1) - 1;
    const out: { w0: number; segments: Segment[]; byDay: Segment[][] }[] = [];
    for (let w0 = first; w0 <= last; w0 += 7) out.push({ w0, ...layoutWeek(items, w0) });
    return out;
  }, [items, month]);

  const monthIndex = parseDay(dayFromNumber(month)).getMonth();
  const monthLabel = parseDay(dayFromNumber(month)).toLocaleDateString(undefined, { month: "long", year: "numeric" });

  // ---- moving projects ------------------------------------------------------
  /** Shift a project's dates by `delta` days (only its due date with `dueOnly`). */
  const shift = (item: Item, delta: number, dueOnly = false) => {
    if (!delta) return;
    if (dueOnly) {
      onUpdate(item.project.id, { due_date: dayFromNumber(Math.max(item.start, item.end + delta)) });
      return;
    }
    const patch: ProjectPatch = { due_date: dayFromNumber(item.end + delta) };
    if (item.project.start_date) patch.start_date = dayFromNumber(item.start + delta);
    onUpdate(item.project.id, patch);
  };

  /** Where the dragged project would land, for the highlight. */
  const preview = useMemo(() => {
    if (!drag || target === null) return null;
    if (drag.grab === null) return { start: target, end: target };
    const delta = target - drag.grab;
    return { start: drag.start + delta, end: drag.end + delta };
  }, [drag, target]);

  const endDrag = () => {
    setDrag(null);
    setTarget(null);
    setTrayOver(false);
  };

  const dropOn = (day: number) => {
    const d = drag;
    endDrag();
    if (!d) return;
    const project = projects.find((p) => p.id === d.id);
    if (!project) return;
    if (d.grab === null) {
      // From the tray: it's due that day (and can't start after it).
      const patch: ProjectPatch = { due_date: dayFromNumber(day) };
      if (project.start_date && dayNumber(project.start_date) > day) patch.start_date = dayFromNumber(day);
      onUpdate(project.id, patch);
      return;
    }
    shift({ project, start: d.start, end: d.end }, day - d.grab);
  };

  /** The day column under the pointer in a week row. */
  const dayAt = (event: DragEvent<HTMLElement>, w0: number) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return w0 + Math.min(6, Math.max(0, Math.floor(((event.clientX - rect.left) / rect.width) * 7)));
  };

  const barKeys = (event: ReactKeyboardEvent, item: Item) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onOpen(item.project.id);
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      shift(item, event.key === "ArrowLeft" ? -1 : 1, event.shiftKey);
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      shift(item, event.key === "ArrowUp" ? -7 : 7);
    }
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" icon={<LocateFixed className="size-3.5" />} onClick={() => setMonth(monthStart(today))}>
          Today
        </Button>
        <div className="flex items-center">
          <IconButton label="Previous month" size="sm" onClick={() => setMonth(monthStart(month, -1))}>
            <ChevronLeft className="size-4" />
          </IconButton>
          <IconButton label="Next month" size="sm" onClick={() => setMonth(monthStart(month, 1))}>
            <ChevronRight className="size-4" />
          </IconButton>
        </div>
        <h2 className="min-w-36 text-[15px] font-semibold tracking-tight" aria-live="polite">
          {monthLabel}
        </h2>
        <span className="mx-1 hidden h-5 w-px bg-line sm:block" aria-hidden />
        <StatusChips hidden={hidden} counts={counts} onToggle={toggle} onShowAll={() => setHidden(new Set())} />
      </div>

      {/* No overflow clipping: the "+N more" menus must be free to spill out. */}
      <div
        className="min-w-[760px] rounded-xl border border-line bg-surface shadow-soft"
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTarget(null);
        }}
      >
        <div className="grid grid-cols-7 border-b border-line">
          {WEEKDAYS.map((day, col) => (
            <div
              key={day}
              className={cn("px-2.5 py-1.5 text-[11px] font-medium tracking-wide uppercase", col >= 5 ? "text-faint" : "text-muted")}
            >
              {day}
            </div>
          ))}
        </div>

        {weeks.map(({ w0, segments, byDay }, row) => {
          const lastRow = row === weeks.length - 1;
          return (
            <div
              key={w0}
              data-week={w0}
              className={cn("relative grid grid-cols-7", !lastRow && "border-b border-line-soft")}
              style={{ height: WEEK_H }}
              onDragOver={(event) => {
                if (!drag) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                const day = dayAt(event, w0);
                if (day !== target) setTarget(day);
              }}
              onDrop={(event) => {
                if (!drag) return;
                event.preventDefault();
                dropOn(dayAt(event, w0));
              }}
            >
              {/* Day cells: date, add button, "+N more" */}
              {byDay.map((covering, col) => {
                const n = w0 + col;
                const outside = parseDay(dayFromNumber(n)).getMonth() !== monthIndex;
                const isToday = n === today;
                const inPreview = !!preview && n >= preview.start && n <= preview.end;
                const more = covering.filter((s) => s.lane >= LANES).length;
                const dayNum = Number(dayFromNumber(n).slice(8));
                return (
                  <div
                    key={n}
                    className={cn(
                      "group/day relative border-line-soft",
                      col < 6 && "border-r",
                      inPreview
                        ? "bg-accent-soft/70"
                        : outside
                          ? "bg-canvas-deep/60"
                          : col >= 5 && "bg-[rgb(31_31_30/0.022)]",
                      lastRow && col === 0 && "rounded-bl-[11px]",
                      lastRow && col === 6 && "rounded-br-[11px]",
                    )}
                  >
                    <div className="flex items-center justify-between pr-1 pl-1.5" style={{ height: HEAD_H }}>
                      <span
                        className={cn(
                          "flex h-[22px] min-w-[22px] items-center justify-center rounded-full px-1 text-[12px] tabular-nums",
                          isToday ? "bg-inspired font-semibold text-white" : outside ? "text-faint" : "text-muted",
                        )}
                      >
                        {dayNum === 1 ? parseDay(dayFromNumber(n)).toLocaleDateString(undefined, { month: "short", day: "numeric" }) : dayNum}
                      </span>
                      <button
                        type="button"
                        aria-label={`Add a project due ${longDate(n)}`}
                        title={`Add a project due ${longDate(n)}`}
                        onClick={() => setAddingDay(n)}
                        className="flex size-6 items-center justify-center rounded-md text-faint opacity-0 transition group-hover/day:opacity-100 hover:bg-surface hover:text-ink hover:shadow-soft focus-visible:opacity-100"
                      >
                        <Plus className="size-3.5" />
                      </button>
                    </div>

                    {more > 0 && (
                      <div className="absolute bottom-0.5 left-1">
                        <Menu
                          align={col >= 4 ? "end" : "start"}
                          className="w-64"
                          trigger={(props) => (
                            <button
                              type="button"
                              {...props}
                              className="rounded px-1.5 py-0.5 text-[11.5px] font-medium text-muted hover:text-ink hl"
                            >
                              +{more} more
                            </button>
                          )}
                        >
                          <MenuLabel>{longDate(n)}</MenuLabel>
                          {covering.map(({ item }) => (
                            <MenuItem
                              key={item.project.id}
                              icon={<ProjectStatusDot status={item.project.status} />}
                              hint={item.start !== item.end ? rangeLabel(item.start, item.end) : undefined}
                              onSelect={() => onOpen(item.project.id)}
                            >
                              {item.project.name}
                            </MenuItem>
                          ))}
                        </Menu>
                      </div>
                    )}

                    {addingDay === n && (
                      <DayAdd
                        onCancel={() => setAddingDay(null)}
                        onSubmit={async (name) => {
                          unhideNotStarted();
                          await onCreate(name, { status: "not_started", due_date: dayFromNumber(n) });
                          setAddingDay(null);
                        }}
                      />
                    )}
                  </div>
                );
              })}

              {/* Bars */}
              <div
                className="pointer-events-none absolute inset-x-0 grid grid-cols-7"
                style={{ top: HEAD_H, gridTemplateRows: `repeat(${LANES}, ${LANE_H}px)` }}
              >
                {segments
                  .filter((s) => s.lane < LANES)
                  .map(({ item, lane, from, to }) => {
                    const { project } = item;
                    const done = project.status === "done";
                    const active = project.id === openId;
                    const overdue = !done && item.end < today;
                    const left = item.start < w0;
                    const right = item.end > w0 + 6;
                    return (
                      <div
                        key={project.id}
                        className={cn("pointer-events-auto min-w-0 py-[2px]", left ? "pl-0" : "pl-1", right ? "pr-0" : "pr-1")}
                        style={{ gridColumn: `${from + 1} / ${to + 2}`, gridRow: lane + 1 }}
                      >
                        <div
                          role="button"
                          tabIndex={0}
                          draggable
                          aria-label={`${project.name}, ${rangeLabel(item.start, item.end)}. Arrow keys move it by a day, up and down by a week; Shift changes the due date.`}
                          title={`${project.name} · ${rangeLabel(item.start, item.end)}`}
                          onClick={() => onOpen(project.id)}
                          onKeyDown={(event) => barKeys(event, item)}
                          onContextMenu={onContextMenu && ((event) => onContextMenu(event, project))}
                          onPointerDown={(event) => {
                            pressX.current = event.clientX;
                          }}
                          onDragStart={(event) => {
                            event.dataTransfer.setData("text/plain", project.name);
                            event.dataTransfer.effectAllowed = "move";
                            const week = event.currentTarget.closest<HTMLElement>("[data-week]");
                            const rect = week?.getBoundingClientRect();
                            const x = pressX.current ?? event.clientX;
                            const col = rect ? Math.min(6, Math.max(0, Math.floor(((x - rect.left) / rect.width) * 7))) : from;
                            setDrag({ id: project.id, grab: w0 + col, start: item.start, end: item.end });
                          }}
                          onDragEnd={endDrag}
                          className={cn(
                            "flex h-full cursor-grab items-center rounded-md px-2 text-[11.5px] font-medium shadow-soft outline-none select-none focus-visible:ring-2 focus-visible:ring-inspired",
                            PROJECT_STATUS_META[project.status].pill,
                            left && "rounded-l-none",
                            right && "rounded-r-none",
                            done && "opacity-60",
                            active ? "ring-2 ring-inspired ring-offset-1" : overdue && "ring-2 ring-danger/70 ring-offset-1",
                            drag?.id === project.id && "opacity-40",
                          )}
                        >
                          <span className={cn("truncate", done && "line-through")}>{project.name}</span>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
          );
        })}
      </div>

      <p className="mt-2 text-right text-[12px] text-faint">Drag a bar to another day to move it, or use + on a day to add a project due then.</p>

      {/* Projects without a due date: drag onto a day to schedule, or drop a bar here to clear its dates. */}
      <section
        aria-label="No due date"
        onDragOver={(event) => {
          if (!drag || drag.grab === null) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
          setTarget(null);
          setTrayOver(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setTrayOver(false);
        }}
        onDrop={(event) => {
          if (!drag || drag.grab === null) return;
          event.preventDefault();
          const id = drag.id;
          endDrag();
          onUpdate(id, { start_date: null, due_date: null });
        }}
        className={cn(
          "mt-3 min-w-[760px] rounded-xl border p-3 transition-colors",
          trayOver ? "border-[#cfc9bd] bg-hover" : "border-line-soft bg-canvas-deep",
        )}
      >
        <header className="flex flex-wrap items-baseline gap-x-2 px-1 pb-2">
          <h3 className="text-[11px] font-medium tracking-wide text-faint uppercase">No due date</h3>
          <span className="text-[12px] text-faint tabular-nums">{undated.length}</span>
          <span className="ml-auto text-[12px] text-faint">Drag onto a day to schedule. Drop a bar here to clear its dates.</span>
        </header>
        {undated.length === 0 ? (
          <p className="px-1 text-[12.5px] text-muted">
            {shown.length === 0 && projects.length > 0 ? "No projects with the statuses you picked." : "Every project has a due date."}
          </p>
        ) : (
          <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto p-0.5">
            {undated.map((project) => (
              <div
                key={project.id}
                role="button"
                tabIndex={0}
                draggable
                onClick={() => onOpen(project.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onOpen(project.id);
                  }
                }}
                onContextMenu={onContextMenu && ((event) => onContextMenu(event, project))}
                onDragStart={(event) => {
                  event.dataTransfer.setData("text/plain", project.name);
                  event.dataTransfer.effectAllowed = "move";
                  setDrag({ id: project.id, grab: null, start: 0, end: 0 });
                }}
                onDragEnd={endDrag}
                className={cn(
                  "inline-flex max-w-64 cursor-grab items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-[12px] font-medium shadow-soft outline-none select-none hover:border-[#d6d2c8] focus-visible:ring-2 focus-visible:ring-inspired",
                  project.id === openId && "ring-2 ring-inspired",
                  drag?.id === project.id && "opacity-40",
                )}
              >
                <ProjectStatusDot status={project.status} />
                <span className={cn("truncate", project.status === "done" && "text-muted line-through")}>{project.name}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="mt-1 overflow-hidden rounded-lg">
        <AddRow
          active={adding === "not_started"}
          onStart={() => setAdding("not_started")}
          onCancel={() => setAdding(null)}
          onSubmit={(name) => {
            // New projects start as Not started; make sure they're not hidden.
            unhideNotStarted();
            return onAdd(name, "not_started");
          }}
        />
      </div>
    </div>
  );
}

/** Name field over a day cell: Enter adds a project due that day, Escape closes. */
function DayAdd({ onSubmit, onCancel }: { onSubmit: (name: string) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    const value = name.trim();
    if (!value || busy) return;
    setBusy(true);
    try {
      await onSubmit(value);
    } catch {
      setBusy(false);
    }
  };

  return (
    <div
      className="absolute inset-x-1 z-[3] flex h-7 items-center gap-1.5 rounded-md border border-inspired bg-surface px-2 shadow-lift"
      style={{ top: HEAD_H }}
    >
      {busy && <Loader2 className="size-3.5 shrink-0 animate-spin text-faint" />}
      <input
        autoFocus
        value={name}
        maxLength={120}
        placeholder="Project name, then Enter"
        aria-label="New project name"
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter") void submit();
          if (event.key === "Escape") onCancel();
        }}
        onBlur={() => {
          if (!name.trim() && !busy) onCancel();
        }}
        className="min-w-0 flex-1 bg-transparent text-[12px] outline-none placeholder:text-faint"
      />
    </div>
  );
}
