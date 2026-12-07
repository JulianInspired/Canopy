"use client";

import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useCanvasUndo } from "@/components/proof/canvas-undo";
import { besideBounds, newItem, nextZ, placedSize, type Point } from "@/components/proof/page-items";
import { ProofWorkspace, type PageEditor, type ProofActions } from "@/components/proof/proof-workspace";
import { NewCanvasTileView } from "@/components/project/new-canvas";
import { PermissionBadge, ShareCard } from "@/components/share/share-view";
import { LogoMark } from "@/components/shell/logo";
import { Avatar } from "@/components/ui/avatar";
import type { Approval, Asset, AssetVersion, CanvasItem, Comment, ItemStyle, PublicProfile } from "@/lib/types";
import { readImageSize } from "@/lib/upload";
import { fileBaseName, latestVersion } from "@/lib/utils";

// -----------------------------------------------------------------------------
// In-memory sample project for previewing the UI without Supabase.
// -----------------------------------------------------------------------------

const ME: PublicProfile = { id: "me", full_name: "Avery Chen", avatar_url: null };
const JORDAN: PublicProfile = { id: "jordan", full_name: "Jordan Blake", avatar_url: null };
const SAM: PublicProfile = { id: "sam", full_name: "Sam Rivera", avatar_url: null };

const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

function poster(variant: 1 | 2) {
  const sun = variant === 1 ? "#E9A15B" : "#E27D4F";
  const headline = variant === 1 ? "SUMMER" : "SUMMER SALE";
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1500" viewBox="0 0 1200 1500">
  <rect width="1200" height="1500" fill="#F3E6D3"/>
  <circle cx="600" cy="560" r="${variant === 1 ? 300 : 340}" fill="${sun}"/>
  <rect y="760" width="1200" height="740" fill="#2F5D62"/>
  <path d="M0 820 Q300 760 600 820 T1200 820 V900 H0Z" fill="#5E8B7E"/>
  <path d="M0 900 Q300 850 600 900 T1200 900 V980 H0Z" fill="#A7C4BC" opacity=".6"/>
  <text x="600" y="1180" font-family="Helvetica, Arial" font-weight="800" font-size="${variant === 1 ? 170 : 132}" fill="#F3E6D3" text-anchor="middle" letter-spacing="8">${headline}</text>
  <text x="600" y="1280" font-family="Helvetica, Arial" font-size="44" fill="#F3E6D3" text-anchor="middle" letter-spacing="14" opacity=".85">${variant === 1 ? "COLLECTION 2027" : "UP TO 40% OFF · JUNE 1–14"}</text>
  <rect x="${variant === 1 ? 470 : 440}" y="1340" width="${variant === 1 ? 260 : 320}" height="76" rx="38" fill="#F3E6D3"/>
  <text x="600" y="1390" font-family="Helvetica, Arial" font-weight="700" font-size="30" fill="#2F5D62" text-anchor="middle" letter-spacing="4">${variant === 1 ? "SHOP NOW" : "SHOP THE SALE"}</text>
</svg>`);
}

function story() {
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1920" viewBox="0 0 1080 1920">
  <defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1F2A44"/><stop offset="1" stop-color="#3D5A80"/></linearGradient></defs>
  <rect width="1080" height="1920" fill="url(#g)"/>
  <circle cx="820" cy="420" r="160" fill="#EE6C4D" opacity=".9"/>
  <rect x="120" y="760" width="840" height="560" rx="36" fill="#E0FBFC"/>
  <text x="540" y="980" font-family="Helvetica, Arial" font-weight="800" font-size="96" fill="#1F2A44" text-anchor="middle">Something</text>
  <text x="540" y="1100" font-family="Helvetica, Arial" font-weight="800" font-size="96" fill="#EE6C4D" text-anchor="middle">new is coming</text>
  <text x="540" y="1220" font-family="Helvetica, Arial" font-size="40" fill="#3D5A80" text-anchor="middle">06.01 — stay tuned</text>
  <text x="540" y="1740" font-family="Helvetica, Arial" font-size="36" fill="#E0FBFC" text-anchor="middle" letter-spacing="10">SWIPE UP</text>
</svg>`);
}

