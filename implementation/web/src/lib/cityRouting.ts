/**
 * Edge routing decision for a bare / or /events on the consumer hosts. Pure (no database, no
 * fetch, no Next imports) so the middleware stays cheap and this is unit-testable.
 *
 *  - ?city=X (old links): 308 to the cached /c/X or /c/X/events; other params are kept.
 *    ?city=all: 307 (not cached by the browser) that records "all" in the cookie.
 *    ?city=<unknown>: 308 to the same path without it.
 *  - otherwise a valid nlz_preferred_city cookie REWRITES (same URL, no redirect, no flash) to
 *    that city's cached page. No cookie, "all", or an unknown slug: null (the static page with
 *    the city picker is served).
 */
import { isAllowlistedCity } from "../generated/cityAllowlist.ts";
import { isCitySlugShape } from "./cityRoutes.ts";

export type CityRoutingDecision =
  | { kind: "redirect"; status: 307 | 308; pathname: string; search: string; setCityCookieAll?: boolean }
  | { kind: "rewrite"; pathname: string; search: string };

export function knownCity(raw: string | null | undefined): string | null {
  let slug = raw?.trim().toLowerCase() ?? "";
  try {
    slug = decodeURIComponent(slug);
  } catch {
    return null;
  }
  return isCitySlugShape(slug) && isAllowlistedCity(slug) ? slug : null;
}

export function decideCityRouting(pathname: string, search: string, cookieCity: string | null | undefined): CityRoutingDecision | null {
  if (pathname !== "/" && pathname !== "/events") return null;
  const cityPath = (city: string) => (pathname === "/" ? `/c/${city}` : `/c/${city}/events`);
  const params = new URLSearchParams(search);

  if (params.has("city")) {
    const raw = params.get("city")?.trim().toLowerCase() ?? "";
    params.delete("city");
    const rest = params.toString() ? `?${params.toString()}` : "";
    const city = knownCity(raw);
    if (city) return { kind: "redirect", status: 308, pathname: cityPath(city), search: rest };
    if (raw === "all") return { kind: "redirect", status: 307, pathname, search: rest, setCityCookieAll: true };
    return { kind: "redirect", status: 308, pathname, search: rest };
  }

  const city = knownCity(cookieCity);
  if (!city) return null;
  return { kind: "rewrite", pathname: cityPath(city), search };
}
