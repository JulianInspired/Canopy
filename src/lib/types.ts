// Domain types mirroring supabase/schema.sql.

export type AssetStatus = "draft" | "in_review" | "changes_requested" | "blocked" | "approved";
export type SharePermission = "view" | "comment" | "approve";
export type ApprovalDecision = "approved" | "changes_requested";
export type WorkspaceRole = "owner" | "member";
export type ProjectStatus = "not_started" | "in_progress" | "in_review" | "on_hold" | "done";
export type ProjectPriority = "low" | "medium" | "high" | "urgent";
/** Who a project is for. The workspace switcher filters by it. */
export type ProjectTeam = "retail" | "ecomm" | "operations" | "marketing" | "catman";

export const ASSET_STATUSES: AssetStatus[] = ["draft", "in_review", "changes_requested", "blocked", "approved"];
export const PROJECT_STATUSES: ProjectStatus[] = ["not_started", "in_progress", "in_review", "on_hold", "done"];
/** Highest first. */
export const PROJECT_PRIORITIES: ProjectPriority[] = ["urgent", "high", "medium", "low"];

/** The Projects page's views. Here (not in the client component) so the server page can check ?view=. */
export const PROJECT_VIEWS = ["list", "board", "timeline", "calendar", "gallery"] as const;
export type ProjectView = (typeof PROJECT_VIEWS)[number];
export function isProjectView(value: unknown): value is ProjectView {
  return (PROJECT_VIEWS as readonly unknown[]).includes(value);
}
export const PROJECT_TEAMS: ProjectTeam[] = ["retail", "ecomm", "operations", "marketing", "catman"];

export interface PublicProfile {
  id: string;
  full_name: string | null;
  avatar_url: string | null;
}

export interface Profile extends PublicProfile {
  email: string | null;
}

export interface Workspace {
  id: string;
  name: string;
  created_at: string;
  /** Your role here (filled in by listWorkspaces). */
  role?: WorkspaceRole;
}

export interface Folder {
  id: string;
  workspace_id: string;
  name: string;
  position: number;
  created_at: string;
}

export interface Project {
  id: string;
  workspace_id: string;
  folder_id: string | null;
  name: string;
  description: string;
  brief: string;
  /** Sidebar order (ascending). */
  position: number;
  /** Fields edited on the Projects page. */
  status: ProjectStatus;
  priority: ProjectPriority | null;
  /** Calendar dates, YYYY-MM-DD. The timeline falls back to created_at when there's no start. */
  start_date: string | null;
  due_date: string | null;
  assignee_id: string | null;
  /** Null until someone picks a team (migration 007). */
  team: ProjectTeam | null;
  created_at: string;
  updated_at: string;
}

export type RequestChannel = "slack" | "email";
export type RequestStatus = "new" | "accepted" | "declined";
/** Whether the Slack message or email reached the design team. */
export type RequestDelivery = "pending" | "sent" | "failed" | "not_configured";

/** A reference image on a request (migration 009). */
export interface RequestAttachment {
  /** In the creatives bucket: <workspace>/requests/<request>/<file>. */
  path: string;
  name: string;
  type: string;
  size: number;
  width: number | null;
  height: number | null;
}

/** A design request from the Request form (migration 008). */
export interface DesignRequest {
  id: string;
  workspace_id: string;
  title: string;
  details: string;
  team: ProjectTeam | null;
  /** YYYY-MM-DD. */
  needed_by: string | null;
  requester_id: string | null;
  requester_name: string;
  requester_email: string | null;
  /** How the requester asked for it to reach the design team. */
  channel: RequestChannel;
  delivery: RequestDelivery;
  delivery_error: string | null;
  status: RequestStatus;
  /** The project it became, once accepted. */
  project_id: string | null;
  /** "embed" when it came from the form on another site. */
  source: "app" | "embed";
  /** Reference images, in the order they were added. */
  attachments: RequestAttachment[];
  /** Who accepted or declined it, and when (migration 010; missing before it runs). */
  decided_by?: string | null;
  decided_at?: string | null;
  created_at: string;
  updated_at: string;
}

/** Fields the Projects page and Brief tab can edit. */
export type ProjectPatch = Partial<
  Pick<Project, "name" | "description" | "brief" | "status" | "priority" | "start_date" | "due_date" | "assignee_id" | "team">
>;

export interface Member {
  user_id: string;
  role: WorkspaceRole;
  profile: Profile;
}

/** Someone invited who hasn't signed in yet (migration 012). Only owners see these. */
export interface WorkspaceInvite {
  id: string;
  workspace_id: string;
  email: string;
  role: WorkspaceRole;
  invited_by: string | null;
  created_at: string;
}

