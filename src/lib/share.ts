// Guest (share-link) data access. Every call is validated server-side by the
// SECURITY DEFINER functions in supabase/schema.sql — guests never query tables.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Approval, ApprovalDecision, Asset, AssetVersion, CanvasItem, Comment, SharePermission } from "@/lib/types";

export interface ShareViewer {
  id: string;
  email: string | null;
  full_name: string | null;
  avatar_url: string | null;
}

export interface ShareBundleOk {
  status: "ok";
  is_member: boolean;
  link: { id: string; permission: SharePermission; asset_id: string | null; label: string | null };
  project: { id: string; name: string; description: string };
  assets: Asset[];
  versions: AssetVersion[];
  items: CanvasItem[];
  comments: Comment[];
  approvals: Approval[];
  /** storage_path → short-lived signed URL */
  urls: Record<string, string>;
  viewer: ShareViewer | null;
}

export type ShareBundle =
  | ShareBundleOk
  | { status: "restricted"; signed_in: boolean; email: string | null; project_name: string; viewer: ShareViewer | null }
  | { status: "not_found" }
  | { status: "error"; message: string };

export async function fetchShareBundle(token: string): Promise<ShareBundle> {
  try {
    const response = await fetch(`/api/share/${encodeURIComponent(token)}`, { cache: "no-store" });
    return (await response.json()) as ShareBundle;
  } catch {
    return { status: "error", message: "Couldn't reach the server" };
  }
}

function check(error: { message: string } | null) {
  if (error) throw new Error(error.message);
}

export async function shareAddComment(
  db: SupabaseClient,
  token: string,
  input: {
    assetId: string;
    versionId: string;
    parentId: string | null;
    itemId: string | null;
    x: number | null;
    y: number | null;
    body: string;
  },
): Promise<void> {
  const { error } = await db.rpc("share_add_comment", {
    p_token: token,
    p_asset_id: input.assetId,
    p_version_id: input.versionId,
    p_parent_id: input.parentId,
    p_item_id: input.itemId,
    p_x: input.x,
    p_y: input.y,
    p_body: input.body,
  });
  check(error);
}

export async function shareSetResolved(db: SupabaseClient, token: string, commentId: string, resolved: boolean) {
  const { error } = await db.rpc("share_set_comment_resolved", {
    p_token: token,
    p_comment_id: commentId,
    p_resolved: resolved,
  });
  check(error);
}

export async function shareSubmitApproval(
  db: SupabaseClient,
  token: string,
  input: { assetId: string; versionId: string; decision: ApprovalDecision },
) {
  const { error } = await db.rpc("share_submit_approval", {
    p_token: token,
    p_asset_id: input.assetId,
    p_version_id: input.versionId,
    p_decision: input.decision,
    p_note: null,
  });
  check(error);
}
