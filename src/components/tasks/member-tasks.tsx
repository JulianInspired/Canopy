"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { useWorkspace } from "@/components/providers/workspace";
import { AccountMenu } from "@/components/shell/account-menu";
import { useProjectActions } from "@/components/shell/project-actions";
import { PageLoader } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import * as data from "@/lib/data";
import { useNow } from "@/lib/hooks";
import { projectTopic, useLiveSync } from "@/lib/realtime";
import { signPaths } from "@/lib/signed-urls";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import type { AssetWithVersions, ProjectPatch, ProjectView } from "@/lib/types";
import { errorMessage, TEAM_META, withDateOrder } from "@/lib/utils";
import { TaskGallery } from "./task-gallery";
import { TaskList, TaskPanel } from "./task-list";

interface LoadedCanvases {
  projectId: string;
  assets: AssetWithVersions[];
  urls: Record<string, string>;
}

/** The Projects page for signed-in members: the workspace's projects, live. */
export function MemberTasks({ initialOpen, initialView }: { initialOpen: string | null; initialView?: ProjectView }) {
  const ws = useWorkspace();
  const actions = useProjectActions();
  const toast = useToast();
  const router = useRouter();
  const now = useNow();
  const db = getSupabaseBrowser();
  const [openId, setOpenId] = useState<string | null>(initialOpen);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [covers, setCovers] = useState<Record<string, string>>({});
  const [canvases, setCanvases] = useState<LoadedCanvases | null>(null);

  // Keep ?project= in the address bar so a project's details can be linked to directly.
  const open = (id: string | null) => {
    setOpenId(id);
    window.history.replaceState(null, "", id ? `/projects?project=${id}` : "/projects");
  };

  const projectKey = ws.projects.map((p) => p.id).join(",");
  useEffect(() => {
    if (!projectKey) return;
    let cancelled = false;
    (async () => {
      const result = Object.values(await data.listProjectCovers(db, projectKey.split(",")));
      if (cancelled) return;
      setCounts(Object.fromEntries(result.map((c) => [c.projectId, c.creativeCount])));
      const paths = result.flatMap((c) => (c.coverPath ? [c.coverPath] : []));
      const signed = paths.length ? await signPaths(db, paths) : {};
      if (cancelled) return;
      setCovers(Object.fromEntries(result.flatMap((c) => (c.coverPath && signed[c.coverPath] ? [[c.projectId, signed[c.coverPath]]] : []))));
    })().catch(() => {
      // Counts and covers are a nicety; the views work without them.
    });
    return () => {
      cancelled = true;
    };
  }, [db, projectKey]);

  // The latest open id, so a slow response for a project you've since left is dropped.
  const openIdRef = useRef<string | null>(initialOpen);
  const loadCanvases = useCallback(
    async (projectId: string) => {
      const assets = await data.listAssets(db, projectId);
      const paths = assets.flatMap((a) => data.assetStoragePaths(a));
      const urls = paths.length ? await signPaths(db, paths) : {};
      if (openIdRef.current === projectId) setCanvases({ projectId, assets, urls });
    },
    [db],
  );

  useEffect(() => {
    openIdRef.current = openId;
    if (!openId) return;
    loadCanvases(openId).catch((error) => toast(errorMessage(error, "Couldn't load the canvases"), "error"));
  }, [loadCanvases, openId, toast]);

  // Canvases change when someone uploads or edits inside the project.
  useLiveSync(openId ? projectTopic(openId) : null, () => {
    if (openId) void loadCanvases(openId).catch(() => {});
  });

  const update = async (projectId: string, patch: ProjectPatch) => {
    try {
      await ws.updateProjectFields(projectId, withDateOrder(ws.projects.find((p) => p.id === projectId), patch));
    } catch (error) {
      toast(errorMessage(error, "Couldn't save that change"), "error");
    }
  };

  if (ws.loading) return <PageLoader label="Loading projects" />;

  const project = openId ? ws.projects.find((p) => p.id === openId) : undefined;
  const loaded = canvases && canvases.projectId === openId ? canvases : null;

  return (
    <TaskList
      workspaceName={ws.workspace ? (ws.team ? `${ws.workspace.name} · ${TEAM_META[ws.team].label}` : ws.workspace.name) : undefined}
      meId={ws.me.id}
      projects={ws.visibleProjects}
      folders={ws.folders}
      members={ws.members}
      canvasCounts={counts}
      covers={covers}
      now={now}
      openId={project ? openId : null}
      onOpen={open}
      onUpdate={(id, patch) => void update(id, patch)}
      onCreate={async (name, fields) => {
        try {
          await ws.createProject(name, null, fields);
        } catch (error) {
          toast(errorMessage(error, "Couldn't create the project"), "error");
          throw error;
        }
      }}
      projectHref={(id) => `/projects/${id}`}
      projectMenu={(p) =>
        actions.menu(p, {
          onDetails: () => open(p.id),
          onDeleted: () => {
            if (openIdRef.current === p.id) open(null);
          },
        })
      }
      trailing={<AccountMenu />}
      gallery={(props) => <TaskGallery {...props} />}
      initialView={initialView}
      panel={
        project && (
          <TaskPanel
            project={project}
            folderName={project.folder_id ? ws.folders.find((f) => f.id === project.folder_id)?.name : undefined}
            members={ws.members}
            now={now}
            canvases={loaded ? { assets: loaded.assets, urls: loaded.urls } : null}
            onUpdate={(patch) => update(project.id, patch)}
            onRename={async (name) => {
              try {
                await ws.renameProject(project.id, name);
              } catch (error) {
                toast(errorMessage(error, "Couldn't rename the project"), "error");
                throw error;
              }
            }}
            onClose={() => open(null)}
            onNewCanvas={async () => {
              try {
                const asset = await data.createCanvas(db, { project_id: project.id });
                router.push(`/projects/${project.id}/creatives/${asset.id}`);
              } catch (error) {
                toast(errorMessage(error, "Couldn't start a canvas"), "error");
              }
            }}
            projectHref={`/projects/${project.id}`}
            canvasHref={(assetId) => `/projects/${project.id}/creatives/${assetId}`}
          />
        )
      }
    />
  );
}
