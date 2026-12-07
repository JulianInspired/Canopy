"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ShareDialog } from "@/components/project/share-dialog";
import { AssistantButton } from "@/components/assistant/assistant-panel";
import { AccountMenu } from "@/components/shell/account-menu";
import { useProject } from "@/components/providers/project";
import { useUploads } from "@/components/providers/uploads";
import { useWorkspace } from "@/components/providers/workspace";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialogs";
import { peopleFromMembers } from "@/components/ui/mention-textarea";
import { EmptyState, PageLoader } from "@/components/ui/misc";
import { useToast } from "@/components/ui/toast";
import { copyIntoPage, uploadItemFile } from "@/lib/creatives";
import * as data from "@/lib/data";
import { CREATIVES_BUCKET } from "@/lib/env";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import type { Approval, AssetWithVersions, CanvasItem, Comment } from "@/lib/types";
import { readImageSize, validateImage } from "@/lib/upload";
import { errorMessage, fileBaseName, latestVersion } from "@/lib/utils";
import { useCanvasUndo } from "./canvas-undo";
import { CreativePicker } from "./creative-picker";
import { besideBounds, boundsOf, newItem, nextZ, placedSize, type Point } from "./page-items";
import { ProofWorkspace, type PageEditor, type ProofActions, type ProofCapabilities, type ProofNav } from "./proof-workspace";

const MEMBER_CAPS = {
  signedIn: true,
  canComment: true,
  canResolve: true,
  canApprove: true,
  canSetStatus: true,
  canUpload: true,
} as const;

