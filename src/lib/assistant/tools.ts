// Server only. The tools Ask Canopy can call, answered by Canopy itself. They
// run with the signed-in person's Supabase session, so Row Level Security
// limits them to what that person can already see and change. Lookups run
// straight away; changes only build a preview, and are saved when the person
// presses Confirm in the panel. Names and inputs match agents/ask-canopy/agent.json.

import type { SupabaseClient } from "@supabase/supabase-js";
import * as data from "@/lib/data";
import { deliverRequest, requestChannels } from "@/lib/request-delivery";
import { isUuid, REQUEST_LIMITS } from "@/lib/requests";
import {
  ASSET_STATUSES,
  PROJECT_PRIORITIES,
  PROJECT_STATUSES,
  PROJECT_TEAMS,
  type AssetStatus,
  type DesignRequest,
  type Member,
  type Profile,
  type Project,
  type ProjectPatch,
  type ProjectPriority,
  type ProjectStatus,
  type ProjectTeam,
  type PublicProfile,
} from "@/lib/types";
import { PRIORITY_META, PROJECT_STATUS_META, STATUS_META, TEAM_META } from "@/lib/utils";
import type { AssistantChange } from "./protocol";

export interface ToolContext {
  db: SupabaseClient;
  me: Profile;
  workspace: { id: string; name: string };
  /** The app's own origin, for links in request messages. */
  origin: string;
}

/** A problem the assistant can fix by calling the tool differently. */
export class ToolError extends Error {}

type Input = Record<string, unknown>;

export interface ChangePreview {
  title: string;
  lines: string[];
  apply(): Promise<{ message: string; change: AssistantChange }>;
}

export type AssistantTool =
  | { kind: "read"; run(ctx: ToolContext, input: Input): Promise<{ label: string; result: unknown }> }
  | { kind: "write"; prepare(ctx: ToolContext, input: Input): Promise<ChangePreview> };

// ---------------------------------------------------------------------------
// Reading tool input
// ---------------------------------------------------------------------------
function text(input: Input, key: string, max: number): string | undefined {
  const value = input[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new ToolError(`${key} must be text.`);
  const trimmed = value.trim();
  if (trimmed.length > max) throw new ToolError(`${key} is longer than ${max} characters.`);
  return trimmed || undefined;
}

function choice<T extends string>(input: Input, key: string, options: readonly T[]): T | undefined {
  const value = text(input, key, 40);
  if (value === undefined) return undefined;
  if (!options.includes(value as T)) throw new ToolError(`${key} must be one of: ${options.join(", ")}.`);
  return value as T;
}

function whole(input: Input, key: string, min: number, max: number, fallback: number): number {
  const value = input[key];
  if (value === undefined || value === null) return fallback;
  const n = Number(value);
  if (!Number.isInteger(n)) throw new ToolError(`${key} must be a whole number.`);
  return Math.min(max, Math.max(min, n));
}

/** A YYYY-MM-DD date, or null for "none" when clearing is allowed. */
function day(input: Input, key: string, allowNone: boolean): string | null | undefined {
  const value = text(input, key, 10);
  if (value === undefined) return undefined;
  if (allowNone && value.toLowerCase() === "none") return null;
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new ToolError(`${key} must be a real date written like 2026-12-31${allowNone ? ', or "none"' : ""}.`);
  }
  return value;
}

function id(input: Input, key: string): string;
function id(input: Input, key: string, optional: true): string | undefined;
function id(input: Input, key: string, optional = false): string | undefined {
  const value = text(input, key, 64);
  if (value === undefined) {
    if (optional) return undefined;
    throw new ToolError(`${key} is required.`);
  }
  if (!isUuid(value)) throw new ToolError(`${key} isn't a valid id. Get ids from find_projects or another tool's results.`);
  return value;
}

// ---------------------------------------------------------------------------
// Shared lookups and formatting
// ---------------------------------------------------------------------------
const url = {
  project: (projectId: string) => `/projects/${projectId}`,
  canvas: (projectId: string, canvasId: string) => `/projects/${projectId}/creatives/${canvasId}`,
  request: (requestId: string) => `/requests?request=${requestId}`,
};

