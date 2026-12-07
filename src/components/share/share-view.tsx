"use client";

import { Copy, Eye, Layers, Lock, LogOut, MessageCircle, MessageSquare, BadgeCheck, Link2Off } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { GoogleButton, signInWithGoogle } from "@/components/google-button";
import { ProofWorkspace, type ProofActions, type ProofCapabilities, type ProofNav } from "@/components/proof/proof-workspace";
import { shareUrl } from "@/components/project/share-dialog";
import { Logo, LogoMark } from "@/components/shell/logo";
import { Avatar } from "@/components/ui/avatar";
import { Button, IconButton } from "@/components/ui/button";
import { Menu, MenuItem } from "@/components/ui/menu";
import { PageLoader } from "@/components/ui/misc";
import { Modal } from "@/components/ui/modal";
import { StatusPill } from "@/components/ui/status";
import { useToast } from "@/components/ui/toast";
import { CreativeThumb, singleImagePath } from "@/components/proof/creative-thumb";
import { copyImageFromUrl } from "@/lib/clipboard";
import { projectTopic, useLiveSync } from "@/lib/realtime";
import {
  fetchShareBundle,
  shareAddComment,
  shareSetResolved,
  shareSubmitApproval,
  type ShareBundle,
  type ShareBundleOk,
  type ShareViewer,
} from "@/lib/share";
import { getSupabaseBrowser } from "@/lib/supabase/client";
import type { AssetVersion, CanvasItem } from "@/lib/types";
import { cn, errorMessage, latestVersion, PERMISSION_LABEL, permissionAtLeast } from "@/lib/utils";