/** The full-screen proofing canvas for workspace members. */
export function MemberProof({
  assetId,
  initialPinId,
  initialVersionId,
}: {
  assetId: string;
  initialPinId: string | null;
  initialVersionId: string | null;
}) {
  const db = getSupabaseBrowser();
  const router = useRouter();
  const toast = useToast();
  const runUpload = useUploads();
  const { me, members } = useWorkspace();
  const people = useMemo(() => peopleFromMembers(members), [members]);
  const { project, assets, urls, loading, missing, refresh, notify, setStatus, uploadVersion, signUrls, renameAsset } = useProject();
  const [comments, setComments] = useState<Comment[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [sharing, setSharing] = useState(false);

  const loadFeedback = useCallback(async () => {
    const [c, a] = await Promise.all([data.listComments(db, assetId), data.listApprovals(db, assetId)]);
    setComments(c);
    setApprovals(a);
  }, [assetId, db]);

  // `assets` gets a new identity on every project refetch (including live
  // pings from teammates and guests), which re-pulls the threads too.
  useEffect(() => {
    // Async fetch; state is set after the request resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadFeedback();
  }, [assets, loadFeedback]);

  const index = assets.findIndex((a) => a.id === assetId);
  const asset = index >= 0 ? assets[index] : undefined;

  const hrefFor = useCallback((id: string) => `/projects/${project?.id}/creatives/${id}`, [project?.id]);

  const nav = useMemo<ProofNav>(
    () => ({
      backLabel: project?.name ?? "Back",
      onBack: () => router.push(`/projects/${project?.id}`),
      onPrev: index > 0 ? () => router.push(hrefFor(assets[index - 1].id)) : undefined,
      onNext: index >= 0 && index < assets.length - 1 ? () => router.push(hrefFor(assets[index + 1].id)) : undefined,
      index: Math.max(0, index),
      total: assets.length,
    }),
    [assets, hrefFor, index, project?.id, project?.name, router],
  );

  // ---- page items: edited optimistically, saved as you go ---------------------
  // null until the first copy from the server lands.
  const [localItems, setLocalItems] = useState<CanvasItem[] | null>(null);
  const items = useMemo(() => localItems ?? asset?.items ?? [], [asset?.items, localItems]);
  const setItems = useCallback(
    (update: (list: CanvasItem[]) => CanvasItem[]) => setLocalItems((prev) => update(prev ?? [])),
    [],
  );
  const [localUrls, setLocalUrls] = useState<Record<string, string>>({});
  const [confirmDelete, setConfirmDelete] = useState<{ item: CanvasItem; threads: number } | null>(null);
  const [pickerAt, setPickerAt] = useState<Point | null>(null);
  const itemsRef = useRef(items);
  useLayoutEffect(() => {
    itemsRef.current = items;
  }, [items]);
  const pending = useRef(new Set<string>()); // images still uploading (not in the database yet)
  const busy = useRef(false); // dragging, resizing or typing
  const inflight = useRef(0); // writes not yet confirmed
  const stale = useRef(false); // a refresh arrived while we couldn't apply it

  // Adopt the server's items whenever the project refetches, unless you're
  // mid-gesture or a write is in flight (then catch up right after).
  const serverItems = asset?.items;
  useEffect(() => {
    if (!serverItems) return;
    if (busy.current || inflight.current > 0) {
      stale.current = true;
      return;
    }
    setLocalItems((prev) => [...serverItems, ...(prev ?? []).filter((i) => pending.current.has(i.id))]);
  }, [serverItems]);

  const catchUp = useCallback(() => {
    if (busy.current || inflight.current > 0 || !stale.current) return;
    stale.current = false;
    void refresh();
  }, [refresh]);

  const onInteractingChange = useCallback(
    (isBusy: boolean) => {
      busy.current = isBusy;
      if (!isBusy) catchUp();
    },
    [catchUp],
  );

  const persist = useCallback(
    async (write: () => Promise<void>) => {
      inflight.current += 1;
      try {
        await write();
        notify();
      } catch (error) {
        toast(errorMessage(error), "error");
        stale.current = true; // put back what the server has
      } finally {
        inflight.current -= 1;
        catchUp();
      }
    },
    [catchUp, notify, toast],
  );

  // Release local previews when leaving.
  const localUrlsRef = useRef(localUrls);
  useLayoutEffect(() => {
    localUrlsRef.current = localUrls;
  }, [localUrls]);
  useEffect(() => () => Object.values(localUrlsRef.current).forEach((u) => URL.revokeObjectURL(u)), []);

  const urlFor = useCallback(
    (item: CanvasItem) => localUrls[item.id] ?? (item.storage_path ? urls[item.storage_path] : undefined),
    [localUrls, urls],
  );

  const removeFileIfUnused = useCallback(
    async (item: CanvasItem) => {
      const path = item.storage_path;
      if (!path || !asset) return;
      const used =
        asset.versions.some((v) => v.storage_path === path) ||
        itemsRef.current.some((i) => i.id !== item.id && i.storage_path === path) ||
        asset.items.some((i) => i.id !== item.id && i.storage_path === path);
      if (!used) await db.storage.from(CREATIVES_BUCKET).remove([path]);
    },
    [asset, db],
  );

  /** Take an item off the page. `keepFile` leaves its image in storage, for undo. */
  const deleteNow = useCallback(
    (item: CanvasItem, keepFile = false) => {
      setItems((list) => list.filter((i) => i.id !== item.id));
      if (pending.current.has(item.id)) return; // the upload finishes, sees it's gone, and cleans up
      return persist(async () => {
        await data.deleteItem(db, item.id);
        if (!keepFile) await removeFileIfUnused(item);
      });
    },
    [db, persist, removeFileIfUnused, setItems],
  );

  const insertNow = useCallback(
    (item: CanvasItem) => {
      setItems((list) => [...list.filter((i) => i.id !== item.id), item]);
      return persist(() => data.insertItem(db, item));
    },
    [db, persist, setItems],
  );

  const updateNow = useCallback(
    (id: string, patch: data.ItemPatch) => {
      setItems((list) => list.map((i) => (i.id === id ? { ...i, ...patch } : i)));
      if (pending.current.has(id)) return; // saved with its final position once the upload lands
      return persist(() => data.updateItem(db, id, patch));
    },
    [db, persist, setItems],
  );

  // Cmd/Ctrl+Z: this canvas keeps its own history while it's open. A deleted
  // image's file stays in storage until the delete can't be undone any more.
  const undoable = useCanvasUndo(`canvas:${assetId}`, {
    items: () => itemsRef.current,
    insert: insertNow,
    update: updateNow,
    remove: (item) => deleteNow(item, true),
    release: (item) => void removeFileIfUnused(item),
  });

  /** Insert an image item once its file is in storage (upload or copy). */
  const landImage = useCallback(
    async (item: CanvasItem, store: () => Promise<string>, label: string) => {
      const drop = () => {
        pending.current.delete(item.id);
        setItems((list) => list.filter((i) => i.id !== item.id));
      };
      const path = await runUpload(label, async () => store());
      if (!path) return drop();
      const current = itemsRef.current.find((i) => i.id === item.id);
      if (!current) {
        pending.current.delete(item.id); // deleted while uploading
        await db.storage.from(CREATIVES_BUCKET).remove([path]);
        return;
      }
      inflight.current += 1;
      try {
        await data.insertItem(db, { ...current, storage_path: path });
        pending.current.delete(item.id);
        setItems((list) => list.map((i) => (i.id === item.id ? { ...i, storage_path: path } : i)));
        undoable.added({ ...current, storage_path: path });
        await signUrls([path]);
        notify();
      } catch (error) {
        toast(errorMessage(error), "error");
        await db.storage.from(CREATIVES_BUCKET).remove([path]);
        drop();
      } finally {
        inflight.current -= 1;
        catchUp();
      }
    },
    [catchUp, db, notify, runUpload, setItems, signUrls, toast, undoable],
  );

  const versionId = asset ? latestVersion(asset.versions)?.id : undefined;

  const editor = useMemo<PageEditor | undefined>(() => {
    if (!asset || !project || !versionId) return undefined;
    const ids = { assetId: asset.id, versionId };
    const target = { workspaceId: project.workspace_id, projectId: project.id, assetId: asset.id };
    const pageItems = () => itemsRef.current.filter((i) => i.version_id === versionId);

    return {
      onInteractingChange,
      onCreate(item) {
        void insertNow(item);
        undoable.added(item);
      },
      onUpdate(id, patch) {
        if (!pending.current.has(id)) undoable.changing(id, patch);
        void updateNow(id, patch);
      },
      onDelete(item) {
        const threads = comments.filter((c) => c.item_id === item.id && !c.parent_id).length;
        // Pinned comments would lose their place for good, so that delete asks first and can't be undone.
        if (threads > 0) setConfirmDelete({ item, threads });
        // Still uploading: there's nothing saved to bring back.
        else if (pending.current.has(item.id)) void deleteNow(item);
        else undoable.remove(item);
      },
      async onFiles(files, at) {
        let z = nextZ(pageItems());
        let cursor: Point | null = at ? null : besideBounds(pageItems());
        for (const file of files) {
          const invalid = validateImage(file);
          if (invalid) {
            toast(invalid, "error");
            continue;
          }
          const natural = await readImageSize(file);
          const size = placedSize(natural);
          const origin: Point = cursor ?? { x: at!.x - size.width / 2, y: at!.y - size.height / 2 };
          const item = newItem(ids, "image", { ...origin, ...size }, z++, {
            mime_type: file.type,
            natural_width: natural?.width ?? null,
            natural_height: natural?.height ?? null,
            file_size: file.size,
            text: /^image\.\w+$/i.test(file.name) ? null : fileBaseName(file.name),
          });
          cursor = { x: origin.x + size.width + 40, y: origin.y };
          pending.current.add(item.id);
          setLocalUrls((m) => ({ ...m, [item.id]: URL.createObjectURL(file) }));
          setItems((list) => [...list, item]);
          void landImage(item, () => uploadItemFile(db, { ...target, itemId: item.id }, file), file.name || "Pasted image");
        }
      },
      onAddCreatives: (at) => setPickerAt(at),
    };
  }, [asset, comments, db, deleteNow, insertNow, landImage, onInteractingChange, project, setItems, toast, undoable, updateNow, versionId]);

  /** Copy other creatives' latest pages onto this one, side by side. */
  const placeCreatives = useCallback(
    (chosen: AssetWithVersions[], at: Point) => {
      if (!asset || !project || !versionId) return;
      const ids = { assetId: asset.id, versionId };
      const target = { workspaceId: project.workspace_id, projectId: project.id, assetId: asset.id };
      let z = nextZ(itemsRef.current.filter((i) => i.version_id === versionId));
      let x = at.x;
      for (const source of chosen) {
        const sourceVersion = latestVersion(source.versions);
        const page = source.items.filter((i) => i.version_id === sourceVersion?.id).sort((a, b) => a.z - b.z);
        const b = boundsOf(page.map((i) => ({ x: i.x, y: i.y, width: i.width, height: i.height || 40 })));
        if (!b) continue;
        const dx = x - b.x;
        const dy = at.y - b.height / 2 - b.y;
        for (const original of page) {
          const copy = newItem(ids, original.kind, { x: original.x + dx, y: original.y + dy, width: original.width, height: original.height }, z++, {
            mime_type: original.mime_type,
            natural_width: original.natural_width,
            natural_height: original.natural_height,
            file_size: original.file_size,
            text: original.kind === "image" ? (original.text ?? source.title) : original.text,
            style: original.style,
          });
          if (original.kind === "text" || !original.storage_path) {
            editor?.onCreate(copy);
            continue;
          }
          const sourcePath = original.storage_path;
          if (urls[sourcePath]) setLocalUrls((m) => ({ ...m, [copy.id]: urls[sourcePath] }));
          pending.current.add(copy.id);
          setItems((list) => [...list, copy]);
          void landImage(copy, () => copyIntoPage(db, { ...target, itemId: copy.id }, sourcePath), source.title);
        }
        x += b.width + 80;
      }
    },
    [asset, db, editor, landImage, project, setItems, urls, versionId],
  );

  const actions = useMemo<ProofActions>(() => {
    const afterFeedback = async () => {
      await loadFeedback();
      notify();
    };
    return {
      requireSignIn: () => {},
      async addPin({ versionId: v, itemId, x, y, body, mentions }) {
        await data.addPin(db, { asset_id: assetId, version_id: v, item_id: itemId, x_percent: x, y_percent: y, body, mentions });
        await afterFeedback();
      },
      async addReply({ versionId: v, parentId, body, mentions }) {
        await data.addReply(db, { asset_id: assetId, version_id: v, parent_id: parentId, body, mentions });
        await afterFeedback();
      },
      async setResolved(id, resolved) {
        await data.setCommentResolved(db, id, resolved);
        await afterFeedback();
      },
      async deleteComment(id) {
        await data.deleteComment(db, id);
        await afterFeedback();
      },
      async submitApproval({ versionId: v, decision }) {
        await data.submitApproval(db, { asset_id: assetId, version_id: v, decision });
        await refresh(); // the approval also moves the status
        notify();
      },
      setStatus: (status) => setStatus(assetId, status),
      rename: (title) => renameAsset(assetId, title),
      uploadVersion: (file, replaceItemId) => uploadVersion(assetId, file, replaceItemId),
      share: () => setSharing(true),
    };
  }, [assetId, db, loadFeedback, notify, refresh, renameAsset, setStatus, uploadVersion]);

  const caps = useMemo<ProofCapabilities>(() => ({ ...MEMBER_CAPS, currentUserId: me.id }), [me.id]);

  if (missing) {
    return (
      <EmptyState
        className="h-full"
        title="Project not found"
        action={
          <Link href="/projects">
            <Button>Back to projects</Button>
          </Link>
        }
      />
    );
  }
  if (loading || !project) return <PageLoader label="Opening canvas" />;
  if (!asset) {
    return (
      <EmptyState
        className="h-full"
        title="Canvas not found"
        description="It may have been deleted."
        action={
          <Link href={`/projects/${project.id}`}>
            <Button>Back to {project.name}</Button>
          </Link>
        }
      />
    );
  }

  const origin = typeof window === "undefined" ? "" : window.location.origin;

  return (
    <div className="h-full">
      <ProofWorkspace
        key={asset.id}
        asset={asset}
        versions={asset.versions}
        items={items}
        urls={urls}
        urlFor={urlFor}
        editor={editor}
        comments={comments}
        approvals={approvals}
        caps={caps}
        actions={actions}
        nav={nav}
        links={{
          creative: () => `${origin}${hrefFor(asset.id)}`,
          pin: (commentId) => `${origin}${hrefFor(asset.id)}?pin=${commentId}`,
        }}
        initialPinId={initialPinId}
        initialVersionId={initialVersionId}
        people={people}
        trailing={
          <>
            <AssistantButton />
            <AccountMenu size={26} showOnPhone />
          </>
        }
      />
      <ShareDialog
        open={sharing}
        onClose={() => setSharing(false)}
        projectId={project.id}
        projectName={project.name}
        asset={{ id: asset.id, title: asset.title }}
      />
      <CreativePicker
        open={pickerAt !== null}
        onClose={() => setPickerAt(null)}
        assets={assets.filter((a) => a.id !== asset.id)}
        urls={urls}
        onPick={(chosen) => pickerAt && placeCreatives(chosen, pickerAt)}
      />
      <ConfirmDialog
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        title="Remove this image?"
        description={
          confirmDelete
            ? `It has ${confirmDelete.threads} comment thread${confirmDelete.threads === 1 ? "" : "s"}. They'll stay in the comments list, without a pin on the page. This can't be undone.`
            : ""
        }
        confirmLabel="Remove image"
        onConfirm={async () => {
          if (confirmDelete) void deleteNow(confirmDelete.item);
        }}
      />
    </div>
  );
}
