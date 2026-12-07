// Typed data access for workspace members. All reads/writes go through RLS.
// Share-link guests use src/lib/share.ts instead.

import type { SupabaseClient } from "@supabase/supabase-js";
import { CREATIVES_BUCKET } from "@/lib/env";
import type {
  ActivityItem,
  ActivityKind,
  AppNotification,
  Approval,
  ApprovalDecision,
  Asset,
  AssetStatus,
  AssetVersion,
  AssetWithVersions,
  CanvasItem,
  Comment,
  DesignRequest,
  Folder,
  InviteResult,
  Member,
  Profile,
  Project,
  ProjectPatch,
  ProjectTeam,
  RequestStatus,
  SharePermission,
  ShareLink,
  Workspace,
  WorkspaceInvite,
  WorkspaceRole,
} from "@/lib/types";
import { latestVersion } from "@/lib/utils";

type DB = SupabaseClient;

const PUBLIC_PROFILE = "id, full_name, avatar_url";

/**
 * Unwrap a PostgREST result. Returns `unknown` on purpose: without generated
 * DB types, supabase-js infers embedded relations as arrays, so each call site
 * asserts the shape it selected.
 */
function must(result: { data: unknown; error: { message: string } | null }): unknown {
  if (result.error) throw new Error(result.error.message);
  if (result.data === null) throw new Error("Not found");
  return result.data;
}

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------
export async function getMyProfile(db: DB): Promise<Profile | null> {
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) return null;
  const { data } = await db.from("profiles").select("id, email, full_name, avatar_url").eq("id", auth.user.id).maybeSingle();
  const meta = auth.user.user_metadata ?? {};
  return (
    (data as Profile | null) ?? {
      id: auth.user.id,
      email: auth.user.email ?? null,
      full_name: (meta.full_name as string) ?? (meta.name as string) ?? null,
      avatar_url: (meta.avatar_url as string) ?? (meta.picture as string) ?? null,
    }
  );
}

// ---------------------------------------------------------------------------
// Workspaces, folders, projects
// ---------------------------------------------------------------------------
export async function listWorkspaces(db: DB): Promise<Workspace[]> {
  const [{ data: auth }, list] = await Promise.all([
    db.auth.getUser(),
    db.from("workspaces").select("id, name, created_at").order("created_at"),
  ]);
  const workspaces = must(list) as Workspace[];
  if (!auth.user) return workspaces;
  const { data: roles } = await db.from("workspace_members").select("workspace_id, role").eq("user_id", auth.user.id);
  const byId = new Map(((roles ?? []) as Array<{ workspace_id: string; role: WorkspaceRole }>).map((r) => [r.workspace_id, r.role]));
  return workspaces.map((w) => ({ ...w, role: byId.get(w.id) }));
}

/**
 * Delete a workspace with all of its projects, creatives and files. Owners
 * only. Files go first: once the workspace row is gone, storage rules no
 * longer let anyone remove them.
 */
/** Everyone in a workspace, with their profile (for the assignee picker). */
export async function listMembers(db: DB, workspaceId: string): Promise<Member[]> {
  const rows = must(
    await db
      .from("workspace_members")
      .select("user_id, role, profile:profiles(id, full_name, avatar_url, email)")
      .eq("workspace_id", workspaceId),
  ) as Array<{ user_id: string; role: WorkspaceRole; profile: Profile | Profile[] | null }>;
  return rows
    .map((r) => ({ user_id: r.user_id, role: r.role, profile: Array.isArray(r.profile) ? r.profile[0] : r.profile }))
    .filter((m): m is Member => !!m.profile)
    .sort((a, b) => (a.profile.full_name ?? a.profile.email ?? "").localeCompare(b.profile.full_name ?? b.profile.email ?? ""));
}

