"use client";

import {
  ArrowDownUp,
  CalendarClock,
  Check,
  ChevronDown,
  CircleDashed,
  Flag,
  Folder as FolderIcon,
  FolderOpen,
  ImageIcon,
  Plus,
  Search,
  SearchX,
  UserRound,
  Users,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { useWorkspace } from "@/components/providers/workspace";
import { useProjectActions } from "@/components/shell/project-actions";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { PromptDialog } from "@/components/ui/dialogs";
import { Menu, MenuItem, MenuLabel, MenuSeparator, useContextMenu } from "@/components/ui/menu";
import { EmptyState, Spinner } from "@/components/ui/misc";
import { useNow } from "@/lib/hooks";
import { PriorityLabel } from "./fields";
import { comparator, SORT_LABEL, type SortKey } from "./task-shared";
import { listProjectCovers, type ProjectCover } from "@/lib/data";
import { signPaths } from "@/lib/signed-urls";
import { storedString } from "@/lib/stored";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import {
  PROJECT_PRIORITIES,
  PROJECT_STATUSES,
  PROJECT_TEAMS,
  type Project,
  type ProjectPriority,
  type ProjectStatus,
} from "@/lib/types";
import {
  cn,
  daysUntil,
  deadlinePaused,
  displayName,
  dueTone,
  formatDue,
  PRIORITY_META,
  PROJECT_STATUS_META,
  TEAM_META,
  timeAgo,
} from "@/lib/utils";

// ---------------------------------------------------------------------------
// Filters, remembered on this device
// ---------------------------------------------------------------------------
type Due = "overdue" | "week" | "fortnight" | "none";
type BoardSort = "activity" | SortKey;

interface Filters {
  /** "open" is everything that isn't Completed. */
  status: "" | "open" | ProjectStatus;
  /** "me", "none" (unassigned) or a person's id. */
  assignee: string;
  priority: "" | "none" | ProjectPriority;
  due: "" | Due;
  /** "none" (unfiled) or a folder id. */
  folder: string;
  sort: BoardSort;
}

const NO_FILTERS: Filters = { status: "", assignee: "", priority: "", due: "", folder: "", sort: "activity" };

const DUE_LABEL: Record<Due, { menu: string; short: string }> = {
  overdue: { menu: "Overdue", short: "Overdue" },
  week: { menu: "Due in the next 7 days", short: "Next 7 days" },
  fortnight: { menu: "Due in the next 2 weeks", short: "Next 2 weeks" },
  none: { menu: "No due date", short: "No date" },
};

const BOARD_SORT_LABEL: Record<BoardSort, string> = { activity: "Recent activity", ...SORT_LABEL };

const has = (record: object, key: string) => Object.prototype.hasOwnProperty.call(record, key);

function parseFilters(raw: string): Filters {
  try {
    const saved = JSON.parse(raw) as Record<string, unknown>;
    const str = (key: keyof Filters) => (typeof saved[key] === "string" ? (saved[key] as string) : "");
    const status = str("status");
    const priority = str("priority");
    const due = str("due");
    const sort = str("sort");
    return {
      status: status === "open" || (PROJECT_STATUSES as string[]).includes(status) ? (status as Filters["status"]) : "",
      assignee: str("assignee"),
      priority: priority === "none" || (PROJECT_PRIORITIES as string[]).includes(priority) ? (priority as Filters["priority"]) : "",
      due: has(DUE_LABEL, due) ? (due as Due) : "",
      folder: str("folder"),
      sort: has(BOARD_SORT_LABEL, sort) ? (sort as BoardSort) : "activity",
    };
  } catch {
    return NO_FILTERS;
  }
}

const useSavedFilters = storedString<string>("canopy.whiteboard.filters", (raw) => raw ?? "", "");

// ---------------------------------------------------------------------------
// Gallery
// ---------------------------------------------------------------------------
/**
 * The Projects page's Gallery view (once the Whiteboard): every project as a
 * card with its latest upload, with its own filters. The page header's New
 * project button opens the same dialog, so `creating` lives with the page.
 */
export function TaskGallery({ creating, onCreatingChange }: { creating: boolean; onCreatingChange: (open: boolean) => void }) {
  const actions = useProjectActions();
  const contextMenu = useContextMenu();
  const ws = useWorkspace();
  const router = useRouter();
  const now = useNow();
  const [covers, setCovers] = useState<Record<string, ProjectCover>>({});
  const [urls, setUrls] = useState<Record<string, string>>({});
  // Cards are sized by whether a project has an image, so wait for the first answer before laying them out.
  const [coversReady, setCoversReady] = useState(false);
  const setCreating = onCreatingChange;
  const [query, setQuery] = useState("");
  const [savedFilters, saveFilters] = useSavedFilters();

  const projectKey = ws.visibleProjects.map((p) => p.id).join(",");

  useEffect(() => {
    if (!projectKey) return;
    let cancelled = false;
    const db = getSupabaseBrowser();
    (async () => {
      const result = await listProjectCovers(db, projectKey.split(","));
      const paths = Object.values(result).flatMap((c) => (c.coverPath ? [c.coverPath] : []));
      const signed = paths.length ? await signPaths(db, paths) : {};
      if (!cancelled) {
        setCovers(result);
        setUrls(signed);
        setCoversReady(true);
      }
    })().catch(() => {
      // Covers are decorative; the grid still works without them.
      if (!cancelled) setCoversReady(true);
    });
    return () => {
      cancelled = true;
    };
  }, [projectKey]);

  // A person or folder that has since left the workspace stops filtering.
  const filters = useMemo<Filters>(() => {
    const saved = savedFilters ? parseFilters(savedFilters) : NO_FILTERS;
    const knownPerson = ["", "me", "none"].includes(saved.assignee) || ws.members.some((m) => m.user_id === saved.assignee);
    const knownFolder = ["", "none"].includes(saved.folder) || ws.folders.some((f) => f.id === saved.folder);
    return { ...saved, assignee: knownPerson ? saved.assignee : "", folder: knownFolder ? saved.folder : "" };
  }, [savedFilters, ws.members, ws.folders]);

  const setFilter = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    saveFilters(JSON.stringify({ ...filters, [key]: value }));

  const search = query.trim().toLowerCase();
  const filterCount =
    [filters.status, filters.assignee, filters.priority, filters.due, filters.folder].filter(Boolean).length + (ws.team ? 1 : 0);
  const narrowed = filterCount > 0 || search.length > 0;

  const clearFilters = () => {
    saveFilters(JSON.stringify({ ...NO_FILTERS, sort: filters.sort }));
    setQuery("");
    if (ws.team) ws.setTeam(null);
  };

  const visible = useMemo(() => {
    const assigneeId = filters.assignee === "me" ? ws.me.id : filters.assignee;
    const folderNames = new Map(ws.folders.map((f) => [f.id, f.name.toLowerCase()]));
    const matches = (p: Project) => {
      if (search && !p.name.toLowerCase().includes(search) && !(p.folder_id && folderNames.get(p.folder_id)?.includes(search))) {
        return false;
      }
      if (filters.status === "open" ? p.status === "done" : filters.status && p.status !== filters.status) return false;
      if (assigneeId === "none" ? p.assignee_id : assigneeId && p.assignee_id !== assigneeId) return false;
      if (filters.priority === "none" ? p.priority : filters.priority && p.priority !== filters.priority) return false;
      if (filters.folder === "none" ? p.folder_id : filters.folder && p.folder_id !== filters.folder) return false;
      if (filters.due === "none") {
        if (p.due_date) return false;
      } else if (filters.due) {
        if (!p.due_date || p.status === "done") return false;
        const days = daysUntil(p.due_date, now);
        if (filters.due === "overdue" ? days >= 0 : days < 0 || days > (filters.due === "week" ? 7 : 14)) return false;
      }
      return true;
    };
    const list = ws.visibleProjects.filter(matches);
    if (filters.sort !== "activity") return list.sort(comparator(filters.sort));
    const activity = (p: Project) => covers[p.id]?.lastActivity ?? p.updated_at;
    return list.sort((a, b) => activity(b).localeCompare(activity(a)));
  }, [covers, filters, now, search, ws.folders, ws.me.id, ws.visibleProjects]);

  const people = [...ws.members]
    .filter((m) => m.user_id !== ws.me.id)
    .sort((a, b) => displayName(a.profile).localeCompare(displayName(b.profile)));
  const assigneeLabel =
    filters.assignee === "me"
      ? "You"
      : filters.assignee === "none"
        ? "Unassigned"
        : filters.assignee
          ? displayName(ws.members.find((m) => m.user_id === filters.assignee)?.profile)
          : undefined;
  const folderLabel =
    filters.folder === "none" ? "Unfiled" : filters.folder ? ws.folders.find((f) => f.id === filters.folder)?.name : undefined;
  const check = (on: boolean) => (on ? <Check className="size-3.5 text-ink" /> : undefined);
  const hasProjects = ws.visibleProjects.length > 0;

  return (
    <div>
      <section className="min-w-0">
        {(hasProjects || ws.team) && (
          <div className="mb-5 flex flex-wrap items-center gap-1.5">
            <label className="relative mr-1">
              <span className="sr-only">Search projects</span>
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-faint" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => event.key === "Escape" && setQuery("")}
                placeholder="Search projects"
                className="h-7 w-48 rounded-md border border-line bg-surface pr-2 pl-8 text-[12.5px] text-ink shadow-[inset_0_1px_1px_rgba(0,0,0,0.02)] transition-colors outline-none placeholder:text-faint focus:border-[#cfcac0] focus:ring-3 focus:ring-[#efebe4]"
              />
            </label>

            <FilterMenu
              label="Status"
              icon={<CircleDashed className="size-3.5" />}
              value={filters.status === "open" ? "Not completed" : filters.status ? PROJECT_STATUS_META[filters.status].label : undefined}
            >
              <MenuItem onSelect={() => setFilter("status", "")} hint={check(!filters.status)}>
                Any status
              </MenuItem>
              <MenuItem onSelect={() => setFilter("status", "open")} hint={check(filters.status === "open")}>
                Not completed
              </MenuItem>
              <MenuSeparator />
              {PROJECT_STATUSES.map((status) => (
                <MenuItem
                  key={status}
                  icon={<span className={cn("size-2 rounded-full", PROJECT_STATUS_META[status].dot)} />}
                  onSelect={() => setFilter("status", status)}
                  hint={check(filters.status === status)}
                >
                  {PROJECT_STATUS_META[status].label}
                </MenuItem>
              ))}
            </FilterMenu>

            <FilterMenu label="Assignee" icon={<UserRound className="size-3.5" />} value={assigneeLabel}>
              <MenuItem onSelect={() => setFilter("assignee", "")} hint={check(!filters.assignee)}>
                Anyone
              </MenuItem>
              <MenuItem
                icon={<Avatar profile={ws.me} size={18} />}
                onSelect={() => setFilter("assignee", "me")}
                hint={check(filters.assignee === "me")}
              >
                You
              </MenuItem>
              <MenuItem onSelect={() => setFilter("assignee", "none")} hint={check(filters.assignee === "none")}>
                Unassigned
              </MenuItem>
              {people.length > 0 && <MenuSeparator />}
              {people.map((m) => (
                <MenuItem
                  key={m.user_id}
                  icon={<Avatar profile={m.profile} size={18} />}
                  onSelect={() => setFilter("assignee", m.user_id)}
                  hint={check(filters.assignee === m.user_id)}
                >
                  <span className="truncate">{displayName(m.profile)}</span>
                </MenuItem>
              ))}
            </FilterMenu>

            <FilterMenu
              label="Priority"
              icon={<Flag className="size-3.5" />}
              value={filters.priority === "none" ? "None" : filters.priority ? PRIORITY_META[filters.priority].label : undefined}
            >
              <MenuItem onSelect={() => setFilter("priority", "")} hint={check(!filters.priority)}>
                Any priority
              </MenuItem>
              <MenuSeparator />
              {PROJECT_PRIORITIES.map((priority) => (
                <MenuItem key={priority} onSelect={() => setFilter("priority", priority)} hint={check(filters.priority === priority)}>
                  <PriorityLabel priority={priority} />
                </MenuItem>
              ))}
              <MenuItem onSelect={() => setFilter("priority", "none")} hint={check(filters.priority === "none")}>
                No priority
              </MenuItem>
            </FilterMenu>

            <FilterMenu
              label="Due"
              icon={<CalendarClock className="size-3.5" />}
              value={filters.due ? DUE_LABEL[filters.due].short : undefined}
            >
              <MenuItem onSelect={() => setFilter("due", "")} hint={check(!filters.due)}>
                Any time
              </MenuItem>
              <MenuSeparator />
              {(Object.keys(DUE_LABEL) as Due[]).map((due) => (
                <MenuItem key={due} onSelect={() => setFilter("due", due)} hint={check(filters.due === due)}>
                  {DUE_LABEL[due].menu}
                </MenuItem>
              ))}
            </FilterMenu>

            {ws.folders.length > 0 && (
              <FilterMenu label="Folder" icon={<FolderIcon className="size-3.5" />} value={folderLabel}>
                <MenuItem onSelect={() => setFilter("folder", "")} hint={check(!filters.folder)}>
                  All folders
                </MenuItem>
                <MenuSeparator />
                {ws.folders.map((folder) => (
                  <MenuItem key={folder.id} onSelect={() => setFilter("folder", folder.id)} hint={check(filters.folder === folder.id)}>
                    <span className="truncate">{folder.name}</span>
                  </MenuItem>
                ))}
                <MenuItem onSelect={() => setFilter("folder", "none")} hint={check(filters.folder === "none")}>
                  Unfiled
                </MenuItem>
              </FilterMenu>
            )}

            <FilterMenu label="Team" icon={<Users className="size-3.5" />} value={ws.team ? TEAM_META[ws.team].label : undefined}>
              <MenuLabel>Also changes the sidebar and other pages</MenuLabel>
              <MenuItem onSelect={() => ws.setTeam(null)} hint={check(!ws.team)}>
                All teams
              </MenuItem>
              <MenuSeparator />
              {PROJECT_TEAMS.map((team) => (
                <MenuItem
                  key={team}
                  icon={<span className={cn("size-2 rounded-full", TEAM_META[team].dot)} />}
                  onSelect={() => ws.setTeam(team)}
                  hint={check(ws.team === team)}
                >
                  {TEAM_META[team].label}
                </MenuItem>
              ))}
            </FilterMenu>

            {narrowed && (
              <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} onClick={clearFilters}>
                Clear
              </Button>
            )}

            <div className="ml-auto flex items-center gap-1.5">
              <span className="text-[12.5px] text-muted tabular-nums">
                {narrowed ? `${visible.length} of ${ws.projects.length}` : visible.length} project{(narrowed ? ws.projects.length : visible.length) === 1 ? "" : "s"}
              </span>
              <Menu
                align="end"
                trigger={(props) => (
                  <Button {...props} size="sm" variant="ghost" icon={<ArrowDownUp className="size-3.5" />}>
                    {BOARD_SORT_LABEL[filters.sort]}
                  </Button>
                )}
              >
                <MenuLabel>Sort by</MenuLabel>
                {(Object.keys(BOARD_SORT_LABEL) as BoardSort[]).map((key) => (
                  <MenuItem key={key} onSelect={() => setFilter("sort", key)} hint={check(filters.sort === key)}>
                    {BOARD_SORT_LABEL[key]}
                  </MenuItem>
                ))}
              </Menu>
            </div>
          </div>
        )}

        {!hasProjects ? (
          <div className="rounded-2xl border border-dashed border-line bg-dots">
            <EmptyState
              icon={<FolderOpen className="size-5" />}
              title={ws.team ? `No ${TEAM_META[ws.team].label} projects yet` : "No projects yet"}
              description={
                ws.team
                  ? "Give a project this team from its details in the List view, or create one here."
                  : "Create a project, then drop in designs or paste a screenshot to start collecting feedback."
              }
              action={
                <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)}>
                  Create a project
                </Button>
              }
            />
          </div>
        ) : visible.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line bg-dots">
            <EmptyState
              icon={<SearchX className="size-5" />}
              title="No projects match"
              description={search ? `Nothing matches "${query.trim()}" with these filters.` : "Try loosening a filter or two."}
              action={
                <Button icon={<X className="size-4" />} onClick={clearFilters}>
                  Clear filters
                </Button>
              }
            />
          </div>
        ) : !coversReady ? (
          <div className="flex justify-center py-16">
            <Spinner className="size-5" />
          </div>
        ) : (
          (() => {
            // Projects with an image get a picture card; the rest (often most of them) get a
            // compact tile, so a screen isn't filled with empty placeholders.
            const coverUrl = (p: Project) => {
              const path = covers[p.id]?.coverPath;
              return path ? urls[path] : undefined;
            };
            const pictured = visible.filter((p) => coverUrl(p));
            const plain = visible.filter((p) => !coverUrl(p));
            const newTile = !narrowed && (
              <button
                type="button"
                onClick={() => setCreating(true)}
                className={cn(
                  "flex items-center justify-center gap-2 rounded-xl border border-dashed border-line text-[13px] text-muted transition hover:border-[#d6d2c8] hover:bg-surface hover:text-ink",
                  plain.length ? "min-h-[62px]" : "min-h-48 flex-col",
                )}
              >
                <Plus className={plain.length ? "size-4" : "size-5"} strokeWidth={1.5} />
                New project
              </button>
            );
            return (
              <div className="space-y-6">
                {pictured.length > 0 && (
                  <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-5">
                    {pictured.map((project) => (
                      <PictureCard
                        key={project.id}
                        project={project}
                        url={coverUrl(project)!}
                        cover={covers[project.id]}
                        now={now}
                        onContextMenu={(event) => contextMenu.open(event, actions.menu(project))}
                      />
                    ))}
                    {!plain.length && newTile}
                  </div>
                )}
                {(plain.length > 0 || !pictured.length) && (
                  <section>
                    {pictured.length > 0 && (
                      <h2 className="mb-2.5 flex items-center gap-2 text-[12px] font-medium tracking-wide text-faint uppercase">
                        <ImageIcon className="size-3.5" />
                        No images yet
                        <span className="font-normal tabular-nums">{plain.length}</span>
                      </h2>
                    )}
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(260px,1fr))] gap-2.5">
                      {plain.map((project) => (
                        <PlainTile
                          key={project.id}
                          project={project}
                          cover={covers[project.id]}
                          now={now}
                          onContextMenu={(event) => contextMenu.open(event, actions.menu(project))}
                        />
                      ))}
                      {newTile}
                    </div>
                  </section>
                )}
              </div>
            );
          })()
        )}
      </section>

      <PromptDialog
        open={creating}
        onClose={() => setCreating(false)}
        title="New project"
        description="A project holds the canvases, brief and approvals for one client or campaign."
        label="Project name"
        placeholder="Spring campaign"
        confirmLabel="Create project"
        onSubmit={async (name) => {
          const folderId = filters.folder && filters.folder !== "none" ? filters.folder : null;
          const project = await ws.createProject(name, folderId);
          router.push(`/projects/${project.id}`);
        }}
      />
      {contextMenu.menu}
    </div>
  );
}

