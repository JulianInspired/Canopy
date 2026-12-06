"use client";

import { useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { onAssistantChange } from "@/lib/assistant/changes";
import * as data from "@/lib/data";
import { useLiveSync, workspaceTopic } from "@/lib/realtime";
import { storedString } from "@/lib/stored";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import { PROJECT_TEAMS, type Folder, type Member, type Profile, type Project, type ProjectPatch, type ProjectTeam, type Workspace } from "@/lib/types";
import { projectChangeStep, type ProjectFields } from "./project-undo";
import { useUndo, useUndoScope } from "./undo";

const STORAGE_KEY = "canopy.workspace";

/** The team filter from the workspace switcher ("" = all teams), remembered on this device. */
const useStoredTeam = storedString<ProjectTeam | "">(
  "canopy.team",
  (raw) => (PROJECT_TEAMS.includes(raw as ProjectTeam) ? (raw as ProjectTeam) : ""),
  "",
);

interface WorkspaceContextValue {
  me: Profile;
  workspaces: Workspace[];
  workspace: Workspace | null;
  folders: Folder[];
  /** Every project in the workspace, whatever the team filter. */
  projects: Project[];
  /** The team picked in the workspace switcher; null shows every team. */
  team: ProjectTeam | null;
  setTeam: (team: ProjectTeam | null) => void;
  /** Projects for the current team filter: what lists and pickers show. */
  visibleProjects: Project[];
  /** Everyone in the current workspace (assignee choices). */
  members: Member[];
  loading: boolean;
  selectWorkspace: (id: string) => void;
  refresh: () => Promise<void>;
  createWorkspace: (name: string) => Promise<Workspace>;
  renameWorkspace: (id: string, name: string) => Promise<void>;
  createProject: (name: string, folderId?: string | null, fields?: ProjectPatch) => Promise<Project>;
  createFolder: (name: string) => Promise<Folder>;
  renameFolder: (id: string, name: string) => Promise<void>;
  deleteFolder: (id: string) => Promise<void>;
  moveProject: (projectId: string, folderId: string | null) => Promise<void>;
  /** Drop a project at a new spot in the sidebar (optionally into another folder). */
  reorderProject: (projectId: string, folderId: string | null, position: number) => Promise<void>;
  /** Owners only: deletes the workspace and everything in it. */
  deleteWorkspace: (id: string) => Promise<void>;
  renameProject: (projectId: string, name: string) => Promise<void>;
  /** Project edits (status, priority, dates, assignee, team, brief…). Optimistic; reverts on error; undoable except the brief. */
  updateProjectFields: (projectId: string, patch: ProjectPatch) => Promise<void>;
  deleteProject: (project: Project) => Promise<void>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function readStoredWorkspace(): string | null {
  try {
    return window.localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function storeWorkspace(id: string) {
  try {
    window.localStorage.setItem(STORAGE_KEY, id);
  } catch {
    // Private mode — the choice just won't persist.
  }
}

export function WorkspaceProvider({ me, children }: { me: Profile; children: ReactNode }) {
  const db = getSupabaseBrowser();
  const router = useRouter();
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [storedTeam, storeTeam] = useStoredTeam();
  const team = storedTeam || null;
  const history = useUndo();
  // Project edits from any page (Tasks, Whiteboard, sidebar, Brief) share one undo history.
  useUndoScope("app");
  /** The latest projects, for the "before" side of an undo step. */
  const projectsRef = useRef(projects);
  useLayoutEffect(() => {
    projectsRef.current = projects;
  }, [projects]);

  const loadWorkspace = useCallback(
    async (id: string) => {
      const [f, p, m] = await Promise.all([
        data.listFolders(db, id),
        data.listProjects(db, id),
        // The assignee picker can live without members; never block the sidebar on it.
        data.listMembers(db, id).catch(() => [] as Member[]),
      ]);
      setFolders(f);
      setProjects(p);
      setMembers(m);
    },
    [db],
  );

  const refresh = useCallback(async () => {
    const list = await data.listWorkspaces(db);
    setWorkspaces(list);
    const stored = readStoredWorkspace();
    const current = list.find((w) => w.id === (workspaceId ?? stored)) ?? list[0] ?? null;
    setWorkspaceId(current?.id ?? null);
    if (current) await loadWorkspace(current.id);
    setLoading(false);
  }, [db, loadWorkspace, workspaceId]);

  // Initial load only (async); later refreshes are explicit.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Teammates' project edits (Tasks list, renames, new projects) arrive as a ping; refetch the list.
  const notify = useLiveSync(workspaceId ? workspaceTopic(workspaceId) : null, () => {
    if (workspaceId) void loadWorkspace(workspaceId).catch(() => {});
  });

  // Ask Canopy saved a project change: refresh the sidebar and Tasks, here and for teammates.
  useEffect(
    () =>
      onAssistantChange((change) => {
        if (change.kind !== "project" || !workspaceId) return;
        void loadWorkspace(workspaceId).catch(() => {});
        notify();
      }),
    [loadWorkspace, notify, workspaceId],
  );

  const selectWorkspace = useCallback(
    (id: string) => {
      if (id === workspaceId) return;
      storeWorkspace(id);
      setWorkspaceId(id);
      void loadWorkspace(id);
    },
    [loadWorkspace, workspaceId],
  );

  const value = useMemo<WorkspaceContextValue>(() => {
    const workspace = workspaces.find((w) => w.id === workspaceId) ?? null;
    const requireWorkspace = () => {
      if (!workspace) throw new Error("No workspace selected");
      return workspace;
    };
    /** Save project fields (optimistic; put back on error). Undo and redo use this directly. */
    const applyFields = async (projectId: string, fields: ProjectFields) => {
      const current = projectsRef.current.find((p) => p.id === projectId);
      const before = current ? (Object.fromEntries(Object.keys(fields).map((k) => [k, current[k as keyof Project]])) as ProjectFields) : {};
      setProjects((list) => list.map((p) => (p.id === projectId ? { ...p, ...fields } : p)));
      try {
        await data.updateProject(db, projectId, fields);
        notify();
      } catch (error) {
        setProjects((list) => list.map((p) => (p.id === projectId ? { ...p, ...before } : p)));
        throw error;
      }
    };
    /** Save an edit someone made, and add it to the undo history once it's saved. */
    const editFields = async (projectId: string, fields: ProjectFields) => {
      const step = projectChangeStep(
        projectsRef.current.find((p) => p.id === projectId),
        fields,
        (f) => applyFields(projectId, f),
      );
      await applyFields(projectId, fields);
      if (step) history.record("app", step);
    };
    return {
      me,
      workspaces,
      workspace,
      folders,
      projects,
      team,
      setTeam: (next) => storeTeam(next ?? ""),
      visibleProjects: team ? projects.filter((p) => p.team === team) : projects,
      members,
      loading,
      selectWorkspace,
      refresh,
      async createWorkspace(name) {
        const ws = { ...(await data.createWorkspace(db, name)), role: "owner" as const };
        setWorkspaces((list) => [...list, ws]);
        storeWorkspace(ws.id);
        setWorkspaceId(ws.id);
        setFolders([]);
        setProjects([]);
        return ws;
      },
      async renameWorkspace(id, name) {
        await data.renameWorkspace(db, id, name);
        setWorkspaces((list) => list.map((w) => (w.id === id ? { ...w, name } : w)));
      },
      async createProject(name, folderId = null, fields = {}) {
        const project = await data.createProject(db, {
          // New projects join the team you're looking at, so they don't vanish from view.
          ...(team ? { team } : {}),
          ...fields,
          workspace_id: requireWorkspace().id,
          name,
          folder_id: folderId,
        });
        setProjects((list) => [project, ...list]);
        notify();
        return project;
      },
      async reorderProject(projectId, folderId, position) {
        await editFields(projectId, { folder_id: folderId, position });
      },
      async deleteWorkspace(id) {
        await data.deleteWorkspace(db, id);
        const remaining = workspaces.filter((w) => w.id !== id);
        setWorkspaces(remaining);
        if (id === workspaceId) {
          const next = remaining[0] ?? null;
          setWorkspaceId(next?.id ?? null);
          setFolders([]);
          setProjects([]);
          if (next) {
            storeWorkspace(next.id);
            await loadWorkspace(next.id);
          }
        }
        router.push("/dashboard");
      },
      async createFolder(name) {
        const folder = await data.createFolder(db, requireWorkspace().id, name);
        setFolders((list) => [...list, folder]);
        return folder;
      },
      async renameFolder(id, name) {
        await data.renameFolder(db, id, name);
        setFolders((list) => list.map((f) => (f.id === id ? { ...f, name } : f)));
      },
      async deleteFolder(id) {
        await data.deleteFolder(db, id);
        setFolders((list) => list.filter((f) => f.id !== id));
        setProjects((list) => list.map((p) => (p.folder_id === id ? { ...p, folder_id: null } : p)));
      },
      async moveProject(projectId, folderId) {
        await editFields(projectId, { folder_id: folderId });
      },
      async renameProject(projectId, name) {
        await editFields(projectId, { name });
      },
      async updateProjectFields(projectId, patch) {
        await editFields(projectId, patch);
      },
      async deleteProject(project) {
        await data.deleteProject(db, project);
        setProjects((list) => list.filter((p) => p.id !== project.id));
        notify();
        // Only leave the page if you were inside the project you deleted.
        if (window.location.pathname.startsWith(`/projects/${project.id}`)) router.push("/dashboard");
      },
    };
  }, [db, folders, history, loadWorkspace, loading, me, members, notify, projects, refresh, router, selectWorkspace, storeTeam, team, workspaceId, workspaces]);

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error("useWorkspace must be used inside <WorkspaceProvider>");
  return ctx;
}
