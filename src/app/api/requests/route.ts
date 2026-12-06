import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { CREATIVES_BUCKET, isSupabaseConfigured } from "@/lib/env";
import { clientIp, rateLimited } from "@/lib/rate-limit";
import { deliverRequest } from "@/lib/request-delivery";
import { attachmentsBelongTo, parseRequest, requestFolder, type RequestResponse } from "@/lib/requests";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { createSupabaseServer } from "@/lib/supabase/server";
import type { DesignRequest } from "@/lib/types";

const NO_STORE = { "Cache-Control": "private, no-store" };

function reply(body: RequestResponse, status = 200) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

const NOT_ACTIVE = "This request link isn't active anymore.";

/**
 * Files a design request and sends it to the design team by Slack or email.
 * Members post with their session (RLS checks they belong to the workspace).
 * Embedded forms post the workspace's private request key instead, with the
 * requester's name and email. Reference images are uploaded first, into the
 * request's own folder, and listed in `attachments`.
 */
export async function POST(request: NextRequest) {
  if (!isSupabaseConfigured) return reply({ ok: false, error: "Canopy isn't connected to its database yet." }, 500);

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return reply({ ok: false, error: "That request didn't come through. Try again." }, 400);
  }

  const embedKey = typeof body.key === "string" ? body.key : null;
  const parsed = parseRequest(body, { needContact: !!embedKey });
  if (!parsed.ok) return reply(parsed, 400);
  const input = parsed.value;

  // Who is writing, to which workspace, and as whom.
  let writer: SupabaseClient;
  let workspace: { id: string; name: string };
  let requester: { requester_id: string | null; requester_name: string; requester_email: string | null; source: "app" | "embed" };

  if (embedKey) {
    // Bots fill every field, including the hidden one people never see.
    if (typeof body.website === "string" && body.website.trim()) return reply({ ok: true, id: "", delivery: "sent" });
    if (rateLimited("requests", clientIp(request.headers), 5, 10 * 60_000)) {
      return reply({ ok: false, error: "Too many requests from here. Try again in a few minutes." }, 429);
    }
    const admin = getSupabaseAdmin();
    if (!admin) return reply({ ok: false, error: "Embedded requests aren't set up on the server yet." }, 503);
    if (!/^[a-f0-9]{32,128}$/i.test(embedKey)) return reply({ ok: false, error: NOT_ACTIVE }, 404);
    const { data } = await admin.from("workspaces").select("id, name").eq("request_key", embedKey).maybeSingle();
    if (!data) return reply({ ok: false, error: NOT_ACTIVE }, 404);
    writer = admin;
    workspace = data as { id: string; name: string };
    requester = { requester_id: null, requester_name: input.name, requester_email: input.email, source: "embed" };
  } else {
    const supabase = await createSupabaseServer();
    const { data: auth } = await supabase.auth.getUser();
    if (!auth.user) return reply({ ok: false, error: "Sign in again to send a request." }, 401);
    const workspaceId = typeof body.workspace_id === "string" ? body.workspace_id : "";
    const [{ data }, { data: profile }] = await Promise.all([
      supabase.from("workspaces").select("id, name").eq("id", workspaceId).maybeSingle(),
      supabase.from("profiles").select("full_name, email").eq("id", auth.user.id).maybeSingle(),
    ]);
    if (!data) return reply({ ok: false, error: "You're not in that workspace." }, 403);
    const meta = auth.user.user_metadata ?? {};
    writer = supabase;
    workspace = data as { id: string; name: string };
    requester = {
      requester_id: auth.user.id,
      requester_name: (profile?.full_name as string | null) ?? (meta.full_name as string) ?? (meta.name as string) ?? "",
      requester_email: (profile?.email as string | null) ?? auth.user.email ?? null,
      source: "app",
    };
  }

  // Reference images must be in this request's folder, and actually uploaded.
  if (input.attachments.length) {
    if (!input.id || !attachmentsBelongTo(input.attachments, workspace.id, input.id)) {
      return reply({ ok: false, field: "attachments", error: "Those reference images didn't upload properly. Remove them and try again." }, 400);
    }
    const { data: files } = await writer.storage.from(CREATIVES_BUCKET).list(requestFolder(workspace.id, input.id), { limit: 100 });
    const uploaded = new Set((files ?? []).map((f) => f.name));
    if (!input.attachments.every((a) => uploaded.has(a.path.split("/").pop() ?? ""))) {
      return reply({ ok: false, field: "attachments", error: "Some reference images didn't finish uploading. Remove them and try again." }, 400);
    }
  }

  const { data, error } = await writer
    .from("requests")
    .insert({
      ...(input.id ? { id: input.id } : {}),
      workspace_id: workspace.id,
      title: input.title,
      details: input.details,
      team: input.team,
      needed_by: input.needed_by,
      channel: input.channel,
      ...requester,
      ...(input.attachments.length ? { attachments: input.attachments } : {}),
    })
    .select()
    .single();
  if (error || !data) {
    const message = error?.message ?? "";
    const missing = /requests|attachments/.test(message) && /does not exist|schema cache/.test(message);
    return reply(
      {
        ok: false,
        error: missing
          ? `Requests need a database update (migration ${/attachments/.test(message) ? "009" : "008"}).`
          : "Couldn't save the request. Try again.",
      },
      500,
    );
  }
  const row = data as DesignRequest;

  // Short-lived links so the email can attach the images.
  let files: Array<{ filename: string; url: string; size: number }> = [];
  if (input.attachments.length) {
    const { data: signed } = await writer.storage.from(CREATIVES_BUCKET).createSignedUrls(
      input.attachments.map((a) => a.path),
      15 * 60,
    );
    files = input.attachments.flatMap((a, i) => {
      const url = signed?.[i]?.signedUrl;
      return url ? [{ filename: a.name, url, size: a.size }] : [];
    });
  }

  const result = await deliverRequest(row, { origin: request.nextUrl.origin, workspaceName: workspace.name, files });
  await writer
    .from("requests")
    .update({ delivery: result.status, delivery_error: result.error ?? null })
    .eq("id", row.id);

  return reply({ ok: true, id: row.id, delivery: result.status });
}