/** A filter button that shows what it's set to, with its choices in a menu. */
function FilterMenu({ label, icon, value, children }: { label: string; icon: ReactNode; value?: string; children: ReactNode }) {
  return (
    <Menu
      align="start"
      className="max-h-[min(420px,70vh)] overflow-y-auto"
      trigger={(props) => (
        <Button {...props} size="sm" variant={value ? "soft" : "ghost"} icon={icon}>
          {value ? (
            <span className="max-w-40 truncate">
              <span className="text-muted">{label}:</span> {value}
            </span>
          ) : (
            label
          )}
          <ChevronDown className="-mr-0.5 size-3 opacity-50" />
        </Button>
      )}
    >
      {children}
    </Menu>
  );
}

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------
interface CardProps {
  project: Project;
  cover: ProjectCover | undefined;
  now: number;
  onContextMenu: (event: ReactMouseEvent) => void;
}

function canvasCount(cover: ProjectCover | undefined) {
  const n = cover?.creativeCount ?? 0;
  return `${n} canvas${n === 1 ? "" : "es"}`;
}

function Assignee({ project }: { project: Project }) {
  const ws = useWorkspace();
  const assignee = project.assignee_id ? ws.members.find((m) => m.user_id === project.assignee_id)?.profile : undefined;
  if (!assignee) return null;
  return (
    <span title={`Assigned to ${displayName(assignee)}`} className="shrink-0">
      <Avatar profile={assignee} size={20} />
    </span>
  );
}

