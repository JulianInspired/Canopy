import { NextResponse, type NextRequest } from "next/server";
import { CREATIVES_BUCKET, isSupabaseConfigured } from "@/lib/env";
import { getSupabaseAdmin } from "@/lib/supabase/admin";
import { createSupabaseServer } from "@/lib/supabase/server";
import type { ShareViewer } from "@/lib/share";

const NO_STORE = { "Cache-Control": "private, no-store" };

/**
 * Resolves a share token for the current visitor (anonymous or signed in):
 * the database function validates the link, its expiry and the email
 * allow-list; then — only for valid links — we mint short-lived signed URLs
 * for the creatives in scope.
 */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  if (!isSupabaseConfigured) {
    return NextResponse.json({ status: "error", message: "Supabase isn't configured" }, { status: 500, headers: NO_STORE });
  }
  const { token } = await params;
  const supabase = await createSupabaseServer();

  const [{ data: bundle, error }, { data: auth }] = await Promise.all([
    supabase.rpc("get_share_bundle", { p_token: token }),
    supabase.auth.getUser(),
  ]);
  if (error) {
    return NextResponse.json({ status: "error", message: error.message }, { status: 500, headers: NO_STORE });
  }

  let viewer: ShareViewer | null = null;
  if (auth.user) {
    const meta = auth.user.user_metadata ?? {};
    viewer = {
      id: auth.user.id,
      email: auth.user.email ?? null,
      full_name: (meta.full_name as string) ?? (meta.name as string) ?? null,
      avatar_url: (meta.avatar_url as string) ?? (meta.picture as string) ?? null,
    };
  }

  if (bundle?.status !== "ok") {
    return NextResponse.json({ ...bundle, viewer }, { headers: NO_STORE });
  }

  const paths: string[] = [
    ...new Set([
      ...(bundle.versions as Array<{ storage_path: string | null }>).map((v) => v.storage_path),
      ...((bundle.items ?? []) as Array<{ storage_path: string | null }>).map((i) => i.storage_path),
    ]),
  ].filter((p): p is string => !!p);
  const urls: Record<string, string> = {};
  if (paths.length) {
    // Members can sign with their own session; guests need the server key.
    const signer = getSupabaseAdmin() ?? (bundle.is_member ? supabase : null);
    if (!signer) {
      return NextResponse.json(
        { status: "error", message: "Image access isn't configured (set SUPABASE_SECRET_KEY on the server)." },
        { status: 500, headers: NO_STORE },
      );
    }
    const { data: signed, error: signError } = await signer.storage.from(CREATIVES_BUCKET).createSignedUrls(paths, 60 * 60);
    if (signError) {
      return NextResponse.json({ status: "error", message: signError.message }, { status: 500, headers: NO_STORE });
    }
    for (const entry of signed ?? []) if (entry.path && entry.signedUrl) urls[entry.path] = entry.signedUrl;
  }

  return NextResponse.json({ ...bundle, urls, viewer }, { headers: NO_STORE });
}
