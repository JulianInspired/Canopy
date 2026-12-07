"use client";

import { CalendarPlus, LocateFixed } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Button } from "@/components/ui/button";
import type { Project, ProjectPatch } from "@/lib/types";
import { cn, dayFromNumber, dayNumber, parseDay, PROJECT_STATUS_META, toDay } from "@/lib/utils";
import { AssigneeSelect, ProjectStatusDot } from "./fields";
import { AddRow, hiddenStatusesStore, mondayOf, rangeLabel, shortDate, StatusChips, useStatusFilter, type TaskViewProps } from "./task-shared";

/**
 * Statuses hidden on the timeline, remembered on this device. Completed starts
 * hidden: finished work has no bars ahead of today and would fill the first screen.
 */
const useHiddenStatuses = hiddenStatusesStore("canopy.timeline.hidden", "done");

// The Tasks timeline (Gantt): one bar per project from its start date to its
// due date. Projects without a start date start on the day they were created.
// Drag a bar to move it, drag its ends to change either date, or click an
// unscheduled row's track to give it a week.

const NAME_W = 248;
const ROW_H = 40;

type Zoom = "days" | "weeks" | "months";
const ZOOMS: Record<Zoom, { label: string; px: number; minDays: number }> = {
  days: { label: "Days", px: 40, minDays: 42 },
  weeks: { label: "Weeks", px: 16, minDays: 120 },
  months: { label: "Months", px: 5, minDays: 400 },
};

const isWeekend = (n: number) => ((((n + 3) % 7) + 7) % 7) >= 5;

/** First days of each month (or year) touching the range, as day numbers. */
function periodStarts(from: number, to: number, unit: "month" | "year"): number[] {
  const first = dayFromNumber(from);
  let y = Number(first.slice(0, 4));
  let m = unit === "year" ? 1 : Number(first.slice(5, 7));
  const out: number[] = [];
  for (;;) {
    const n = dayNumber(`${y}-${String(m).padStart(2, "0")}-01`);
    if (n > to) break;
    out.push(n);
    if (unit === "year") y += 1;
    else if (m === 12) {
      m = 1;
      y += 1;
    } else m += 1;
  }
  return out;
}

interface Span {
  project: Project;
  start: number;
  end: number;
  scheduled: boolean;
}

function spanOf(project: Project): Span {
  const created = dayNumber(toDay(new Date(project.created_at)));
  const start = project.start_date ? dayNumber(project.start_date) : created;
  if (!project.due_date) return { project, start, end: start, scheduled: false };
  const end = dayNumber(project.due_date);
  return { project, start: Math.min(start, end), end, scheduled: true };
}

interface Drag {
  id: string;
  mode: "move" | "start" | "end";
  x0: number;
  start: number;
  end: number;
  delta: number;
  moved: boolean;
}

function dragged(drag: Drag): { start: number; end: number } {
  if (drag.mode === "move") return { start: drag.start + drag.delta, end: drag.end + drag.delta };
  if (drag.mode === "start") return { start: Math.min(drag.start + drag.delta, drag.end), end: drag.end };
  return { start: drag.start, end: Math.max(drag.end + drag.delta, drag.start) };
}

