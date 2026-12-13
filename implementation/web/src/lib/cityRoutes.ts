/**
 * City URLs. A chosen city lives in the path (/c/<city>, /c/<city>/events) so each city page is
 * one cached HTML; "all" (no city) is the static / and /events. The visitor's choice is kept in
 * the nlz_preferred_city cookie, which the edge middleware reads to rewrite a bare / or /events
 * to the city's cached page (never a database read).
 *
 * Edge-safe: no Node or database imports.
 */
export const CITY_COOKIE = "nlz_preferred_city";
export const CITY_COOKIE_MAX_AGE_S = 60 * 60 * 24 * 30;

/** Shape of a location slug (the catalogue uses lowercase ASCII words joined by "-"). */
const CITY_SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isCitySlugShape(slug: string | null | undefined): slug is string {
  return typeof slug === "string" && slug.length >= 2 && slug.length <= 60 && CITY_SLUG_RE.test(slug);
}

function withQuery(path: string, query?: string | URLSearchParams | null): string {
  const qs = query ? (typeof query === "string" ? query.replace(/^\?/, "") : query.toString()) : "";
  return qs ? `${path}?${qs}` : path;
}

export function cityHomeHref(city: string | null | undefined): string {
  return city && city !== "all" ? `/c/${encodeURIComponent(city)}` : "/";
}

export function cityEventsHref(city: string | null | undefined, query?: string | URLSearchParams | null): string {
  return withQuery(city && city !== "all" ? `/c/${encodeURIComponent(city)}/events` : "/events", query);
}

/** document.cookie string that records the visitor's city ("all" clears the city rewrite). */
export function cityCookieString(slug: string, secure = false): string {
  return `${CITY_COOKIE}=${encodeURIComponent(slug)}; path=/; max-age=${CITY_COOKIE_MAX_AGE_S}; samesite=lax${secure ? "; secure" : ""}`;
}

/** The city a visitor's path names, if any: /c/<city>... */
export function cityFromPath(pathname: string): string | null {
  const m = /^\/c\/([^/]+)/.exec(pathname);
  return m ? decodeURIComponent(m[1]) : null;
}
