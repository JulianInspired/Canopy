"use client";

import { Check, ChevronDown, ChevronRight, MoreHorizontal, Plus, Presentation, Search, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { useWorkspace } from "@/components/providers/workspace";
import { useProjectActions } from "@/components/shell/project-actions";
import { ProjectStatusDot, TeamDot } from "@/components/tasks/fields";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { PromptDialog } from "@/components/ui/dialogs";
import { Menu, MenuItem, MenuLabel, MenuSeparator, useContextMenu } from "@/components/ui/menu";
import { PageLoader } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { useNow } from "@/lib/hooks";
import { PROJECT_STATUSES, type Project, type ProjectStatus } from "@/lib/types";
import { cn, dueTone, errorMessage, formatDue, PROJECT_STATUS_META, TEAM_META } from "@/lib/utils";

/** Sidebar order: saved position, then name. */
const byPosition = (a: Project, b: Project) => (a.position ?? 0) - (b.position ?? 0) || a.name.localeCompare(b.name);

/**
 * Every project in the team you're looking at, grouped by status. It's the phone's Projects
 * tab (the sidebar's list, given the whole screen), and works on a computer too. Like the
 * sidebar, only In progress starts open. Tap a project to open it; its "⋯" or a long-press
 * changes its status or opens the usual project actions.
 */
export function ProjectsList() {
  const ws = useWorkspace();
  const router = useRouter();
  const toast = useToast();
  const actions = useProjectActions();
  const contextMenu = useContextMenu();
  const now = useNow();
  const [query, setQuery] = useState("");
  const [closed, setClosed] = useState<Set<ProjectStatus>>(() => new Set(PROJECT_STATUSES.filter((s) => s !== "in_progress")));
  const [creating, setCreating] = useState(false);

  const search = query.trim().toLowerCase();
  const byStatus = useMemo(() => {
    const groups = new Map<ProjectStatus, Project[]>();
    for (const p of [...ws.visibleProjects].sort(byPosition)) {
      if (search && !p.name.toLowerCase().includes(search)) continue;
      groups.set(p.status, [...(groups.get(p.status) ?? []), p]);
    }
    return groups;
  }, [search, ws.visibleProjects]);

  if (ws.loading) return <PageLoader label="Loading projects" />;

  const toggle = (status: ProjectStatus) =>
    setClosed((current) => {
      const next = new Set(current);
      if (next.has(status)) next.delete(status);
      else next.add(status);
      return next;
    });

  const setStatus = (project: Project, status: ProjectStatus) => {
    if (project.status === status) return;
    ws.updateProjectFields(project.id, { status }).catch((error) => toast(errorMessage(error, "Couldn't change the status"), "error"));
  };

  const menu = (project: Project) => (
    <>
      <MenuLabel>Status</MenuLabel>
      {PROJECT_STATUSES.map((status) => (
        <MenuItem
          key={status}
          icon={<ProjectStatusDot status={status} />}
          onSelect={() => setStatus(project, status)}
          hint={status === project.status ? <Check className="size-3.5 text-ink" /> : undefined}
        >
          {PROJECT_STATUS_META[status].label}
        </MenuItem>
      ))}
      <MenuSeparator />
      {actions.menu(project)}
    </>
  );
  const onContextMenu = (project: Project) => (event: ReactMouseEvent) => contextMenu.open(event, menu(project));
  const member = (id: string | null) => (id ? ws.members.find((m) => m.user_id === id) : undefined);

  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-5 md:px-8 md:py-10">
      <header className="flex items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-[12.5px] text-muted">
            {ws.workspace?.name}
            {ws.team && ` · ${TEAM_META[ws.team].label}`}
          </p>
          <h1 className="mt-1 text-[24px] font-semibold tracking-tight md:text-[26px]">Projects</h1>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Link href="/dashboard" className="inline-flex h-8.5 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium text-muted hl hover:text-ink">
            <Presentation className="size-4" />
            Whiteboard
          </Link>
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setCreating(true)} aria-label="New project">
            <span className="max-sm:hidden">New project</span>
          </Button>
        </div>
      </header>

      <label className="relative mt-5 block">
        <span className="sr-only">Search projects</span>
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => event.key === "Escape" && setQuery("")}
          placeholder="Search projects"
          className="h-10 w-full rounded-xl border border-line bg-surface pr-9 pl-9 text-[15px] text-ink shadow-soft outline-none placeholder:text-faint focus:border-[#cfcac0] focus:ring-3 focus:ring-[#efebe4] md:text-[13.5px]"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery("")}
            aria-label="Clear search"
            className="absolute top-1/2 right-1.5 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-faint hover:text-ink"
          >
            <X className="size-4" />
          </button>
        )}
      </label>

      <div className="mt-4 space-y-2">
        {PROJECT_STATUSES.map((status) => {
          const items = byStatus.get(status) ?? [];
          // A search opens every group that has a match.
          const open = search ? items.length > 0 : !closed.has(status);
          if (search && !items.length) return null;
          return (
            <section key={status} className="overflow-hidden rounded-xl border border-line bg-surface shadow-soft">
              <button
                type="button"
                onClick={() => toggle(status)}
                aria-expanded={open}
                className="flex min-h-12 w-full items-center gap-2 px-3 text-left active:bg-hover"
              >
                {open ? <ChevronDown className="size-4 text-faint" /> : <ChevronRight className="size-4 text-faint" />}
                <span className={cn("rounded-full px-2.5 py-0.5 text-[12.5px] font-semibold", PROJECT_STATUS_META[status].pill)}>
                  {PROJECT_STATUS_META[status].label}
                </span>
                <span className="ml-auto text-[12.5px] text-faint tabular-nums">{items.length}</span>
              </button>
              {open && (
                <ul className="divide-y divide-line-soft border-t border-line-soft">
                  {items.map((project) => (
                    <ProjectRow
                      key={project.id}
                      project={project}
                      assignee={member(project.assignee_id)?.profile}
                      due={project.due_date ? formatDue(project.due_date, now) : null}
                      dueClass={dueTone(project.due_date, project.status === "done", now)}
                      onContextMenu={onContextMenu(project)}
                      menu={
                        <Menu
                          align="end"
                          className="max-h-[70vh] overflow-y-auto"
                          trigger={(props) => (
                            <button
                              type="button"
                              {...props}
                              aria-label={`${project.name} options`}
                              className="flex size-10 shrink-0 items-center justify-center rounded-lg text-faint hover:text-ink hl active:bg-press"
                            >
                              <MoreHorizontal className="size-4" />
                            </button>
                          )}
                        >
                          {menu(project)}
                        </Menu>
                      }
                    />
                  ))}
                  {!items.length && <li className="px-4 py-3 text-[13px] text-faint">Nothing here.</li>}
                </ul>
              )}
            </section>
          );
        })}
        {search && byStatus.size === 0 && <p className="px-1 pt-4 text-[13.5px] text-muted">No projects match “{query.trim()}”.</p>}
        {!search && ws.projects.length === 0 && (
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="w-full rounded-xl border border-dashed border-line px-4 py-5 text-left text-[13.5px] text-muted"
          >
            <span className="font-medium text-ink">Create your first project</span>
            <br />
            Group canvases for a client or campaign.
          </button>
        )}
        {!search && ws.team && ws.projects.length > 0 && ws.visibleProjects.length === 0 && (
          <p className="px-1 pt-2 text-[13.5px] text-muted">No {TEAM_META[ws.team].label} projects yet.</p>
        )}
      </div>

      <PromptDialog
        open={creating}
        onClose={() => setCreating(false)}
        title="New project"
        description="A project holds the canvases, brief and approvals for one client or campaign."
        label="Project name"
        placeholder="Spring campaign"
        confirmLabel="Create project"
        onSubmit={async (name) => {
          const project = await ws.createProject(name, null);
          router.push(`/projects/${project.id}`);
        }}
      />
      {contextMenu.menu}
    </div>
  );
}

function ProjectRow({
  project,
  assignee,
  due,
  dueClass,
  menu,
  onContextMenu,
}: {
  project: Project;
  assignee: { full_name: string | null; avatar_url: string | null } | undefined;
  due: string | null;
  dueClass: string;
  menu: ReactNode;
  onContextMenu: (event: ReactMouseEvent) => void;
}) {
  return (
    <li onContextMenu={onContextMenu} className="flex items-center gap-1 pr-1">
      <Link href={`/projects/${project.id}`} className="flex min-h-13 min-w-0 flex-1 items-center gap-3 py-2 pl-4 active:bg-hover">
        <ProjectStatusDot status={project.status} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[14.5px] font-medium md:text-[13.5px]">{project.name}</span>
          {(project.team || due) && (
            <span className="mt-0.5 flex items-center gap-2 text-[12px] text-muted">
              {project.team && (
                <span className="flex items-center gap-1">
                  <TeamDot team={project.team} />
                  {TEAM_META[project.team].label}
                </span>
              )}
              {due && <span className={dueClass}>{due}</span>}
            </span>
          )}
        </span>
        {assignee && <Avatar profile={assignee} size={24} />}
      </Link>
      {menu}
    </li>
  );
}
