"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useUploads } from "@/components/providers/uploads";
import { useWorkspace } from "@/components/providers/workspace";
import { useToast } from "@/components/ui/toast";
import { onAssistantChange } from "@/lib/assistant/changes";
import { uploadNewCreative, uploadVersionFile } from "@/lib/creatives";
import * as data from "@/lib/data";
import { projectTopic, useLiveSync } from "@/lib/realtime";
import { signPaths } from "@/lib/signed-urls";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import type { Asset, AssetStatus, AssetVersion, AssetWithVersions, Project, ProjectPatch } from "@/lib/types";
import { errorMessage, fileBaseName } from "@/lib/utils";
import { pastedTitle } from "@/lib/upload";

interface ProjectContextValue {
  project: Project | null;
  assets: AssetWithVersions[];
  /** storage_path → signed URL */
  urls: Record<string, string>;
  loading: boolean;
  missing: boolean;
  refresh: () => Promise<void>;
  /** Tell other open views (teammates, guests) to refetch. */
  notify: () => void;
  updateProject: (patch: ProjectPatch) => Promise<void>;
  setStatus: (assetId: string, status: AssetStatus) => Promise<void>;
  renameAsset: (assetId: string, title: string) => Promise<void>;
  removeAsset: (asset: AssetWithVersions) => Promise<void>;
  uploadCreatives: (files: File[], source?: "paste" | "drop" | "picker") => Promise<void>;
  /** Start a blank canvas (empty v1). Returns it, or null if it failed (a toast explains). */
  createCanvas: (title?: string) => Promise<Asset | null>;
  /** Upload the next version. On a multi-image page, `replaceItemId` picks the image it replaces. */
  uploadVersion: (assetId: string, file: File, replaceItemId?: string | null) => Promise<AssetVersion | null>;
  /** Sign storage paths (e.g. freshly uploaded page images) into `urls`. */
  signUrls: (paths: string[]) => Promise<void>;
}

const ProjectContext = createContext<ProjectContextValue | null>(null);

export function ProjectProvider({ projectId, children }: { projectId: string; children: ReactNode }) {
  const db = getSupabaseBrowser();
  const ws = useWorkspace();
  const runUpload = useUploads();
  const toast = useToast();
  const [project, setProject] = useState<Project | null>(null);
  const [assets, setAssets] = useState<AssetWithVersions[]>([]);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [missing, setMissing] = useState(false);

  const loadAssets = useCallback(async () => {
    const list = await data.listAssets(db, projectId);
    const paths = list.flatMap((a) => data.assetStoragePaths(a));
    const signed = paths.length ? await signPaths(db, paths) : {};
    setUrls((current) => ({ ...current, ...signed }));
    setAssets(list);
  }, [db, projectId]);

  const refresh = useCallback(async () => {
    try {
      const p = await data.getProject(db, projectId);
      if (!p) {
        setMissing(true);
        return;
      }
      setProject(p);
      await loadAssets();
    } catch (error) {
      toast(errorMessage(error, "Couldn't load the project"), "error");
    } finally {
      setLoading(false);
    }
  }, [db, loadAssets, projectId, toast]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  // Keep the sidebar's workspace in step with the project being viewed.
  const { selectWorkspace, workspace } = ws;
  useEffect(() => {
    if (project && workspace && project.workspace_id !== workspace.id) selectWorkspace(project.workspace_id);
  }, [project, selectWorkspace, workspace]);

  const notify = useLiveSync(projectTopic(projectId), () => void refresh());

  // Ask Canopy saved a change to this project: reload, and tell teammates' screens.
  useEffect(
    () =>
      onAssistantChange((change) => {
        if (change.kind === "request" || change.projectId !== projectId) return;
        void refresh();
        notify();
      }),
    [notify, projectId, refresh],
  );

  // The workspace's copy is the live one: undo, the sidebar and teammates all change it.
  const live = ws.projects.find((p) => p.id === projectId);
  const shown = useMemo(() => (project && live ? { ...project, ...live } : project), [live, project]);

  const value = useMemo<ProjectContextValue>(() => {
    const target = () => {
      if (!project) throw new Error("Project not loaded");
      return { workspaceId: project.workspace_id, projectId: project.id };
    };
    const afterWrite = async () => {
      await loadAssets();
      notify();
    };

    return {
      project: shown,
      assets,
      urls,
      loading,
      missing,
      refresh,
      notify,
      async updateProject(patch) {
        if (!project) return;
        // Through the workspace, so the change can be undone (and the sidebar follows).
        await ws.updateProjectFields(project.id, patch);
        setProject((current) => (current ? { ...current, ...patch } : current));
        notify();
      },
      async setStatus(assetId, status) {
        const previous = assets;
        setAssets((list) => list.map((a) => (a.id === assetId ? { ...a, status } : a)));
        try {
          await data.updateAsset(db, assetId, { status });
          notify();
        } catch (error) {
          setAssets(previous);
          toast(errorMessage(error), "error");
        }
      },
      async renameAsset(assetId, title) {
        await data.updateAsset(db, assetId, { title });
        setAssets((list) => list.map((a) => (a.id === assetId ? { ...a, title } : a)));
        notify();
      },
      async removeAsset(asset) {
        await data.deleteAsset(db, asset);
        setAssets((list) => list.filter((a) => a.id !== asset.id));
        notify();
      },
      async uploadCreatives(files, source = "picker") {
        const t = target();
        await Promise.all(
          files.map((file) => {
            const title = source === "paste" && /^image\.\w+$/i.test(file.name) ? pastedTitle() : fileBaseName(file.name);
            return runUpload(file.name || title, (onProgress) => uploadNewCreative(db, t, file, title, onProgress));
          }),
        );
        await afterWrite();
      },
      async createCanvas(title) {
        if (!project) return null;
        try {
          const asset = await data.createCanvas(db, { project_id: project.id, title });
          await afterWrite();
          return asset;
        } catch (error) {
          toast(errorMessage(error, "Couldn't create the canvas"), "error");
          return null;
        }
      },
      async uploadVersion(assetId, file, replaceItemId) {
        const t = target();
        const asset = assets.find((a) => a.id === assetId);
        const label = `${asset?.title ?? "Canvas"} · v${(asset?.versions.length ?? 0) + 1}`;
        const version = await runUpload(label, (onProgress) =>
          uploadVersionFile(db, { ...t, assetId }, file, onProgress, replaceItemId),
        );
        if (version) await afterWrite();
        return version;
      },
      async signUrls(paths) {
        if (paths.length === 0) return;
        const signed = await signPaths(db, paths);
        setUrls((current) => ({ ...current, ...signed }));
      },
    };
  }, [assets, db, loadAssets, loading, missing, notify, project, refresh, runUpload, shown, toast, urls, ws]);

  return <ProjectContext.Provider value={value}>{children}</ProjectContext.Provider>;
}

export function useProject(): ProjectContextValue {
  const ctx = useContext(ProjectContext);
  if (!ctx) throw new Error("useProject must be used inside <ProjectProvider>");
  return ctx;
}
