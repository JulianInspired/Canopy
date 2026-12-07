/**
 * Links that land on the page you're already on with a different ?pin=,
 * ?project= or ?request= need a full load: those pages read the link only when
 * they open. (?view= alone is fine: the Projects page follows it.)
 */
export function needsFullLoad(href: string): boolean {
  if (typeof window === "undefined") return false;
  const url = new URL(href, window.location.href);
  if (url.pathname !== window.location.pathname || !url.search || url.search === window.location.search) return false;
  return [...url.searchParams.keys()].some((key) => key !== "view");
}

/** Go to a page inside Canopy: client-side when possible, a full load when `needsFullLoad`. */
export function openInApp(router: { push: (href: string) => void }, href: string) {
  if (needsFullLoad(href)) window.location.assign(href);
  else router.push(href);
}
