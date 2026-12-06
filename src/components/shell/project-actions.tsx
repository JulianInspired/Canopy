"use client";

import {
  ArrowUpRight,
  CheckCircle2,
  Circle,
  ExternalLink,
  Folder as FolderIcon,
  FolderOutput,
  Link2,
  PanelRight,
  Pencil,
  Trash2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";
import { useWorkspace } from "@/components/providers/workspace";
import { ConfirmDialog, PromptDialog } from "@/components/ui/dialogs";
import { MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { useToast } from "@/components/ui/toast";
import { copyText } from "@/lib/clipboard";
import type { Project } from "@/lib/types";
import { errorMessage } from "@/lib/utils";

// One set of project actions (open, copy link, rename, mark complete, move,
// delete) for every place a project shows up: the sidebar's "..." menu and
// right-click menus on the sidebar, the Whiteboard and Tasks.

export interface ProjectMenuOptions {
  /** Tasks page: open the project's side panel. */
  onDetails?: () => void;
  /** Called after the project is deleted. */
  onDeleted?: () => void;
}

interface ProjectActions {
  /** Menu items for a project (render inside a Menu or a right-click menu). */
  menu: (project: Project, options?: ProjectMenuOptions) => ReactNode;
}

const ProjectActionsContext = createContext<ProjectActions | null>(null);

type Dialog = { kind: "rename"; project: Project } | { kind: "delete"; project: Project; onDeleted?: () => void } | null;

export function ProjectActionsProvider({ children }: { children: ReactNode }) {
  const ws = useWorkspace();
  const router = useRouter();
  const toast = useToast();
  const [dialog, setDialog] = useState<Dialog>(null);

  const value = useMemo<ProjectActions>(() => {
    const href = (project: Project) => `/projects/${project.id}`;
    const fail = (fallback: string) => (error: unknown) => toast(errorMessage(error, fallback), "error");

    return {
      menu(project, options = {}) {
        const done = project.status === "done";
        const folders = ws.folders.filter((f) => f.id !== project.folder_id);
        return (
          <>
            {options.onDetails && (
              <MenuItem icon={<PanelRight className="size-3.5" />} onSelect={options.onDetails}>
                Open details
              </MenuItem>
            )}
            <MenuItem icon={<ArrowUpRight className="size-3.5" />} onSelect={() => router.push(href(project))}>
              Open project
            </MenuItem>
            <MenuItem icon={<ExternalLink className="size-3.5" />} onSelect={() => window.open(href(project), "_blank", "noopener")}>
              Open in new tab
            </MenuItem>
            <MenuItem
              icon={<Link2 className="size-3.5" />}
              onSelect={() =>
                void copyText(`${window.location.origin}${href(project)}`)
                  .then(() => toast("Link copied", "success"))
                  .catch(fail("Couldn't copy the link"))
              }
            >
              Copy link
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon={<Pencil className="size-3.5" />} onSelect={() => setDialog({ kind: "rename", project })}>
              Rename…
            </MenuItem>
            <MenuItem
              icon={done ? <Circle className="size-3.5" /> : <CheckCircle2 className="size-3.5" />}
              onSelect={() =>
                void ws.updateProjectFields(project.id, { status: done ? "in_progress" : "done" }).catch(fail("Couldn't save that change"))
              }
            >
              {done ? "Mark incomplete" : "Mark complete"}
            </MenuItem>
            {(folders.length > 0 || project.folder_id) && (
              <>
                <MenuSeparator />
                <MenuLabel>Move to</MenuLabel>
                {project.folder_id && (
                  <MenuItem
                    icon={<FolderOutput className="size-3.5" />}
                    onSelect={() => void ws.moveProject(project.id, null).catch(fail("Couldn't move the project"))}
                  >
                    No folder
                  </MenuItem>
                )}
                {folders.map((folder) => (
                  <MenuItem
                    key={folder.id}
                    icon={<FolderIcon className="size-3.5" />}
                    onSelect={() => void ws.moveProject(project.id, folder.id).catch(fail("Couldn't move the project"))}
                  >
                    {folder.name}
                  </MenuItem>
                ))}
              </>
            )}
            <MenuSeparator />
            <MenuItem
              danger
              icon={<Trash2 className="size-3.5" />}
              onSelect={() => setDialog({ kind: "delete", project, onDeleted: options.onDeleted })}
            >
              Delete project…
            </MenuItem>
          </>
        );
      },
    };
  }, [router, toast, ws]);

  const close = () => setDialog(null);

  return (
    <ProjectActionsContext.Provider value={value}>
      {children}
      <PromptDialog
        open={dialog?.kind === "rename"}
        onClose={close}
        title="Rename project"
        label="Project name"
        initialValue={dialog?.kind === "rename" ? dialog.project.name : ""}
        onSubmit={async (name) => {
          if (dialog?.kind === "rename") await ws.renameProject(dialog.project.id, name);
        }}
      />
      <ConfirmDialog
        open={dialog?.kind === "delete"}
        onClose={close}
        title={dialog?.kind === "delete" ? `Delete “${dialog.project.name}”?` : "Delete project?"}
        description="This permanently deletes every canvas, version, comment, approval and share link in the project. It can't be undone."
        confirmLabel="Delete project"
        onConfirm={async () => {
          if (dialog?.kind !== "delete") return;
          await ws.deleteProject(dialog.project);
          dialog.onDeleted?.();
        }}
      />
    </ProjectActionsContext.Provider>
  );
}

export function useProjectActions(): ProjectActions {
  const ctx = useContext(ProjectActionsContext);
  if (!ctx) throw new Error("useProjectActions must be used inside <ProjectActionsProvider>");
  return ctx;
}