function StatusDot({ project }: { project: Project }) {
  return (
    <span
      title={PROJECT_STATUS_META[project.status].label}
      className={cn("size-2 shrink-0 rounded-full", PROJECT_STATUS_META[project.status].dot)}
    />
  );
}

/** A project with an image: its latest upload on the dotted canvas, then name and details. */
function PictureCard({ project, url, cover, now, onContextMenu }: CardProps & { url: string }) {
  const ws = useWorkspace();
  const folder = ws.folders.find((f) => f.id === project.folder_id);
  const done = project.status === "done";
  return (
    <Link
      href={`/projects/${project.id}`}
      onContextMenu={onContextMenu}
      className="group overflow-hidden rounded-xl border border-line bg-surface shadow-soft transition duration-200 hover:-translate-y-0.5 hover:shadow-lift"
    >
      <div className="relative aspect-[4/3] border-b border-line-soft bg-dots">
        <img
          src={url}
          alt=""
          loading="lazy"
          className="absolute inset-0 m-auto max-h-[78%] max-w-[82%] rounded-[3px] object-contain shadow-asset transition duration-300 group-hover:scale-[1.02]"
        />
        {project.due_date && !done && (
          <span
            className={cn(
              "absolute top-2.5 left-2.5 rounded-full border border-line-soft bg-surface/90 px-2 py-0.5 text-[11px] shadow-soft backdrop-blur-sm",
              dueTone(project.due_date, deadlinePaused(project.status), now),
            )}
          >
            Due {formatDue(project.due_date, now)}
          </span>
        )}
      </div>
      <div className="px-4 py-3">
        <div className="flex items-center gap-2">
          <StatusDot project={project} />
          <span className="min-w-0 flex-1 truncate text-[14px] font-medium">{project.name}</span>
          <Assignee project={project} />
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[12px] text-muted">
          {folder && <span className="truncate">{folder.name} ·</span>}
          <span className="shrink-0">{canvasCount(cover)}</span>
          <span>·</span>
          <span className="truncate">{timeAgo(cover?.lastActivity ?? project.updated_at, now)}</span>
        </div>
      </div>
    </Link>
  );
}