export async function deleteWorkspace(db: DB, id: string): Promise<void> {
  const { data: auth } = await db.auth.getUser();
  if (!auth.user) throw new Error("Sign in again to delete this workspace");
  const { data: member } = await db
    .from("workspace_members")
    .select("role")
    .eq("workspace_id", id)
    .eq("user_id", auth.user.id)
    .maybeSingle();
  if ((member as { role: WorkspaceRole } | null)?.role !== "owner") throw new Error("Only the workspace owner can delete it");

  const rows = must(
    await db.from("projects").select("assets(asset_versions(storage_path, canvas_items(storage_path)))").eq("workspace_id", id),
  ) as Array<{ assets: Array<{ asset_versions: Array<{ storage_path: string | null; canvas_items: Array<{ storage_path: string | null }> }> }> }>;
  const paths = [
    ...new Set(
      rows
        .flatMap((p) => p.assets)
        .flatMap((a) => a.asset_versions)
        .flatMap((v) => [v.storage_path, ...v.canvas_items.map((i) => i.storage_path)])
        .filter((p): p is string => !!p),
    ),
  ];
  // Reference images on requests (migration 009); none before it.
  const { data: requests } = await db.from("requests").select("attachments").eq("workspace_id", id);
  for (const r of (requests ?? []) as Array<{ attachments?: Array<{ path: string }> }>) {
    for (const a of r.attachments ?? []) paths.push(a.path);
  }
  for (let i = 0; i < paths.length; i += 500) {
    const { error } = await db.storage.from(CREATIVES_BUCKET).remove(paths.slice(i, i + 500));
    if (error) throw new Error(error.message);
  }

  const deleted = must(await db.from("workspaces").delete().eq("id", id).select("id")) as Array<{ id: string }>;
  if (deleted.length === 0) throw new Error("Couldn't delete the workspace");
}

// ---------------------------------------------------------------------------
// People: invites and members (migration 012)
// ---------------------------------------------------------------------------
/** Before migration 012 the invites table and function don't exist yet. */
function inviteError(error: { message: string }): Error {
  const missing = /workspace_invites|invite_to_workspace/.test(error.message) && /does not exist|schema cache/.test(error.message);
  return new Error(missing ? "Invites need a database update (migration 012)" : error.message);
}

/** Pending invites, newest first. Owners only: everyone else gets an empty list. */
export async function listInvites(db: DB, workspaceId: string): Promise<WorkspaceInvite[]> {
  const { data, error } = await db
    .from("workspace_invites")
    .select("id, workspace_id, email, role, invited_by, created_at")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false });
  if (error) throw inviteError(error);
  return (data ?? []) as WorkspaceInvite[];
}

/** Owners only. People who have signed in before join straight away; everyone else on their first sign-in. */
export async function inviteToWorkspace(db: DB, workspaceId: string, emails: string[], role: WorkspaceRole): Promise<InviteResult[]> {
  const { data, error } = await db.rpc("invite_to_workspace", { p_workspace_id: workspaceId, p_emails: emails, p_role: role });
  if (error) throw inviteError(error);
  return (data ?? []) as InviteResult[];
}

export async function cancelInvite(db: DB, id: string): Promise<void> {
  const { data, error } = await db.from("workspace_invites").delete().eq("id", id).select("id");
  if (error) throw inviteError(error);
  if (!data?.length) throw new Error("Only workspace owners can cancel invites");
}

/** Owners only. The database refuses to remove the last owner. */
export async function removeMember(db: DB, workspaceId: string, userId: string): Promise<void> {
  const removed = must(
    await db.from("workspace_members").delete().eq("workspace_id", workspaceId).eq("user_id", userId).select("user_id"),
  ) as Array<{ user_id: string }>;
  if (!removed.length) throw new Error("Only workspace owners can remove people");
}

export async function createWorkspace(db: DB, name: string): Promise<Workspace> {
  return must(await db.rpc("create_workspace", { p_name: name })) as Workspace;
}