function square() {
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080">
  <rect width="1080" height="1080" fill="#2F5D62"/>
  <circle cx="540" cy="430" r="250" fill="#E9A15B"/>
  <path d="M0 640 Q270 580 540 640 T1080 640 V1080 H0Z" fill="#5E8B7E"/>
  <text x="540" y="880" font-family="Helvetica, Arial" font-weight="800" font-size="110" fill="#F3E6D3" text-anchor="middle" letter-spacing="6">JUNE 1</text>
  <text x="540" y="960" font-family="Helvetica, Arial" font-size="34" fill="#F3E6D3" text-anchor="middle" letter-spacing="12" opacity=".85">SUMMER COLLECTION</text>
</svg>`);
}

function hero() {
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">
  <rect width="1600" height="900" fill="#FBF8F3"/>
  <rect x="0" y="0" width="1600" height="72" fill="#FFFFFF"/>
  <text x="64" y="46" font-family="Helvetica, Arial" font-weight="800" font-size="26" fill="#2B2B2B">northwind</text>
  <text x="1180" y="46" font-family="Helvetica, Arial" font-size="18" fill="#6B6B6B">Shop   Journal   About</text>
  <text x="96" y="330" font-family="Georgia, serif" font-size="84" fill="#2B2B2B">Slow mornings,</text>
  <text x="96" y="430" font-family="Georgia, serif" font-style="italic" font-size="84" fill="#9C6644">well made.</text>
  <text x="96" y="510" font-family="Helvetica, Arial" font-size="24" fill="#6B6B6B">Ceramics and linens for the unhurried home.</text>
  <rect x="96" y="570" width="220" height="64" rx="32" fill="#2B2B2B"/>
  <text x="206" y="610" font-family="Helvetica, Arial" font-weight="700" font-size="20" fill="#FFF" text-anchor="middle">Explore</text>
  <rect x="880" y="140" width="620" height="660" rx="24" fill="#E6CCB2"/>
  <circle cx="1190" cy="470" r="190" fill="#DDB892"/>
  <ellipse cx="1190" cy="600" rx="220" ry="40" fill="#B08968" opacity=".5"/>
</svg>`);
}

const t = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();

function version(id: string, assetId: string, n: number, w: number, h: number, minutesAgo: number): AssetVersion {
  return {
    id,
    asset_id: assetId,
    version_number: n,
    storage_path: id,
    mime_type: "image/svg+xml",
    width: w,
    height: h,
    file_size: null,
    created_by: "me",
    created_at: t(minutesAgo),
  };
}

const ASSETS: Asset[] = [
  { id: "social", project_id: "demo", title: "Launch week — social set", status: "in_review", position: 4, created_at: t(5000), updated_at: t(10) },
  { id: "poster", project_id: "demo", title: "Summer launch poster", status: "in_review", position: 3, created_at: t(4000), updated_at: t(30) },
  { id: "story", project_id: "demo", title: "Instagram story — teaser", status: "changes_requested", position: 2, created_at: t(3000), updated_at: t(200) },
  { id: "hero", project_id: "demo", title: "Homepage hero", status: "approved", position: 1, created_at: t(2000), updated_at: t(900) },
];

const VERSIONS: AssetVersion[] = [
  version("social-v1", "social", 1, 1080, 1080, 60),
  version("poster-v1", "poster", 1, 1200, 1500, 4000),
  version("poster-v2", "poster", 2, 1200, 1500, 30),
  version("story-v1", "story", 1, 1080, 1920, 3000),
  version("hero-v1", "hero", 1, 1600, 900, 2000),
];

const URLS: Record<string, string> = {
  "poster-v1": poster(1),
  "poster-v2": poster(2),
  "story-v1": story(),
  "hero-v1": hero(),
  "social-v1": square(),
  "social-story": story(),
  "social-poster": poster(2),
};

function item(
  id: string,
  versionId: string,
  kind: CanvasItem["kind"],
  rect: { x: number; y: number; width: number; height: number },
  z: number,
  extra: Partial<CanvasItem> = {},
): CanvasItem {
  return {
    id,
    asset_id: versionId.split("-")[0],
    version_id: versionId,
    kind,
    ...rect,
    z,
    storage_path: null,
    mime_type: kind === "image" ? "image/svg+xml" : null,
    natural_width: kind === "image" ? rect.width : null,
    natural_height: kind === "image" ? rect.height : null,
    file_size: null,
    text: null,
    style: {},
    created_at: t(60),
    updated_at: t(60),
    ...extra,
  };
}

const label = (id: string, versionId: string, x: number, y: number, width: number, z: number, text: string, style: ItemStyle, height = 60) =>
  item(id, versionId, "text", { x, y, width, height }, z, { text, style });