/** A project with nothing to show yet: one compact tile instead of an empty picture. */
function PlainTile({ project, cover, now, onContextMenu }: CardProps) {
  const ws = useWorkspace();
  const folder = ws.folders.find((f) => f.id === project.folder_id);
  const done = project.status === "done";
  return (
    <Link
      href={`/projects/${project.id}`}
      onContextMenu={onContextMenu}
      className="flex min-h-[62px] items-center gap-2.5 rounded-xl border border-line bg-surface px-3.5 py-2.5 shadow-soft transition duration-200 hover:-translate-y-px hover:shadow-lift"
    >
      <StatusDot project={project} />
      <div className="min-w-0 flex-1">
        <p className={cn("truncate text-[13.5px] font-medium", done && "text-muted line-through decoration-faint")}>{project.name}</p>
        <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] text-muted">
          {folder && <span className="truncate">{folder.name} ·</span>}
          <span className="shrink-0">{canvasCount(cover)}</span>
          {project.due_date && !done && (
            <>
              <span>·</span>
              <span className={cn("shrink-0", dueTone(project.due_date, deadlinePaused(project.status), now))}>
                Due {formatDue(project.due_date, now)}
              </span>
            </>
          )}
        </p>
      </div>
      <Assignee project={project} />
    </Link>
  );
}