export async function renameWorkspace(db: DB, id: string, name: string): Promise<void> {
  const { error } = await db.from("workspaces").update({ name }).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function listFolders(db: DB, workspaceId: string): Promise<Folder[]> {
  return must(
    await db.from("folders").select("*").eq("workspace_id", workspaceId).order("position"),
  ) as Folder[];
}

export async function createFolder(db: DB, workspaceId: string, name: string): Promise<Folder> {
  return must(await db.from("folders").insert({ workspace_id: workspaceId, name }).select().single()) as Folder;
}

export async function renameFolder(db: DB, id: string, name: string): Promise<void> {
  const { error } = await db.from("folders").update({ name }).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteFolder(db: DB, id: string): Promise<void> {
  const { error } = await db.from("folders").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export async function listProjects(db: DB, workspaceId: string): Promise<Project[]> {
  return must(
    await db.from("projects").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false }),
  ) as Project[];
}

export async function getProject(db: DB, id: string): Promise<Project | null> {
  const { data, error } = await db.from("projects").select("*").eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data as Project | null;
}

export async function createProject(
  db: DB,
  input: { workspace_id: string; name: string; folder_id?: string | null } & ProjectPatch,
): Promise<Project> {
  return must(await db.from("projects").insert(input).select().single()) as Project;
}

export async function updateProject(
  db: DB,
  id: string,
  patch: ProjectPatch & Partial<Pick<Project, "folder_id" | "position">>,
): Promise<void> {
  const { error } = await db.from("projects").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteProject(db: DB, project: Project): Promise<void> {
  const { data: assets } = await db
    .from("assets")
    .select("asset_versions(storage_path, canvas_items(storage_path))")
    .eq("project_id", project.id);
  type Row = { asset_versions: Array<{ storage_path: string | null; canvas_items: Array<{ storage_path: string | null }> }> };
  const paths = ((assets ?? []) as Row[]).flatMap((a) =>
    a.asset_versions.flatMap((v) => [v.storage_path, ...v.canvas_items.map((i) => i.storage_path)]),
  ).filter((p): p is string => !!p);
  const { error } = await db.from("projects").delete().eq("id", project.id);
  if (error) throw new Error(error.message);
  if (paths.length) await db.storage.from(CREATIVES_BUCKET).remove([...new Set(paths)]);
}

// ---------------------------------------------------------------------------
// Assets & versions
// ---------------------------------------------------------------------------
type AssetRow = Asset & {
  versions: Array<AssetVersion & { items: CanvasItem[] }>;
  comments: Array<{ id: string; resolved: boolean; parent_id: string | null; version_id: string }>;
};

export async function listAssets(db: DB, projectId: string): Promise<AssetWithVersions[]> {
  const rows = must(
    await db
      .from("assets")
      .select("*, versions:asset_versions(*, items:canvas_items(*)), comments(id, resolved, parent_id, version_id)")
      .eq("project_id", projectId)
      .order("position", { ascending: false }),
  ) as AssetRow[];

  return rows
    .filter((row) => row.versions.length > 0) // hide uploads still in flight
    .map(({ comments, versions, ...asset }) => {
      const sorted = versions
        .map((v) => {
          const version: Partial<typeof v> = { ...v };
          delete version.items;
          return version as AssetVersion;
        })
        .sort((a, b) => a.version_number - b.version_number);
      const latest = latestVersion(sorted);
      return {
        ...asset,
        versions: sorted,
        items: versions.flatMap((v) => v.items).sort((a, b) => a.z - b.z),
        openComments: comments.filter((c) => !c.parent_id && !c.resolved && c.version_id === latest?.id).length,
      };
    });
}

/** Every file a creative uses: its versions' uploads plus images added to its pages. */
export function assetStoragePaths(asset: { versions: AssetVersion[]; items: CanvasItem[] }): string[] {
  return [
    ...new Set([
      ...asset.versions.flatMap((v) => (v.storage_path ? [v.storage_path] : [])),
      ...asset.items.flatMap((i) => (i.storage_path ? [i.storage_path] : [])),
    ]),
  ];
}

/** A new, empty canvas (asset + blank v1) to fill by dropping images onto it. */
export async function createCanvas(db: DB, input: { project_id: string; title?: string }): Promise<Asset> {
  return must(await db.rpc("create_canvas", { p_project_id: input.project_id, p_title: input.title ?? "Untitled canvas" })) as Asset;
}

export async function createAsset(db: DB, input: { project_id: string; title: string }): Promise<Asset> {
  return must(await db.from("assets").insert(input).select().single()) as Asset;
}

export async function updateAsset(
  db: DB,
  id: string,
  patch: Partial<Pick<Asset, "title" | "status" | "position">>,
): Promise<void> {
  const { error } = await db.from("assets").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteAsset(db: DB, asset: { id: string; versions: AssetVersion[]; items: CanvasItem[] }): Promise<void> {
  const { error } = await db.from("assets").delete().eq("id", asset.id);
  if (error) throw new Error(error.message);
  const paths = assetStoragePaths(asset);
  if (paths.length) await db.storage.from(CREATIVES_BUCKET).remove(paths);
}

/**
 * Add a version (see add_version in supabase/migrations/002). The new version
 * carries the page forward with the uploaded file replacing `replaceItemId`,
 * or the only image, or, on a page with several images, added beside them.
 */
export async function addVersion(
  db: DB,
  input: {
    id: string;
    asset_id: string;
    storage_path: string;
    mime_type: string;
    width: number | null;
    height: number | null;
    file_size: number | null;
    replace_item_id?: string | null;
  },
): Promise<AssetVersion> {
  return must(
    await db.rpc("add_version", {
      p_asset_id: input.asset_id,
      p_version_id: input.id,
      p_storage_path: input.storage_path,
      p_mime_type: input.mime_type,
      p_width: input.width,
      p_height: input.height,
      p_file_size: input.file_size,
      p_replace_item_id: input.replace_item_id ?? null,
    }),
  ) as AssetVersion;
}

// ---------------------------------------------------------------------------
// Page items (images and labels on a version's canvas)
// ---------------------------------------------------------------------------
export type ItemPatch = Partial<Pick<CanvasItem, "x" | "y" | "width" | "height" | "z" | "text" | "style">>;

/** Columns the database fills in; never sent on insert. */
export function itemForInsert(item: CanvasItem): Omit<CanvasItem, "created_at" | "updated_at"> {
  const copy: Partial<CanvasItem> = { ...item };
  delete copy.created_at;
  delete copy.updated_at;
  return copy as Omit<CanvasItem, "created_at" | "updated_at">;
}

export async function insertItem(db: DB, item: CanvasItem): Promise<void> {
  const { error } = await db.from("canvas_items").insert(itemForInsert(item));
  if (error) throw new Error(error.message);
}

export async function updateItem(db: DB, id: string, patch: ItemPatch): Promise<void> {
  const { error } = await db.from("canvas_items").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteItem(db: DB, id: string): Promise<void> {
  const { error } = await db.from("canvas_items").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

// ---------------------------------------------------------------------------
// Comments & approvals
// ---------------------------------------------------------------------------
export async function listComments(db: DB, assetId: string): Promise<Comment[]> {
  return must(
    await db
      .from("comments")
      .select(`*, author:profiles!comments_author_id_fkey(${PUBLIC_PROFILE})`)
      .eq("asset_id", assetId)
      .order("created_at"),
  ) as Comment[];
}

/**
 * Insert a comment. `mentions` is only sent when someone was named, and if the
 * database doesn't have the column yet (migration 013) the comment still goes
 * in without it: the text keeps the @Name, just nobody is notified.
 */
async function insertComment(db: DB, input: Record<string, unknown> & { mentions?: string[] }): Promise<void> {
  const { mentions, ...row } = input;
  const withMentions = mentions?.length ? { ...row, mentions } : row;
  let { error } = await db.from("comments").insert(withMentions);
  if (error && withMentions !== row && /mentions/.test(error.message)) ({ error } = await db.from("comments").insert(row));
  if (error) throw new Error(error.message);
}

export async function addPin(
  db: DB,
  input: { asset_id: string; version_id: string; item_id: string; x_percent: number; y_percent: number; body: string; mentions?: string[] },
): Promise<void> {
  await insertComment(db, input);
}

export async function addReply(
  db: DB,
  input: { asset_id: string; version_id: string; parent_id: string; body: string; mentions?: string[] },
): Promise<void> {
  await insertComment(db, input);
}

export async function setCommentResolved(db: DB, id: string, resolved: boolean): Promise<void> {
  const { error } = await db.from("comments").update({ resolved }).eq("id", id);
  if (error) throw new Error(error.message);
}

export async function deleteComment(db: DB, id: string): Promise<void> {
  const { error } = await db.from("comments").delete().eq("id", id);
  if (error) throw new Error(error.message);
}

export async function listApprovals(db: DB, assetId: string): Promise<Approval[]> {
  return must(
    await db
      .from("approvals")
      .select(`id, asset_id, version_id, user_id, decision, note, created_at, user:profiles!approvals_user_id_fkey(${PUBLIC_PROFILE})`)
      .eq("asset_id", assetId)
      .order("created_at"),
  ) as Approval[];
}

export async function submitApproval(
  db: DB,
  input: { asset_id: string; version_id: string | null; decision: ApprovalDecision; note?: string },
): Promise<void> {
  const { error } = await db.from("approvals").insert(input);
  if (error) throw new Error(error.message);
}

export async function listProjectApprovals(
  db: DB,
  projectId: string,
): Promise<Array<Approval & { asset: { id: string; title: string }; version: { version_number: number } | null }>> {
  return must(
    await db
      .from("approvals")
      .select(
        `id, asset_id, version_id, user_id, decision, note, created_at,
         user:profiles!approvals_user_id_fkey(${PUBLIC_PROFILE}),
         asset:assets!inner(id, title, project_id),
         version:asset_versions(version_number)`,
      )
      .eq("asset.project_id", projectId)
      .order("created_at", { ascending: false })
      .limit(100),
  ) as Array<Approval & { asset: { id: string; title: string }; version: { version_number: number } | null }>;
}

// ---------------------------------------------------------------------------
// Notifications (migration 013). Rows are written by database triggers; people
// can only read theirs, mark them read, or clear them.
// ---------------------------------------------------------------------------
/** True when the error means the notifications table isn't there yet (before migration 013). */
export function isMissingTable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /could not find the table|does not exist|schema cache/i.test(message);
}

export async function listNotifications(db: DB, workspaceId: string, limit = 40): Promise<AppNotification[]> {
  return must(
    await db
      .from("notifications")
      .select(
        `id, workspace_id, kind, actor_id, project_id, asset_id, comment_id, pin_id, pin_number, excerpt, read_at, created_at,
         actor:profiles!notifications_actor_id_fkey(${PUBLIC_PROFILE}),
         project:projects(id, name),
         asset:assets(id, title)`,
      )
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false })
      .limit(limit),
  ) as AppNotification[];
}

export async function countUnreadNotifications(db: DB, workspaceId: string): Promise<number> {
  const { count, error } = await db
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspaceId)
    .is("read_at", null);
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/** Mark some notifications read, or every unread one in the workspace. */
export async function markNotificationsRead(db: DB, workspaceId: string, ids?: string[]): Promise<void> {
  let query = db.from("notifications").update({ read_at: new Date().toISOString() }).eq("workspace_id", workspaceId).is("read_at", null);
  if (ids) query = query.in("id", ids);
  const { error } = await query;
  if (error) throw new Error(error.message);
}

// ---------------------------------------------------------------------------
// Search (⌘K). Projects are searched in the browser from the workspace list;
// these look through canvases, comments and requests. Everything goes through
// RLS, so people only find what they can already open.
// ---------------------------------------------------------------------------
export interface CanvasHit {
  id: string;
  title: string;
  project: { id: string; name: string };
}
export interface CommentHit {
  id: string;
  parent_id: string | null;
  body: string;
  created_at: string;
  author: { id: string; full_name: string | null; avatar_url: string | null } | null;
  asset: { id: string; title: string; project_id: string; project: { name: string } };
}
export interface RequestHit {
  id: string;
  title: string;
  status: RequestStatus;
  requester_name: string;
  created_at: string;
}
export interface SearchResults {
  canvases: CanvasHit[];
  comments: CommentHit[];
  requests: RequestHit[];
}

/** A LIKE pattern that matches the text anywhere, with %, _ and \ taken literally. */
function containsPattern(text: string): string {
  return `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}

const one = <T,>(value: T | T[] | null): T | null => (Array.isArray(value) ? (value[0] ?? null) : value);

export async function searchWorkspace(db: DB, workspaceId: string, text: string): Promise<SearchResults> {
  const pattern = containsPattern(text);
  const [canvases, comments, requests] = await Promise.all([
    db
      .from("assets")
      .select("id, title, project:projects!inner(id, name, workspace_id)")
      .eq("project.workspace_id", workspaceId)
      .ilike("title", pattern)
      .order("updated_at", { ascending: false })
      .limit(6),
    db
      .from("comments")
      .select(
        `id, parent_id, body, created_at,
         author:profiles!comments_author_id_fkey(${PUBLIC_PROFILE}),
         asset:assets!inner(id, title, project_id, project:projects!inner(name, workspace_id))`,
      )
      .eq("asset.project.workspace_id", workspaceId)
      .ilike("body", pattern)
      .order("created_at", { ascending: false })
      .limit(8),
    db
      .from("requests")
      .select("id, title, status, requester_name, created_at")
      .eq("workspace_id", workspaceId)
      .ilike("title", pattern)
      .order("created_at", { ascending: false })
      .limit(5),
  ]);
  if (canvases.error) throw new Error(canvases.error.message);
  if (comments.error) throw new Error(comments.error.message);
  type RawCanvas = { id: string; title: string; project: CanvasHit["project"] | CanvasHit["project"][] };
  type RawComment = Omit<CommentHit, "author" | "asset"> & {
    author: CommentHit["author"] | CommentHit["author"][];
    asset: (Omit<CommentHit["asset"], "project"> & { project: CommentHit["asset"]["project"] | CommentHit["asset"]["project"][] }) | null;
  };
  return {
    canvases: ((canvases.data ?? []) as RawCanvas[]).flatMap((c) => {
      const project = one(c.project);
      return project ? [{ id: c.id, title: c.title, project: { id: project.id, name: project.name } }] : [];
    }),
    comments: ((comments.data ?? []) as unknown as RawComment[]).flatMap((c) => {
      const asset = one(c.asset);
      const project = asset ? one(asset.project) : null;
      return asset && project ? [{ ...c, author: one(c.author), asset: { ...asset, project: { name: project.name } } }] : [];
    }),
    // Before migration 008 there are no requests to search.
    requests: requests.error ? [] : ((requests.data ?? []) as RequestHit[]),
  };
}

// ---------------------------------------------------------------------------
// Activity
// ---------------------------------------------------------------------------
export async function listActivity(db: DB, projectId: string, limit = 150): Promise<ActivityItem[]> {
  return must(
    await db
      .from("activity")
      .select(`*, actor:profiles!activity_actor_id_fkey(${PUBLIC_PROFILE}), asset:assets(id, title)`)
      .eq("project_id", projectId)
      .order("created_at", { ascending: false })
      .limit(limit),
  ) as ActivityItem[];
}

// ---------------------------------------------------------------------------
// Activity feed: what's been happening across the workspace
// ---------------------------------------------------------------------------
export interface FeedFilter {
  /** Only projects in this team. */
  team?: ProjectTeam | null;
  /** Only things this person did. */
  actorId?: string | null;
  /** Nothing older than this (ISO time). */
  since?: string;
  limit: number;
}

export type WorkspaceActivityItem = ActivityItem & { project: { id: string; name: string } };

/** Canvas activity (uploads, pins, replies, status changes, approvals) across a workspace, newest first. */
export async function listWorkspaceActivity(
  db: DB,
  workspaceId: string,
  filter: FeedFilter & { kinds?: ActivityItem["kind"][] },
): Promise<WorkspaceActivityItem[]> {
  let query = db
    .from("activity")
    .select(
      `*, actor:profiles!activity_actor_id_fkey(${PUBLIC_PROFILE}), asset:assets(id, title), project:projects!inner(id, name, workspace_id, team)`,
    )
    .eq("project.workspace_id", workspaceId);
  if (filter.team) query = query.eq("project.team", filter.team);
  if (filter.actorId) query = query.eq("actor_id", filter.actorId);
  if (filter.kinds) query = query.in("kind", filter.kinds);
  return must(await query.order("created_at", { ascending: false }).limit(filter.limit)) as WorkspaceActivityItem[];
}

export interface ProjectCreated {
  id: string;
  name: string;
  created_by: string | null;
  created_at: string;
}

/** Projects as they were created, newest first (who made them comes from the member list). */
export async function listProjectsCreated(db: DB, workspaceId: string, filter: FeedFilter): Promise<ProjectCreated[]> {
  let query = db.from("projects").select("id, name, created_by, created_at").eq("workspace_id", workspaceId);
  if (filter.team) query = query.eq("team", filter.team);
  if (filter.actorId) query = query.eq("created_by", filter.actorId);
  if (filter.since) query = query.gte("created_at", filter.since);
  return must(await query.order("created_at", { ascending: false }).limit(filter.limit)) as ProjectCreated[];
}

export interface RequestFiled {
  id: string;
  title: string;
  requester_id: string | null;
  requester_name: string;
  created_at: string;
}

/** Requests as they came in, newest first. Requests nobody has put in a team yet show under every team. */
export async function listRequestsFiled(db: DB, workspaceId: string, filter: FeedFilter): Promise<RequestFiled[]> {
  let query = db.from("requests").select("id, title, requester_id, requester_name, created_at").eq("workspace_id", workspaceId);
  if (filter.team) query = query.or(`team.eq.${filter.team},team.is.null`);
  if (filter.actorId) query = query.eq("requester_id", filter.actorId);
  if (filter.since) query = query.gte("created_at", filter.since);
  return must(await query.order("created_at", { ascending: false }).limit(filter.limit)) as RequestFiled[];
}

export interface RequestDecision {
  id: string;
  title: string;
  status: "accepted" | "declined";
  /** The project an accepted request became. */
  project_id: string | null;
  decided_by: string | null;
  decided_at: string;
}

/** Requests as they were accepted or declined, newest first. Empty until migration 010 has run. */
export async function listRequestDecisions(db: DB, workspaceId: string, filter: FeedFilter): Promise<RequestDecision[]> {
  let query = db
    .from("requests")
    .select("id, title, status, project_id, decided_by, decided_at")
    .eq("workspace_id", workspaceId)
    .not("decided_at", "is", null);
  if (filter.team) query = query.or(`team.eq.${filter.team},team.is.null`);
  if (filter.actorId) query = query.eq("decided_by", filter.actorId);
  if (filter.since) query = query.gte("decided_at", filter.since);
  const result = await query.order("decided_at", { ascending: false }).limit(filter.limit);
  // 42703: the decided_at column isn't there yet (migration 010 hasn't run).
  if (result.error?.code === "42703") return [];
  return must(result) as RequestDecision[];
}

// ---------------------------------------------------------------------------
// Share links (owner side)
// ---------------------------------------------------------------------------
export async function listShareLinks(db: DB, projectId: string): Promise<ShareLink[]> {
  return must(
    await db
      .from("share_links")
      .select("*")
      .eq("project_id", projectId)
      .eq("is_active", true)
      .order("created_at", { ascending: false }),
  ) as ShareLink[];
}

export async function createShareLink(
  db: DB,
  input: {
    project_id: string;
    asset_id: string | null;
    permission_level: SharePermission;
    restrict_to_emails: boolean;
    allowed_emails: string[];
    label?: string | null;
  },
): Promise<ShareLink> {
  return must(await db.from("share_links").insert(input).select().single()) as ShareLink;
}

export async function updateShareLink(
  db: DB,
  id: string,
  patch: Partial<Pick<ShareLink, "permission_level" | "restrict_to_emails" | "allowed_emails" | "label" | "is_active">>,
): Promise<void> {
  const { error } = await db.from("share_links").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
}


// ---------------------------------------------------------------------------
// Dashboard covers
// ---------------------------------------------------------------------------
export interface ProjectCover {
  projectId: string;
  creativeCount: number;
  coverPath: string | null;
  lastActivity: string | null;
}

export async function listProjectCovers(db: DB, projectIds: string[]): Promise<Record<string, ProjectCover>> {
  if (projectIds.length === 0) return {};
  const rows = must(
    await db
      .from("assets")
      .select("project_id, updated_at, versions:asset_versions(storage_path, version_number)")
      .in("project_id", projectIds)
      .order("updated_at", { ascending: false }),
  ) as Array<{ project_id: string; updated_at: string; versions: Array<{ storage_path: string | null; version_number: number }> }>;

  const covers: Record<string, ProjectCover> = {};
  for (const id of projectIds) covers[id] = { projectId: id, creativeCount: 0, coverPath: null, lastActivity: null };
  for (const row of rows) {
    if (row.versions.length === 0) continue;
    const cover = covers[row.project_id];
    cover.creativeCount += 1;
    if (!cover.lastActivity) cover.lastActivity = row.updated_at;
    if (!cover.coverPath) {
      // Newest uploaded file (a blank canvas has none yet).
      const withFile = row.versions.filter((v) => v.storage_path);
      if (withFile.length) cover.coverPath = withFile.reduce((a, b) => (b.version_number > a.version_number ? b : a)).storage_path;
    }
  }
  return covers;
}

// ---------------------------------------------------------------------------
// Design requests (migration 008). New ones come in through /api/requests.
// ---------------------------------------------------------------------------
export async function listRequests(db: DB, workspaceId: string): Promise<DesignRequest[]> {
  return must(
    await db.from("requests").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(500),
  ) as DesignRequest[];
}

/** New requests for a team, counting ones nobody has put in a team yet. */
export async function countNewRequests(db: DB, workspaceId: string, team: ProjectTeam | null = null): Promise<number> {
  let query = db.from("requests").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId).eq("status", "new");
  if (team) query = query.or(`team.eq.${team},team.is.null`);
  const { count, error } = await query;
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export async function updateRequest(
  db: DB,
  id: string,
  patch: { status?: RequestStatus; project_id?: string | null; team?: ProjectTeam | null },
): Promise<void> {
  const { error } = await db.from("requests").update(patch).eq("id", id);
  if (error) throw new Error(error.message);
}

/** Deletes the request and its reference images (a project made from it keeps its own copies). */
export async function deleteRequest(db: DB, request: Pick<DesignRequest, "id" | "attachments">): Promise<void> {
  const paths = (request.attachments ?? []).map((a) => a.path);
  if (paths.length) await db.storage.from(CREATIVES_BUCKET).remove(paths);
  const { error } = await db.from("requests").delete().eq("id", request.id);
  if (error) throw new Error(error.message);
}

/** One-hour links for request images, by path. */
export async function signRequestFiles(db: DB, paths: string[]): Promise<Record<string, string>> {
  if (!paths.length) return {};
  const { data, error } = await db.storage.from(CREATIVES_BUCKET).createSignedUrls(paths, 3600);
  if (error) throw new Error(error.message);
  return Object.fromEntries((data ?? []).flatMap((d) => (d.path && d.signedUrl ? [[d.path, d.signedUrl]] : [])));
}

/** The private key in the workspace's embed link. */
export async function getRequestKey(db: DB, workspaceId: string): Promise<string> {
  const row = must(await db.from("workspaces").select("request_key").eq("id", workspaceId).single()) as { request_key: string };
  return row.request_key;
}

/** Owners only: a new embed key, so every old embed stops working. */
export async function resetRequestKey(db: DB, workspaceId: string): Promise<string> {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  const key = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  const updated = must(
    await db.from("workspaces").update({ request_key: key }).eq("id", workspaceId).select("request_key"),
  ) as Array<{ request_key: string }>;
  if (!updated.length) throw new Error("Only the workspace owner can reset the link");
  return updated[0].request_key;
}

// ---------------------------------------------------------------------------
// Fern (the homepage assistant): what she reads besides the project list
// ---------------------------------------------------------------------------
/** How far back Fern reads the activity log. */
export const FERN_WINDOW_DAYS = 14;

/** A creative someone is waiting on: in review, changes requested, or blocked. */
export interface FernCreative {
  id: string;
  title: string;
  status: AssetStatus;
  project_id: string;
  updated_at: string;
}

export interface FernActivity {
  id: number;
  project_id: string;
  asset_id: string | null;
  actor_id: string | null;
  kind: ActivityKind;
  meta: Record<string, unknown>;
  created_at: string;
  asset: { id: string; title: string } | null;
}

/** A request nobody has accepted or declined yet. */
export interface FernRequest {
  id: string;
  title: string;
  team: ProjectTeam | null;
  needed_by: string | null;
  requester_id: string | null;
  requester_name: string;
  created_at: string;
}

export interface FernData {
  creatives: FernCreative[];
  activity: FernActivity[];
  requests: FernRequest[];
}

/**
 * Everything Fern needs that the workspace provider doesn't already hold.
 * Creatives and activity cover the whole workspace (Fern narrows them to the
 * team's projects); requests follow the team like the inbox does.
 */
export async function loadFernData(db: DB, workspaceId: string, team: ProjectTeam | null): Promise<FernData> {
  const since = new Date(Date.now() - FERN_WINDOW_DAYS * 86_400_000).toISOString();
  let requests = db
    .from("requests")
    .select("id, title, team, needed_by, requester_id, requester_name, created_at")
    .eq("workspace_id", workspaceId)
    .eq("status", "new");
  if (team) requests = requests.or(`team.eq.${team},team.is.null`);

  const [creatives, activity, open] = await Promise.all([
    db
      .from("assets")
      .select("id, title, status, project_id, updated_at, project:projects!inner(workspace_id)")
      .eq("project.workspace_id", workspaceId)
      .in("status", ["in_review", "changes_requested", "blocked"])
      .order("updated_at", { ascending: true })
      .limit(1000),
    db
      .from("activity")
      .select("id, project_id, asset_id, actor_id, kind, meta, created_at, asset:assets(id, title), project:projects!inner(workspace_id)")
      .eq("project.workspace_id", workspaceId)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(1000),
    requests.order("created_at", { ascending: false }).limit(200),
  ]);

  return {
    creatives: must(creatives) as FernCreative[],
    activity: must(activity) as FernActivity[],
    requests: must(open) as FernRequest[],
  };
}
