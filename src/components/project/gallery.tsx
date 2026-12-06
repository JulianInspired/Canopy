"use client";

import { Copy, ImagePlus, Layers, MessageCircle, MoreHorizontal, Plus, Upload } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";
import { CreativeThumb } from "@/components/proof/creative-thumb";
import { useProject } from "@/components/providers/project";
import { Button, IconButton } from "@/components/ui/button";
import { Menu, useContextMenu } from "@/components/ui/menu";
import { EmptyState, Kbd } from "@/components/ui/misc";
import { StatusSelect } from "@/components/ui/status";
import { useToast } from "@/components/ui/toast";
import { markDropHandled, useImagePaste, useModKey, useWindowFileDrop } from "@/lib/hooks";
import { ASSET_STATUSES, type AssetStatus, type AssetWithVersions } from "@/lib/types";
import { ACCEPT_ATTR, dragHasFiles, extractImageFiles } from "@/lib/upload";
import { cn, latestVersion, STATUS_META } from "@/lib/utils";
import { canCopyImage, useCanvasActions } from "./canvas-actions";
import { NewCanvasTile, useNewCanvas } from "./new-canvas";

export function Gallery() {
  const { project, assets, urls, uploadCreatives, uploadVersion, setStatus } = useProject();
  const toast = useToast();
  const mod = useModKey();
  const [filter, setFilter] = useState<AssetStatus | "all">("all");
  const pickerInput = useRef<HTMLInputElement>(null);
  const newCanvas = useNewCanvas();
  const canvas = useCanvasActions();
  const contextMenu = useContextMenu();

  const dragging = useWindowFileDrop((files) => void uploadCreatives(files, "drop"));
  useImagePaste((files) => {
    toast(files.length > 1 ? `Uploading ${files.length} pasted images` : "Uploading pasted image");
    void uploadCreatives(files, "paste");
  });

  const counts = useMemo(() => {
    const map = { all: assets.length } as Record<AssetStatus | "all", number>;
    for (const s of ASSET_STATUSES) map[s] = assets.filter((a) => a.status === s).length;
    return map;
  }, [assets]);

  const visible = filter === "all" ? assets : assets.filter((a) => a.status === filter);

  if (!project) return null;

  return (
    <div className="relative px-4 py-4 md:px-8 md:py-6">
      {canvas.elements}
      {contextMenu.menu}
      <input
        ref={pickerInput}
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

      {assets.length > 0 && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1">
            {(["all", ...ASSET_STATUSES] as const).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12.5px] font-medium transition",
                  filter === key ? "bg-ink text-white" : "text-muted hover:text-ink hl",
                )}
              >
                {key === "all" ? "All" : STATUS_META[key].label}
                <span className={cn("tabular-nums", filter === key ? "text-white/60" : "text-faint")}>{counts[key]}</span>
              </button>
            ))}
          </div>
          <p className="flex items-center gap-1.5 text-[12px] text-faint max-md:hidden">
            Drop files anywhere or paste with <Kbd>{mod}</Kbd>
            <Kbd>V</Kbd>
          </p>
        </div>
      )}

      {assets.length === 0 ? (
        <>
          <button
            type="button"
            onClick={() => pickerInput.current?.click()}
            className="group block w-full rounded-2xl border-2 border-dashed border-line bg-dots transition hover:border-[#d2cdc2]"
          >
            <EmptyState
              icon={<ImagePlus className="size-5" />}
              title="Drop your first designs here"
              description={
                <>
                  PNG, JPG, WebP, GIF or SVG up to 50 MB. You can also copy a frame from Figma or take a screenshot and paste it
                  with {mod}
                  +V.
                </>
              }
              action={
                <span className="inline-flex h-8.5 items-center gap-2 rounded-lg bg-ink px-3 text-[13px] font-medium text-white shadow-soft">
                  <Upload className="size-3.5" /> Choose files
                </span>
              }
            />
          </button>
          <div className="mt-4 flex items-center justify-center gap-2 text-[12.5px] text-muted">
            or
            <Button
              size="sm"
              icon={<Plus className="size-3.5" />}
              loading={newCanvas.busy}
              onClick={() => void newCanvas.create()}
            >
              Start a blank canvas
            </Button>
          </div>
        </>
      ) : visible.length === 0 ? (
        <EmptyState title={`Nothing ${STATUS_META[filter as AssetStatus].label.toLowerCase()} yet`} />
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-5">
          {filter === "all" && <NewCanvasTile />}
          {visible.map((asset) => (
            <CreativeCard
              key={asset.id}
              asset={asset}
              href={canvas.href(asset)}
              urls={urls}
              menu={canvas.items(asset)}
              onStatus={(status) => void setStatus(asset.id, status)}
              onDropVersion={(file) => void uploadVersion(asset.id, file)}
              onCopyImage={() => void canvas.copyImage(asset)}
              onContextMenu={(event) => contextMenu.open(event, canvas.items(asset))}
            />
          ))}
        </div>
      )}

      {/* Page-wide drop hint (cards handle their own "add version" drops). */}
      {dragging && (
        <div className="pointer-events-none fixed inset-3 z-40 flex animate-fade-in items-end justify-center rounded-2xl border-2 border-dashed border-[#bdb7aa] bg-canvas/40 pb-10">
          <div className="flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-[13px] font-medium text-white shadow-pop">
            <ImagePlus className="size-4" />
            Drop to add new canvases, or onto a card to upload a new version
          </div>
        </div>
      )}
    </div>
  );
}

