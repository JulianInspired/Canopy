"use client";

import {
  ArrowDownUp,
  ArrowUpRight,
  CalendarDays,
  ChartGantt,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  FileText,
  Kanban,
  LayoutGrid,
  List,
  Loader2,
  Plus,
  Shapes,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { BRIEF_TEMPLATE } from "@/components/project/brief";
import { CreativeThumb } from "@/components/proof/creative-thumb";
import { Button, IconButton } from "@/components/ui/button";
import { EditableText } from "@/components/ui/editable-text";
import { Menu, MenuItem, MenuLabel, useContextMenu } from "@/components/ui/menu";
import { StatusPill } from "@/components/ui/status";
import {
  isProjectView,
  PROJECT_STATUSES,
  type AssetWithVersions,
  type Folder,
  type Member,
  type Project,
  type ProjectPatch,
  type ProjectStatus,
  type ProjectView,
} from "@/lib/types";
import { useIsPhone } from "@/lib/hooks";
import { cn, daysUntil, deadlinePaused, latestVersion, PROJECT_STATUS_META } from "@/lib/utils";
import { AssigneeSelect, DueDatePicker, PrioritySelect, ProjectStatusDot, ProjectStatusSelect, TeamSelect } from "./fields";
import { TaskBoard } from "./task-board";
import { TaskCalendar } from "./task-calendar";
import { AddRow, comparator, folderNameOf, SORT_LABEL, type SortKey, type TaskViewProps } from "./task-shared";
import { TaskTimeline } from "./task-timeline";

// The Projects page: every project in the workspace, shown as a list grouped by
// status, a board (Kanban), a timeline (Gantt), a month calendar or a gallery of
// cards with their latest upload (once the Whiteboard). Presentational only;
// MemberTasks and DemoTasks supply the data and the writes.

// ---------------------------------------------------------------------------
// Which view is showing, remembered on this device
// ---------------------------------------------------------------------------
type TaskView = ProjectView;

const VIEWS: { key: TaskView; label: string; icon: LucideIcon }[] = [
  { key: "list", label: "List", icon: List },
  { key: "board", label: "Board", icon: Kanban },
  { key: "timeline", label: "Timeline", icon: ChartGantt },
  { key: "calendar", label: "Calendar", icon: CalendarDays },
  { key: "gallery", label: "Gallery", icon: LayoutGrid },
];

/** Phones get the list and the gallery: the board, timeline and calendar need room and dragging. */
const PHONE_VIEWS: TaskView[] = ["list", "gallery"];


const VIEW_KEY = "canopy.tasks.view";
const viewListeners = new Set<() => void>();
let viewInMemory: TaskView | null = null;

function readView(): TaskView {
  if (viewInMemory) return viewInMemory;
  try {
    const stored = window.localStorage.getItem(VIEW_KEY);
    return isProjectView(stored) ? stored : "list";
  } catch {
    return "list";
  }
}

function writeView(view: TaskView) {
  viewInMemory = view;
  try {
    window.localStorage.setItem(VIEW_KEY, view);
  } catch {
    // Private mode: the choice lasts until the page reloads.
  }
  viewListeners.forEach((listener) => listener());
}

function subscribeView(listener: () => void) {
  viewListeners.add(listener);
  return () => {
    viewListeners.delete(listener);
  };
}

function useTaskView(): [TaskView, (view: TaskView) => void] {
  // The server always renders the list; the saved view takes over once hydrated.
  const view = useSyncExternalStore(subscribeView, readView, () => "list" as TaskView);
  return [view, writeView];
}

// ---------------------------------------------------------------------------
// Page shell
// ---------------------------------------------------------------------------
export interface TaskListProps {
  workspaceName?: string;
  meId: string;
  projects: Project[];
  folders: Folder[];
  members: Member[];
  /** Canvas count per project id. */
  canvasCounts: Record<string, number>;
  /** Cover image URL per project id (the latest upload), for board cards. */
  covers?: Record<string, string>;
  now: number;
  openId: string | null;
  onOpen: (id: string | null) => void;
  onUpdate: (id: string, patch: ProjectPatch) => void;
  /** Create a project with some fields already set. */
  onCreate: (name: string, fields: ProjectPatch) => Promise<unknown>;
  projectHref: (id: string) => string;
  /** Right-click menu items for a project. */
  projectMenu?: (project: Project) => ReactNode;
  /** The detail panel for the open project. */
  panel?: ReactNode;
  /** Top-right slot (account menu). */
  trailing?: ReactNode;
  /**
   * The Gallery view, if this page has one. It keeps its own filters; the
   * header's New project button opens its create dialog through `creating`.
   */
  gallery?: (props: { creating: boolean; onCreatingChange: (open: boolean) => void }) => ReactNode;
  /** Open on this view (from ?view= in a link), and remember it as usual. */
  initialView?: ProjectView;
}

export function TaskList({
  workspaceName,
  meId,
  projects,
  folders,
  members,
  canvasCounts,
  covers,
  now,
  openId,
  onOpen,
  onUpdate,
  onCreate,
  projectHref,
  projectMenu,
  panel,
  trailing,
  gallery,
  initialView,
}: TaskListProps) {
  const [savedView, setView] = useTaskView();
  const phone = useIsPhone();
  const views = VIEWS.filter((v) => (v.key !== "gallery" || !!gallery) && (!phone || PHONE_VIEWS.includes(v.key)));
  const view: TaskView = views.some((v) => v.key === savedView) ? savedView : "list";
  const [galleryCreating, setGalleryCreating] = useState(false);
  const contextMenu = useContextMenu();

  useEffect(() => {
    if (initialView) setView(initialView);
  }, [initialView, setView]);
  const [mine, setMine] = useState(false);
  const [sort, setSort] = useState<SortKey>("due");
  const [collapsed, setCollapsed] = useState<Set<ProjectStatus>>(() => new Set(["done"]));
  const [adding, setAdding] = useState<ProjectStatus | null>(null);

  const visible = useMemo(() => (mine ? projects.filter((p) => p.assignee_id === meId) : projects), [meId, mine, projects]);

  const open = visible.filter((p) => p.status !== "done" && p.due_date);
  // On-hold projects are paused on purpose, so they don't count as overdue (same rule as Fern).
  const overdue = open.filter((p) => p.status !== "on_hold" && daysUntil(p.due_date!, now) < 0).length;
  const thisWeek = open.filter((p) => {
    const d = daysUntil(p.due_date!, now);
    return d >= 0 && d <= 7;
  }).length;

  const toggle = (status: ProjectStatus) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(status)) next.delete(status);
      else next.add(status);
      return next;
    });

  const startAdding = (status: ProjectStatus) => {
    setCollapsed((current) => {
      const next = new Set(current);
      next.delete(status);
      return next;
    });
    setAdding(status);
  };

  const viewProps: TaskViewProps = {
    projects: visible,
    folders,
    members,
    canvasCounts,
    covers,
    now,
    openId,
    onOpen: (id) => onOpen(id === openId ? null : id),
    onUpdate,
    onContextMenu: projectMenu ? (event, project) => contextMenu.open(event, projectMenu(project)) : undefined,
    onAdd: (name, status) => onCreate(name, { status, ...(mine ? { assignee_id: meId } : {}) }),
    onCreate: (name, fields) => onCreate(name, { ...(mine ? { assignee_id: meId } : {}), ...fields }),
    projectHref,
    sort,
    adding,
    setAdding,
  };

  return (
    <>
      <div className={cn("transition-[padding] duration-200", !!panel && "lg:pr-[452px]")}>
        <div className={cn("relative mx-auto w-full px-4 py-5 md:px-8 md:py-10", view === "list" ? "max-w-6xl" : "max-w-[1600px]")}>
          {trailing && <div className="absolute top-5 right-6 z-30">{trailing}</div>}
          <header className="flex flex-wrap items-end justify-between gap-4">
            <div>
              {workspaceName && <p className="text-[12.5px] text-muted">{workspaceName}</p>}
              <h1 className="mt-1 text-[24px] font-semibold tracking-tight md:text-[26px]">Projects</h1>
            </div>
            <Button
              variant="primary"
              icon={<Plus className="size-4" />}
              onClick={() => (view === "gallery" ? setGalleryCreating(true) : startAdding("not_started"))}
              aria-label="New project"
            >
              <span className="max-sm:hidden">New project</span>
            </Button>
          </header>

          {/* Views highlight in Inspired Orange, like the project tabs. */}
          {views.length > 1 && (
            <nav
              aria-label="Project views"
              className="mt-5 flex items-end gap-6 border-b border-line [--color-highlight-wash:var(--color-inspired-wash)]"
            >
              {views.map((option) => {
                const active = option.key === view;
                return (
                  <button
                    key={option.key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setView(option.key)}
                    className={cn(
                      "group -mb-px border-b-2 pb-2 text-[13px] font-medium transition-colors",
                      active ? "border-inspired text-ink" : "border-transparent text-muted hover:text-ink",
                    )}
                  >
                    <span className="hl-child -mx-1.5 flex items-center gap-1.5 rounded-md px-1.5 py-0.5">
                      <option.icon className={cn("size-3.5", active && "text-inspired")} />
                      {option.label}
                    </span>
                  </button>
                );
              })}
            </nav>
          )}

          {/* The gallery brings its own filters; the other views share these. */}
          {view !== "gallery" && (
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <div className="flex rounded-lg bg-hover p-0.5">
                {[
                  { key: false, label: "Everyone" },
                  { key: true, label: "Assigned to me" },
                ].map((option) => (
                  <button
                    key={option.label}
                    type="button"
                    onClick={() => setMine(option.key)}
                    className={cn(
                      "rounded-md px-3 py-1 text-[12.5px] font-medium transition",
                      mine === option.key ? "bg-surface text-ink shadow-soft" : "text-muted hover:text-ink",
                    )}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              {(view === "list" || view === "board") && (
                <Menu
                  align="start"
                  trigger={(props) => (
                    <Button {...props} size="sm" variant="ghost" icon={<ArrowDownUp className="size-3.5" />}>
                      Sort: {SORT_LABEL[sort]}
                    </Button>
                  )}
                >
                  <MenuLabel>{view === "board" ? "Sort each column by" : "Sort each group by"}</MenuLabel>
                  {(Object.keys(SORT_LABEL) as SortKey[]).map((key) => (
                    <MenuItem key={key} onSelect={() => setSort(key)} hint={key === sort ? <Check className="size-3.5 text-ink" /> : undefined}>
                      {SORT_LABEL[key]}
                    </MenuItem>
                  ))}
                </Menu>
              )}
              <div className="ml-auto flex items-center gap-2 text-[12.5px]">
                {overdue > 0 && (
                  <span className="rounded-full bg-danger-soft px-2.5 py-0.5 font-medium text-danger">{overdue} overdue</span>
                )}
                <span className="text-muted">{thisWeek} due in the next 7 days</span>
              </div>
            </div>
          )}

          <div className="mt-5">
            {view === "list" && (
              <ListView {...viewProps} collapsed={collapsed} onToggle={toggle} />
            )}
            {view === "board" && <TaskBoard {...viewProps} />}
            {view === "timeline" && <TaskTimeline {...viewProps} />}
            {view === "calendar" && <TaskCalendar {...viewProps} />}
            {view === "gallery" && gallery?.({ creating: galleryCreating, onCreatingChange: setGalleryCreating })}
          </div>
        </div>
      </div>
      {panel}
      {contextMenu.menu}
    </>
  );
}

// ---------------------------------------------------------------------------
// List view
// ---------------------------------------------------------------------------
/** Project, assignee, due, priority, team, status, canvases. */
const COLS = "grid-cols-[minmax(220px,1fr)_72px_120px_96px_112px_132px_76px]";
/** The same columns for rows, from 768px up. Phones lay a row out in two lines instead. */
const ROW_COLS = "md:grid md:grid-cols-[minmax(220px,1fr)_72px_120px_96px_112px_132px_76px]";

function ListView({
  projects,
  folders,
  members,
  canvasCounts,
  now,
  openId,
  onOpen,
  onUpdate,
  onContextMenu,
  onAdd,
  projectHref,
  sort,
  adding,
  setAdding,
  collapsed,
  onToggle,
}: TaskViewProps & { collapsed: Set<ProjectStatus>; onToggle: (status: ProjectStatus) => void }) {
  const groups = useMemo(() => {
    const order = comparator(sort);
    return PROJECT_STATUSES.map((status) => ({
      status,
      rows: projects.filter((p) => p.status === status).sort(order),
    }));
  }, [projects, sort]);

  // No overflow clipping here: the pickers' menus must be free to spill out.
  return (
    <div className="md:min-w-[900px]">
      <div className={cn("grid gap-3 px-[13px] pb-1.5 text-[11px] font-medium tracking-wide text-faint uppercase max-md:hidden", COLS)}>
        <span>Project</span>
        <span>Assignee</span>
        <span>Due</span>
        <span>Priority</span>
        <span>Team</span>
        <span>Status</span>
        <span>Canvases</span>
      </div>

      {groups.map(({ status, rows }) => {
        const isCollapsed = collapsed.has(status);
        return (
          <section key={status} className="mt-3">
            <button
              type="button"
              onClick={() => onToggle(status)}
              className="flex items-center gap-2 rounded-md px-1 py-1.5 text-[13px] font-semibold hl"
            >
              <ChevronRight className={cn("size-3.5 text-faint transition-transform", !isCollapsed && "rotate-90")} />
              <ProjectStatusDot status={status} />
              {PROJECT_STATUS_META[status].label}
              <span className="text-[12px] font-normal text-faint tabular-nums">{rows.length}</span>
            </button>
            {!isCollapsed && (
              <div className="mt-1 rounded-xl border border-line bg-surface shadow-soft [&>:first-child]:rounded-t-[11px] [&>:last-child]:rounded-b-[11px]">
                {rows.map((project) => (
                  <TaskRow
                    key={project.id}
                    project={project}
                    folder={folderNameOf(folders, project.folder_id)}
                    members={members}
                    canvasCount={canvasCounts[project.id]}
                    now={now}
                    active={project.id === openId}
                    onOpen={() => onOpen(project.id)}
                    onUpdate={(patch) => onUpdate(project.id, patch)}
                    onContextMenu={onContextMenu && ((event) => onContextMenu(event, project))}
                    href={projectHref(project.id)}
                  />
                ))}
                <AddRow
                  active={adding === status}
                  onStart={() => setAdding(status)}
                  onCancel={() => setAdding(null)}
                  onSubmit={(name) => onAdd(name, status)}
                />
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

function TaskRow({
  project,
  folder,
  members,
  canvasCount,
  now,
  active,
  onOpen,
  onUpdate,
  onContextMenu,
  href,
}: {
  project: Project;
  folder?: string;
  members: Member[];
  canvasCount: number | undefined;
  now: number;
  active: boolean;
  onOpen: () => void;
  onUpdate: (patch: ProjectPatch) => void;
  onContextMenu?: (event: ReactMouseEvent) => void;
  href: string;
}) {
  const done = project.status === "done";
  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={active}
      onClick={onOpen}
      onContextMenu={onContextMenu}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
          event.preventDefault();
          onOpen();
        }
      }}
      className={cn(
        // Phones: name on the first line; due date, status and assignee under it.
        "flex min-h-11 cursor-pointer flex-wrap items-center gap-x-2 gap-y-1 border-b border-line-soft px-3 py-2.5 text-[13px] transition-colors outline-none focus-visible:bg-hover md:gap-3 md:py-1.5",
        ROW_COLS,
        active ? "bg-accent-soft/60" : "hover:bg-hover/70",
      )}
    >
      <div className="flex min-w-0 items-center gap-2.5 max-md:basis-full">
        <button
          type="button"
          aria-label={done ? "Mark incomplete" : "Mark complete"}
          title={done ? "Mark incomplete" : "Mark complete"}
          onClick={(event) => {
            event.stopPropagation();
            onUpdate({ status: done ? "in_progress" : "done" });
          }}
          className="shrink-0 rounded-full text-faint transition hover:text-status-approved-ink"
        >
          {done ? (
            <CheckCircle2 className="size-[18px] text-status-approved-ink" />
          ) : (
            <Circle className="size-[18px]" strokeWidth={1.5} />
          )}
        </button>
        <span className={cn("truncate font-medium max-md:text-[14.5px]", done && "text-muted line-through decoration-faint")}>{project.name}</span>
        {project.brief.trim() && <FileText className="size-3.5 shrink-0 text-faint" aria-label="Has a brief" />}
        {folder && <span className="hidden min-w-0 truncate text-[12px] text-faint xl:inline">{folder}</span>}
      </div>
      <div className="max-md:order-3 max-md:ml-auto">
        <AssigneeSelect assigneeId={project.assignee_id} members={members} onChange={(assignee_id) => onUpdate({ assignee_id })} />
      </div>
      <div className="max-md:order-1 max-md:ml-6">
        <DueDatePicker value={project.due_date} done={deadlinePaused(project.status)} now={now} onChange={(due_date) => onUpdate({ due_date })} />
      </div>
      <div className="max-md:hidden">
        <PrioritySelect priority={project.priority} onChange={(priority) => onUpdate({ priority })} />
      </div>
      <div className="max-md:hidden">
        <TeamSelect team={project.team} onChange={(team) => onUpdate({ team })} />
      </div>
      <div className="max-md:order-2">
        <ProjectStatusSelect quiet status={project.status} onChange={(status) => onUpdate({ status })} />
      </div>
      <div className="max-md:hidden">
        <Link
          href={href}
          onClick={(event) => event.stopPropagation()}
          title="Open the project's canvases"
          className="inline-flex items-center gap-1.5 rounded-md px-1 py-0.5 text-[12.5px] text-muted tabular-nums hl"
        >
          <Shapes className="size-3.5" />
          {canvasCount ?? 0}
        </Link>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Detail panel
// ---------------------------------------------------------------------------
export interface TaskPanelProps {
  project: Project;
  folderName?: string;
  members: Member[];
  now: number;
  /** The project's canvases with signed image URLs, or null while loading. */
  canvases: { assets: AssetWithVersions[]; urls: Record<string, string> } | null;
  onUpdate: (patch: ProjectPatch) => Promise<void> | void;
  onRename: (name: string) => Promise<void> | void;
  onClose: () => void;
  onNewCanvas?: () => Promise<void> | void;
  projectHref: string;
  canvasHref: (assetId: string) => string;
}

export function TaskPanel({
  project,
  folderName,
  members,
  now,
  canvases,
  onUpdate,
  onRename,
  onClose,
  onNewCanvas,
  projectHref,
  canvasHref,
}: TaskPanelProps) {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // Escape belongs to an open menu or a field being edited first.
      if (document.querySelector('[role="menu"]')) return;
      if ((event.target as HTMLElement | null)?.closest("input, textarea")) return;
      closeRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const done = project.status === "done";

  return (
    <aside
      aria-label="Project details"
      className="fixed top-3 right-3 bottom-3 z-40 flex w-[min(440px,calc(100vw-24px))] animate-pop-in flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-lift"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line-soft px-4 py-2.5">
        <Button
          size="sm"
          variant={done ? "soft" : "secondary"}
          icon={<Check className={cn("size-3.5", done && "text-status-approved-ink")} />}
          onClick={() => void onUpdate({ status: done ? "in_progress" : "done" })}
        >
          {done ? "Completed" : "Mark complete"}
        </Button>
        <div className="flex items-center gap-1">
          <Link
            href={projectHref}
            className="inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-medium text-muted hover:text-ink hl"
          >
            Open project <ArrowUpRight className="size-3.5" />
          </Link>
          <IconButton label="Close" size="sm" onClick={onClose}>
            <X className="size-4" />
          </IconButton>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-4 pb-6">
        <EditableText
          value={project.name}
          onSave={onRename}
          maxLength={120}
          className="max-w-full text-left text-[20px] leading-snug font-semibold tracking-tight"
        />
        {folderName && <p className="mt-0.5 text-[12px] text-faint">In {folderName}</p>}

        <dl className="mt-4 grid grid-cols-[88px_1fr] items-center gap-x-3 gap-y-2.5 text-[12.5px]">
          <dt className="text-muted">Status</dt>
          <dd>
            <ProjectStatusSelect status={project.status} onChange={(status) => void onUpdate({ status })} />
          </dd>
          <dt className="text-muted">Priority</dt>
          <dd>
            <PrioritySelect priority={project.priority} onChange={(priority) => void onUpdate({ priority })} />
          </dd>
          <dt className="text-muted">Assignee</dt>
          <dd className="min-w-0">
            <AssigneeSelect
              assigneeId={project.assignee_id}
              members={members}
              showName
              onChange={(assignee_id) => void onUpdate({ assignee_id })}
            />
          </dd>
          <dt className="text-muted">Team</dt>
          <dd>
            <TeamSelect team={project.team} onChange={(team) => void onUpdate({ team })} />
          </dd>
          <dt className="text-muted">Start date</dt>
          <dd>
            <DueDatePicker
              value={project.start_date}
              now={now}
              clearable
              deadline={false}
              placeholder="Start date"
              onChange={(start_date) => void onUpdate({ start_date })}
            />
          </dd>
          <dt className="text-muted">Due date</dt>
          <dd>
            <DueDatePicker value={project.due_date} done={deadlinePaused(project.status)} now={now} clearable onChange={(due_date) => void onUpdate({ due_date })} />
          </dd>
        </dl>

        <BriefField key={project.id} value={project.brief} onSave={(brief) => onUpdate({ brief })} />

        <CanvasLinks canvases={canvases} canvasHref={canvasHref} onNewCanvas={onNewCanvas} />
      </div>
    </aside>
  );
}

/** The project's brief, saved as you type (same text as the Brief tab). */
function BriefField({ value, onSave }: { value: string; onSave: (brief: string) => Promise<void> | void }) {
  const [draft, setDraft] = useState(value);
  const [state, setState] = useState<"idle" | "saving" | "saved">("idle");
  const timer = useRef<number | undefined>(undefined);
  const lastSaved = useRef(value);
  const pending = useRef<string | null>(null);
  const saveRef = useRef(onSave);
  useEffect(() => {
    saveRef.current = onSave;
  }, [onSave]);

  // Switching projects or closing the panel mid-typing still saves.
  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
      if (pending.current !== null && pending.current !== lastSaved.current) void saveRef.current(pending.current);
    },
    [],
  );

  const change = (next: string) => {
    setDraft(next);
    pending.current = next;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      if (next === lastSaved.current) return;
      setState("saving");
      try {
        await saveRef.current(next);
        lastSaved.current = next;
        if (pending.current === next) pending.current = null;
        setState("saved");
      } catch {
        setState("idle");
      }
    }, 700);
  };

  return (
    <section className="mt-6">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-[12px] font-medium tracking-wide text-faint uppercase">
          <FileText className="size-3.5" /> Brief
        </h3>
        <span className="flex items-center gap-1 text-[11.5px] text-faint">
          {state === "saving" && (
            <>
              <Loader2 className="size-3 animate-spin" /> Saving
            </>
          )}
          {state === "saved" && (
            <>
              <Check className="size-3" /> Saved
            </>
          )}
        </span>
      </div>
      <textarea
        value={draft}
        onChange={(event) => change(event.target.value)}
        placeholder="Goals, audience, deliverables, sizes, copy and brand notes: everything the designer and reviewers need."
        className="field-sizing-content mt-2 block min-h-36 w-full resize-none rounded-lg border border-line bg-canvas px-3.5 py-3 text-[13px] leading-6 text-ink outline-none transition placeholder:text-faint focus:border-[#d6d2c8] focus:bg-surface"
      />
      {!draft.trim() && (
        <Button size="sm" variant="soft" className="mt-2" onClick={() => change(BRIEF_TEMPLATE)}>
          Start from a template
        </Button>
      )}
    </section>
  );
}

function CanvasLinks({
  canvases,
  canvasHref,
  onNewCanvas,
}: {
  canvases: TaskPanelProps["canvases"];
  canvasHref: (assetId: string) => string;
  onNewCanvas?: () => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  const create = onNewCanvas
    ? async () => {
        setBusy(true);
        try {
          await onNewCanvas();
        } finally {
          setBusy(false);
        }
      }
    : undefined;

  return (
    <section className="mt-6">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-[12px] font-medium tracking-wide text-faint uppercase">
          <Shapes className="size-3.5" /> Canvases
          {canvases && <span className="font-normal tabular-nums">{canvases.assets.length}</span>}
        </h3>
        {create && (
          <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" />} loading={busy} onClick={() => void create()}>
            New canvas
          </Button>
        )}
      </div>

      {canvases === null ? (
        <div className="mt-2.5 grid grid-cols-2 gap-3">
          {[0, 1].map((n) => (
            <div key={n} className="aspect-[4/3.6] animate-pulse rounded-lg bg-hover" />
          ))}
        </div>
      ) : canvases.assets.length === 0 ? (
        <p className="mt-2.5 rounded-lg border border-dashed border-line px-4 py-6 text-center text-[12.5px] text-muted">
          No canvases yet. Start one here, or open the project to upload designs.
        </p>
      ) : (
        <div className="mt-2.5 grid grid-cols-2 gap-3">
          {canvases.assets.map((asset) => (
            <Link
              key={asset.id}
              href={canvasHref(asset.id)}
              className="group overflow-hidden rounded-lg border border-line bg-surface shadow-soft transition duration-200 hover:-translate-y-0.5 hover:shadow-lift"
            >
              <div className="relative aspect-[4/3] border-b border-line-soft bg-dots">
                <CreativeThumb
                  version={latestVersion(asset.versions)}
                  items={asset.items}
                  urls={canvases.urls}
                  alt={asset.title}
                  className="group-hover:scale-[1.02]"
                />
              </div>
              <div className="px-2.5 py-2">
                <div className="truncate text-[12.5px] font-medium">{asset.title}</div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <StatusPill status={asset.status} />
                  {asset.openComments > 0 && (
                    <span className="truncate text-[11px] text-muted">
                      {asset.openComments} open comment{asset.openComments === 1 ? "" : "s"}
                    </span>
                  )}
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </section>
  );
}