/** What inviting one email did: joined straight away, invited until they sign in, or already in. */
export interface InviteResult {
  email: string;
  result: "added" | "invited" | "member";
}

export interface Asset {
  id: string;
  project_id: string;
  title: string;
  status: AssetStatus;
  position: number;
  created_at: string;
  updated_at: string;
}

export interface AssetVersion {
  id: string;
  asset_id: string;
  version_number: number;
  /** The file uploaded with this version; null for a canvas that started blank. */
  storage_path: string | null;
  mime_type: string | null;
  width: number | null;
  height: number | null;
  file_size: number | null;
  created_by: string | null;
  created_at: string;
}

export interface Comment {
  id: string;
  asset_id: string;
  version_id: string;
  parent_id: string | null;
  /** The image a pin sits on (x/y are percentages of it). Null for replies, or if the image was removed. */
  item_id: string | null;
  pin_number: number | null;
  x_percent: number | null;
  y_percent: number | null;
  body: string;
  resolved: boolean;
  resolved_at: string | null;
  author_id: string;
  /** Members named with @ (migration 013; missing before it). */
  mentions?: string[];
  created_at: string;
  updated_at: string;
  author: PublicProfile | null;
}

/** A root pin with its replies, as shown in the comments drawer. */
export interface CommentThread {
  root: Comment;
  replies: Comment[];
}

export interface Approval {
  id: string;
  asset_id: string;
  version_id: string | null;
  user_id: string;
  decision: ApprovalDecision;
  note: string | null;
  created_at: string;
  user: PublicProfile | null;
}

export interface ShareLink {
  id: string;
  share_token: string;
  project_id: string;
  asset_id: string | null;
  permission_level: SharePermission;
  restrict_to_emails: boolean;
  allowed_emails: string[];
  label: string | null;
  is_active: boolean;
  expires_at: string | null;
  created_at: string;
}

export type ActivityKind =
  | "creative_added"
  | "version_added"
  | "comment_added"
  | "reply_added"
  | "comment_resolved"
  | "comment_reopened"
  | "status_changed"
  | "approved"
  | "changes_requested"
  // A project's own fields (migration 010). These have no canvas.
  | "project_status_changed"
  | "project_assigned"
  | "project_due_changed"
  | "project_priority_changed";

export interface ActivityItem {
  id: number;
  project_id: string;
  asset_id: string | null;
  actor_id: string | null;
  kind: ActivityKind;
  meta: Record<string, unknown>;
  created_at: string;
  actor: PublicProfile | null;
  asset: { id: string; title: string } | null;
}

// ---------------------------------------------------------------------------
// Notifications (migration 013): the bell's list, one row per person.
// ---------------------------------------------------------------------------
export type NotificationKind = "mention" | "reply" | "comment" | "assigned" | "approved" | "changes_requested";

export interface AppNotification {
  id: string;
  workspace_id: string;
  kind: NotificationKind;
  actor_id: string | null;
  project_id: string;
  asset_id: string | null;
  comment_id: string | null;
  /** The thread's root pin, which links open (?pin=). */
  pin_id: string | null;
  pin_number: number | null;
  excerpt: string;
  read_at: string | null;
  created_at: string;
  actor: PublicProfile | null;
  project: { id: string; name: string } | null;
  asset: { id: string; title: string } | null;
}

/** An asset with everything the gallery and board need to render a card. */
export interface AssetWithVersions extends Asset {
  versions: AssetVersion[];
  /** Page items for every version (filter by version_id). */
  items: CanvasItem[];
  openComments: number;
}

// ---------------------------------------------------------------------------
// Creative pages: each version's canvas holds images and text labels.
// ---------------------------------------------------------------------------
export type LabelSize = "s" | "m" | "l";
export type LabelColor = "ink" | "blue" | "orange" | "green" | "red";
export type LabelFill = "none" | "yellow" | "blue" | "orange" | "green" | "pink";

export interface ItemStyle {
  size?: LabelSize;
  color?: LabelColor;
  fill?: LabelFill;
}

export interface CanvasItem {
  id: string;
  asset_id: string;
  version_id: string;
  kind: "image" | "text";
  /** Position and size in page units (1 unit = 1px at 100% zoom). */
  x: number;
  y: number;
  width: number;
  /** Images: display height. Text: last measured height (labels grow with their content). */
  height: number;
  z: number;
  storage_path: string | null;
  mime_type: string | null;
  natural_width: number | null;
  natural_height: number | null;
  file_size: number | null;
  text: string | null;
  style: ItemStyle;
  created_at: string;
  updated_at: string;
}
