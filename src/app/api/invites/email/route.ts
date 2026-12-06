import { NextResponse, type NextRequest } from "next/server";
import { isSupabaseConfigured } from "@/lib/env";
import { inviteEmailSettings, sendInviteEmails } from "@/lib/invite-email";
import { canopyLink, inviteMessage, isLocalLink, type InviteEmailResponse } from "@/lib/invite-message";
import { rateLimited } from "@/lib/rate-limit";
import { createSupabaseServer } from "@/lib/supabase/server";

const NO_STORE = { "Cache-Control": "private, no-store" };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function reply(body: InviteEmailResponse, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/**
 * Emails people an owner just invited (Invite to Collab). Runs with the owner's own session, so RLS
 * applies, and only emails addresses that are invited to that workspace or already in it, so it can't
 * be used to email anyone else. Without Resend set up it answers "not_configured", and the dialog
 * offers a Gmail draft instead.
 */
export async function POST(request: NextRequest) {
  if (!isSupabaseConfigured) return reply({ ok: false, error: "Canopy isn't connected to its database yet." }, 500);

  let body: { workspace_id?: unknown; emails?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return reply({ ok: false, error: "That didn't come through. Try again." }, 400);
  }
  const workspaceId = typeof body.workspace_id === "string" ? body.workspace_id : "";
  const emails = Array.isArray(body.emails)
    ? [...new Set(body.emails.filter((e): e is string => typeof e === "string").map((e) => e.trim().toLowerCase()))]
    : [];
  if (!workspaceId || !emails.length || emails.length > 50 || !emails.every((e) => EMAIL_RE.test(e) && e.length <= 254)) {
    return reply({ ok: false, error: "Send up to 50 email addresses." }, 400);
  }

  const supabase = await createSupabaseServer();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return reply({ ok: false, error: "Sign in again to send invites." }, 401);

  const [{ data: membership }, { data: workspace }, { data: profile }] = await Promise.all([
    supabase.from("workspace_members").select("role").eq("workspace_id", workspaceId).eq("user_id", auth.user.id).maybeSingle(),
    supabase.from("workspaces").select("name").eq("id", workspaceId).maybeSingle(),
    supabase.from("profiles").select("full_name, email").eq("id", auth.user.id).maybeSingle(),
  ]);
  if ((membership as { role: string } | null)?.role !== "owner" || !workspace) {
    return reply({ ok: false, error: "Only workspace owners can send invites." }, 403);
  }

  const settings = inviteEmailSettings();
  if (!settings) return reply({ ok: true, status: "not_configured" });
  const link = canopyLink(request.nextUrl.origin);
  if (isLocalLink(link)) return reply({ ok: true, status: "local" });
  if (rateLimited("invite-emails", auth.user.id, 20, 10 * 60_000)) {
    return reply({ ok: false, error: "That's a lot of invites at once. Try again in a few minutes." }, 429);
  }

  // Only people invited to this workspace, or already in it.
  const [{ data: invites }, { data: members }] = await Promise.all([
    supabase.from("workspace_invites").select("email").eq("workspace_id", workspaceId).in("email", emails),
    supabase.from("workspace_members").select("profile:profiles(email)").eq("workspace_id", workspaceId),
  ]);
  const known = new Set<string>([
    ...((invites ?? []) as Array<{ email: string }>).map((i) => i.email),
    ...((members ?? []) as Array<{ profile: { email: string | null } | Array<{ email: string | null }> | null }>)
      .flatMap((m) => (Array.isArray(m.profile) ? m.profile : [m.profile]))
      .map((p) => p?.email?.toLowerCase() ?? ""),
  ]);
  const to = emails.filter((e) => known.has(e));
  if (!to.length) return reply({ ok: false, error: "Invite them first, then send the email." }, 400);

  const meta = auth.user.user_metadata ?? {};
  const inviter =
    (profile?.full_name as string | null)?.trim() || (meta.full_name as string) || (meta.name as string) || auth.user.email || "A coworker";
  const message = inviteMessage({ inviter, workspaceName: (workspace as { name: string }).name, link });
  try {
    await sendInviteEmails(settings, to, { message, link, inviter, replyTo: (profile?.email as string | null) ?? auth.user.email ?? null });
    return reply({ ok: true, status: "sent", sent: to });
  } catch (error) {
    return reply({ ok: true, status: "failed", error: error instanceof Error ? error.message : "Email didn't send" });
  }
}
