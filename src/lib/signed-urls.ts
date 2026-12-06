import type { SupabaseClient } from "@supabase/supabase-js";
import { CREATIVES_BUCKET } from "@/lib/env";

const TTL_SECONDS = 60 * 60;
const cache = new Map<string, { url: string; expiresAt: number }>();

/** Batch-sign storage paths for members, reusing URLs until they near expiry. */
export async function signPaths(supabase: SupabaseClient, paths: string[]): Promise<Record<string, string>> {
  const now = Date.now();
  const result: Record<string, string> = {};
  const missing: string[] = [];

  for (const path of new Set(paths)) {
    const hit = cache.get(path);
    if (hit && hit.expiresAt - now > 5 * 60 * 1000) result[path] = hit.url;
    else missing.push(path);
  }

  if (missing.length > 0) {
    const { data, error } = await supabase.storage.from(CREATIVES_BUCKET).createSignedUrls(missing, TTL_SECONDS);
    if (error) throw error;
    for (const entry of data ?? []) {
      if (!entry.path || !entry.signedUrl) continue;
      cache.set(entry.path, { url: entry.signedUrl, expiresAt: now + TTL_SECONDS * 1000 });
      result[entry.path] = entry.signedUrl;
    }
  }
  return result;
}
