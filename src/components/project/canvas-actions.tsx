"use client";

import { ArrowUpRight, Copy, ExternalLink, Layers, Link2, Pencil, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { singleImagePath } from "@/components/proof/creative-thumb";
import { useProject } from "@/components/providers/project";
import { ConfirmDialog, PromptDialog } from "@/components/ui/dialogs";
import { MenuItem, MenuSeparator } from "@/components/ui/menu";
import { useToast } from "@/components/ui/toast";
import { copyImageFromUrl, copyText } from "@/lib/clipboard";
import type { AssetWithVersions } from "@/lib/types";
import { ACCEPT_ATTR } from "@/lib/upload";
import { errorMessage, latestVersion } from "@/lib/utils";

export function creativeHref(projectId: string, assetId: string) {
  return `/projects/${projectId}/creatives/${assetId}`;
}

/** True when the canvas shows one image, so "Copy image" knows what to copy. */
export function canCopyImage(asset: AssetWithVersions) {
  return !!singleImagePath(latestVersion(asset.versions), asset.items);
}

/**
 * Canvas actions shared by the canvas grid and board: menu items for a "..."
 * menu or a right-click menu, plus the dialogs and file picker they use
 * (render `elements` once).
 */
export function useCanvasActions() {
  const { project, urls, uploadVersion, renameAsset, removeAsset } = useProject();
  const router = useRouter();
  const toast = useToast();
  const [renaming, setRenaming] = useState<AssetWithVersions | null>(null);
  const [deleting, setDeleting] = useState<AssetWithVersions | null>(null);
  const versionInput = useRef<HTMLInputElement>(null);
  const versionTarget = useRef<string | null>(null);

  const href = (asset: AssetWithVersions) => (project ? creativeHref(project.id, asset.id) : "/dashboard");

  const copyImage = async (asset: AssetWithVersions) => {
    const latest = latestVersion(asset.versions);
    const path = singleImagePath(latest, asset.items);
    if (!path) return toast("This page has several images. Open it and select one to copy.");
    const url = urls[path];
    if (!url) return;
    const item = asset.items.find((i) => i.storage_path === path);
    try {
      await copyImageFromUrl(url, {
        width: item?.natural_width ?? latest?.width,
        height: item?.natural_height ?? latest?.height,
      });
      toast("Image copied to clipboard", "success");
    } catch (error) {
      toast(errorMessage(error, "Couldn't copy the image"), "error");
    }
  };

  const copyLink = async (asset: AssetWithVersions) => {
    try {
      await copyText(`${window.location.origin}${href(asset)}`);
      toast("Link copied", "success");
    } catch (error) {
      toast(errorMessage(error, "Couldn't copy the link"), "error");
    }
  };

  const items = (asset: AssetWithVersions) => (
    <>
      <MenuItem icon={<ArrowUpRight className="size-3.5" />} onSelect={() => router.push(href(asset))}>
        Open
      </MenuItem>
      <MenuItem icon={<ExternalLink className="size-3.5" />} onSelect={() => window.open(href(asset), "_blank", "noopener")}>
        Open in new tab
      </MenuItem>
      {canCopyImage(asset) && (
        <MenuItem icon={<Copy className="size-3.5" />} onSelect={() => void copyImage(asset)}>
          Copy image
        </MenuItem>
      )}
      <MenuItem icon={<Link2 className="size-3.5" />} onSelect={() => void copyLink(asset)}>
        Copy link
      </MenuItem>
      <MenuItem
        icon={<Layers className="size-3.5" />}
        onSelect={() => {
          versionTarget.current = asset.id;
          versionInput.current?.click();
        }}
      >
        Upload v{asset.versions.length + 1}…
      </MenuItem>
      <MenuSeparator />
      <MenuItem icon={<Pencil className="size-3.5" />} onSelect={() => setRenaming(asset)}>
        Rename…
      </MenuItem>
      <MenuItem danger icon={<Trash2 className="size-3.5" />} onSelect={() => setDeleting(asset)}>
        Delete canvas…
      </MenuItem>
    </>
  );

  const elements = (
    <>
      <input
        ref={versionInput}
        type="file"
        accept={ACCEPT_ATTR}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file && versionTarget.current) void uploadVersion(versionTarget.current, file);
        }}
      />
      <PromptDialog
        open={!!renaming}
        onClose={() => setRenaming(null)}
        title="Rename canvas"
        label="Title"
        initialValue={renaming?.title ?? ""}
        onSubmit={async (title) => {
          if (renaming) await renameAsset(renaming.id, title);
        }}
      />
      <ConfirmDialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="Delete canvas?"
        description={`“${deleting?.title}” and all of its versions, pins and approvals will be permanently deleted.`}
        confirmLabel="Delete canvas"
        onConfirm={async () => {
          if (deleting) await removeAsset(deleting);
        }}
      />
    </>
  );

  return { items, elements, copyImage, href };
}