const one = <T>(value: T | T[] | null | undefined): T | null => (Array.isArray(value) ? (value[0] ?? null) : (value ?? null));
const clip = (value: string | null | undefined, max: number) =>
  !value ? "" : value.length > max ? `${value.slice(0, max - 1).trimEnd()}…` : value;
const nameOf = (person: Pick<PublicProfile, "full_name"> & { email?: string | null } | null | undefined) =>
  person?.full_name || person?.email || "Someone";
const dayLabel = (value: string | null) =>
  value
    ? new Date(`${value}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })
    : "None";

const memberCache = new WeakMap<ToolContext, Promise<Member[]>>();
function members(ctx: ToolContext): Promise<Member[]> {
  let list = memberCache.get(ctx);
  if (!list) memberCache.set(ctx, (list = data.listMembers(ctx.db, ctx.workspace.id)));
  return list;
}

/** People whose name or email matches; an exact name match wins outright. */
function matchPeople(list: Member[], query: string): Member[] {
  const needle = query.trim().toLowerCase();
  const exact = list.filter((m) => (m.profile.full_name ?? "").toLowerCase() === needle);
  if (exact.length) return exact;
  return list.filter(
    (m) => (m.profile.full_name ?? "").toLowerCase().includes(needle) || (m.profile.email ?? "").toLowerCase().startsWith(needle),
  );
}

async function personId(ctx: ToolContext, who: string): Promise<string | null> {
  const lower = who.toLowerCase();
  if (lower === "me") return ctx.me.id;
  if (lower === "none" || lower === "unassigned" || lower === "nobody") return null;
  const list = await members(ctx);
  const matches = matchPeople(list, who);
  if (matches.length === 1) return matches[0].user_id;
  const everyone = list.map((m) => nameOf(m.profile)).join(", ");
  if (!matches.length) throw new ToolError(`No one in this workspace matches "${who}". People here: ${everyone}.`);
  throw new ToolError(`"${who}" matches ${matches.map((m) => nameOf(m.profile)).join(", ")}. Use a fuller name.`);
}

async function projectIn(ctx: ToolContext, projectId: string): Promise<Project> {
  const project = await data.getProject(ctx.db, projectId);
  if (!project || project.workspace_id !== ctx.workspace.id) throw new ToolError("There's no project with that id in this workspace.");
  return project;
}

interface CanvasRow {
  id: string;
  title: string;
  status: AssetStatus;
  project_id: string;
  project: { id: string; name: string; workspace_id: string };
}

async function canvasIn(ctx: ToolContext, canvasId: string): Promise<CanvasRow> {
  const { data: row, error } = await ctx.db
    .from("assets")
    .select("id, title, status, project_id, project:projects!inner(id, name, workspace_id)")
    .eq("id", canvasId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const raw = row as (Omit<CanvasRow, "project"> & { project: CanvasRow["project"] | CanvasRow["project"][] }) | null;
  const project = one(raw?.project);
  if (!raw || !project || project.workspace_id !== ctx.workspace.id) throw new ToolError("There's no canvas with that id in this workspace.");
  return { ...raw, project };
}

const statusLabel = (status: ProjectStatus) => PROJECT_STATUS_META[status].label;
const priorityLabel = (priority: ProjectPriority | null) => (priority ? PRIORITY_META[priority].label : "None");
const teamLabel = (team: ProjectTeam | null) => (team ? TEAM_META[team].label : "None");

function describeActivity(kind: string, meta: Record<string, unknown>, canvas: string): string {
  const pin = meta.pin_number ? `pin #${meta.pin_number}` : "a pin";
  switch (kind) {
    case "creative_added":
      return `added the canvas ${canvas}`;
    case "version_added":
      return `uploaded v${meta.version_number} of ${canvas}`;
    case "comment_added":
      return `dropped ${pin} on ${canvas}`;
    case "reply_added":
      return `replied to ${pin} on ${canvas}`;
    case "comment_resolved":
      return `resolved ${pin} on ${canvas}`;
    case "comment_reopened":
      return `reopened ${pin} on ${canvas}`;
    case "status_changed":
      return `moved ${canvas} to ${STATUS_META[meta.to as AssetStatus]?.label ?? String(meta.to)}`;
    case "approved":
      return `approved ${meta.version_number ? `v${meta.version_number} of ` : ""}${canvas}`;
    case "changes_requested":
      return `requested changes on ${canvas}`;
    case "project_status_changed":
      return `moved the project to ${PROJECT_STATUS_META[meta.to as ProjectStatus]?.label ?? String(meta.to)}`;
    case "project_assigned":
      return meta.to ? `assigned the project to ${String(meta.to_name ?? "someone")}` : "unassigned the project";
    case "project_due_changed":
      return meta.to ? `set the project due ${String(meta.to)}` : "removed the project's due date";
    case "project_priority_changed":
      return meta.to ? `set the project to ${String(meta.to)} priority` : "cleared the project's priority";
    default:
      return kind.replace(/_/g, " ");
  }
}

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------
const find_projects: AssistantTool = {
  kind: "read",
  async run(ctx, input) {
    const query = text(input, "query", 120);
    const rawStatus = input.status;
    if (rawStatus !== undefined && !Array.isArray(rawStatus)) throw new ToolError("status must be a list.");
    const statuses = ((rawStatus as unknown[] | undefined) ?? []).map((s) => {
      if (!PROJECT_STATUSES.includes(s as ProjectStatus)) throw new ToolError(`Unknown status "${String(s)}".`);
      return s as ProjectStatus;
    });
    const team = choice(input, "team", PROJECT_TEAMS);
    const assignee = text(input, "assignee", 80);
    const dueFrom = day(input, "due_from", false);
    const dueTo = day(input, "due_to", false);
    const limit = whole(input, "limit", 1, 50, 20);

    let q = ctx.db
      .from("projects")
      .select("id, name, status, priority, team, start_date, due_date, assignee_id, folder_id, updated_at", { count: "exact" })
      .eq("workspace_id", ctx.workspace.id);
    if (statuses.length) q = q.in("status", statuses);
    else if (input.include_done !== true) q = q.neq("status", "done");
    if (team) q = q.eq("team", team);
    if (dueFrom) q = q.gte("due_date", dueFrom);
    if (dueTo) q = q.lte("due_date", dueTo);
    if (assignee) {
      const lower = assignee.toLowerCase();
      if (lower === "me") q = q.eq("assignee_id", ctx.me.id);
      else if (lower === "unassigned" || lower === "none") q = q.is("assignee_id", null);
      else {
        const matches = matchPeople(await members(ctx), assignee);
        if (!matches.length) throw new ToolError(`No one in this workspace matches "${assignee}".`);
        q = q.in("assignee_id", matches.map((m) => m.user_id));
      }
    }
    // Keep only characters that can't break PostgREST's filter syntax.
    const term = query?.replace(/[^\p{L}\p{N}\s'&-]/gu, " ").replace(/\s+/g, " ").trim();
    if (term) q = q.or(`name.ilike.*${term}*,brief.ilike.*${term}*`);

    const { data: rows, error, count } = await q
      .order("due_date", { ascending: true, nullsFirst: false })
      .order("updated_at", { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    const [people, folders] = await Promise.all([members(ctx), data.listFolders(ctx.db, ctx.workspace.id)]);
    const projects = (rows as Project[]).map((p) => ({
      id: p.id,
      name: p.name,
      url: url.project(p.id),
      status: statusLabel(p.status),
      priority: p.priority ? PRIORITY_META[p.priority].label : null,
      team: p.team ? TEAM_META[p.team].label : null,
      start: p.start_date,
      due: p.due_date,
      assignee: p.assignee_id ? nameOf(people.find((m) => m.user_id === p.assignee_id)?.profile) : null,
      folder: folders.find((f) => f.id === p.folder_id)?.name ?? null,
      updated: p.updated_at.slice(0, 10),
    }));
    return {
      label: query ? `Searched projects for "${clip(query, 40)}"` : "Looked through projects",
      result: { total: count ?? projects.length, shown: projects.length, projects },
    };
  },
};

const get_project: AssistantTool = {
  kind: "read",
  async run(ctx, input) {
    const project = await projectIn(ctx, id(input, "project_id"));
    const [assets, approvals, activity, people, folders, request] = await Promise.all([
      data.listAssets(ctx.db, project.id),
      data.listProjectApprovals(ctx.db, project.id).catch(() => []),
      data.listActivity(ctx.db, project.id, 15),
      members(ctx),
      data.listFolders(ctx.db, ctx.workspace.id),
      ctx.db.from("requests").select("id, title, requester_name, created_at").eq("project_id", project.id).limit(1).maybeSingle(),
    ]);
    const from = request.data as Pick<DesignRequest, "id" | "title" | "requester_name" | "created_at"> | null;
    return {
      label: `Opened ${project.name}`,
      result: {
        id: project.id,
        name: project.name,
        url: url.project(project.id),
        status: statusLabel(project.status),
        priority: project.priority ? PRIORITY_META[project.priority].label : null,
        team: project.team ? TEAM_META[project.team].label : null,
        start: project.start_date,
        due: project.due_date,
        assignee: project.assignee_id ? nameOf(people.find((m) => m.user_id === project.assignee_id)?.profile) : null,
        folder: folders.find((f) => f.id === project.folder_id)?.name ?? null,
        description: clip(project.description, 500),
        brief: clip(project.brief, 3000),
        from_request: from ? { title: from.title, requested_by: from.requester_name || "Someone", url: url.request(from.id) } : null,
        canvases: assets.map((a) => {
          const latest = a.versions[a.versions.length - 1];
          return {
            id: a.id,
            title: a.title,
            url: url.canvas(project.id, a.id),
            status: STATUS_META[a.status].label,
            versions: a.versions.length,
            latest_version: latest ? `v${latest.version_number}` : null,
            open_pins_on_latest: a.openComments,
            updated: a.updated_at.slice(0, 10),
          };
        }),
        recent_approvals: approvals.slice(0, 10).map((ap) => ({
          canvas: ap.asset.title,
          version: ap.version ? `v${ap.version.version_number}` : null,
          decision: ap.decision === "approved" ? "Approved" : "Changes requested",
          by: nameOf(one(ap.user)),
          note: clip(ap.note, 300) || null,
          on: ap.created_at.slice(0, 10),
        })),
        recent_activity: activity.map((item) => ({
          when: item.created_at,
          who: nameOf(one(item.actor)),
          what: describeActivity(item.kind, item.meta, one(item.asset)?.title ?? "a canvas"),
        })),
      },
    };
  },
};

interface CommentRow {
  id: string;
  asset_id: string;
  version_id: string;
  parent_id: string | null;
  pin_number: number | null;
  body: string;
  resolved: boolean;
  created_at: string;
  author: PublicProfile | PublicProfile[] | null;
}

interface ApprovalRow {
  asset_id: string;
  version_id: string | null;
  decision: "approved" | "changes_requested";
  note: string | null;
  created_at: string;
  user: PublicProfile | PublicProfile[] | null;
}

const MAX_THREADS = 80;

const get_feedback: AssistantTool = {
  kind: "read",
  async run(ctx, input) {
    const canvasId = id(input, "canvas_id", true);
    const projectId = id(input, "project_id", true);
    if (!canvasId && !projectId) throw new ToolError("Pass canvas_id or project_id.");
    const includeResolved = input.include_resolved === true;

    let canvases: Array<{ id: string; title: string; status: AssetStatus; project_id: string }>;
    let projectName: string;
    if (canvasId) {
      const canvas = await canvasIn(ctx, canvasId);
      canvases = [canvas];
      projectName = canvas.project.name;
    } else {
      const project = await projectIn(ctx, projectId!);
      const { data: rows, error } = await ctx.db
        .from("assets")
        .select("id, title, status, project_id")
        .eq("project_id", project.id)
        .order("position", { ascending: false });
      if (error) throw new Error(error.message);
      canvases = rows as typeof canvases;
      projectName = project.name;
    }
    const label = `Read the feedback on ${canvasId ? canvases[0].title : projectName}`;
    if (!canvases.length) return { label, result: { project: projectName, canvases: [] } };

    const ids = canvases.map((c) => c.id);
    const [comments, versions, approvals] = await Promise.all([
      ctx.db
        .from("comments")
        .select("id, asset_id, version_id, parent_id, pin_number, body, resolved, created_at, author:profiles!comments_author_id_fkey(id, full_name, avatar_url)")
        .in("asset_id", ids)
        .order("created_at"),
      ctx.db.from("asset_versions").select("id, asset_id, version_number").in("asset_id", ids),
      ctx.db
        .from("approvals")
        .select("asset_id, version_id, decision, note, created_at, user:profiles!approvals_user_id_fkey(id, full_name, avatar_url)")
        .in("asset_id", ids)
        .order("created_at", { ascending: false }),
    ]);
    for (const result of [comments, versions, approvals]) if (result.error) throw new Error(result.error.message);

    const versionRows = versions.data as Array<{ id: string; asset_id: string; version_number: number }>;
    const versionNumber = new Map(versionRows.map((v) => [v.id, v.version_number]));
    const allComments = comments.data as CommentRow[];
    const replies = new Map<string, CommentRow[]>();
    for (const c of allComments) if (c.parent_id) replies.set(c.parent_id, [...(replies.get(c.parent_id) ?? []), c]);

    let budget = MAX_THREADS;
    const result = canvases.map((canvas) => {
      const roots = allComments.filter((c) => c.asset_id === canvas.id && !c.parent_id);
      const latest = Math.max(0, ...versionRows.filter((v) => v.asset_id === canvas.id).map((v) => v.version_number));
      const shown = roots.filter((r) => includeResolved || !r.resolved).slice(0, Math.max(0, budget));
      budget -= shown.length;
      return {
        canvas: canvas.title,
        url: url.canvas(canvas.project_id, canvas.id),
        status: STATUS_META[canvas.status].label,
        open_pins: roots.filter((r) => !r.resolved).length,
        resolved_pins: roots.filter((r) => r.resolved).length,
        threads: shown.map((r) => ({
          pin: r.pin_number,
          version: versionNumber.has(r.version_id) ? `v${versionNumber.get(r.version_id)}` : null,
          by: nameOf(one(r.author)),
          said: clip(r.body, 700),
          on: r.created_at.slice(0, 10),
          resolved: r.resolved,
          replies: (replies.get(r.id) ?? []).map((reply) => ({ by: nameOf(one(reply.author)), said: clip(reply.body, 500), on: reply.created_at.slice(0, 10) })),
        })),
        approvals: (approvals.data as ApprovalRow[])
          .filter((a) => a.asset_id === canvas.id)
          .slice(0, 5)
          .map((a) => ({
            decision: a.decision === "approved" ? "Approved" : "Changes requested",
            version: a.version_id && versionNumber.has(a.version_id) ? `v${versionNumber.get(a.version_id)}` : null,
            by: nameOf(one(a.user)),
            note: clip(a.note, 300) || null,
            on: a.created_at.slice(0, 10),
          })),
        latest_version: latest ? `v${latest}` : null,
      };
    });
    return { label, result: { project: projectName, canvases: result, ...(budget <= 0 ? { note: `Only the first ${MAX_THREADS} pins are shown.` } : {}) } };
  },
};

const list_requests: AssistantTool = {
  kind: "read",
  async run(ctx, input) {
    const status = choice(input, "status", ["new", "accepted", "declined", "all"] as const) ?? "new";
    const team = choice(input, "team", PROJECT_TEAMS);
    const limit = whole(input, "limit", 1, 50, 20);
    let q = ctx.db.from("requests").select("*").eq("workspace_id", ctx.workspace.id).order("created_at", { ascending: false }).limit(limit);
    if (status !== "all") q = q.eq("status", status);
    if (team) q = q.eq("team", team);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return {
      label: "Checked the Requests inbox",
      result: {
        requests: (rows as DesignRequest[]).map((r) => ({
          id: r.id,
          title: r.title,
          url: url.request(r.id),
          status: r.status,
          team: r.team ? TEAM_META[r.team].label : null,
          needed_by: r.needed_by,
          requested_by: r.requester_name || "Someone",
          via: r.source === "embed" ? "embedded form" : "Canopy",
          details: clip(r.details, 500),
          reference_images: r.attachments?.length ?? 0,
          project_url: r.project_id ? url.project(r.project_id) : null,
          received: r.created_at.slice(0, 10),
        })),
      },
    };
  },
};

interface ActivityRow {
  kind: string;
  meta: Record<string, unknown>;
  created_at: string;
  project_id: string;
  asset_id: string | null;
  actor: PublicProfile | PublicProfile[] | null;
  asset: { id: string; title: string } | Array<{ id: string; title: string }> | null;
  project: { id: string; name: string } | Array<{ id: string; name: string }> | null;
}

const recent_activity: AssistantTool = {
  kind: "read",
  async run(ctx, input) {
    const projectId = id(input, "project_id", true);
    const project = projectId ? await projectIn(ctx, projectId) : null;
    const days = whole(input, "days", 1, 30, 7);
    const limit = whole(input, "limit", 1, 100, 40);
    let q = ctx.db
      .from("activity")
      .select(
        "kind, meta, created_at, project_id, asset_id, actor:profiles!activity_actor_id_fkey(id, full_name, avatar_url), asset:assets(id, title), project:projects!inner(id, name, workspace_id)",
      )
      .eq("project.workspace_id", ctx.workspace.id)
      .gte("created_at", new Date(Date.now() - days * 86_400_000).toISOString())
      .order("created_at", { ascending: false })
      .limit(limit);
    if (project) q = q.eq("project_id", project.id);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return {
      label: project ? `Checked recent activity on ${project.name}` : "Checked recent activity",
      result: {
        days,
        activity: (rows as ActivityRow[]).map((row) => {
          const asset = one(row.asset);
          return {
            when: row.created_at,
            who: nameOf(one(row.actor)),
            what: describeActivity(row.kind, row.meta ?? {}, asset?.title ?? "a canvas"),
            project: one(row.project)?.name ?? null,
            quote: clip((row.meta?.excerpt ?? row.meta?.note) as string | undefined, 200) || null,
            url: asset ? url.canvas(row.project_id, asset.id) : url.project(row.project_id),
          };
        }),
      },
    };
  },
};

const list_people: AssistantTool = {
  kind: "read",
  async run(ctx) {
    const people = await members(ctx);
    return {
      label: "Looked up people",
      result: { people: people.map((m) => ({ id: m.user_id, name: nameOf(m.profile), role: m.role, is_you: m.user_id === ctx.me.id })) },
    };
  },
};

// ---------------------------------------------------------------------------
// Changes (saved only after the person confirms)
// ---------------------------------------------------------------------------
const update_project: AssistantTool = {
  kind: "write",
  async prepare(ctx, input) {
    const project = await projectIn(ctx, id(input, "project_id"));
    const patch: ProjectPatch = {};
    const lines: string[] = [];

    const status = choice(input, "status", PROJECT_STATUSES);
    if (status && status !== project.status) {
      patch.status = status;
      lines.push(`Status: ${statusLabel(project.status)} → ${statusLabel(status)}`);
    }
    const priority = choice(input, "priority", [...PROJECT_PRIORITIES, "none"] as const);
    if (priority !== undefined) {
      const next = priority === "none" ? null : priority;
      if (next !== project.priority) {
        patch.priority = next;
        lines.push(`Priority: ${priorityLabel(project.priority)} → ${priorityLabel(next)}`);
      }
    }
    const team = choice(input, "team", [...PROJECT_TEAMS, "none"] as const);
    if (team !== undefined) {
      const next = team === "none" ? null : team;
      if (next !== project.team) {
        patch.team = next;
        lines.push(`Team: ${teamLabel(project.team)} → ${teamLabel(next)}`);
      }
    }
    for (const key of ["start_date", "due_date"] as const) {
      const next = day(input, key, true);
      if (next !== undefined && next !== project[key]) {
        patch[key] = next;
        lines.push(`${key === "start_date" ? "Start" : "Due"}: ${dayLabel(project[key])} → ${dayLabel(next)}`);
      }
    }
    const assignee = text(input, "assignee", 80);
    if (assignee !== undefined) {
      const next = await personId(ctx, assignee);
      if (next !== project.assignee_id) {
        const people = await members(ctx);
        const label = (userId: string | null) => (userId ? nameOf(people.find((m) => m.user_id === userId)?.profile) : "Nobody");
        patch.assignee_id = next;
        lines.push(`Assignee: ${label(project.assignee_id)} → ${label(next)}`);
      }
    }

    const start = patch.start_date !== undefined ? patch.start_date : project.start_date;
    const due = patch.due_date !== undefined ? patch.due_date : project.due_date;
    if (start && due && start > due) throw new ToolError(`The start date (${start}) would be after the due date (${due}).`);
    if (!lines.length) throw new ToolError("Those are already the project's values, so there's nothing to change.");

    return {
      title: `Update ${project.name}`,
      lines,
      async apply() {
        await data.updateProject(ctx.db, project.id, patch);
        return { message: `Updated ${project.name}: ${lines.join("; ")}.`, change: { kind: "project", projectId: project.id } };
      },
    };
  },
};

const set_canvas_status: AssistantTool = {
  kind: "write",
  async prepare(ctx, input) {
    const canvas = await canvasIn(ctx, id(input, "canvas_id"));
    const status = choice(input, "status", ASSET_STATUSES);
    if (!status) throw new ToolError("status is required.");
    if (status === canvas.status) throw new ToolError(`${canvas.title} is already ${STATUS_META[status].label}.`);
    return {
      title: `Change ${canvas.title}`,
      lines: [`Review status: ${STATUS_META[canvas.status].label} → ${STATUS_META[status].label}`, `In ${canvas.project.name}`],
      async apply() {
        await data.updateAsset(ctx.db, canvas.id, { status });
        return { message: `${canvas.title} is now ${STATUS_META[status].label}.`, change: { kind: "canvas", projectId: canvas.project_id } };
      },
    };
  },
};

const create_project: AssistantTool = {
  kind: "write",
  async prepare(ctx, input) {
    const name = text(input, "name", 120);
    if (!name) throw new ToolError("name is required.");
    const brief = text(input, "brief", 10_000) ?? "";
    const status = choice(input, "status", PROJECT_STATUSES) ?? "not_started";
    const priority = choice(input, "priority", PROJECT_PRIORITIES) ?? null;
    const team = choice(input, "team", PROJECT_TEAMS) ?? null;
    const start = day(input, "start_date", false) ?? null;
    const due = day(input, "due_date", false) ?? null;
    if (start && due && start > due) throw new ToolError(`The start date (${start}) is after the due date (${due}).`);
    const assignee = text(input, "assignee", 80);
    const assigneeId = assignee ? await personId(ctx, assignee) : null;
    const folderName = text(input, "folder", 120);
    let folder: { id: string; name: string } | null = null;
    if (folderName) {
      const folders = await data.listFolders(ctx.db, ctx.workspace.id);
      const needle = folderName.toLowerCase();
      const matches = folders.filter((f) => f.name.toLowerCase() === needle);
      const loose = matches.length ? matches : folders.filter((f) => f.name.toLowerCase().includes(needle));
      if (loose.length !== 1) {
        const all = folders.map((f) => f.name).join(", ") || "none yet";
        throw new ToolError(
          loose.length
            ? `"${folderName}" matches more than one folder: ${loose.map((f) => f.name).join(", ")}.`
            : `There's no folder called "${folderName}". Folders: ${all}. Leave folder out to put it at the top level.`,
        );
      }
      folder = loose[0];
    }
    const people = assigneeId ? await members(ctx) : [];
    const lines = [
      `Name: ${name}`,
      `Status: ${statusLabel(status)}`,
      team ? `Team: ${TEAM_META[team].label}` : null,
      priority ? `Priority: ${PRIORITY_META[priority].label}` : null,
      start ? `Start: ${dayLabel(start)}` : null,
      due ? `Due: ${dayLabel(due)}` : null,
      assigneeId ? `Assignee: ${nameOf(people.find((m) => m.user_id === assigneeId)?.profile)}` : null,
      folder ? `Folder: ${folder.name}` : null,
      brief ? `Brief: ${clip(brief, 220)}` : null,
    ].filter((line): line is string => !!line);

    return {
      title: "Create a project",
      lines,
      async apply() {
        const project = await data.createProject(ctx.db, {
          workspace_id: ctx.workspace.id,
          name,
          folder_id: folder?.id ?? null,
          brief,
          status,
          priority,
          team,
          start_date: start,
          due_date: due,
          assignee_id: assigneeId,
        });
        return {
          message: `Created the project ${name}. Link: ${url.project(project.id)}`,
          change: { kind: "project", projectId: project.id },
        };
      },
    };
  },
};

const create_request: AssistantTool = {
  kind: "write",
  async prepare(ctx, input) {
    const title = text(input, "title", REQUEST_LIMITS.title);
    if (!title) throw new ToolError("title is required.");
    const details = text(input, "details", REQUEST_LIMITS.details) ?? "";
    const team = choice(input, "team", PROJECT_TEAMS) ?? null;
    const neededBy = day(input, "needed_by", false) ?? null;
    const channel = choice(input, "send_by", ["slack", "email"] as const) ?? "email";
    const connected = requestChannels()[channel];
    const lines = [
      `Title: ${title}`,
      team ? `Team: ${TEAM_META[team].label}` : null,
      neededBy ? `Needed by: ${dayLabel(neededBy)}` : null,
      details ? `Details: ${clip(details, 220)}` : null,
      `From: ${nameOf(ctx.me)}`,
      `Send by: ${channel === "slack" ? "Slack" : "Email"}${connected ? "" : " (not connected yet, so only the inbox gets it)"}`,
    ].filter((line): line is string => !!line);

    return {
      title: "File a design request",
      lines,
      async apply() {
        const { data: row, error } = await ctx.db
          .from("requests")
          .insert({
            workspace_id: ctx.workspace.id,
            title,
            details,
            team,
            needed_by: neededBy,
            channel,
            requester_id: ctx.me.id,
            requester_name: ctx.me.full_name ?? "",
            requester_email: ctx.me.email,
            source: "app",
          })
          .select()
          .single();
        if (error || !row) throw new Error(error?.message ?? "Couldn't file the request.");
        const request = row as DesignRequest;
        const delivery = await deliverRequest(request, { origin: ctx.origin, workspaceName: ctx.workspace.name, files: [] });
        await ctx.db.from("requests").update({ delivery: delivery.status, delivery_error: delivery.error ?? null }).eq("id", request.id);
        const sent = delivery.status === "sent" ? ` and sent it by ${channel === "slack" ? "Slack" : "email"}` : "";
        return {
          message: `Filed "${title}" in the Requests inbox${sent}. Link: ${url.request(request.id)}`,
          change: { kind: "request", requestId: request.id },
        };
      },
    };
  },
};

export const ASSISTANT_TOOLS: Record<string, AssistantTool> = {
  find_projects,
  get_project,
  get_feedback,
  list_requests,
  recent_activity,
  list_people,
  update_project,
  create_project,
  set_canvas_status,
  create_request,
};

/** A line for the context note saying what page the person has open. */
export async function describePage(ctx: ToolContext, path: string): Promise<string> {
  const clean = path.split(/[?#]/)[0];
  const canvasMatch = clean.match(/^\/projects\/([0-9a-f-]{36})\/creatives\/([0-9a-f-]{36})/i);
  const projectMatch = clean.match(/^\/projects\/([0-9a-f-]{36})(?:\/(board|brief|activity))?/i);
  try {
    if (canvasMatch && isUuid(canvasMatch[2])) {
      const canvas = await canvasIn(ctx, canvasMatch[2]);
      return `the canvas "${canvas.title}" (canvas_id ${canvas.id}) in the project "${canvas.project.name}" (project_id ${canvas.project_id})`;
    }
    if (projectMatch && isUuid(projectMatch[1])) {
      const project = await projectIn(ctx, projectMatch[1]);
      const tab = projectMatch[2] ? `, ${projectMatch[2]} tab` : "";
      return `the project "${project.name}" (project_id ${project.id}${tab})`;
    }
  } catch {
    return "a page that's no longer available";
  }
  if (clean.startsWith("/requests")) return "the Requests inbox";
  if (clean.startsWith("/activity")) return "the Activity feed";
  if (clean.startsWith("/projects")) return "Projects, every project as a list, board, timeline, calendar or gallery";
  return "Canopy";
}