interface CreativeCardProps {
  asset: AssetWithVersions;
  href: string;
  urls: Record<string, string>;
  /** The card's actions, for the "..." menu. */
  menu: ReactNode;
  onStatus: (status: AssetStatus) => void;
  onDropVersion: (file: File) => void;
  onCopyImage: () => void;
  onContextMenu: (event: ReactMouseEvent) => void;
}

function CreativeCard({ asset, href, urls, menu, onStatus, onDropVersion, onCopyImage, onContextMenu }: CreativeCardProps) {
  const [over, setOver] = useState(false);
  const versionCount = asset.versions.length;
  const latest = latestVersion(asset.versions);
  const copyable = canCopyImage(asset);

  return (
    <div
      onContextMenu={onContextMenu}
      onDragOver={(event) => {
        if (!dragHasFiles(event)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        if (!over) setOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(event) => {
        if (!dragHasFiles(event)) return;
        event.preventDefault();
        markDropHandled(event);
        setOver(false);
        const [file] = extractImageFiles(event.dataTransfer);
        if (file) onDropVersion(file);
      }}
      className={cn(
        "group relative rounded-xl border bg-surface shadow-soft transition duration-200",
        over ? "z-50 border-ink shadow-lift" : "border-line hover:-translate-y-0.5 hover:shadow-lift",
      )}
    >
      <Link href={href} className="relative block aspect-[4/3] overflow-hidden rounded-t-xl border-b border-line-soft bg-dots">
        <CreativeThumb version={latest} items={asset.items} urls={urls} alt={asset.title} className="group-hover:scale-[1.02]" />
        {over && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-surface/85 text-[13px] font-medium backdrop-blur-[2px]">
            <Layers className="size-5" />
            Drop to add v{versionCount + 1}
          </div>
        )}
      </Link>

      {/* Quick actions */}
      <div className="absolute top-2 right-2 flex gap-1 opacity-0 transition group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
        {copyable && (
          <IconButton label="Copy image" size="sm" onClick={onCopyImage} className="bg-surface/95 shadow-soft ring-1 ring-line">
            <Copy className="size-3.5" />
          </IconButton>
        )}
        <Menu
          trigger={(props) => (
            <IconButton {...props} label="More actions" size="sm" className="bg-surface/95 shadow-soft ring-1 ring-line">
              <MoreHorizontal className="size-3.5" />
            </IconButton>
          )}
        >
          {menu}
        </Menu>
      </div>

      <div className="px-3.5 pt-3 pb-3.5">
        <Link href={href} className="block w-fit max-w-full truncate text-[13.5px] font-medium hl-text">
          {asset.title}
        </Link>
        <div className="mt-2 flex items-center gap-2">
          <StatusSelect status={asset.status} onChange={onStatus} />
          <span className="ml-auto inline-flex items-center gap-1 rounded-md bg-hover px-1.5 py-0.5 text-[11px] font-medium text-muted tabular-nums">
            <Layers className="size-3" />v{versionCount}
          </span>
          {asset.openComments > 0 && (
            <span className="inline-flex items-center gap-1 rounded-md bg-accent-soft px-1.5 py-0.5 text-[11px] font-medium text-accent-ink tabular-nums">
              <MessageCircle className="size-3" />
              {asset.openComments}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
