import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseServer } from "@/lib/supabase/server";
import { safeNextPath } from "@/lib/utils";

/** OAuth (PKCE) return leg: swap the code for a session, then go back to where the user was. */
export async function GET(request: NextRequest) {
  const url = request.nextUrl;
  const code = url.searchParams.get("code");
  const next = safeNextPath(url.searchParams.get("next"));

  if (code) {
    const supabase = await createSupabaseServer();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL(next, url.origin));
  }

  const failed = new URL("/login", url.origin);
  failed.searchParams.set("error", "auth");
  failed.searchParams.set("next", next);
  return NextResponse.redirect(failed);
}
