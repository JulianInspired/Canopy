"use client";

import { Check, Layers, MessageCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useProject } from "@/components/providers/project";
import { MenuItem, MenuLabel, MenuSeparator, useContextMenu } from "@/components/ui/menu";
import { StatusDot } from "@/components/ui/status";
import { ASSET_STATUSES, type AssetStatus } from "@/lib/types";
import { cn, latestVersion, STATUS_META } from "@/lib/utils";
import { CreativeThumb } from "@/components/proof/creative-thumb";
import { creativeHref, useCanvasActions } from "./canvas-actions";

const DRAG_TYPE = "application/x-canopy-asset";

/** Kanban by review status — drag a card to move it along, or pick a column from its menu (long-press on touch). */
export function Board() {
  const { project, assets, urls, setStatus } = useProject();
  const router = useRouter();
  const [overColumn, setOverColumn] = useState<AssetStatus | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const canvas = useCanvasActions();
  const contextMenu = useContextMenu();

  if (!project) return null;

  const menu = (asset: (typeof assets)[number]) => (
    <>
      <MenuLabel>Move to</MenuLabel>
      {ASSET_STATUSES.map((status) => (
        <MenuItem
          key={status}
          icon={<StatusDot status={status} className="size-2" />}
          onSelect={() => asset.status !== status && void setStatus(asset.id, status)}
          hint={asset.status === status ? <Check className="size-3.5 text-ink" /> : undefined}
        >
          {STATUS_META[status].label}
        </MenuItem>
      ))}
      <MenuSeparator />
      {canvas.items(asset)}
    </>
  );

  return (
    <div className="grid min-h-[calc(100vh-11rem)] grid-cols-1 gap-4 px-4 py-4 md:px-8 md:py-6 md:grid-cols-3 xl:grid-cols-5">
      {canvas.elements}
      {contextMenu.menu}
      {ASSET_STATUSES.map((status) => {
        const column = assets.filter((a) => a.status === status);
        return (
          <section
            key={status}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = "move";
              setOverColumn(status);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOverColumn(null);
            }}
            onDrop={(event) => {
              const id = event.dataTransfer.getData(DRAG_TYPE);
              setOverColumn(null);
              if (id && assets.find((a) => a.id === id)?.status !== status) void setStatus(id, status);
            }}
            className={cn(
              "flex flex-col rounded-xl border p-2 transition-colors",
              overColumn === status ? "border-[#cfc9bd] bg-hover" : "border-line-soft bg-canvas-deep",
            )}
          >
            <header className="flex items-center gap-2 px-2 pt-1 pb-3">
              <StatusDot status={status} className="size-2" />
              <h2 className="text-[13px] font-medium">{STATUS_META[status].label}</h2>
              <span className="ml-auto text-[12px] text-faint tabular-nums">{column.length}</span>
            </header>
            <div className="flex flex-1 flex-col gap-2">
              {column.map((asset) => {
                const latest = latestVersion(asset.versions);
                return (
                  <article
                    key={asset.id}
                    draggable
                    onDragStart={(event) => {
                      event.dataTransfer.setData(DRAG_TYPE, asset.id);
                      event.dataTransfer.effectAllowed = "move";
                      setDraggingId(asset.id);
                    }}
                    onDragEnd={() => setDraggingId(null)}
                    onClick={() => router.push(creativeHref(project.id, asset.id))}
                    onContextMenu={(event) => contextMenu.open(event, menu(asset))}
                    className={cn(
                      "cursor-grab rounded-lg border border-line bg-surface p-2 shadow-soft transition hover:shadow-lift active:cursor-grabbing",
                      draggingId === asset.id && "opacity-40",
                    )}
                  >
                    <div className="relative aspect-[16/10] overflow-hidden rounded-md bg-dots">
                      <CreativeThumb version={latest} items={asset.items} urls={urls} alt="" />
                    </div>
                    <div className="mt-2 flex items-center gap-2 px-0.5">
                      <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">{asset.title}</span>
                      <span className="inline-flex items-center gap-0.5 text-[11px] text-faint">
                        <Layers className="size-3" />
                        {asset.versions.length}
                      </span>
                      {asset.openComments > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-[11px] font-medium text-accent-ink">
                          <MessageCircle className="size-3" />
                          {asset.openComments}
                        </span>
                      )}
                    </div>
                  </article>
                );
              })}
              {column.length === 0 && (
                <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-line px-3 py-8 text-center text-[12px] text-faint">
                  <span className="pointer-coarse:hidden">Drag canvases here</span>
                  <span className="hidden pointer-coarse:inline">Long-press a canvas to move it here</span>
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}
