"use client";

import {
  ArrowLeft,
  BadgeCheck,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns2,
  Copy,
  Eye,
  EyeOff,
  ImagePlus,
  Images,
  Layers,
  Link2,
  ClipboardList,
  Maximize,
  MessageSquare,
  MessageSquarePlus,
  Minus,
  MoreHorizontal,
  MousePointer2,
  Plus,
  Share2,
  Type,
  Upload,
  Undo2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { LogoMark } from "@/components/shell/logo";
import { Avatar } from "@/components/ui/avatar";
import { Button, IconButton } from "@/components/ui/button";
import { EditableText } from "@/components/ui/editable-text";
import { Menu, MenuItem, MenuLabel, MenuSeparator } from "@/components/ui/menu";
import { MentionTextarea, mentionsIn, type MentionPerson } from "@/components/ui/mention-textarea";
import { Kbd } from "@/components/ui/misc";
import { StatusSelect } from "@/components/ui/status";
import { useToast } from "@/components/ui/toast";
import { copyImageFromUrl, copyRich, copyText } from "@/lib/clipboard";
import type { ItemPatch } from "@/lib/data";
import { feedbackSummary } from "@/lib/feedback";
import { useIsPhone, useWindowFileDrop } from "@/lib/hooks";
import type { Approval, ApprovalDecision, Asset, AssetStatus, AssetVersion, CanvasItem, Comment } from "@/lib/types";
import { ACCEPT_ATTR } from "@/lib/upload";
import { buildThreads, cn, displayName, errorMessage, latestVersion, timeAgo } from "@/lib/utils";
import { CommentsPanel, type CommentFilter } from "./comments-panel";
import {
  PageCanvas,
  type DraftPlacement,
  type PageCanvasHandle,
  type PagePin,
  type PinDraft,
  type Tool,
  type View,
} from "./page-canvas";
import type { Point } from "./page-items";
import { PhoneComposer, PhoneReviewBar, PhoneSheet, useHeight } from "./phone-review";

/** Width of the floating comments card plus its gaps (12px each side). */
const PANEL_SPACE = 340 + 24;

export interface ProofCapabilities {
  signedIn: boolean;
  currentUserId: string | null;
  canComment: boolean;
  canResolve: boolean;
  canApprove: boolean;
  canSetStatus: boolean;
  canUpload: boolean;
}

export interface ProofActions {
  requireSignIn: () => void;
  /** `mentions`: ids of the people named with @ (members only). */
  addPin: (input: { versionId: string; itemId: string; x: number; y: number; body: string; mentions?: string[] }) => Promise<void>;
  addReply: (input: { versionId: string; parentId: string; body: string; mentions?: string[] }) => Promise<void>;
  setResolved: (commentId: string, resolved: boolean) => Promise<void>;
  deleteComment?: (commentId: string) => Promise<void>;
  submitApproval: (input: { versionId: string; decision: ApprovalDecision }) => Promise<void>;
  setStatus?: (status: AssetStatus) => Promise<void>;
  /** Rename the canvas (members). */
  rename?: (title: string) => Promise<void>;
  /** Upload the next version; `replaceItemId` picks which image on the page it replaces. */
  uploadVersion?: (file: File, replaceItemId?: string | null) => Promise<AssetVersion | null>;
  share?: () => void;
}

/** Layout editing for the latest version's page (members only). */
export interface PageEditor {
  onCreate: (item: CanvasItem) => void;
  onUpdate: (id: string, patch: ItemPatch) => void;
  onDelete: (item: CanvasItem) => void;
  /** `at` is where they were dropped; null places them beside the page. */
  onFiles: (files: File[], at: Point | null) => void | Promise<void>;
  onAddCreatives?: (at: Point) => void;
  onInteractingChange?: (busy: boolean) => void;
}

export interface ProofNav {
  backLabel: string;
  /** Omit when there's nowhere to go back to (e.g. a single-creative share link). */
  onBack?: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  index: number;
  total: number;
}

interface ProofWorkspaceProps {
  asset: Asset;
  versions: AssetVersion[];
  /** Page items for every version of this creative. */
  items: CanvasItem[];
  urls: Record<string, string>;
  /** Resolve an item's image (defaults to its signed URL in `urls`). */
  urlFor?: (item: CanvasItem) => string | undefined;
  editor?: PageEditor;
  comments: Comment[];
  approvals: Approval[];
  caps: ProofCapabilities;
  actions: ProofActions;
  nav: ProofNav;
  /** Absolute links used by the copy actions. */
  links: { creative: () => string; pin: (commentId: string, versionId: string) => string };
  initialPinId?: string | null;
  initialVersionId?: string | null;
  /** Extra controls rendered at the far right of the top bar (e.g. account). */
  trailing?: ReactNode;
  /** Teammates who can be @mentioned (members only; share links and the demo leave it out). */
  people?: MentionPerson[];
}

export function ProofWorkspace({
  asset,
  versions,
  items,
  urls,
  urlFor: urlForProp,
  editor,
  comments,
  approvals,
  caps,
  actions,
  nav,
  links,
  initialPinId,
  initialVersionId,
  trailing,
  people,
}: ProofWorkspaceProps) {
  const toast = useToast();
  // Everyone's @Name is picked out in comments; the @ list leaves out yourself.
  const mentionable = useMemo(() => people?.filter((p) => p.id !== caps.currentUserId), [people, caps.currentUserId]);
  const canvas = useRef<PageCanvasHandle>(null);
  const versionInput = useRef<HTMLInputElement>(null);
  const replaceInput = useRef<HTMLInputElement>(null);
  const addInput = useRef<HTMLInputElement>(null);
  const replaceTarget = useRef<string | null>(null);

  // null = follow the latest version (so fresh uploads appear automatically).
  const [pickedVersionId, setPickedVersionId] = useState<string | null>(initialVersionId ?? null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PinDraft | null>(null);
  const [filter, setFilter] = useState<CommentFilter>("open");
  const [showPins, setShowPins] = useState(true);
  const [drawer, setDrawer] = useState(true);
  const [compare, setCompare] = useState(false);
  const [zoom, setZoom] = useState(100);
  const [tool, setTool] = useState<Tool>(editor && caps.canUpload ? "select" : caps.canComment ? "comment" : "select");
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const deepLinked = useRef(false);

  // Phones review rather than lay out: no moving or adding items, comments in a bottom
  // sheet, and taps only drop pins while Comment is on (so looking around never does).
  const phone = useIsPhone();
  const [pinning, setPinning] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const dockRef = useRef<HTMLDivElement>(null);
  const dockHeight = useHeight(dockRef);
  const activeTool: Tool = phone ? (pinning ? "comment" : "select") : tool;

  const latest = latestVersion(versions);
  const version = versions.find((v) => v.id === pickedVersionId) ?? latest;
  const isLatest = !!version && version.id === latest?.id;
  const canEditPage = !!editor && caps.canUpload && isLatest && !phone;

  const urlFor = useCallback(
    (item: CanvasItem) => urlForProp?.(item) ?? (item.storage_path ? urls[item.storage_path] : undefined),
    [urlForProp, urls],
  );
  const pageItems = useMemo(() => items.filter((i) => i.version_id === version?.id), [items, version?.id]);
  const pageImages = useMemo(() => pageItems.filter((i) => i.kind === "image"), [pageItems]);
  const selectedImage = pageImages.find((i) => i.id === selectedItemId) ?? null;

  const versionComments = useMemo(() => comments.filter((c) => c.version_id === version?.id), [comments, version?.id]);
  const threads = useMemo(() => buildThreads(versionComments), [versionComments]);
  const otherVersionComments = useMemo(
    () => comments.filter((c) => !c.parent_id && c.version_id !== version?.id).length,
    [comments, version?.id],
  );
  const nextPinNumber = Math.max(0, ...threads.map((t) => t.root.pin_number ?? 0)) + 1;

  const pins = useMemo<PagePin[]>(
    () =>
      threads
        .filter((t) => (filter === "open" ? !t.root.resolved : t.root.resolved))
        .flatMap((t) =>
          t.root.item_id
            ? [
                {
                  id: t.root.id,
                  number: t.root.pin_number,
                  itemId: t.root.item_id,
                  x: t.root.x_percent ?? 0,
                  y: t.root.y_percent ?? 0,
                  resolved: t.root.resolved,
                },
              ]
            : [],
        ),
    [filter, threads],
  );

  // Latest decision per reviewer for the version on screen.
  const decisions = useMemo(() => {
    const byUser = new Map<string, Approval>();
    for (const a of approvals) if (a.version_id === version?.id) byUser.set(a.user_id, a);
    return Array.from(byUser.values());
  }, [approvals, version?.id]);
  const approvedBy = decisions.filter((d) => d.decision === "approved");
  const myDecision = decisions.find((d) => d.user_id === caps.currentUserId);

  const focusComment = useCallback((root: Comment, zoomIn?: boolean) => {
    if (root.item_id) {
      canvas.current?.focusPin({ itemId: root.item_id, x: root.x_percent ?? 50, y: root.y_percent ?? 50 }, { zoom: zoomIn });
    }
  }, []);

  // Deep link (?pin=…): jump to the version, open the thread, zoom to the pin.
  useEffect(() => {
    if (deepLinked.current || !initialPinId || comments.length === 0) return;
    const hit = comments.find((c) => c.id === initialPinId);
    if (!hit) return;
    deepLinked.current = true;
    const root = hit.parent_id ? comments.find((c) => c.id === hit.parent_id) : hit;
    if (!root) return;
    /* eslint-disable react-hooks/set-state-in-effect -- one-shot sync from the URL */
    setPickedVersionId(root.version_id === latest?.id ? null : root.version_id);
    setFilter(root.resolved ? "resolved" : "open");
    setActiveId(root.id);
    /* eslint-enable react-hooks/set-state-in-effect */
    focusComment(root, true);
  }, [comments, focusComment, initialPinId, latest?.id]);

  // Keep the address bar shareable: ?pin= and ?v= mirror what's on screen.
  useEffect(() => {
    const params = new URL(window.location.href);
    if (activeId) params.searchParams.set("pin", activeId);
    else params.searchParams.delete("pin");
    if (pickedVersionId && pickedVersionId !== latest?.id) params.searchParams.set("v", pickedVersionId);
    else params.searchParams.delete("v");
    if (params.toString() !== window.location.href) window.history.replaceState(null, "", params.toString());
  }, [activeId, latest?.id, pickedVersionId]);

  const selectThread = useCallback(
    (id: string, pan = true) => {
      setActiveId(id);
      setDraft(null);
      const root = comments.find((c) => c.id === id);
      if (root && pan) focusComment(root);
    },
    [comments, focusComment],
  );

  const place = (point: PinDraft) => {
    if (!caps.canComment) return toast("This link is view-only");
    if (!caps.signedIn) return actions.requireSignIn();
    setActiveId(null);
    setFilter("open");
    setShowPins(true);
    setDraft(point);
  };

  const togglePinning = () => {
    if (!pinning && !caps.signedIn) return actions.requireSignIn();
    setPinning(!pinning);
    setDraft(null);
    if (!pinning) setSheetOpen(false); // room to see where you're tapping
  };

  const pickTool = useCallback(
    (next: Tool) => {
      if (next === "comment" && !caps.canComment) return toast("This link is view-only");
      setTool(next);
      if (next === "select") setDraft(null);
    },
    [caps.canComment, toast],
  );

  const uploadVersion = async (file: File, replaceItemId?: string | null) => {
    if (!actions.uploadVersion) return;
    const created = await actions.uploadVersion(file, replaceItemId);
    if (created) {
      setPickedVersionId(null);
      setCompare(false);
      toast(`Uploaded v${created.version_number}`, "success");
    }
  };

  /** Add images beside the page, then frame everything so they're in view. */
  const addBeside = async (files: File[]) => {
    if (!editor) return;
    await editor.onFiles(files, null);
    window.setTimeout(() => canvas.current?.fit(), 80);
  };

  // Files dropped outside the page itself (header, panel) still land somewhere sensible.
  useWindowFileDrop((files) => {
    if (canEditPage) void addBeside(files);
    else if (caps.canUpload && !isLatest) toast("Switch to the latest version to add images");
  });

  const copyItemImage = useCallback(
    async (item: CanvasItem) => {
      const url = urlFor(item);
      if (!url) return;
      try {
        await copyImageFromUrl(url, { width: item.natural_width, height: item.natural_height });
        toast("Image copied to clipboard", "success");
      } catch (error) {
        toast(errorMessage(error, "Couldn't copy the image"), "error");
      }
    },
    [toast, urlFor],
  );

  const copyImage = () => {
    const target = selectedImage ?? (pageImages.length === 1 ? pageImages[0] : null);
    if (!target) return toast("Select an image on the page to copy it");
    void copyItemImage(target);
  };

  const copySummary = async () => {
    if (!version) return;
    const { plain, html } = feedbackSummary({
      title: asset.title,
      versionNumber: version.version_number,
      creativeUrl: links.creative(),
      threads,
      pinUrl: (id) => links.pin(id, version.id),
    });
    await copyRich(plain, html);
    toast("Feedback summary copied", "success");
  };

  const decide = async (decision: ApprovalDecision) => {
    if (!caps.signedIn) return actions.requireSignIn();
    if (!version) return;
    try {
      await actions.submitApproval({ versionId: version.id, decision });
      toast(decision === "approved" ? `Approved v${version.version_number}` : "Changes requested", "success");
    } catch (error) {
      toast(errorMessage(error), "error");
    }
  };

  const onReplace = useCallback((item: CanvasItem) => {
    replaceTarget.current = item.id;
    replaceInput.current?.click();
  }, []);

  // Keyboard shortcuts.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      switch (event.key) {
        case "Escape":
          if (draft) setDraft(null);
          else if (activeId) setActiveId(null);
          else if (compare) setCompare(false);
          break;
        case "ArrowLeft":
          nav.onPrev?.();
          break;
        case "ArrowRight":
          nav.onNext?.();
          break;
        case "p":
        case "P":
          setShowPins((v) => !v);
          break;
        case "v":
        case "V":
          pickTool("select");
          break;
        case "c":
        case "C":
          if (event.shiftKey) {
            if (versions.length > 1) setCompare((v) => !v);
          } else pickTool("comment");
          break;
        case "t":
        case "T":
          if (!canEditPage || compare) return;
          setTool("select");
          canvas.current?.addText();
          break;
        case "=":
        case "+":
          canvas.current?.zoomBy(1.25);
          break;
        case "-":
          canvas.current?.zoomBy(0.8);
          break;
        case "0":
          canvas.current?.fit();
          break;
        case "1":
          canvas.current?.zoomTo(1);
          break;
        default:
          return;
      }
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [activeId, canEditPage, compare, draft, nav, pickTool, versions.length]);

  if (!version) return null;

  // The comments card floats over the canvas; center controls in what's left. Phones use the sheet instead.
  const panelOpen = drawer && !compare && !phone;
  const visibleCenter = panelOpen ? `calc((100% - ${PANEL_SPACE}px) / 2)` : "50%";
  const showRail = !compare && (canEditPage || caps.canComment);
  const hint =
    compare || draft || !caps.canComment || pageImages.length === 0
      ? null
      : phone
        ? pinning
          ? "Tap the design to pin a comment"
          : threads.length === 0
            ? "Tap Comment to leave feedback"
            : null
        : threads.length > 0
          ? null
          : tool === "comment"
            ? "Click an image to leave a pin"
            : "Press C (or pick the comment tool) to leave a pin";
  const openCount = threads.filter((t) => !t.root.resolved).length;
  const canCopyImage = !!selectedImage || pageImages.length === 1;

  const commentsPanel = (bare: boolean) => (
    <CommentsPanel
      bare={bare}
      threads={threads}
      versionNumber={version.version_number}
      otherVersionComments={otherVersionComments}
      activeId={activeId}
      onSelect={(id) => selectThread(id)}
      filter={filter}
      onFilter={(f) => {
        setFilter(f);
        setActiveId(null);
      }}
      showPins={showPins}
      onTogglePins={() => setShowPins((v) => !v)}
      canComment={caps.canComment}
      canResolve={caps.canResolve}
      signedIn={caps.signedIn}
      currentUserId={caps.currentUserId}
      onRequireSignIn={actions.requireSignIn}
      people={people}
      mentionable={mentionable}
      onReply={async (parentId, body) => {
        try {
          await actions.addReply({ versionId: version.id, parentId, body, mentions: mentionsIn(body, people ?? []) });
        } catch (error) {
          toast(errorMessage(error), "error");
          throw error;
        }
      }}
      onResolve={async (id, resolved) => {
        try {
          await actions.setResolved(id, resolved);
          if (resolved && activeId === id) setActiveId(null);
          toast(resolved ? "Resolved" : "Reopened", "success");
        } catch (error) {
          toast(errorMessage(error), "error");
        }
      }}
      onDelete={
        actions.deleteComment
          ? async (id) => {
              try {
                await actions.deleteComment?.(id);
                if (activeId === id) setActiveId(null);
              } catch (error) {
                toast(errorMessage(error), "error");
              }
            }
          : undefined
      }
      onCopyPinLink={async (id) => {
        await copyText(links.pin(id, version.id));
        toast("Link to pin copied", "success");
      }}
      onCopySummary={() => void copySummary()}
    />
  );

  const postPin = async (body: string) => {
    if (!draft) return;
    await actions.addPin({
      versionId: version.id,
      itemId: draft.itemId,
      x: draft.x,
      y: draft.y,
      body,
      mentions: mentionsIn(body, people ?? []),
    });
    setDraft(null);
  };

  return (
    <div className="flex h-full flex-col bg-canvas">
      <input
        ref={versionInput}
        type="file"
        accept={ACCEPT_ATTR}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void uploadVersion(file, selectedImage?.id ?? null);
        }}
      />
      <input
        ref={replaceInput}
        type="file"
        accept={ACCEPT_ATTR}
        hidden
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file && replaceTarget.current) void uploadVersion(file, replaceTarget.current);
          replaceTarget.current = null;
        }}
      />
      <input
        ref={addInput}
        type="file"
        accept={ACCEPT_ATTR}
        multiple
        hidden
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          event.target.value = "";
          if (files.length) void addBeside(files);
        }}
      />

      {/* Top bar */}
      <header className="z-30 flex h-14 shrink-0 items-center gap-3 border-b border-line bg-canvas/95 px-3 backdrop-blur max-md:box-content max-md:gap-2 max-md:pt-[env(safe-area-inset-top)]">
        {nav.onBack ? (
          <Button
            variant="ghost"
            size="sm"
            icon={<ArrowLeft className="size-3.5" />}
            onClick={nav.onBack}
            aria-label={`Back to ${nav.backLabel}`}
            className="max-w-48 max-md:size-8 max-md:px-0"
          >
            <span className="truncate max-md:hidden">{nav.backLabel}</span>
          </Button>
        ) : (
          <span className="flex items-center gap-2 pl-1.5 text-[13px] text-muted">
            <LogoMark className="size-5" />
            <span className="max-w-40 truncate max-md:hidden">{nav.backLabel}</span>
          </span>
        )}
        <span className="h-5 w-px bg-line max-md:hidden" />

        {/* Phones: the title on top, version and status underneath. */}
        <div className="flex min-w-0 items-center gap-2.5 max-md:flex-1 max-md:flex-col max-md:items-start max-md:gap-0.5">
          {actions.rename ? (
            <EditableText
              value={asset.title}
              onSave={(title) => actions.rename?.(title)}
              className="max-w-72 truncate text-[14px] font-semibold tracking-tight max-md:max-w-full"
              maxLength={200}
            />
          ) : (
            <h1 className="max-w-full truncate text-[14px] font-semibold tracking-tight">{asset.title}</h1>
          )}
          <div className="flex shrink-0 items-center gap-2.5 max-md:gap-1.5">
          <Menu
            align="start"
            trigger={(p) => (
              <button
                type="button"
                {...p}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-surface px-2 py-0.5 text-[12px] font-medium shadow-soft hl"
              >
                <Layers className="size-3 text-muted" />v{version.version_number}
                {!isLatest && <span className="text-faint">of {latest?.version_number}</span>}
                <ChevronDown className="size-3 text-faint" />
              </button>
            )}
          >
            <MenuLabel>Versions</MenuLabel>
            {[...versions].reverse().map((v) => (
              <MenuItem
                key={v.id}
                onSelect={() => {
                  setPickedVersionId(v.id === latest?.id ? null : v.id);
                  setActiveId(null);
                  setDraft(null);
                }}
                hint={v.id === version.id ? <Check className="size-3.5 text-ink" /> : timeAgo(v.created_at)}
              >
                v{v.version_number}
                {v.id === latest?.id ? " · latest" : ""}
              </MenuItem>
            ))}
            {caps.canUpload && actions.uploadVersion && (
              <>
                <MenuSeparator />
                <MenuItem icon={<Upload className="size-3.5" />} onSelect={() => versionInput.current?.click()}>
                  {selectedImage
                    ? `Upload v${(latest?.version_number ?? 0) + 1} of the selected image…`
                    : `Upload v${(latest?.version_number ?? 0) + 1}…`}
                </MenuItem>
              </>
            )}
          </Menu>
          <StatusSelect
            status={asset.status}
            onChange={caps.canSetStatus && actions.setStatus ? (s) => void actions.setStatus?.(s) : undefined}
          />
          </div>
        </div>

        {nav.total > 1 && (
          <div className="ml-2 hidden items-center gap-0.5 text-[12px] text-muted md:flex">
            <IconButton label="Previous canvas (←)" size="sm" onClick={nav.onPrev} disabled={!nav.onPrev}>
              <ChevronLeft className="size-4" />
            </IconButton>
            <span className="min-w-10 text-center tabular-nums">
              {nav.index + 1} / {nav.total}
            </span>
            <IconButton label="Next canvas (→)" size="sm" onClick={nav.onNext} disabled={!nav.onNext}>
              <ChevronRight className="size-4" />
            </IconButton>
          </div>
        )}

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {approvedBy.length > 0 && (
            <div className="mr-1 hidden items-center gap-1.5 lg:flex" title={approvedBy.map((a) => displayName(a.user)).join(", ")}>
              <div className="flex -space-x-1.5">
                {approvedBy.slice(0, 3).map((a) => (
                  <Avatar key={a.id} profile={a.user} size={20} className="ring-2 ring-canvas" />
                ))}
              </div>
              <span className="text-[12px] text-status-approved-ink">
                Approved{approvedBy.length === 1 ? ` by ${displayName(approvedBy[0].user).split(" ")[0]}` : ` ×${approvedBy.length}`}
              </span>
            </div>
          )}

          {/* Phones: these move to the ⋯ menu and the bar under the canvas. */}
          <div className="contents max-md:hidden">
          <IconButton label={canCopyImage ? "Copy image" : "Copy image (select one first)"} onClick={copyImage}>
            <Copy className="size-4" />
          </IconButton>
          <Menu
            trigger={(p) => (
              <IconButton {...p} label="Copy link">
                <Link2 className="size-4" />
              </IconButton>
            )}
          >
            <MenuItem
              icon={<Link2 className="size-3.5" />}
              onSelect={async () => {
                await copyText(links.creative());
                toast("Copied to clipboard", "success");
              }}
            >
              Copy link to canvas
            </MenuItem>
            {activeId && (
              <MenuItem
                icon={<Link2 className="size-3.5" />}
                onSelect={async () => {
                  await copyText(links.pin(activeId, version.id));
                  toast("Link to pin copied", "success");
                }}
              >
                Copy link to selected pin
              </MenuItem>
            )}
            <MenuItem icon={<ClipboardList className="size-3.5" />} onSelect={() => void copySummary()}>
              Copy feedback summary
            </MenuItem>
          </Menu>
          {actions.share && (
            <Button size="sm" icon={<Share2 className="size-3.5" />} onClick={actions.share}>
              Share
            </Button>
          )}

          {caps.canApprove && <ApproveButton decision={myDecision?.decision} onDecide={(d) => void decide(d)} />}

          <IconButton label={drawer ? "Hide comments" : "Show comments"} active={drawer && !compare} onClick={() => setDrawer((v) => !v)}>
            <MessageSquare className="size-4" />
          </IconButton>
          </div>

          <div className="md:hidden">
            <Menu
              align="end"
              trigger={(p) => (
                <IconButton {...p} label="More">
                  <MoreHorizontal className="size-4" />
                </IconButton>
              )}
            >
              {nav.onPrev && (
                <MenuItem icon={<ChevronLeft className="size-3.5" />} onSelect={nav.onPrev} hint={`${nav.index + 1} / ${nav.total}`}>
                  Previous canvas
                </MenuItem>
              )}
              {nav.onNext && (
                <MenuItem icon={<ChevronRight className="size-3.5" />} onSelect={nav.onNext} hint={`${nav.index + 1} / ${nav.total}`}>
                  Next canvas
                </MenuItem>
              )}
              {(nav.onPrev || nav.onNext) && <MenuSeparator />}
              <MenuItem
                icon={<Link2 className="size-3.5" />}
                onSelect={async () => {
                  await copyText(links.creative());
                  toast("Copied to clipboard", "success");
                }}
              >
                Copy link to canvas
              </MenuItem>
              {activeId && (
                <MenuItem
                  icon={<Link2 className="size-3.5" />}
                  onSelect={async () => {
                    await copyText(links.pin(activeId, version.id));
                    toast("Link to pin copied", "success");
                  }}
                >
                  Copy link to selected pin
                </MenuItem>
              )}
              <MenuItem icon={<ClipboardList className="size-3.5" />} onSelect={() => void copySummary()}>
                Copy feedback summary
              </MenuItem>
              {canCopyImage && (
                <MenuItem icon={<Copy className="size-3.5" />} onSelect={copyImage}>
                  Copy image
                </MenuItem>
              )}
              {actions.share && (
                <MenuItem icon={<Share2 className="size-3.5" />} onSelect={actions.share}>
                  Share…
                </MenuItem>
              )}
              <MenuSeparator />
              <MenuItem icon={showPins ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />} onSelect={() => setShowPins((v) => !v)}>
                {showPins ? "Hide pins" : "Show pins"}
              </MenuItem>
            </Menu>
          </div>
          {trailing}
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1 overflow-hidden">
          {compare ? (
            <CompareView versions={versions} items={items} urlFor={urlFor} rightId={version.id} onExit={() => setCompare(false)} />
          ) : (
            <PageCanvas
              ref={canvas}
              ids={{ assetId: asset.id, versionId: version.id }}
              items={pageItems}
              urlFor={urlFor}
              tool={activeTool}
              canEdit={canEditPage}
              pins={pins}
              showPins={showPins}
              activePinId={activeId}
              onPinSelect={(id) => {
                selectThread(id, false);
                if (phone) setSheetOpen(true);
              }}
              onPlace={place}
              onBackgroundClick={() => {
                setDraft(null);
                setActiveId(null);
                if (phone) setSheetOpen(false);
              }}
              draft={draft}
              draftNumber={nextPinNumber}
              onCreate={editor?.onCreate}
              onUpdate={editor?.onUpdate}
              onDelete={editor?.onDelete}
              onFiles={editor ? (files, at) => editor.onFiles(files, at) : undefined}
              onReplace={actions.uploadVersion ? onReplace : undefined}
              onCopyImage={(item) => void copyItemImage(item)}
              onSelectionChange={setSelectedItemId}
              onInteractingChange={editor?.onInteractingChange}
              onZoomChange={(k) => setZoom(Math.round(k * 100))}
              fitKey={version.id}
              insetRight={panelOpen ? PANEL_SPACE : 0}
              insetBottom={phone ? dockHeight : 0}
              renderDraft={
                phone ? undefined : (placement) => <Composer placement={placement} people={mentionable} onCancel={() => setDraft(null)} onSubmit={postPin} />
              }
            />
          )}

          {/* Tool rail */}
          {showRail && (
            <div className="absolute top-1/2 left-4 z-30 flex -translate-y-1/2 flex-col gap-1 rounded-xl border border-line bg-surface/95 p-1 shadow-lift backdrop-blur max-md:hidden">
              <IconButton label="Select and move (V)" active={tool === "select"} onClick={() => pickTool("select")}>
                <MousePointer2 className="size-4" />
              </IconButton>
              {caps.canComment && (
                <IconButton label="Comment (C)" active={tool === "comment"} onClick={() => pickTool("comment")}>
                  <MessageSquarePlus className="size-4" />
                </IconButton>
              )}
              {canEditPage && (
                <>
                  <span className="mx-auto my-0.5 h-px w-5 bg-line" />
                  <IconButton
                    label="Add a text label (T, or double-click the page)"
                    onClick={() => {
                      setTool("select");
                      canvas.current?.addText();
                    }}
                  >
                    <Type className="size-4" />
                  </IconButton>
                  <IconButton label="Add images to this page" onClick={() => addInput.current?.click()}>
                    <ImagePlus className="size-4" />
                  </IconButton>
                  {editor?.onAddCreatives && (
                    <IconButton
                      label="Add other canvases from this project"
                      onClick={() => editor.onAddCreatives?.(canvas.current?.center() ?? { x: 0, y: 0 })}
                    >
                      <Images className="size-4" />
                    </IconButton>
                  )}
                </>
              )}
            </div>
          )}

          {/* Floating canvas toolbar */}
          {!compare && (
            <div
              style={{ left: visibleCenter }}
              className="absolute bottom-5 z-20 flex -translate-x-1/2 items-center gap-0.5 rounded-xl border border-line bg-surface/95 p-1 shadow-lift backdrop-blur transition-[left] duration-300 ease-out"
            >
              <IconButton label="Zoom out (−)" size="sm" onClick={() => canvas.current?.zoomBy(0.8)} className="max-md:hidden">
                <Minus className="size-3.5" />
              </IconButton>
              <Menu
                side="top"
                align="start"
                trigger={(p) => (
                  <button type="button" {...p} className="h-7 min-w-14 rounded-md px-2 text-[12px] font-medium tabular-nums hl">
                    {zoom}%
                  </button>
                )}
              >
                <MenuItem onSelect={() => canvas.current?.fit()} hint={<Kbd>0</Kbd>}>
                  Fit to screen
                </MenuItem>
                {[0.5, 1, 2].map((k) => (
                  <MenuItem key={k} onSelect={() => canvas.current?.zoomTo(k)} hint={k === 1 ? <Kbd>1</Kbd> : undefined}>
                    {k * 100}%
                  </MenuItem>
                ))}
              </Menu>
              <IconButton label="Zoom in (+)" size="sm" onClick={() => canvas.current?.zoomBy(1.25)} className="max-md:hidden">
                <Plus className="size-3.5" />
              </IconButton>
              <IconButton label="Fit to screen (0)" size="sm" onClick={() => canvas.current?.fit()}>
                <Maximize className="size-3.5" />
              </IconButton>
              <span className="mx-1 h-4 w-px bg-line max-md:hidden" />
              <IconButton label={showPins ? "Hide pins (P)" : "Show pins (P)"} size="sm" onClick={() => setShowPins((v) => !v)} className="max-md:hidden">
                {showPins ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5" />}
              </IconButton>
              {versions.length > 1 && (
                <IconButton label="Compare versions (⇧C)" size="sm" onClick={() => setCompare(true)} className="max-md:hidden">
                  <Columns2 className="size-3.5" />
                </IconButton>
              )}
            </div>
          )}

          {!compare && !isLatest && caps.canUpload && (
            <div
              style={{ left: visibleCenter }}
              className="absolute top-4 z-20 flex -translate-x-1/2 animate-fade-in items-center gap-2 rounded-full border border-line bg-surface/95 py-1 pr-1 pl-3.5 text-[12px] whitespace-nowrap text-muted shadow-lift backdrop-blur transition-[left] duration-300"
            >
              Viewing v{version.version_number}.<span className="max-md:hidden"> Older versions are read-only.</span>
              <button
                type="button"
                onClick={() => setPickedVersionId(null)}
                className="rounded-full bg-ink px-2.5 py-1 font-medium text-white hl-solid"
              >
                Go to v{latest?.version_number}
              </button>
            </div>
          )}

          {hint && showPins && (isLatest || !caps.canUpload) && (
            <div
              style={{ left: visibleCenter }}
              className="pointer-events-none absolute top-4 z-20 -translate-x-1/2 animate-fade-in rounded-full bg-ink/90 px-3.5 py-1.5 text-[12px] whitespace-nowrap text-white shadow-lift transition-[left] duration-300"
            >
              {hint}
            </div>
          )}

          {/* Floating comments card */}
          {!compare && (
            <div
              aria-hidden={!drawer}
              className={cn(
                "absolute top-3 right-3 bottom-3 z-20 w-[340px] transition-[transform,opacity] duration-300 ease-out max-md:hidden",
                drawer ? "translate-x-0 opacity-100" : "pointer-events-none translate-x-[calc(100%+16px)] opacity-0",
              )}
            >
              {commentsPanel(false)}
            </div>
          )}

          {/* Phones: the pin composer or the comments sheet, over the bottom of the canvas. */}
          {!compare && (
            <div ref={dockRef} className={cn("absolute inset-x-0 bottom-0 z-30 md:hidden", phone && sheetOpen && !draft && "h-[55%]")}>
              {phone && draft ? (
                <PhoneComposer number={nextPinNumber} people={mentionable} onCancel={() => setDraft(null)} onSubmit={postPin} />
              ) : phone && sheetOpen ? (
                <PhoneSheet onClose={() => setSheetOpen(false)}>{commentsPanel(true)}</PhoneSheet>
              ) : null}
            </div>
          )}
        </div>
      </div>

      {!compare && (
        <PhoneReviewBar
          openCount={openCount}
          sheetOpen={sheetOpen}
          onToggleSheet={() => setSheetOpen((v) => !v)}
          canComment={caps.canComment}
          pinning={pinning}
          onTogglePinning={togglePinning}
          approve={
            caps.canApprove ? (
              <ApproveButton decision={myDecision?.decision} onDecide={(d) => void decide(d)} label="Approve" size="md" menuSide="top" />
            ) : undefined
          }
        />
      )}
    </div>
  );
}

