import { NextResponse, type NextRequest } from "next/server";
import { CREATIVES_BUCKET, isSupabaseConfigured } from "@/lib/env";
import { clientIp, rateLimited } from "@/lib/rate-limit";
import { attachmentPath, attachmentProblem, isUuid } from "@/lib/requests";
import { getSupabaseAdmin } from "@/lib/supabase/admin";

const NO_STORE = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => NextResponse.json({ ok: false, error }, { status, headers: NO_STORE });

/**
 * Embedded forms only: a one-time link to upload one reference image into the
 * request's folder. Members upload with their own session instead.
 */
export async function POST(request: NextRequest) {
  if (!isSupabaseConfigured) return fail("Canopy isn't connected to its database yet.", 500);
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return fail("That upload didn't come through. Try again.", 400);
  }

  const key = typeof body.key === "string" ? body.key : "";
  const requestId = body.request_id;
  const type = typeof body.type === "string" ? body.type : "";
  const size = typeof body.size === "number" ? body.size : -1;
  if (!/^[a-f0-9]{32,128}$/i.test(key)) return fail("This request link isn't active anymore.", 404);
  if (!isUuid(requestId)) return fail("That upload didn't come through. Try again.", 400);
  const problem = attachmentProblem({ type, size: Math.max(size, 0) });
  if (problem || size <= 0) return fail(problem ?? "That file is empty.", 400);
  if (rateLimited("request-uploads", clientIp(request.headers), 40, 10 * 60_000)) {
    return fail("Too many uploads from here. Try again in a few minutes.", 429);
  }

  const admin = getSupabaseAdmin();
  if (!admin) return fail("Uploads aren't set up on the server yet.", 503);
  const { data: workspace } = await admin.from("workspaces").select("id").eq("request_key", key).maybeSingle();
  if (!workspace) return fail("This request link isn't active anymore.", 404);

  const path = attachmentPath(workspace.id as string, requestId.toLowerCase(), type);
  const { data, error } = await admin.storage.from(CREATIVES_BUCKET).createSignedUploadUrl(path);
  if (error || !data) return fail("Couldn't start the upload. Try again.", 500);
  return NextResponse.json({ ok: true, path, url: data.signedUrl }, { headers: NO_STORE });
}
