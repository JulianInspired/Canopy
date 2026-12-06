"use client";

import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsUpDown,
  Inbox,
  LayoutGrid,
  ListChecks,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  Presentation,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { openAssistant, useAssistant, useAssistantShortcut } from "@/components/assistant/assistant-panel";
import { FernMark } from "@/components/fern/fern-mark";
import { useWorkspace } from "@/components/providers/workspace";
import { ASK_CANOPY_ENABLED } from "@/lib/assistant/protocol";
import { useNewRequestCount, useRequestPanel } from "@/components/requests/request-panel";
import { TeamDot } from "@/components/tasks/fields";
import { IconButton } from "@/components/ui/button";
import { PromptDialog, TypedConfirmDialog } from "@/components/ui/dialogs";
import { Field } from "@/components/ui/misc";
import { Menu, MenuItem, MenuLabel, MenuSeparator, useContextMenu } from "@/components/ui/menu";
import { useToast } from "@/components/ui/toast";
import { PROJECT_STATUSES, PROJECT_TEAMS, type Project, type ProjectStatus, type ProjectTeam, type Workspace } from "@/lib/types";
import { cn, errorMessage, PROJECT_STATUS_META, TEAM_META } from "@/lib/utils";
import { Logo, LogoMark } from "./logo";
import { PeopleDialog } from "./people-dialog";
import { useProjectActions } from "./project-actions";

type DialogState =
  | { kind: "none" }
  | { kind: "people" }
  | { kind: "new-project"; folderId: string | null }
  | { kind: "new-workspace" }
  | { kind: "rename-workspace"; workspace: Workspace }
  | { kind: "delete-workspace"; workspace: Workspace };

/** The status a dragged project will move to. */
type DropTarget = { status: ProjectStatus };

/** Sidebar order: saved position, then name. */
const byPosition = (a: Project, b: Project) => (a.position ?? 0) - (b.position ?? 0) || a.name.localeCompare(b.name);