/** Approve, with Request changes in its menu. Shows "Approved" once you have. */
function ApproveButton({
  decision,
  onDecide,
  label = "Approve design",
  size = "sm",
  menuSide,
}: {
  decision: ApprovalDecision | undefined;
  onDecide: (decision: ApprovalDecision) => void;
  label?: string;
  size?: "sm" | "md";
  menuSide?: "top";
}) {
  const approved = decision === "approved";
  return (
    <div className="flex items-center">
      <Button
        size={size}
        variant={approved ? "soft" : "primary"}
        icon={<BadgeCheck className="size-3.5" />}
        onClick={() => onDecide("approved")}
        className={cn("rounded-r-none", approved && "text-status-approved-ink")}
      >
        {approved ? "Approved" : label}
      </Button>
      <Menu
        side={menuSide}
        trigger={(p) => (
          <button
            type="button"
            {...p}
            aria-label="More review decisions"
            className={cn(
              "flex items-center border-l transition",
              size === "sm" ? "h-7 rounded-r-md px-1.5" : "h-8.5 rounded-r-lg px-2",
              approved ? "border-press bg-hover text-ink hover:bg-press" : "border-white/15 bg-ink text-white hover:bg-[#33332f]",
            )}
          >
            <ChevronDown className="size-3.5" />
          </button>
        )}
      >
        <MenuItem icon={<Undo2 className="size-3.5" />} onSelect={() => onDecide("changes_requested")}>
          Request changes
        </MenuItem>
      </Menu>
    </div>
  );
}

