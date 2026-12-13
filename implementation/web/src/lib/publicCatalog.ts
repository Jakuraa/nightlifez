/**
 * Cached reads of the PUBLIC catalogue: published, public events, their tiers/offers, venue,
 * and the header city list. Nothing here depends on who is asking: no session, cookie,
 * booking, payment or permission data goes in or comes out. Per-user and payment reads
 * (checkout, quote, bookings, the book page's event + payee) must keep calling the
 * repository directly.
 *
 * - Events list / event detail: Next Data Cache (`unstable_cache`), shared by every function
 *   instance in the region, revalidated every PUBLIC_CATALOG_TTL_S and dropped at once by
 *   `invalidatePublicCatalog()` from the routes that change events, offers, venues or cities.
 * - City directory (~5k rows, too close to the 2 MB data-cache item limit): kept per warm
 *   instance for CITY_DIRECTORY_TTL_MS. Fluid Compute reuses instances, so most calls hit.
 *
 * Import only from pages and route handlers (it needs the Next runtime).
 */
import { revalidateTag, unstable_cache } from "next/cache";
import type { City, EventQueryInput } from "@nightlifez/shared";
import { getEventDetail, listAllLocations, listCitiesAndEvents } from "./repository.ts";

export const PUBLIC_CATALOG_TAG = "public-catalog";
export const PUBLIC_CATALOG_TTL_S = 60;
/** CDN cache for public JSON reads: fresh for 60s, then served stale while one refresh runs. */
export const PUBLIC_CDN_CACHE_CONTROL = "public, s-maxage=60, stale-while-revalidate=240";
const CITY_DIRECTORY_TTL_MS = 5 * 60 * 1000;

const cachedList = unstable_cache(
  async (queryJson: string) => listCitiesAndEvents(JSON.parse(queryJson) as EventQueryInput, { includeNonPublished: false }),
  ["public-cities-and-events-v1"],
  { revalidate: PUBLIC_CATALOG_TTL_S, tags: [PUBLIC_CATALOG_TAG] }
);

const cachedDetail = unstable_cache(
  // Same visibility rule as the uncached call (drafts only outside production).
  async (slug: string) => getEventDetail(slug),
  ["public-event-detail-v1"],
  { revalidate: PUBLIC_CATALOG_TTL_S, tags: [PUBLIC_CATALOG_TAG] }
);

/** Stable cache key: drop undefined fields, sort keys. */
function queryKey(query: EventQueryInput): string {
  const entries = Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== "");
  entries.sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(Object.fromEntries(entries));
}

export function getPublicCitiesAndEvents(query: EventQueryInput = {}) {
  return cachedList(queryKey(query));
}

export function getPublicEventDetail(slug: string) {
  return cachedDetail(slug);
}

let cityDirectory: { at: number; value: Promise<City[]> } | null = null;

/** All active locations (the directory search runs over this in memory). */
export function getCachedLocationCatalog(): Promise<City[]> {
  const now = Date.now();
  if (!cityDirectory || now - cityDirectory.at > CITY_DIRECTORY_TTL_MS) {
    const value = listAllLocations();
    cityDirectory = { at: now, value };
    // A failed load must not be cached.
    value.catch(() => {
      if (cityDirectory?.value === value) cityDirectory = null;
    });
  }
  return cityDirectory.value;
}

/** Call after a successful change to events, tiers, offers, venues or cities. Never throws. */
export function invalidatePublicCatalog(): void {
  cityDirectory = null;
  try {
    revalidateTag(PUBLIC_CATALOG_TAG);
  } catch {
    // Outside a request scope (tests, scripts): the TTL still bounds staleness.
  }
}
