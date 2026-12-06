import { redirect } from "next/navigation";
import { getMyProfile } from "@/lib/data";
import { createSupabaseServer } from "@/lib/supabase/server";
import type { Profile } from "@/lib/types";

/** Server-side: the signed-in member's profile, or a redirect to /login. */
export async function requireProfile(nextPath = "/dashboard"): Promise<Profile> {
  const supabase = await createSupabaseServer();
  const profile = await getMyProfile(supabase);
  if (!profile) redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  return profile;
}