function Composer({
  placement,
  people,
  onSubmit,
  onCancel,
}: {
  placement: DraftPlacement;
  people?: MentionPerson[];
  onSubmit: (body: string) => Promise<void>;
  onCancel: () => void;
}) {
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  const submit = async () => {
    const text = body.trim();
    if (!text || busy) return;
    setBusy(true);
    try {
      await onSubmit(text);
    } catch (error) {
      toast(errorMessage(error), "error");
      setBusy(false);
    }
  };

  const top = Math.min(Math.max(8, placement.top - 34), Math.max(8, placement.containerHeight - 170));
  const style =
    placement.side === "right" ? { left: placement.left + 34, top } : { left: placement.left - 292, top };

  return (
    <div
      data-ui
      data-scroll
      style={style}
      onPointerDown={(e) => e.stopPropagation()}
      className="absolute z-40 w-[280px] animate-pop-in rounded-xl border border-line bg-surface p-2.5 shadow-pop"
    >
      <MentionTextarea
        autoFocus
        value={body}
        onChange={setBody}
        people={people}
        onKeyDown={(e) => {
          if (e.key === "Escape") onCancel();
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey || !e.shiftKey)) {
            e.preventDefault();
            void submit();
          }
        }}
        rows={3}
        placeholder={people?.length ? "Leave feedback… @ to mention" : "Leave feedback on this spot…"}
        className="block w-full resize-none rounded-lg bg-canvas px-2.5 py-2 text-[13px] leading-relaxed outline-none placeholder:text-faint focus:bg-[#f7f6f2]"
      />
      <div className="mt-2 flex items-center justify-between">
        <span className="text-[11px] text-faint" title="Shift+Enter for a new line">
          Enter to post
        </span>
        <div className="flex gap-1">
          <Button size="sm" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
          <Button size="sm" variant="primary" loading={busy} disabled={!body.trim()} onClick={() => void submit()}>
            Post
          </Button>
        </div>
      </div>
    </div>
  );
}