/** Public review page for a share link. Viewing is open; feedback needs Google sign-in. */
export function ShareView({ token }: { token: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [bundle, setBundle] = useState<ShareBundle | null>(null);
  const [gate, setGate] = useState(false);

  const load = useCallback(async () => {
    setBundle(await fetchShareBundle(token));
  }, [token]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const projectId = bundle?.status === "ok" ? bundle.project.id : null;
  const notify = useLiveSync(projectId ? projectTopic(projectId) : null, () => void load());

  const currentPath = `${pathname}${searchParams.size ? `?${searchParams.toString()}` : ""}`;

  if (!bundle) return <FullScreen><PageLoader label="Opening" /></FullScreen>;

  if (bundle.status === "not_found") {
    return (
      <Notice icon={<Link2Off className="size-5" />} title="This link isn't active">
        It may have been turned off or replaced. Ask whoever shared it for a fresh link.
      </Notice>
    );
  }

  if (bundle.status === "error") {
    return (
      <Notice icon={<Link2Off className="size-5" />} title="Couldn't open this link">
        {bundle.message}
      </Notice>
    );
  }

  if (bundle.status === "restricted") {
    return (
      <Notice icon={<Lock className="size-5" />} title={`“${bundle.project_name}” is invite-only`}>
        {bundle.signed_in ? (
          <>
            You&apos;re signed in as <strong className="text-ink">{bundle.email}</strong>, which isn&apos;t on the invite list.
            <Button
              className="mt-5 w-full"
              onClick={async () => {
                await getSupabaseBrowser().auth.signOut();
                await signInWithGoogle(currentPath);
              }}
            >
              Use a different Google account
            </Button>
          </>
        ) : (
          <>
            Sign in with the Google account this was shared with.
            <GoogleButton next={currentPath} className="mt-5" />
          </>
        )}
      </Notice>
    );
  }

  return (
    <ShareReady
      bundle={bundle}
      token={token}
      assetParam={bundle.link.asset_id ?? searchParams.get("asset")}
      pinParam={searchParams.get("pin")}
      versionParam={searchParams.get("v")}
      onOpen={(assetId) => router.push(assetId ? `${pathname}?asset=${assetId}` : pathname, { scroll: false })}
      reload={load}
      notify={notify}
      requireSignIn={() => setGate(true)}
      gate={
        <Modal
          open={gate}
          onClose={() => setGate(false)}
          size="sm"
          title="Sign in with Google to leave feedback"
          description="Your Google name and photo appear next to your pins, replies and approvals so the team knows who said what."
        >
          <GoogleButton next={currentPath} />
        </Modal>
      }
    />
  );
}

function ShareReady({
  bundle,
  token,
  assetParam,
  pinParam,
  versionParam,
  onOpen,
  reload,
  notify,
  requireSignIn,
  gate,
}: {
  bundle: ShareBundleOk;
  token: string;
  assetParam: string | null;
  pinParam: string | null;
  versionParam: string | null;
  onOpen: (assetId: string | null) => void;
  reload: () => Promise<void>;
  notify: () => void;
  requireSignIn: () => void;
  gate: ReactNode;
}) {
  const db = getSupabaseBrowser();
  const { link, viewer } = bundle;

  const versionsByAsset = useMemo(() => {
    const map = new Map<string, AssetVersion[]>();
    for (const v of bundle.versions) map.set(v.asset_id, [...(map.get(v.asset_id) ?? []), v]);
    return map;
  }, [bundle.versions]);

  const itemsByAsset = useMemo(() => {
    const map = new Map<string, CanvasItem[]>();
    for (const i of bundle.items ?? []) map.set(i.asset_id, [...(map.get(i.asset_id) ?? []), i]);
    return map;
  }, [bundle.items]);

  const assets = useMemo(
    () => bundle.assets.filter((a) => (versionsByAsset.get(a.id)?.length ?? 0) > 0),
    [bundle.assets, versionsByAsset],
  );
  const index = assets.findIndex((a) => a.id === assetParam);
  const asset = index >= 0 ? assets[index] : null;
  const scopedToAsset = !!link.asset_id;

  const caps = useMemo<ProofCapabilities>(
    () => ({
      signedIn: !!viewer,
      currentUserId: viewer?.id ?? null,
      canComment: permissionAtLeast(link.permission, "comment"),
      canResolve: permissionAtLeast(link.permission, "comment"),
      canApprove: link.permission === "approve",
      canSetStatus: false,
      canUpload: false,
    }),
    [link.permission, viewer],
  );

  const actions = useMemo<ProofActions>(() => {
    const after = async () => {
      await reload();
      notify();
    };
    const assetId = asset?.id ?? "";
    return {
      requireSignIn,
      async addPin({ versionId, itemId, x, y, body }) {
        await shareAddComment(db, token, { assetId, versionId, parentId: null, itemId, x, y, body });
        await after();
      },
      async addReply({ versionId, parentId, body }) {
        await shareAddComment(db, token, { assetId, versionId, parentId, itemId: null, x: null, y: null, body });
        await after();
      },
      async setResolved(commentId, resolved) {
        await shareSetResolved(db, token, commentId, resolved);
        await after();
      },
      async submitApproval({ versionId, decision }) {
        await shareSubmitApproval(db, token, { assetId, versionId, decision });
        await after();
      },
    };
  }, [asset?.id, db, notify, reload, requireSignIn, token]);

  const nav = useMemo<ProofNav>(
    () => ({
      backLabel: scopedToAsset ? bundle.project.name : "All canvases",
      onBack: scopedToAsset ? undefined : () => onOpen(null),
      onPrev: !scopedToAsset && index > 0 ? () => onOpen(assets[index - 1].id) : undefined,
      onNext: !scopedToAsset && index >= 0 && index < assets.length - 1 ? () => onOpen(assets[index + 1].id) : undefined,
      index: Math.max(0, index),
      total: scopedToAsset ? 1 : assets.length,
    }),
    [assets, bundle.project.name, index, onOpen, scopedToAsset],
  );

  const account = <ViewerChip viewer={viewer} onSignIn={requireSignIn} onSignedOut={reload} />;

  if (asset) {
    return (
      <div className="h-full">
        <ProofWorkspace
          key={asset.id}
          asset={asset}
          versions={versionsByAsset.get(asset.id) ?? []}
          items={itemsByAsset.get(asset.id) ?? []}
          urls={bundle.urls}
          comments={bundle.comments.filter((c) => c.asset_id === asset.id)}
          approvals={bundle.approvals.filter((a) => a.asset_id === asset.id)}
          caps={caps}
          actions={actions}
          nav={nav}
          links={{
            creative: () => shareUrl(token, scopedToAsset ? {} : { asset: asset.id }),
            pin: (commentId) => shareUrl(token, scopedToAsset ? { pin: commentId } : { asset: asset.id, pin: commentId }),
          }}
          initialPinId={pinParam}
          initialVersionId={versionParam}
          trailing={account}
        />
        {gate}
      </div>
    );
  }

  return (
    <div className="min-h-full bg-canvas">
      <header className="sticky top-0 z-30 border-b border-line bg-canvas/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4 md:px-6">
          <LogoMark />
          <span className="h-5 w-px bg-line" />
          <span className="truncate text-[14px] font-semibold tracking-tight">{bundle.project.name}</span>
          <PermissionBadge permission={link.permission} />
          <div className="ml-auto">{account}</div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6 md:px-6 md:py-8">
        {bundle.project.description && <p className="mb-6 max-w-2xl text-[14px] text-muted">{bundle.project.description}</p>}
        {assets.length === 0 ? (
          <p className="py-20 text-center text-[13px] text-muted">Nothing has been shared here yet.</p>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-5">
            {assets.map((a) => (
              <ShareCard
                key={a.id}
                title={a.title}
                status={a.status}
                version={latestVersion(versionsByAsset.get(a.id) ?? [])}
                items={itemsByAsset.get(a.id) ?? []}
                urls={bundle.urls}
                openComments={
                  bundle.comments.filter(
                    (c) => c.asset_id === a.id && !c.parent_id && !c.resolved && c.version_id === latestVersion(versionsByAsset.get(a.id) ?? [])?.id,
                  ).length
                }
                onOpen={() => onOpen(a.id)}
              />
            ))}
          </div>
        )}
        <p className="mt-12 flex items-center justify-center gap-1.5 text-[11.5px] text-faint">
          Shared with <Logo />
        </p>
      </main>
      {gate}
    </div>
  );
}

export function ShareCard({
  title,
  status,
  version,
  items,
  urls,
  openComments,
  onOpen,
}: {
  title: string;
  status: ShareBundleOk["assets"][number]["status"];
  version: AssetVersion | undefined;
  items: CanvasItem[];
  urls: Record<string, string>;
  openComments: number;
  onOpen: () => void;
}) {
  const toast = useToast();
  const copyPath = singleImagePath(version, items);
  const url = copyPath ? urls[copyPath] : undefined;
  return (
    <div className="group relative rounded-xl border border-line bg-surface shadow-soft transition duration-200 hover:-translate-y-0.5 hover:shadow-lift">
      <button type="button" onClick={onOpen} className="relative block aspect-[4/3] w-full overflow-hidden rounded-t-xl border-b border-line-soft bg-dots">
        <CreativeThumb version={version} items={items} urls={urls} alt={title} className="group-hover:scale-[1.02]" />
      </button>
      <div className={cn("absolute top-2 right-2 opacity-0 transition group-hover:opacity-100 pointer-coarse:opacity-100", !url && "hidden")}>
        <IconButton
          label="Copy image"
          size="sm"
          className="bg-surface/95 shadow-soft ring-1 ring-line"
          onClick={async () => {
            if (!url || !version) return;
            try {
              const item = items.find((i) => i.storage_path === copyPath);
              await copyImageFromUrl(url, { width: item?.natural_width ?? version.width, height: item?.natural_height ?? version.height });
              toast("Image copied to clipboard", "success");
            } catch (error) {
              toast(errorMessage(error, "Couldn't copy the image"), "error");
            }
          }}
        >
          <Copy className="size-3.5" />
        </IconButton>
      </div>
      <button type="button" onClick={onOpen} className="block w-full px-3.5 pt-3 pb-3.5 text-left">
        <span className="block truncate text-[13.5px] font-medium">{title}</span>
        <span className="mt-2 flex items-center gap-2">
          <StatusPill status={status} />
          <span className="ml-auto inline-flex items-center gap-1 rounded-md bg-hover px-1.5 py-0.5 text-[11px] font-medium text-muted">
            <Layers className="size-3" />v{version?.version_number ?? 1}
          </span>
          {openComments > 0 && (
            <span className="inline-flex items-center gap-1 rounded-md bg-accent-soft px-1.5 py-0.5 text-[11px] font-medium text-accent-ink">
              <MessageCircle className="size-3" />
              {openComments}
            </span>
          )}
        </span>
      </button>
    </div>
  );
}

export function PermissionBadge({ permission }: { permission: ShareBundleOk["link"]["permission"] }) {
  const Icon = permission === "approve" ? BadgeCheck : permission === "comment" ? MessageSquare : Eye;
  return (
    <span className="hidden items-center gap-1 rounded-full bg-hover px-2 py-0.5 text-[11.5px] font-medium text-muted sm:inline-flex">
      <Icon className="size-3" /> {PERMISSION_LABEL[permission]}
    </span>
  );
}

function ViewerChip({
  viewer,
  onSignIn,
  onSignedOut,
}: {
  viewer: ShareViewer | null;
  onSignIn: () => void;
  onSignedOut: () => Promise<void>;
}) {
  if (!viewer) {
    return (
      <Button size="sm" onClick={onSignIn}>
        Sign in
      </Button>
    );
  }
  return (
    <Menu
      trigger={(p) => (
        <button type="button" {...p} className="rounded-full ring-offset-2 ring-offset-canvas transition hover:ring-2 hover:ring-line" title={viewer.email ?? undefined}>
          <Avatar profile={viewer} size={28} />
        </button>
      )}
    >
      <div className="px-2.5 pt-1.5 pb-2">
        <p className="truncate text-[13px] font-medium">{viewer.full_name}</p>
        <p className="truncate text-[11.5px] text-faint">{viewer.email}</p>
      </div>
      <MenuItem
        icon={<LogOut className="size-3.5" />}
        onSelect={async () => {
          await getSupabaseBrowser().auth.signOut();
          await onSignedOut();
        }}
      >
        Sign out
      </MenuItem>
    </Menu>
  );
}

function FullScreen({ children }: { children: ReactNode }) {
  return <div className="flex h-full items-center justify-center bg-notebook">{children}</div>;
}

function Notice({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <FullScreen>
      <div className="w-full max-w-sm animate-slide-up rounded-2xl border border-line bg-surface p-8 shadow-pop">
        <div className={cn("flex size-11 items-center justify-center rounded-xl border border-line bg-canvas text-muted")}>{icon}</div>
        <h1 className="mt-5 text-[17px] font-semibold tracking-tight">{title}</h1>
        <div className="mt-2 text-[13px] leading-relaxed text-muted">{children}</div>
      </div>
    </FullScreen>
  );
}