export function Sidebar({ collapsed, onToggle }: { collapsed: boolean; onToggle: () => void }) {
  const ws = useWorkspace();
  const pathname = usePathname();
  const router = useRouter();
  const openRequest = useRequestPanel();
  const newRequests = useNewRequestCount(ws.workspace?.id, ws.team);
  const assistantOpen = useAssistant().open;
  const assistantShortcut = useAssistantShortcut();
  const [dialog, setDialog] = useState<DialogState>({ kind: "none" });
  const [newProjectFolder, setNewProjectFolder] = useState<string>("");
  /** Team for the New project dialog; null until picked, which means the current team filter. */
  const [newProjectTeam, setNewProjectTeam] = useState<ProjectTeam | "" | null>(null);
  // Each page load opens only In progress; the other status groups start folded.
  const [closedStatuses, setClosedStatuses] = useState<Set<ProjectStatus>>(
    () => new Set(PROJECT_STATUSES.filter((status) => status !== "in_progress")),
  );
  const [dragId, setDragId] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<DropTarget | null>(null);
  const toast = useToast();
  const actions = useProjectActions();
  const contextMenu = useContextMenu();
  const close = () => setDialog({ kind: "none" });

  const byStatus = useMemo(() => {
    const statuses = new Map<ProjectStatus, Project[]>();
    for (const p of [...ws.visibleProjects].sort(byPosition)) statuses.set(p.status, [...(statuses.get(p.status) ?? []), p]);
    return statuses;
  }, [ws.visibleProjects]);
  const teamCount = (team: ProjectTeam | null) => (team ? ws.projects.filter((p) => p.team === team).length : ws.projects.length);
  const newTeam = newProjectTeam ?? ws.team ?? "";

  const isActive = (projectId: string) => pathname.startsWith(`/projects/${projectId}`);

  // ---- drag to reorder ----------------------------------------------------------
  const endDrag = () => {
    setDragId(null);
    setDropTarget(null);
  };

  const dragged = ws.projects.find((p) => p.id === dragId);

  /** Drop a project on a status (its header or any row in it) to change it. */
  const statusDrop = (status: ProjectStatus) => ({
    onDragOver: (event: React.DragEvent) => {
      if (!dragId) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setDropTarget((t) => (t && "status" in t && t.status === status ? t : { status }));
    },
    onDrop: (event: React.DragEvent) => {
      if (!dragId) return;
      event.preventDefault();
      if (dragged && dragged.status !== status) {
        setClosedStatuses((current) => new Set([...current].filter((s) => s !== status)));
        ws.updateProjectFields(dragged.id, { status }).catch((error) => toast(errorMessage(error, "Couldn't change the status"), "error"));
      }
      endDrag();
    },
  });
  const isStatusTarget = (status: ProjectStatus) => !!dropTarget && "status" in dropTarget && dropTarget.status === status;
  const statusDnd = (project: Project): ProjectDnd => ({
    dragging: dragId === project.id,
    indicator: null,
    onDragStart: (event: React.DragEvent) => {
      event.dataTransfer.setData("application/x-canopy-project", project.id);
      event.dataTransfer.effectAllowed = "move";
      setDragId(project.id);
    },
    onDragEnd: endDrag,
    ...statusDrop(project.status),
  });

  const toggleStatus = (status: ProjectStatus) =>
    setClosedStatuses((current) => {
      const next = new Set(current);
      if (next.has(status)) next.delete(status);
      else next.add(status);
      return next;
    });

  const projectMenu = (project: Project) => (
    <Menu
      align="start"
      trigger={(props) => (
        <button
          type="button"
          {...props}
          aria-label={`${project.name} options`}
          className="rounded p-0.5 text-faint opacity-0 transition-opacity group-hover:opacity-100 hover:text-ink hl aria-expanded:opacity-100"
        >
          <MoreHorizontal className="size-3.5" />
        </button>
      )}
    >
      {actions.menu(project)}
    </Menu>
  );

  const onProjectContext = (project: Project) => (event: ReactMouseEvent) => contextMenu.open(event, actions.menu(project));

  return (
    <aside
      className={cn(
        // Hovering anywhere on the card lifts it slightly: a deeper shadow and a firmer edge.
        "flex h-full shrink-0 flex-col rounded-2xl border border-line bg-canvas-deep shadow-lift transition-[width,box-shadow,border-color] duration-200 ease-out hover:border-line-strong hover:shadow-lift-hover",
        collapsed ? "w-[60px]" : "w-64",
      )}
    >
      {/* Brand + collapse */}
      <div className={cn("flex h-14 shrink-0 items-center", collapsed ? "justify-center" : "justify-between pr-2 pl-4")}>
        <Link href="/home" aria-label="Canopy home">
          {collapsed ? <LogoMark /> : <Logo />}
        </Link>
        {!collapsed && (
          <IconButton label="Collapse sidebar" size="sm" onClick={onToggle}>
            <PanelLeftClose className="size-4" />
          </IconButton>
        )}
      </div>

      {/* Workspace switcher */}
      {!collapsed && (
        <div className="px-3 pb-2">
          <Menu
            align="start"
            className="w-58"
            trigger={(props) => (
              <button
                type="button"
                {...props}
                title={ws.team ? `${ws.workspace?.name ?? ""} · ${TEAM_META[ws.team].label}` : undefined}
                className="flex w-full items-center gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-left shadow-soft hl"
              >
                <span
                  className={cn(
                    "flex size-5 items-center justify-center rounded-md text-[10px] font-semibold",
                    ws.team ? cn(TEAM_META[ws.team].dot, TEAM_META[ws.team].on) : "bg-ink text-white",
                  )}
                >
                  {(ws.team ? TEAM_META[ws.team].label : ws.workspace?.name)?.slice(0, 1).toUpperCase() ?? "·"}
                </span>
                <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                  {ws.team ? TEAM_META[ws.team].label : (ws.workspace?.name ?? (ws.loading ? "Loading…" : "No workspace"))}
                </span>
                <ChevronsUpDown className="size-3.5 text-faint" />
              </button>
            )}
          >
            {/* Teams filter the one workspace: each team sees only its own projects. */}
            <MenuLabel>{ws.workspace?.name ?? "Workspace"}</MenuLabel>
            {[null, ...PROJECT_TEAMS].map((team) => (
              <MenuItem
                key={team ?? "all"}
                icon={team ? <TeamDot team={team} /> : <LayoutGrid className="size-3.5" />}
                onSelect={() => ws.setTeam(team)}
                hint={
                  <span className="flex items-center gap-1.5 tabular-nums">
                    {teamCount(team)}
                    {team === ws.team && <Check className="size-3.5 text-ink" />}
                  </span>
                }
              >
                {team ? TEAM_META[team].label : "All teams"}
              </MenuItem>
            ))}
            {ws.workspaces.length > 1 && (
              <>
                <MenuSeparator />
                <MenuLabel>Other workspaces</MenuLabel>
                {ws.workspaces
                  .filter((w) => w.id !== ws.workspace?.id)
                  .map((w) => (
                    <MenuItem
                      key={w.id}
                      onSelect={() => {
                        ws.selectWorkspace(w.id);
                        router.push("/dashboard");
                      }}
                    >
                      {w.name}
                    </MenuItem>
                  ))}
              </>
            )}
            <MenuSeparator />
            {ws.workspace && (
              <MenuItem
                icon={ws.workspace.role === "owner" ? <UserPlus className="size-3.5" /> : <Users className="size-3.5" />}
                onSelect={() => setDialog({ kind: "people" })}
              >
                {ws.workspace.role === "owner" ? "Invite to Collab…" : "People"}
              </MenuItem>
            )}
            {ws.workspace?.role === "owner" && (
              <MenuItem
                icon={<Pencil className="size-3.5" />}
                onSelect={() => ws.workspace && setDialog({ kind: "rename-workspace", workspace: ws.workspace })}
              >
                Rename workspace…
              </MenuItem>
            )}
            <MenuItem icon={<Plus className="size-3.5" />} onSelect={() => setDialog({ kind: "new-workspace" })}>
              New workspace
            </MenuItem>
            {ws.workspace?.role === "owner" && (
              <MenuItem
                danger
                icon={<Trash2 className="size-3.5" />}
                disabled={ws.workspaces.length < 2}
                hint={ws.workspaces.length < 2 ? "only one" : undefined}
                onSelect={() => ws.workspace && setDialog({ kind: "delete-workspace", workspace: ws.workspace })}
              >
                Delete this workspace…
              </MenuItem>
            )}
          </Menu>
        </div>
      )}

      <nav className={cn("min-h-0 flex-1 overflow-y-auto pb-4", collapsed ? "px-2" : "px-3")}>
        <RailLink href="/home" active={pathname === "/home"} collapsed={collapsed} icon={<FernMark className="size-4" />}>
          Fern
        </RailLink>
        <div className="mt-0.5">
          <RailLink href="/dashboard" active={pathname === "/dashboard"} collapsed={collapsed} icon={<Presentation className="size-4" />}>
            Whiteboard
          </RailLink>
        </div>
        <div className="mt-0.5">
          <RailLink href="/tasks" active={pathname === "/tasks"} collapsed={collapsed} icon={<ListChecks className="size-4" />}>
            Tasks
          </RailLink>
        </div>
        <div className="group/request relative mt-0.5">
          <RailLink
            href="/requests"
            active={pathname === "/requests"}
            collapsed={collapsed}
            badge={newRequests}
            icon={<Inbox className="size-4" />}
          >
            Requests
          </RailLink>
          {!collapsed && (
            <button
              type="button"
              onClick={openRequest}
              aria-label="New request"
              title="New request"
              className="absolute top-1/2 right-1.5 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-faint opacity-0 transition group-hover/request:opacity-100 hover:bg-surface hover:text-ink hover:shadow-soft focus-visible:opacity-100"
            >
              <Plus className="size-3.5" />
            </button>
          )}
        </div>

        {ASK_CANOPY_ENABLED && (
          <div className="mt-0.5">
            <RailButton onClick={openAssistant} active={assistantOpen} collapsed={collapsed} icon={<Sparkles className="size-4" />} hint={assistantShortcut}>
              Ask Canopy
            </RailButton>
          </div>
        )}

        {/* Projects header */}
        <div className={cn("mt-5 mb-1 flex items-center", collapsed ? "justify-center" : "justify-between pr-1 pl-2.5")}>
          {!collapsed && <span className="text-[11px] font-medium tracking-wide text-faint uppercase">Projects</span>}
          <IconButton
            label="New project"
            size="sm"
            className={collapsed ? "" : "size-6"}
            onClick={() => setDialog({ kind: "new-project", folderId: null })}
          >
            <Plus className="size-3.5" />
          </IconButton>
        </div>

        {collapsed ? (
          <div className="mt-1 flex flex-col items-center gap-1">
            {[...ws.visibleProjects]
              .sort((a, b) => PROJECT_STATUSES.indexOf(a.status) - PROJECT_STATUSES.indexOf(b.status) || byPosition(a, b))
              .map((p) => (
                <Link
                  key={p.id}
                  href={`/projects/${p.id}`}
                  title={p.name}
                  onContextMenu={onProjectContext(p)}
                  className={cn(
                    "flex size-8 items-center justify-center rounded-lg text-[12px] font-semibold transition",
                    isActive(p.id) ? "bg-surface text-ink shadow-soft ring-1 ring-line" : "text-muted hl",
                  )}
                >
                  {p.name.slice(0, 1).toUpperCase()}
                </Link>
              ))}
          </div>
        ) : (
          <div className="space-y-0.5">
            {PROJECT_STATUSES.map((status) => {
              const open = !closedStatuses.has(status);
              const items = byStatus.get(status) ?? [];
              return (
                <div key={status}>
                  <div
                    {...statusDrop(status)}
                    className={cn("flex items-center rounded-md pr-1 hl", isStatusTarget(status) && "bg-accent-soft ring-1 ring-accent")}
                  >
                    <button
                      type="button"
                      onClick={() => toggleStatus(status)}
                      className="flex min-w-0 flex-1 items-center gap-1.5 py-1.5 pl-1.5 text-left text-[13px] text-muted"
                    >
                      {open ? <ChevronDown className="size-3.5 text-faint" /> : <ChevronRight className="size-3.5 text-faint" />}
                      <span className={cn("truncate rounded-full px-2 py-px text-[12px] font-semibold", PROJECT_STATUS_META[status].pill)}>
                        {PROJECT_STATUS_META[status].label}
                      </span>
                      <span className="ml-auto pr-1 text-[11px] text-faint tabular-nums">{items.length || ""}</span>
                    </button>
                  </div>
                  {open && items.length > 0 && (
                    <div className="ml-3.5 border-l border-line pl-1.5">
                      {items.map((p) => (
                        <ProjectLink
                          key={p.id}
                          project={p}
                          active={isActive(p.id)}
                          menu={projectMenu(p)}
                          dnd={statusDnd(p)}
                          onContextMenu={onProjectContext(p)}
                        />
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
            {!ws.loading && ws.team && ws.projects.length > 0 && ws.visibleProjects.length === 0 && (
              <p className="px-2.5 pt-2 text-[12px] text-faint">No {TEAM_META[ws.team].label} projects yet.</p>
            )}
            {!ws.loading && ws.projects.length === 0 && (
              <button
                type="button"
                onClick={() => setDialog({ kind: "new-project", folderId: null })}
                className="mt-1 w-full rounded-lg border border-dashed border-line px-3 py-3 text-left text-[12.5px] text-muted transition hover:border-[#d6d2c8] hover:bg-surface"
              >
                <span className="font-medium text-ink">Create your first project</span>
                <br />
                Group canvases for a client or campaign.
              </button>
            )}
          </div>
        )}
      </nav>

      {collapsed && (
        <div className="flex shrink-0 justify-center p-2">
          <IconButton label="Expand sidebar" size="sm" onClick={onToggle}>
            <PanelLeftOpen className="size-4" />
          </IconButton>
        </div>
      )}

      {/* Dialogs */}
      <PeopleDialog open={dialog.kind === "people"} onClose={close} />
      <PromptDialog
        open={dialog.kind === "new-project"}
        onClose={close}
        title="New project"
        description="A project holds the canvases, brief and approvals for one client or campaign."
        label="Project name"
        placeholder="Spring campaign"
        confirmLabel="Create project"
        initialValue=""
        onSubmit={async (name) => {
          const folderId =
            dialog.kind === "new-project" ? (dialog.folderId ?? (newProjectFolder || null)) : null;
          // An explicit "No team" has to be sent while a team filter would otherwise apply.
          const team = newTeam ? { team: newTeam } : ws.team ? { team: null } : {};
          const project = await ws.createProject(name, folderId, team);
          setNewProjectFolder("");
          setNewProjectTeam(null);
          router.push(`/projects/${project.id}`);
        }}
      >
        {dialog.kind === "new-project" && (
          <Field label="Team">
            <select
              value={newTeam}
              onChange={(e) => setNewProjectTeam(e.target.value as ProjectTeam | "")}
              className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-[13px]"
            >
              <option value="">No team</option>
              {PROJECT_TEAMS.map((t) => (
                <option key={t} value={t}>
                  {TEAM_META[t].label}
                </option>
              ))}
            </select>
          </Field>
        )}
        {dialog.kind === "new-project" && !dialog.folderId && ws.folders.length > 0 && (
          <Field label="Folder">
            <select
              value={newProjectFolder}
              onChange={(e) => setNewProjectFolder(e.target.value)}
              className="w-full rounded-lg border border-line bg-surface px-3 py-2 text-[13px]"
            >
              <option value="">No folder</option>
              {ws.folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </Field>
        )}
      </PromptDialog>
      <PromptDialog
        open={dialog.kind === "new-workspace"}
        onClose={close}
        title="New workspace"
        description="Workspaces keep separate teams or clients fully apart."
        label="Workspace name"
        placeholder="Studio North"
        confirmLabel="Create workspace"
        onSubmit={async (name) => {
          await ws.createWorkspace(name);
          router.push("/dashboard");
        }}
      />
      <PromptDialog
        open={dialog.kind === "rename-workspace"}
        onClose={close}
        title="Rename workspace"
        label="Workspace name"
        initialValue={dialog.kind === "rename-workspace" ? dialog.workspace.name : ""}
        onSubmit={async (name) => {
          if (dialog.kind === "rename-workspace") await ws.renameWorkspace(dialog.workspace.id, name);
        }}
      />
      <TypedConfirmDialog
        open={dialog.kind === "delete-workspace"}
        onClose={close}
        title={dialog.kind === "delete-workspace" ? `Delete “${dialog.workspace.name}”?` : "Delete workspace?"}
        description={
          <>
            This permanently deletes the workspace and{" "}
            {dialog.kind === "delete-workspace" && dialog.workspace.id === ws.workspace?.id
              ? `its ${ws.projects.length} project${ws.projects.length === 1 ? "" : "s"}`
              : "all of its projects"}
            , with every canvas, version, comment, approval, share link and uploaded image. Everyone in it loses access. It
            can&apos;t be undone.
          </>
        }
        confirmText={dialog.kind === "delete-workspace" ? dialog.workspace.name : ""}
        confirmLabel="Delete workspace"
        onConfirm={async () => {
          if (dialog.kind === "delete-workspace") await ws.deleteWorkspace(dialog.workspace.id);
        }}
      />
      {contextMenu.menu}
    </aside>
  );
}

function RailButton({
  onClick,
  active,
  collapsed,
  icon,
  hint,
  children,
}: {
  onClick: () => void;
  active: boolean;
  collapsed: boolean;
  icon: ReactNode;
  /** A keyboard shortcut, shown on hover. */
  hint?: string;
  children: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={collapsed ? `${children}${hint ? ` (${hint})` : ""}` : undefined}
      className={cn(
        "group/rail relative flex w-full items-center gap-2.5 rounded-lg text-[13px] font-medium transition",
        collapsed ? "size-9 justify-center" : "px-2.5 py-1.5",
        active ? "bg-surface text-ink shadow-soft ring-1 ring-line" : "text-muted hover:text-ink hl",
      )}
    >
      {icon}
      {!collapsed && <span className="min-w-0 flex-1 truncate text-left">{children}</span>}
      {!collapsed && hint && <kbd className="font-sans text-[11px] text-faint opacity-0 transition group-hover/rail:opacity-100">{hint}</kbd>}
    </button>
  );
}

function RailLink({
  href,
  active,
  collapsed,
  icon,
  badge,
  children,
}: {
  href: string;
  active: boolean;
  collapsed: boolean;
  icon: ReactNode;
  /** A count of new things waiting there. */
  badge?: number;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      title={collapsed ? `${String(children)}${badge ? ` (${badge} new)` : ""}` : undefined}
      className={cn(
        "relative flex items-center gap-2.5 rounded-lg text-[13px] font-medium transition",
        collapsed ? "size-9 justify-center" : "px-2.5 py-1.5",
        active ? "bg-surface text-ink shadow-soft ring-1 ring-line" : "text-muted hover:text-ink hl",
      )}
    >
      {icon}
      {!collapsed && <span className="min-w-0 flex-1 truncate">{children}</span>}
      {!!badge &&
        (collapsed ? (
          <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-inspired ring-2 ring-canvas-deep" />
        ) : (
          <span className="rounded-full bg-inspired px-1.5 py-px text-[10.5px] leading-4 font-semibold text-white tabular-nums transition-opacity group-hover/request:opacity-0">
            {badge > 99 ? "99+" : badge}
          </span>
        ))}
    </Link>
  );
}

interface ProjectDnd {
  dragging: boolean;
  indicator: "before" | "after" | null;
  onDragStart: (event: React.DragEvent) => void;
  onDragOver: (event: React.DragEvent<HTMLDivElement>) => void;
  onDrop: (event: React.DragEvent<HTMLDivElement>) => void;
  onDragEnd: () => void;
}

function ProjectLink({
  project,
  active,
  menu,
  dnd,
  onContextMenu,
}: {
  project: Project;
  active: boolean;
  menu: ReactNode;
  dnd: ProjectDnd;
  onContextMenu: (event: ReactMouseEvent) => void;
}) {
  return (
    <div
      onContextMenu={onContextMenu}
      draggable
      onDragStart={dnd.onDragStart}
      onDragOver={dnd.onDragOver}
      onDrop={dnd.onDrop}
      onDragEnd={dnd.onDragEnd}
      className={cn(
        "group relative flex items-center gap-1 rounded-md pr-1 transition",
        active ? "bg-surface shadow-soft ring-1 ring-line" : "hl",
        dnd.dragging && "opacity-40",
      )}
    >
      {dnd.indicator && (
        <span
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-accent",
            dnd.indicator === "before" ? "-top-px" : "-bottom-px",
          )}
        />
      )}
      <Link
        href={`/projects/${project.id}`}
        draggable={false}
        className={cn(
          "flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-2.5 text-[13px]",
          active ? "font-medium text-ink" : "text-muted group-hover:text-ink",
        )}
      >
        <span title={PROJECT_STATUS_META[project.status].label} className={cn("size-1.5 shrink-0 rounded-full", PROJECT_STATUS_META[project.status].dot)} />
        <span className="truncate">{project.name}</span>
      </Link>
      {menu}
    </div>
  );
}
