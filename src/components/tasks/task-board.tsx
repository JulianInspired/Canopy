"use client";

import { FileText, FoldHorizontal, Shapes, UnfoldHorizontal } from "lucide-react";
import { useMemo, useState, type DragEvent, type MouseEvent as ReactMouseEvent } from "react";
import { IconButton } from "@/components/ui/button";
import { storedString } from "@/lib/stored";
import { PROJECT_STATUSES, type Project, type ProjectStatus } from "@/lib/types";
import { cn, deadlinePaused, PROJECT_STATUS_META, TEAM_META } from "@/lib/utils";
import { AssigneeSelect, DueDatePicker, PriorityLabel, ProjectStatusDot, TeamDot } from "./fields";
import { AddRow, comparator, folderNameOf, type TaskViewProps } from "./task-shared";

const DRAG_TYPE = "application/x-canopy-task";

/** The Completed column can fold into a narrow strip; remembered on this device. */
const useCompletedFolded = storedString<"1" | "">("canopy.board.completedFolded", (raw) => (raw === "1" ? "1" : ""), "");

/** Kanban by project status: drag a card to another column to change its status. */
export function TaskBoard({
  projects,
  folders,
  members,
  canvasCounts,
  covers,
  now,
  openId,
  onOpen,
  onUpdate,
  onContextMenu,
  onAdd,
  sort,
  adding,
  setAdding,
}: TaskViewProps) {
  const [overColumn, setOverColumn] = useState<ProjectStatus | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [foldedRaw, setFolded] = useCompletedFolded();
  const folded = foldedRaw === "1";

  /** Every column (folded or not) takes dropped cards and moves them to its status. */
  const dropTarget = (status: ProjectStatus) => ({
    onDragOver: (event: DragEvent) => {
      if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setOverColumn(status);
    },
    onDragLeave: (event: DragEvent) => {
      if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOverColumn(null);
    },
    onDrop: (event: DragEvent) => {
      const id = event.dataTransfer.getData(DRAG_TYPE);
      setOverColumn(null);
      setDraggingId(null);
      if (id && projects.find((p) => p.id === id)?.status !== status) onUpdate(id, { status });
    },
  });

  const columns = useMemo(() => {
    const order = comparator(sort);
    return PROJECT_STATUSES.map((status) => ({ status, cards: projects.filter((p) => p.status === status).sort(order) }));
  }, [projects, sort]);

  return (
    <div className="-mx-8 overflow-x-auto px-8 pb-4">
      <div className="flex min-h-[calc(100dvh-17rem)] gap-3">
        {columns.map(({ status, cards }) => {
          const label = PROJECT_STATUS_META[status].label;
          const tone = overColumn === status ? "border-[#cfc9bd] bg-hover" : "border-line-soft bg-canvas-deep";

          if (status === "done" && folded) {
            return (
              <section
                key={status}
                aria-label={label}
                {...dropTarget(status)}
                className={cn("flex w-11 shrink-0 flex-col rounded-xl border p-1 transition-colors", tone)}
              >
                <button
                  type="button"
                  aria-expanded={false}
                  title={`Expand ${label}`}
                  onClick={() => setFolded("")}
                  className="flex flex-1 flex-col items-center gap-2.5 rounded-lg pt-2 text-muted transition-colors hover:text-ink hl"
                >
                  <UnfoldHorizontal className="size-3.5" />
                  <ProjectStatusDot status={status} />
                  <span className="text-[12px] text-faint tabular-nums">{cards.length}</span>
                  <span className="text-[13px] font-medium text-ink [writing-mode:vertical-rl]">{label}</span>
                </button>
              </section>
            );
          }

          return (
            <section
              key={status}
              aria-label={label}
              {...dropTarget(status)}
              className={cn("flex min-w-[236px] flex-1 basis-0 flex-col rounded-xl border p-2 transition-colors", tone)}
            >
              <header className="flex items-center gap-2 px-2 pt-1 pb-3">
                <ProjectStatusDot status={status} />
                <h2 className="text-[13px] font-medium">{label}</h2>
                <span className="ml-auto text-[12px] text-faint tabular-nums">{cards.length}</span>
                {status === "done" && (
                  <IconButton
                    label={`Collapse ${label}`}
                    size="sm"
                    aria-expanded
                    className="-my-1 -mr-1 size-6"
                    onClick={() => setFolded("1")}
                  >
                    <FoldHorizontal className="size-3.5" />
                  </IconButton>
                )}
              </header>
              <div className="flex flex-1 flex-col gap-2">
                {cards.map((project) => (
                  <BoardCard
                    key={project.id}
                    project={project}
                    folder={folderNameOf(folders, project.folder_id)}
                    members={members}
                    canvasCount={canvasCounts[project.id] ?? 0}
                    cover={covers?.[project.id]}
                    now={now}
                    active={project.id === openId}
                    dragging={project.id === draggingId}
                    onOpen={() => onOpen(project.id)}
                    onContextMenu={onContextMenu && ((event) => onContextMenu(event, project))}
                    onDragStart={() => setDraggingId(project.id)}
                    onDragEnd={() => setDraggingId(null)}
                  />
                ))}
                <AddRow
                  variant="card"
                  active={adding === status}
                  onStart={() => setAdding(status)}
                  onCancel={() => setAdding(null)}
                  onSubmit={(name) => onAdd(name, status)}
                />
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

function BoardCard({
  project,
  folder,
  members,
  canvasCount,
  cover,
  now,
  active,
  dragging,
  onOpen,
  onContextMenu,
  onDragStart,
  onDragEnd,
}: {
  project: Project;
  folder?: string;
  members: TaskViewProps["members"];
  canvasCount: number;
  cover?: string;
  now: number;
  active: boolean;
  dragging: boolean;
  onOpen: () => void;
  onContextMenu?: (event: ReactMouseEvent) => void;
  onDragStart: () => void;
  onDragEnd: () => void;
}) {
  const done = project.status === "done";
  return (
    <article
      role="button"
      tabIndex={0}
      aria-pressed={active}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(DRAG_TYPE, project.id);
        event.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      onDragEnd={onDragEnd}
      onClick={onOpen}
      onContextMenu={onContextMenu}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onOpen();
        }
      }}
      className={cn(
        "cursor-grab rounded-lg border bg-surface p-2.5 shadow-soft transition outline-none hover:shadow-lift focus-visible:ring-2 focus-visible:ring-inspired/50 active:cursor-grabbing",
        active ? "border-inspired ring-1 ring-inspired" : "border-line",
        dragging && "opacity-40",
      )}
    >
      {cover && (
        <div className="relative mb-2.5 aspect-[16/9] overflow-hidden rounded-md bg-dots">
          <img
            src={cover}
            alt=""
            loading="lazy"
            draggable={false}
            className="absolute inset-0 m-auto max-h-[80%] max-w-[84%] rounded-[2px] object-contain shadow-asset"
          />
        </div>
      )}
      <h3 className={cn("line-clamp-2 text-[13px] leading-snug font-medium", done && "text-muted line-through decoration-faint")}>
        {project.name}
      </h3>
      {(folder || project.team) && (
        <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[11.5px] text-faint">
          {project.team && (
            <span className="inline-flex shrink-0 items-center gap-1">
              <TeamDot team={project.team} className="size-1.5" />
              {TEAM_META[project.team].label}
            </span>
          )}
          {project.team && folder && <span aria-hidden>·</span>}
          {folder && <span className="truncate">{folder}</span>}
        </p>
      )}
      <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
        {project.priority && <PriorityLabel priority={project.priority} />}
        {project.due_date && <DueDatePicker value={project.due_date} done={deadlinePaused(project.status)} now={now} />}
      </div>
      <div className="mt-2 flex items-center gap-2.5 text-[11.5px] text-faint">
        <span className="inline-flex items-center gap-1 tabular-nums" title={`${canvasCount} canvas${canvasCount === 1 ? "" : "es"}`}>
          <Shapes className="size-3.5" />
          {canvasCount}
        </span>
        {project.brief.trim() && <FileText className="size-3.5" aria-label="Has a brief" />}
        <span className="ml-auto">
          <AssigneeSelect assigneeId={project.assignee_id} members={members} />
        </span>
      </div>
    </article>
  );
}
