"use client";

import { Activity, FileText, Images, KanbanSquare, Link2, MoreHorizontal, Plus, Share2, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef, useState, type ReactNode } from "react";
import { useProject } from "@/components/providers/project";
import { useWorkspace } from "@/components/providers/workspace";
import { AccountMenu } from "@/components/shell/account-menu";
import { Button, IconButton } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialogs";
import { EditableText } from "@/components/ui/editable-text";
import { Menu, MenuItem, MenuSeparator } from "@/components/ui/menu";
import { EmptyState, PageLoader } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { copyText } from "@/lib/clipboard";
import { ACCEPT_ATTR } from "@/lib/upload";
import { cn } from "@/lib/utils";
import { useNewCanvas } from "./new-canvas";
import { ShareDialog } from "./share-dialog";

export function ProjectFrame({ children }: { children: ReactNode }) {
  const { project, assets, loading, missing, updateProject, uploadCreatives } = useProject();
  const ws = useWorkspace();
  const pathname = usePathname();
  const fileInput = useRef<HTMLInputElement>(null);
  const [sharing, setSharing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const toast = useToast();

  if (missing) {
    return (
      <EmptyState
        className="h-full"
        title="Project not found"
        description="It may have been deleted, or you don't have access to its workspace."
        action={
          <Link href="/dashboard">
            <Button>Back to projects</Button>
          </Link>
        }
      />
    );
  }
  if (loading || !project) return <PageLoader label="Opening project" />;

  const base = `/projects/${project.id}`;
  const tabs = [
    { href: base, label: "Canvas", icon: Images, count: assets.length },
    { href: `${base}/board`, label: "Board", icon: KanbanSquare },
    { href: `${base}/brief`, label: "Brief", icon: FileText },
    { href: `${base}/activity`, label: "Activity", icon: Activity },
  ];
  const folder = ws.folders.find((f) => f.id === project.folder_id);

  return (
    <div className="flex min-h-full flex-col">
      <header className="sticky top-0 z-30 border-b border-line bg-canvas/90 px-4 pt-4 backdrop-blur-md md:px-8 md:pt-6">
        {/* Phones stack the title over the actions, so long names aren't cut short. */}
        <div className="flex items-start justify-between gap-6 max-md:flex-col max-md:gap-3">
          <div className="min-w-0 flex-1 max-md:w-full">
            <div className="flex items-center gap-1.5 text-[12.5px] text-faint">
              <Link href="/dashboard" className="hover:text-ink hl-text">
                {ws.workspace?.name ?? "Projects"}
              </Link>
              {folder && (
                <>
                  <span>/</span>
                  <span>{folder.name}</span>
                </>
              )}
            </div>
            <EditableText
              value={project.name}
              onSave={(name) => updateProject({ name })}
              className="mt-1 block text-[22px] font-semibold tracking-tight"
              maxLength={120}
            />
            <EditableText
              value={project.description}
              onSave={(description) => updateProject({ description })}
              placeholder="Add a one-line description…"
              allowEmpty
              className="mt-0.5 block text-[13px] text-muted"
              maxLength={240}
            />
          </div>
          <div className="flex shrink-0 items-center gap-2 md:pt-4">
            <input
              ref={fileInput}
              type="file"
              accept={ACCEPT_ATTR}
              multiple
              hidden
              onChange={(event) => {
                const files = Array.from(event.target.files ?? []);
                event.target.value = "";
                if (files.length) void uploadCreatives(files, "picker");
              }}
            />
            <Button icon={<Upload className="size-3.5" />} onClick={() => fileInput.current?.click()}>
              Upload
            </Button>
            <Button variant="primary" icon={<Share2 className="size-3.5" />} onClick={() => setSharing(true)}>
              Share
            </Button>
            <Menu
              trigger={(props) => (
                <IconButton {...props} label="Project options">
                  <MoreHorizontal className="size-4" />
                </IconButton>
              )}
            >
              <MenuItem
                icon={<Link2 className="size-3.5" />}
                onSelect={async () => {
                  await copyText(`${window.location.origin}${base}`);
                  toast("Copied to clipboard", "success");
                }}
              >
                Copy project link
              </MenuItem>
              <MenuSeparator />
              <MenuItem danger icon={<Trash2 className="size-3.5" />} onSelect={() => setDeleting(true)}>
                Delete project
              </MenuItem>
            </Menu>
            <span className="mx-1 h-5 w-px bg-line max-md:hidden" />
            <AccountMenu />
          </div>
        </div>

        {/* Tabs highlight in Inspired Orange: underline when active, marker wash on hover. */}
        <nav
          className="mt-5 -mb-px flex items-end gap-6 [--color-highlight-wash:var(--color-inspired-wash)] max-md:mt-4 max-md:gap-5 max-md:overflow-x-auto max-md:[scrollbar-width:none]"
          aria-label="Project sections"
        >
          {tabs.map((tab) => {
            const active = tab.href === base ? pathname === base : pathname.startsWith(tab.href);
            return (
              <div key={tab.href} className="flex shrink-0 items-end gap-1">
                <Link
                  href={tab.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "group border-b-2 pb-2 text-[13px] font-medium transition-colors",
                    active ? "border-inspired text-ink" : "border-transparent text-muted hover:text-ink",
                  )}
                >
                  <span className="hl-child -mx-1.5 flex items-center gap-1.5 rounded-md px-1.5 py-0.5">
                    <tab.icon className={cn("size-3.5", active && "text-inspired")} />
                    {tab.label}
                    {tab.count !== undefined && tab.count > 0 && (
                      <span
                        className={cn("rounded-full px-1.5 text-[11px] tabular-nums", active ? "bg-inspired text-white" : "bg-hover text-muted")}
                      >
                        {tab.count}
                      </span>
                    )}
                  </span>
                </Link>
                {tab.href === base && <NewCanvasButton />}
              </div>
            );
          })}
        </nav>
      </header>

      <div className="flex-1">{children}</div>

      <ShareDialog
        open={sharing}
        onClose={() => setSharing(false)}
        projectId={project.id}
        projectName={project.name}
      />
      <ConfirmDialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title="Delete project?"
        description="This permanently deletes every canvas, version, comment, approval and share link in the project. It can't be undone."
        confirmLabel="Delete project"
        onConfirm={() => ws.deleteProject(project)}
      />
    </div>
  );
}

/** "+" beside the Canvas tab: start a blank canvas and open it. */
function NewCanvasButton() {
  const { create, busy } = useNewCanvas();
  return (
    <button
      type="button"
      onClick={() => void create()}
      disabled={busy}
      aria-label="New canvas"
      title="New canvas"
      className="mb-2 flex size-6 items-center justify-center rounded-md text-muted transition hover:bg-inspired hover:text-white disabled:opacity-50"
    >
      <Plus className={cn("size-3.5", busy && "animate-spin")} />
    </button>
  );
}
