// Server only. A small in-memory rate limit for the public request endpoints.
// It is per server instance, so it stops a stuck script, not a determined
// attacker.

const buckets = new Map<string, Map<string, number[]>>();

/** True when `id` has used up `limit` hits in the last `windowMs` for `name`. */
export function rateLimited(name: string, id: string, limit: number, windowMs: number) {
  let hits = buckets.get(name);
  if (!hits) buckets.set(name, (hits = new Map()));
  const now = Date.now();
  const recent = (hits.get(id) ?? []).filter((t) => now - t < windowMs);
  if (recent.length >= limit) {
    hits.set(id, recent);
    return true;
  }
  recent.push(now);
  hits.set(id, recent);
  if (hits.size > 5000) hits.clear();
  return false;
}

export function clientIp(headers: Headers) {
  return headers.get("x-forwarded-for")?.split(",")[0]?.trim() || headers.get("x-real-ip") || "unknown";
}