/** Single-image pages for the classic creatives, plus one composed page. */
const ITEMS: CanvasItem[] = [
  ...VERSIONS.filter((v) => v.asset_id !== "social").map((v) =>
    item(`${v.id}-img`, v.id, "image", { x: 0, y: 0, width: v.width ?? 1200, height: v.height ?? 900 }, 1, { storage_path: v.storage_path }),
  ),
  item("social-v1-img", "social-v1", "image", { x: 0, y: 0, width: 1080, height: 1080 }, 1, { storage_path: "social-v1" }),
  item("social-v1-story", "social-v1", "image", { x: 1180, y: 0, width: 1080, height: 1920 }, 2, { storage_path: "social-story" }),
  item("social-v1-poster", "social-v1", "image", { x: 2360, y: 0, width: 1200, height: 1500 }, 3, { storage_path: "social-poster" }),
  label("social-v1-l1", "social-v1", 0, -150, 900, 4, "Feed post · 1080 × 1080", { size: "l", color: "ink", fill: "none" }, 96),
  label("social-v1-l2", "social-v1", 1180, -150, 900, 5, "Story · 1080 × 1920", { size: "l", color: "ink", fill: "none" }, 96),
  label("social-v1-l3", "social-v1", 2360, -150, 1100, 6, "Poster · option B", { size: "l", color: "ink", fill: "none" }, 96),
  label(
    "social-v1-l4",
    "social-v1",
    0,
    1180,
    1000,
    7,
    "Same sun + wave system across all three.\nFeedback on the story first, please!",
    { size: "m", color: "ink", fill: "yellow" },
    150,
  ),
];

function comment(
  id: string,
  versionId: string,
  author: PublicProfile,
  body: string,
  minutesAgo: number,
  pin?: { n: number; x: number; y: number; resolved?: boolean; item?: string },
  parentId?: string,
): Comment {
  return {
    id,
    asset_id: versionId.split("-")[0],
    version_id: versionId,
    parent_id: parentId ?? null,
    item_id: pin ? (pin.item ?? `${versionId}-img`) : null,
    pin_number: pin?.n ?? null,
    x_percent: pin?.x ?? null,
    y_percent: pin?.y ?? null,
    body,
    resolved: pin?.resolved ?? false,
    resolved_at: null,
    author_id: author.id,
    created_at: t(minutesAgo),
    updated_at: t(minutesAgo),
    author,
  };
}

const COMMENTS: Comment[] = [
  comment("c1", "poster-v1", JORDAN, "Sun feels a little small next to the headline.", 3900, { n: 1, x: 50, y: 37, resolved: true }),
  comment("c2", "poster-v2", JORDAN, "Can we try the offer line in bold? It's getting lost.", 25, { n: 1, x: 50, y: 85 }),
  comment("c3", "poster-v2", ME, "Yes — trying 600 weight and a touch more tracking.", 20, undefined, "c2"),
  comment("c4", "poster-v2", SAM, "Love the warmer sun. Maybe nudge the wave colour toward the brand teal?", 12, { n: 2, x: 22, y: 57 }),
  comment("c5", "poster-v2", SAM, "Button corners should match the site (fully rounded) ✓", 8, { n: 3, x: 50, y: 92.5, resolved: true }),
  comment("c6", "story-v1", JORDAN, "Date format should be June 1, not 06.01.", 200, { n: 1, x: 50, y: 63.5 }),
  comment("c7", "social-v1", SAM, "The story's date should match the feed post (June 1).", 9, { n: 1, x: 50, y: 63.5, item: "social-v1-story" }),
  comment("c8", "social-v1", JORDAN, "Feed post headline could go bigger.", 6, { n: 2, x: 50, y: 81, item: "social-v1-img" }),
];

const APPROVALS: Approval[] = [
  { id: "a1", asset_id: "hero", version_id: "hero-v1", user_id: "sam", decision: "approved", note: null, created_at: t(900), user: SAM },
];

/**
 * In-memory version of add_version (supabase/migrations/002): carry the page
 * forward with the file replacing one image, or added beside them.
 */
function carryForward(
  prev: CanvasItem[],
  next: AssetVersion,
  file: { path: string; width: number; height: number },
  replaceItemId: string | null | undefined,
): CanvasItem[] {
  const images = prev.filter((i) => i.kind === "image");
  const target = replaceItemId ?? (images.length === 1 ? images[0].id : null);
  const copied = prev.map((i) => {
    const copy = { ...i, id: crypto.randomUUID(), version_id: next.id };
    if (i.id !== target) return copy;
    const realSize = i.natural_width !== null && Math.abs(i.width - i.natural_width) < 0.5;
    return {
      ...copy,
      storage_path: file.path,
      natural_width: file.width,
      natural_height: file.height,
      width: realSize ? file.width : i.width,
      height: realSize ? file.height : (i.width * file.height) / file.width,
    };
  });
  if (target) return copied;
  const at = besideBounds(copied);
  const size = placedSize({ width: file.width, height: file.height });
  return [
    ...copied,
    { ...copied[0], ...newItem({ assetId: next.asset_id, versionId: next.id }, "image", { ...at, ...size }, nextZ(copied)), storage_path: file.path, natural_width: file.width, natural_height: file.height },
  ];
}

