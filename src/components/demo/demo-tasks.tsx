"use client";

import { CheckCircle2, Circle, Folder as FolderIcon, FolderOutput, PanelRight, Pencil, Trash2 } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { projectChangeStep, type ProjectFields } from "@/components/providers/project-undo";
import { useUndo, useUndoScope } from "@/components/providers/undo";
import { TaskList, TaskPanel } from "@/components/tasks/task-list";
import { ConfirmDialog, PromptDialog } from "@/components/ui/dialogs";
import { MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { useNow } from "@/lib/hooks";
import type { AssetWithVersions, Folder, Member, Project, ProjectPatch } from "@/lib/types";
import { latestVersion, toDay, withDateOrder } from "@/lib/utils";
import { DEMO_SAMPLE } from "./demo-proof";

// -----------------------------------------------------------------------------
// In-memory Tasks list for previewing the UI without Supabase.
// -----------------------------------------------------------------------------

const day = (offset: number) => toDay(new Date(Date.now() + offset * 86_400_000));
const at = (daysAgo: number) => new Date(Date.now() - daysAgo * 86_400_000).toISOString();

const { me, jordan, sam } = DEMO_SAMPLE.people;
const MEMBERS: Member[] = [
  { user_id: me.id, role: "owner", profile: { ...me, email: "avery@example.com" } },
  { user_id: jordan.id, role: "member", profile: { ...jordan, email: "jordan@example.com" } },
  { user_id: sam.id, role: "member", profile: { ...sam, email: "sam@example.com" } },
];

const FOLDERS: Folder[] = [
  { id: "campaigns", workspace_id: "demo-ws", name: "Campaigns", position: 1, created_at: at(90) },
  { id: "in-store", workspace_id: "demo-ws", name: "In-store", position: 2, created_at: at(90) },
];

function project(id: string, name: string, fields: Partial<Project>): Project {
  return {
    id,
    workspace_id: "demo-ws",
    folder_id: null,
    name,
    description: "",
    brief: "",
    position: 0,
    status: "not_started",
    priority: null,
    start_date: null,
    due_date: null,
    assignee_id: null,
    team: null,
    created_at: at(30),
    updated_at: at(1),
    ...fields,
  };
}

const PROJECTS: Project[] = [
  project("demo", "Summer launch campaign", {
    folder_id: "campaigns",
    status: "in_review",
    priority: "high",
    start_date: day(-9),
    due_date: day(2),
    assignee_id: me.id,
    team: "marketing",
    brief:
      "Objective\nDrive visits for the summer launch weekend.\n\nDeliverables & sizes\nPoster 24x36, Instagram story and feed set, homepage hero.\n\nKey message\nSummer starts here.",
  }),
  project("windows", "Holiday window posters", {
    folder_id: "in-store",
    status: "in_progress",
    priority: "urgent",
    start_date: day(-12),
    due_date: day(-1),
    assignee_id: jordan.id,
    team: "retail",
  }),
  project("gift-guide", "Gift guide email", { folder_id: "campaigns", status: "in_progress", priority: "medium", start_date: day(-2), due_date: day(6), assignee_id: sam.id, team: "ecomm" }),
  project("opening", "Store opening signage", { folder_id: "in-store", priority: "high", start_date: day(5), due_date: day(14), team: "retail" }),
  project("menu", "Menu board refresh", { folder_id: "in-store", priority: "low", team: "catman" }),
  project("loyalty", "Q1 loyalty launch", { status: "on_hold", priority: "medium", start_date: day(12), due_date: day(30), assignee_id: me.id, team: "operations" }),
  project("social", "Weekend social set", { folder_id: "campaigns", status: "done", priority: "high", start_date: day(-15), due_date: day(-8), assignee_id: jordan.id }),
];

const SAMPLE_CANVASES: AssetWithVersions[] = DEMO_SAMPLE.assets.map((asset) => ({
  ...asset,
  versions: DEMO_SAMPLE.versions.filter((v) => v.asset_id === asset.id),
  items: DEMO_SAMPLE.items.filter((i) => i.asset_id === asset.id),
  openComments: DEMO_SAMPLE.comments.filter((c) => c.asset_id === asset.id && !c.parent_id && !c.resolved).length,
}));

export function DemoTasks() {
  const now = useNow();
  const [projects, setProjects] = useState(PROJECTS);
  const [openId, setOpenId] = useState<string | null>(null);
  const [canvases, setCanvases] = useState<Record<string, AssetWithVersions[]>>({ demo: SAMPLE_CANVASES });
  const [dialog, setDialog] = useState<{ kind: "rename" | "delete"; project: Project } | null>(null);

  // Edits here are undoable too (their own history, gone when you leave the demo).
  const history = useUndo();
  useUndoScope("demo-tasks");
  const projectsRef = useRef(projects);
  useLayoutEffect(() => {
    projectsRef.current = projects;
  }, [projects]);
  const apply = (id: string, fields: ProjectFields) =>
    setProjects((list) => list.map((p) => (p.id === id ? { ...p, ...fields } : p)));
  const edit = (id: string, fields: ProjectFields) => {
    const step = projectChangeStep(projectsRef.current.find((p) => p.id === id), fields, (f) => apply(id, f));
    apply(id, fields);
    if (step) history.record("demo-tasks", step);
  };
  const update = (id: string, patch: ProjectPatch) => edit(id, withDateOrder(projectsRef.current.find((p) => p.id === id), patch));
  const move = (id: string, folderId: string | null) => edit(id, { folder_id: folderId });
  const current = projects.find((p) => p.id === openId);
  const counts = Object.fromEntries(projects.map((p) => [p.id, canvases[p.id]?.length ?? 0]));
  const covers = Object.fromEntries(
    Object.entries(canvases).flatMap(([id, assets]) => {
      const path = assets.map((a) => latestVersion(a.versions)?.storage_path).find(Boolean);
      const url = path ? DEMO_SAMPLE.urls[path] : undefined;
      return url ? [[id, url]] : [];
    }),
  );

  return (
    <div className="h-dvh overflow-y-auto bg-canvas">
      <TaskList
        workspaceName="Demo workspace"
        meId={me.id}
        projects={projects}
        folders={FOLDERS}
        members={MEMBERS}
        canvasCounts={counts}
        covers={covers}
        now={now}
        openId={openId}
        onOpen={setOpenId}
        onUpdate={update}
        onCreate={async (name, fields) => {
          setProjects((list) => [...list, project(crypto.randomUUID(), name, { ...fields, created_at: new Date().toISOString() })]);
        }}
        projectHref={() => "/demo"}
        projectMenu={(p) => {
          const done = p.status === "done";
          return (
            <>
              <MenuItem icon={<PanelRight className="size-3.5" />} onSelect={() => setOpenId(p.id)}>
                Open details
              </MenuItem>
              <MenuSeparator />
              <MenuItem icon={<Pencil className="size-3.5" />} onSelect={() => setDialog({ kind: "rename", project: p })}>
                Rename…
              </MenuItem>
              <MenuItem
                icon={done ? <Circle className="size-3.5" /> : <CheckCircle2 className="size-3.5" />}
                onSelect={() => update(p.id, { status: done ? "in_progress" : "done" })}
              >
                {done ? "Mark incomplete" : "Mark complete"}
              </MenuItem>
              <MenuSeparator />
              <MenuLabel>Move to</MenuLabel>
              {p.folder_id && (
                <MenuItem icon={<FolderOutput className="size-3.5" />} onSelect={() => move(p.id, null)}>
                  No folder
                </MenuItem>
              )}
              {FOLDERS.filter((f) => f.id !== p.folder_id).map((f) => (
                <MenuItem key={f.id} icon={<FolderIcon className="size-3.5" />} onSelect={() => move(p.id, f.id)}>
                  {f.name}
                </MenuItem>
              ))}
              <MenuSeparator />
              <MenuItem danger icon={<Trash2 className="size-3.5" />} onSelect={() => setDialog({ kind: "delete", project: p })}>
                Delete project…
              </MenuItem>
            </>
          );
        }}
        trailing={<span className="rounded-full bg-hover px-2.5 py-1 text-[11.5px] text-muted">Sample data</span>}
        panel={
          current && (
            <TaskPanel
              project={current}
              folderName={FOLDERS.find((f) => f.id === current.folder_id)?.name}
              members={MEMBERS}
              now={now}
              canvases={{ assets: canvases[current.id] ?? [], urls: DEMO_SAMPLE.urls }}
              onUpdate={(patch) => update(current.id, patch)}
              onRename={(name) => update(current.id, { name })}
              onClose={() => setOpenId(null)}
              onNewCanvas={() => {
                const id = crypto.randomUUID();
                const created = new Date().toISOString();
                const blank: AssetWithVersions = {
                  id,
                  project_id: current.id,
                  title: "Untitled canvas",
                  status: "draft",
                  position: 0,
                  created_at: created,
                  updated_at: created,
                  versions: [
                    {
                      id: `${id}-v1`,
                      asset_id: id,
                      version_number: 1,
                      storage_path: null,
                      mime_type: null,
                      width: null,
                      height: null,
                      file_size: null,
                      created_by: me.id,
                      created_at: created,
                    },
                  ],
                  items: [],
                  openComments: 0,
                };
                setCanvases((map) => ({ ...map, [current.id]: [blank, ...(map[current.id] ?? [])] }));
              }}
              projectHref="/demo"
              canvasHref={() => "/demo"}
            />
          )
        }
      />
      <PromptDialog
        open={dialog?.kind === "rename"}
        onClose={() => setDialog(null)}
        title="Rename project"
        label="Project name"
        initialValue={dialog?.kind === "rename" ? dialog.project.name : ""}
        onSubmit={(name) => {
          if (dialog) update(dialog.project.id, { name });
        }}
      />
      <ConfirmDialog
        open={dialog?.kind === "delete"}
        onClose={() => setDialog(null)}
        title={dialog?.kind === "delete" ? `Delete “${dialog.project.name}”?` : "Delete project?"}
        description="Sample data only: this removes it from the demo until you reload."
        confirmLabel="Delete project"
        onConfirm={() => {
          if (!dialog) return;
          setProjects((list) => list.filter((p) => p.id !== dialog.project.id));
          if (openId === dialog.project.id) setOpenId(null);
        }}
      />
    </div>
  );
}