export function TaskTimeline({
  projects,
  members,
  now,
  openId,
  onOpen,
  onUpdate,
  onContextMenu,
  onAdd,
  adding,
  setAdding,
}: TaskViewProps) {
  const [zoom, setZoom] = useState<Zoom>("weeks");
  const [drag, setDrag] = useState<Drag | null>(null);
  const [ghost, setGhost] = useState<{ id: string; day: number } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const px = ZOOMS[zoom].px;
  const today = dayNumber(toDay(new Date(now)));

  // Status chips: a legend for the bar colours that also filters the rows.
  const { hidden, setHidden, toggle: toggleStatus, counts: statusCounts, shown } = useStatusFilter(useHiddenStatuses(), projects);

  const { scheduled, unscheduled } = useMemo(() => {
    const spans = shown.map(spanOf);
    return {
      scheduled: spans
        .filter((s) => s.scheduled)
        .sort((a, b) => a.start - b.start || a.end - b.end || a.project.name.localeCompare(b.project.name)),
      unscheduled: spans.filter((s) => !s.scheduled).sort((a, b) => a.project.name.localeCompare(b.project.name)),
    };
  }, [shown]);

  const range = useMemo(() => {
    let lo = today;
    let hi = today;
    for (const s of scheduled) {
      lo = Math.min(lo, s.start);
      hi = Math.max(hi, s.end);
    }
    const from = mondayOf(lo - 7);
    const to = Math.max(hi + 21, from + ZOOMS[zoom].minDays - 1);
    return { from, to, days: to - from + 1 };
  }, [scheduled, today, zoom]);

  const width = range.days * px;
  const xOf = (n: number) => (n - range.from) * px;

  // Open on today (and again after a zoom change). When an edit moves the
  // range's first day, shift the scroll so the chart doesn't jump.
  const pendingToday = useRef(true);
  const anchor = useRef<{ from: number; px: number } | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (pendingToday.current) {
      pendingToday.current = false;
      el.scrollLeft = Math.max(0, (today - range.from) * px - (el.clientWidth - NAME_W) / 3);
    } else if (anchor.current && anchor.current.from !== range.from && anchor.current.px === px) {
      el.scrollLeft += (anchor.current.from - range.from) * px;
    }
    anchor.current = { from: range.from, px };
  });

  const goToToday = () => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTo({ left: Math.max(0, xOf(today) - (el.clientWidth - NAME_W) / 3), behavior: "smooth" });
  };

  const changeZoom = (next: Zoom) => {
    if (next === zoom) return;
    pendingToday.current = true;
    setZoom(next);
  };

  // Header: months (years when zoomed out) on top, days / weeks / months below.
  const top = useMemo(() => {
    const unit = zoom === "months" ? "year" : "month";
    const starts = periodStarts(range.from, range.to, unit);
    return starts.map((n, i) => {
      const from = Math.max(n, range.from);
      const to = (starts[i + 1] ?? range.to + 1) - 1;
      const date = parseDay(dayFromNumber(n));
      const wide = (to - from + 1) * px > 110;
      const label =
        unit === "year"
          ? String(date.getFullYear())
          : date.toLocaleDateString(undefined, wide ? { month: "long", year: "numeric" } : { month: "short" });
      return { key: n, left: (from - range.from) * px, width: (to - from + 1) * px, label };
    });
  }, [px, range.from, range.to, zoom]);

  const ticks = useMemo(() => {
    const out: { n: number; label: string; weekend: boolean }[] = [];
    if (zoom === "days") {
      for (let n = range.from; n <= range.to; n++) out.push({ n, label: String(Number(dayFromNumber(n).slice(8))), weekend: isWeekend(n) });
    } else if (zoom === "weeks") {
      for (let n = range.from; n <= range.to; n += 7) out.push({ n, label: shortDate(n), weekend: false });
    } else {
      for (const n of periodStarts(range.from, range.to, "month")) {
        if (n >= range.from) out.push({ n, label: parseDay(dayFromNumber(n)).toLocaleDateString(undefined, { month: "short" }), weekend: false });
      }
    }
    return out;
  }, [range.from, range.to, zoom]);

  // Weekends shaded (the range always starts on a Monday).
  const shading: CSSProperties =
    zoom === "months"
      ? {}
      : {
          backgroundImage: `repeating-linear-gradient(90deg, transparent 0 ${5 * px}px, rgb(31 31 30 / 0.028) ${5 * px}px ${7 * px}px)`,
        };

  /** The day under the pointer on a row's track. */
  const dayAt = (event: { clientX: number; currentTarget: HTMLElement }) =>
    range.from + Math.floor((event.clientX - event.currentTarget.getBoundingClientRect().left) / px);

  const commit = (span: Span, d: Drag) => {
    const next = dragged(d);
    const patch: ProjectPatch = {};
    if (d.mode !== "end" && next.start !== span.start) patch.start_date = dayFromNumber(next.start);
    if (d.mode !== "start" && next.end !== span.end) patch.due_date = dayFromNumber(next.end);
    if (Object.keys(patch).length) onUpdate(span.project.id, patch);
  };

  const renderRow = (span: Span) => {
    const { project } = span;
    const active = project.id === openId;
    const done = project.status === "done";
    const live = drag?.id === project.id ? dragged(drag) : span;
    const barWidth = Math.max((live.end - live.start + 1) * px, 6);
    // Rough text width at 12px: names that won't fit sit beside the bar instead.
    const labelInside = barWidth >= project.name.length * 6.3 + 22;
    const overdue = span.scheduled && !done && span.end < today;
    const showGhost = !span.scheduled && ghost?.id === project.id && !drag;

    return (
      <div
        key={project.id}
        className="group/row flex"
        style={{ height: ROW_H }}
        onContextMenu={onContextMenu && ((event) => !drag && onContextMenu(event, project))}
      >
        <div
          className={cn(
            "sticky left-0 z-10 flex shrink-0 items-center gap-2 border-r border-b border-line-soft pr-2 pl-3",
            active ? "bg-accent-soft" : "bg-surface group-hover/row:bg-canvas",
          )}
          style={{ width: NAME_W }}
        >
          <ProjectStatusDot status={project.status} />
          <button
            type="button"
            onClick={() => onOpen(project.id)}
            className={cn(
              "min-w-0 flex-1 truncate rounded px-1 py-0.5 text-left text-[13px] font-medium hl",
              done && "text-muted line-through decoration-faint",
            )}
          >
            {project.name}
          </button>
          <AssigneeSelect assigneeId={project.assignee_id} members={members} />
        </div>

        <div
          className={cn(
            "relative border-b border-line-soft",
            active ? "bg-accent-soft/30" : "group-hover/row:bg-canvas/60",
            !span.scheduled && "cursor-copy",
          )}
          style={{ width }}
          onPointerMove={
            span.scheduled
              ? undefined
              : (event) => {
                  if (drag) return;
                  const day = dayAt(event);
                  if (ghost?.id !== project.id || ghost.day !== day) setGhost({ id: project.id, day });
                }
          }
          onPointerLeave={span.scheduled ? undefined : () => setGhost((g) => (g?.id === project.id ? null : g))}
          onClick={
            span.scheduled
              ? undefined
              : (event) => {
                  const day = dayAt(event);
                  onUpdate(project.id, { start_date: dayFromNumber(day), due_date: dayFromNumber(day + 6) });
                  setGhost(null);
                }
          }
        >
          {span.scheduled && (
            <div
              role="button"
              tabIndex={0}
              aria-label={`${project.name}, ${rangeLabel(span.start, span.end)}. Arrow keys move it by a day; Shift changes the due date.`}
              title={rangeLabel(live.start, live.end)}
              onPointerDown={(event) => {
                if (event.button !== 0) return;
                const edge = (event.target as HTMLElement).dataset.edge;
                event.currentTarget.setPointerCapture(event.pointerId);
                setDrag({
                  id: project.id,
                  mode: edge === "start" || edge === "end" ? edge : "move",
                  x0: event.clientX,
                  start: span.start,
                  end: span.end,
                  delta: 0,
                  moved: false,
                });
              }}
              onPointerMove={(event) => {
                if (!drag || drag.id !== project.id) return;
                const dx = event.clientX - drag.x0;
                const delta = Math.round(dx / px);
                const moved = drag.moved || Math.abs(dx) > 3;
                if (delta !== drag.delta || moved !== drag.moved) setDrag({ ...drag, delta, moved });
              }}
              onPointerUp={() => {
                if (!drag || drag.id !== project.id) return;
                setDrag(null);
                if (drag.moved) commit(span, drag);
                else onOpen(project.id);
              }}
              onPointerCancel={() => setDrag(null)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onOpen(project.id);
                } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                  event.preventDefault();
                  const step = event.key === "ArrowLeft" ? -1 : 1;
                  if (event.shiftKey) onUpdate(project.id, { due_date: dayFromNumber(Math.max(span.start, span.end + step)) });
                  else onUpdate(project.id, { start_date: dayFromNumber(span.start + step), due_date: dayFromNumber(span.end + step) });
                }
              }}
              className={cn(
                "group/bar absolute top-[7px] flex h-[26px] touch-none items-center rounded-md text-[12px] font-medium shadow-soft outline-none select-none focus-visible:ring-2 focus-visible:ring-inspired",
                PROJECT_STATUS_META[project.status].pill,
                done && "opacity-60",
                active ? "ring-2 ring-inspired ring-offset-1" : overdue && "ring-2 ring-danger/70 ring-offset-1",
                drag?.id === project.id ? "z-[4] cursor-grabbing shadow-lift" : "z-[2] cursor-grab",
              )}
              style={{ left: xOf(live.start), width: barWidth }}
            >
              {barWidth >= 24 && (
                <span
                  data-edge="start"
                  className="absolute inset-y-0 left-0 w-2 cursor-ew-resize rounded-l-md bg-black/10 opacity-0 transition-opacity group-hover/bar:opacity-100"
                />
              )}
              {labelInside && <span className="pointer-events-none truncate px-2.5">{project.name}</span>}
              {barWidth >= 24 && (
                <span
                  data-edge="end"
                  className="absolute inset-y-0 right-0 w-2 cursor-ew-resize rounded-r-md bg-black/10 opacity-0 transition-opacity group-hover/bar:opacity-100"
                />
              )}
              {!labelInside && (
                <span className="pointer-events-none absolute left-full ml-2 text-[12px] font-medium whitespace-nowrap text-muted">
                  {project.name}
                </span>
              )}
              {drag?.id === project.id && drag.moved && (
                <span className="pointer-events-none absolute -top-7 left-0 rounded-md bg-ink px-1.5 py-0.5 text-[11px] whitespace-nowrap text-white shadow-lift">
                  {rangeLabel(live.start, live.end)}
                </span>
              )}
            </div>
          )}

          {showGhost && ghost && (
            <div
              className="pointer-events-none absolute top-[7px] z-[2] flex h-[26px] items-center gap-1 overflow-hidden rounded-md border border-dashed border-inspired bg-inspired-wash/40 px-2 text-[11.5px] font-medium whitespace-nowrap text-accent-ink"
              style={{ left: xOf(ghost.day), width: 7 * px }}
            >
              <CalendarPlus className="size-3.5 shrink-0" />
              {7 * px >= 100 && `Schedule ${rangeLabel(ghost.day, ghost.day + 6)}`}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button size="sm" variant="secondary" icon={<LocateFixed className="size-3.5" />} onClick={goToToday}>
          Today
        </Button>
        <div className="flex rounded-lg bg-hover p-0.5" role="group" aria-label="Zoom">
          {(Object.keys(ZOOMS) as Zoom[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={zoom === key}
              onClick={() => changeZoom(key)}
              className={cn(
                "rounded-md px-3 py-1 text-[12.5px] font-medium transition",
                zoom === key ? "bg-surface text-ink shadow-soft" : "text-muted hover:text-ink",
              )}
            >
              {ZOOMS[key].label}
            </button>
          ))}
        </div>
        <span className="mx-1 hidden h-5 w-px bg-line sm:block" aria-hidden />
        <StatusChips hidden={hidden} counts={statusCounts} onToggle={toggleStatus} onShowAll={() => setHidden(new Set())} />
      </div>

      <div
        ref={scroller}
        className="relative max-h-[calc(100dvh-18rem)] min-h-64 overflow-auto rounded-xl border border-line bg-surface shadow-soft"
      >
        <div className="relative" style={{ width: NAME_W + width }}>
          {/* Header */}
          <div className="sticky top-0 z-20 flex border-b border-line bg-surface">
            <div
              className="sticky left-0 z-10 flex shrink-0 items-end border-r border-line bg-surface px-4 pb-1.5 text-[11px] font-medium tracking-wide text-faint uppercase"
              style={{ width: NAME_W }}
            >
              Project
            </div>
            <div className="relative h-[52px]" style={{ width }}>
              {top.map((segment) => (
                <div
                  key={segment.key}
                  className="absolute top-0 h-6 border-l border-line-soft"
                  style={{ left: segment.left, width: segment.width }}
                >
                  <span className="sticky inline-block px-2 pt-1 text-[12px] font-semibold whitespace-nowrap" style={{ left: NAME_W }}>
                    {segment.label}
                  </span>
                </div>
              ))}
              {ticks.map((tick) => {
                const isToday = zoom === "days" && tick.n === today;
                return (
                  <div
                    key={tick.n}
                    className={cn(
                      "absolute top-6 flex h-7 items-center border-l border-line-soft text-[11.5px] whitespace-nowrap tabular-nums",
                      zoom === "days" ? "justify-center" : "pl-1.5",
                      tick.weekend ? "text-faint" : "text-muted",
                    )}
                    style={{ left: xOf(tick.n), width: zoom === "days" ? px : undefined }}
                  >
                    <span className={cn(isToday && "rounded-full bg-inspired px-1.5 py-px font-semibold text-white")}>{tick.label}</span>
                  </div>
                );
              })}
              {zoom !== "days" && (
                <span
                  className="absolute bottom-0 size-2 -translate-x-1/2 translate-y-1/2 rounded-full bg-inspired"
                  style={{ left: xOf(today) + px / 2 }}
                  title="Today"
                />
              )}
            </div>
          </div>

          {/* Body */}
          <div className="relative">
            <div className="pointer-events-none absolute inset-y-0" style={{ left: NAME_W, width, ...shading }}>
              {ticks.map((tick) => (
                <div key={tick.n} className="absolute inset-y-0 border-l border-line-soft" style={{ left: xOf(tick.n) }} />
              ))}
              <div className="absolute inset-y-0 z-[1] w-0.5 -translate-x-1/2 bg-inspired" style={{ left: xOf(today) + px / 2 }} />
            </div>

            {scheduled.map(renderRow)}

            {unscheduled.length > 0 && (
              <>
                <div className="flex h-8 items-end border-b border-line-soft bg-canvas-deep/60">
                  <span
                    className="sticky left-0 px-4 pb-1.5 text-[11px] font-medium tracking-wide whitespace-nowrap text-faint uppercase"
                  >
                    No due date <span className="ml-1 font-normal tracking-normal normal-case">Click a row&apos;s timeline to schedule it</span>
                  </span>
                </div>
                {unscheduled.map(renderRow)}
              </>
            )}

            {shown.length === 0 && (
              <div className="sticky left-0 px-4 py-10 text-[13px] text-muted" style={{ width: "min(100%, 480px)" }}>
                {projects.length === 0 ? (
                  "No projects to show yet."
                ) : (
                  <>
                    No projects with the statuses you picked.{" "}
                    <button type="button" onClick={() => setHidden(new Set())} className="font-medium text-ink underline-offset-2 hover:underline">
                      Show all
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <p className="mt-2 text-right text-[12px] text-faint">Drag a bar to move it, or drag its ends to change the dates.</p>
      <div className="mt-1 overflow-hidden rounded-lg">
        <AddRow
          active={adding === "not_started"}
          onStart={() => setAdding("not_started")}
          onCancel={() => setAdding(null)}
          onSubmit={(name) => {
            // New projects start as Not started; make sure they're not hidden.
            if (hidden.has("not_started")) setHidden(new Set([...hidden].filter((s) => s !== "not_started")));
            return onAdd(name, "not_started");
          }}
        />
      </div>
    </div>
  );
}