/** The sample canvases, people and comments, for other demo screens (e.g. Projects). */
export const DEMO_SAMPLE = {
  people: { me: ME, jordan: JORDAN, sam: SAM },
  assets: ASSETS,
  versions: VERSIONS,
  items: ITEMS,
  urls: URLS,
  comments: COMMENTS,
};

export function DemoProof() {
  const [assets, setAssets] = useState(ASSETS);
  const [versions, setVersions] = useState(VERSIONS);
  const [items, setItems] = useState(ITEMS);
  const [urls, setUrls] = useState(URLS);
  const [comments, setComments] = useState(COMMENTS);
  const [approvals, setApprovals] = useState(APPROVALS);
  const [openId, setOpenId] = useState<string | null>(null);
  const itemsRef = useRef(items);
  useLayoutEffect(() => {
    itemsRef.current = items;
  }, [items]);

  // Cmd/Ctrl+Z on the open canvas, same as for members.
  const undoable = useCanvasUndo(`demo-canvas:${openId ?? "none"}`, {
    items: () => itemsRef.current,
    insert: (item) => setItems((list) => [...list.filter((i) => i.id !== item.id), item]),
    update: (id, patch) => setItems((list) => list.map((i) => (i.id === id ? { ...i, ...patch } : i))),
    remove: (item) => setItems((list) => list.filter((i) => i.id !== item.id)),
  });

  const index = assets.findIndex((a) => a.id === openId);
  const asset = index >= 0 ? assets[index] : null;
  const versionsFor = (id: string) => versions.filter((v) => v.asset_id === id);

  const addLocalFile = async (file: File) => {
    const natural = await readImageSize(file);
    const path = `local-${crypto.randomUUID()}`;
    setUrls((m) => ({ ...m, [path]: URL.createObjectURL(file) }));
    return { path, width: natural?.width ?? 1200, height: natural?.height ?? 900 };
  };

  const actions = useMemo<ProofActions>(() => {
    const uid = () => Math.random().toString(36).slice(2);
    return {
      requireSignIn: () => {},
      async addPin({ versionId, itemId, x, y, body }) {
        setComments((list) => {
          const n = Math.max(0, ...list.filter((c) => c.version_id === versionId && !c.parent_id).map((c) => c.pin_number ?? 0)) + 1;
          return [...list, comment(uid(), versionId, ME, body, 0, { n, x, y, item: itemId })];
        });
      },
      async addReply({ versionId, parentId, body }) {
        setComments((list) => [...list, comment(uid(), versionId, ME, body, 0, undefined, parentId)]);
      },
      async setResolved(id, resolved) {
        setComments((list) => list.map((c) => (c.id === id ? { ...c, resolved } : c)));
      },
      async deleteComment(id) {
        setComments((list) => list.filter((c) => c.id !== id && c.parent_id !== id));
      },
      async submitApproval({ versionId, decision }) {
        const assetId = versions.find((v) => v.id === versionId)?.asset_id ?? "";
        setApprovals((list) => [
          ...list,
          { id: uid(), asset_id: assetId, version_id: versionId, user_id: ME.id, decision, note: null, created_at: t(0), user: ME },
        ]);
        setAssets((list) => list.map((a) => (a.id === assetId ? { ...a, status: decision } : a)));
      },
      async setStatus(status) {
        setAssets((list) => list.map((a) => (a.id === openId ? { ...a, status } : a)));
      },
      async rename(title) {
        setAssets((list) => list.map((a) => (a.id === openId ? { ...a, title } : a)));
      },
      async uploadVersion(file, replaceItemId) {
        if (!openId) return null;
        const stored = await addLocalFile(file);
        const mine = versions.filter((v) => v.asset_id === openId);
        const prev = latestVersion(mine);
        const next = version(`${openId}-v${mine.length + 1}-${uid()}`, openId, mine.length + 1, stored.width, stored.height, 0);
        next.storage_path = stored.path;
        setVersions((list) => [...list, next]);
        setItems((list) => [...list, ...carryForward(list.filter((i) => i.version_id === prev?.id), next, stored, replaceItemId)]);
        return next;
      },
    };
  }, [openId, versions]);

  const editor = useMemo<PageEditor | undefined>(() => {
    if (!asset) return undefined;
    const latest = latestVersion(versions.filter((v) => v.asset_id === asset.id));
    if (!latest) return undefined;
    const ids = { assetId: asset.id, versionId: latest.id };
    return {
      onCreate: (created) => {
        setItems((list) => [...list, created]);
        undoable.added(created);
      },
      onUpdate: (id, patch) => {
        undoable.changing(id, patch);
        setItems((list) => list.map((i) => (i.id === id ? { ...i, ...patch } : i)));
      },
      onDelete: (removed) => undoable.remove(removed),
      async onFiles(files, at) {
        const page = itemsRef.current.filter((i) => i.version_id === latest.id);
        let z = nextZ(page);
        let cursor: Point | null = at ? null : besideBounds(page);
        for (const file of files) {
          const stored = await addLocalFile(file);
          const size = placedSize(stored);
          const origin = cursor ?? { x: at!.x - size.width / 2, y: at!.y - size.height / 2 };
          const created = newItem(ids, "image", { ...origin, ...size }, z++, {
            storage_path: stored.path,
            natural_width: stored.width,
            natural_height: stored.height,
            text: fileBaseName(file.name),
          });
          cursor = { x: origin.x + size.width + 40, y: origin.y };
          setItems((list) => [...list, created]);
          undoable.added(created);
        }
      },
    };
  }, [asset, undoable, versions]);

  if (asset) {
    return (
      <div className="h-full">
        <ProofWorkspace
          key={asset.id}
          asset={asset}
          versions={versionsFor(asset.id)}
          items={items.filter((i) => i.asset_id === asset.id)}
          urls={urls}
          editor={editor}
          comments={comments.filter((c) => c.asset_id === asset.id)}
          approvals={approvals.filter((a) => a.asset_id === asset.id)}
          caps={{
            signedIn: true,
            currentUserId: ME.id,
            canComment: true,
            canResolve: true,
            canApprove: true,
            canSetStatus: true,
            canUpload: true,
          }}
          actions={actions}
          nav={{
            backLabel: "Demo project",
            onBack: () => setOpenId(null),
            onPrev: index > 0 ? () => setOpenId(assets[index - 1].id) : undefined,
            onNext: index < assets.length - 1 ? () => setOpenId(assets[index + 1].id) : undefined,
            index,
            total: assets.length,
          }}
          links={{
            creative: () => `${window.location.origin}/demo#${asset.id}`,
            pin: (id) => `${window.location.origin}/demo#${asset.id}?pin=${id}`,
          }}
          trailing={<Avatar profile={ME} size={26} className="ml-1" />}
        />
      </div>
    );
  }

  return (
    <div className="min-h-full bg-canvas">
      <header className="sticky top-0 z-30 border-b border-line bg-canvas/90 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-6">
          <LogoMark />
          <span className="h-5 w-px bg-line" />
          <span className="text-[14px] font-semibold tracking-tight">Demo project</span>
          <PermissionBadge permission="approve" />
          <span className="ml-auto rounded-full bg-accent-soft px-2.5 py-0.5 text-[11.5px] font-medium text-accent-ink">
            Sample data — nothing is saved
          </span>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-6 py-8">
        <div className="grid grid-cols-[repeat(auto-fill,minmax(250px,1fr))] gap-5">
          <NewCanvasTileView
            onClick={() => {
              const id = `blank${assets.length}`;
              const blank: AssetVersion = { ...version(`${id}-v1`, id, 1, 0, 0, 0), storage_path: null, mime_type: null, width: null, height: null };
              setAssets((list) => [
                { id, project_id: "demo", title: "Untitled canvas", status: "draft", position: Date.now(), created_at: t(0), updated_at: t(0) },
                ...list,
              ]);
              setVersions((list) => [...list, blank]);
              setOpenId(id);
            }}
          />
          {assets.map((a) => {
            const latest = latestVersion(versionsFor(a.id));
            return (
              <ShareCard
                key={a.id}
                title={a.title}
                status={a.status}
                version={latest}
                items={items.filter((i) => i.asset_id === a.id)}
                urls={urls}
                openComments={comments.filter((c) => c.version_id === latest?.id && !c.parent_id && !c.resolved).length}
                onOpen={() => setOpenId(a.id)}
              />
            );
          })}
        </div>
      </main>
    </div>
  );
}