function CompareView({
  versions,
  items,
  urlFor,
  rightId,
  onExit,
}: {
  versions: AssetVersion[];
  items: CanvasItem[];
  urlFor: (item: CanvasItem) => string | undefined;
  rightId: string;
  onExit: () => void;
}) {
  const rightIndex = Math.max(0, versions.findIndex((v) => v.id === rightId));
  const [leftId, setLeftId] = useState(versions[Math.max(0, rightIndex - 1)]?.id ?? versions[0].id);
  const [rightSel, setRightSel] = useState(rightId);
  const [view, setView] = useState<View | undefined>(undefined);
  const [synced, setSynced] = useState(true);
  const left = versions.find((v) => v.id === leftId) ?? versions[0];
  const right = versions.find((v) => v.id === rightSel) ?? versions[versions.length - 1];

  const pane = (v: AssetVersion, onPick: (id: string) => void, master: boolean) => (
    <div className="relative min-w-0 flex-1">
      <PageCanvas
        ids={{ assetId: v.asset_id, versionId: v.id }}
        items={items.filter((i) => i.version_id === v.id)}
        urlFor={urlFor}
        fitKey={v.id}
        view={synced ? view : undefined}
        onViewChange={synced ? setView : undefined}
        fitOnLoad={!synced || master || !view}
      />
      <div className="absolute top-3 left-3 z-20">
        <Menu
          align="start"
          trigger={(p) => (
            <button
              type="button"
              {...p}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface/95 px-2.5 py-1 text-[12.5px] font-medium shadow-soft backdrop-blur hover:bg-surface"
            >
              <Layers className="size-3.5 text-muted" /> v{v.version_number}
              <span className="text-faint">· {timeAgo(v.created_at)}</span>
              <ChevronDown className="size-3 text-faint" />
            </button>
          )}
        >
          {[...versions].reverse().map((option) => (
            <MenuItem
              key={option.id}
              onSelect={() => onPick(option.id)}
              hint={option.id === v.id ? <Check className="size-3.5 text-ink" /> : undefined}
            >
              v{option.version_number}
            </MenuItem>
          ))}
        </Menu>
      </div>
    </div>
  );

  return (
    <div className="flex h-full flex-col">
      <div className="flex min-h-0 flex-1 divide-x divide-line">
        {pane(left, setLeftId, true)}
        {pane(right, setRightSel, false)}
      </div>
      <div className="absolute bottom-5 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-xl border border-line bg-surface/95 p-1 pl-3 shadow-lift backdrop-blur">
        <label className="flex cursor-pointer items-center gap-2 pr-2 text-[12px] text-muted">
          <input type="checkbox" checked={synced} onChange={(e) => setSynced(e.target.checked)} className="accent-[#1f1f1e]" />
          Sync zoom &amp; pan
        </label>
        <span className="h-4 w-px bg-line" />
        <Button size="sm" variant="ghost" onClick={onExit}>
          Exit compare <Kbd>Esc</Kbd>
        </Button>
      </div>
    </div>
  );
}
