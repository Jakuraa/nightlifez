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
import { revalidatePath, revalidateTag, unstable_cache } from "next/cache";
import type { City, EventQueryInput, PulseEvent } from "@nightlifez/shared";
import { HOUSE_ORG_ID, isMarketplaceMode } from "./marketplace/config.ts";
import { getShopBridge, type ShopItem } from "./marketplace/bridge.ts";
import { MARKET } from "./market.ts";
import { buyerPrice } from "./marketplace/fee.ts";
import { getEventDetail, listAllLocations, listCitiesAndEvents } from "./repository.ts";

export const PUBLIC_CATALOG_TAG = "public-catalog";
const EXTRAS_TAG = "public-event-extras";
/**
 * Database reads. The database sleeps when nobody asks it, and its free plan counts the hours it is awake, so pages must
 * not wake it. These entries live a day; every change drops them at once (invalidatePublicCatalog), and the hourly job
 * reads them again while the database is awake anyway (warmPublicCatalog). Pages themselves refresh every 15 minutes.
 */
export const PUBLIC_CATALOG_TTL_S = MARKET ? 86_400 : 60;
/** The shop list comes from the WhatsApp assistant, not from the database. */
const SHOP_TTL_S = MARKET ? 300 : 60;
/** CDN cache for public JSON reads: fresh for 60s, then served stale while one refresh runs. */
export const PUBLIC_CDN_CACHE_CONTROL = "public, s-maxage=60, stale-while-revalidate=300";
const CITY_DIRECTORY_TTL_MS = 5 * 60 * 1000;

/** Buyers see the full price from the first screen: an organiser's ticket price plus our booking fee. */
function withFee(e: PulseEvent): PulseEvent {
  if (!isMarketplaceMode() || !e.organizationId || e.organizationId === HOUSE_ORG_ID) return e;
  return { ...e, tiers: e.tiers.map((t) => ({ ...t, priceInr: buyerPrice(t.priceInr) })) };
}
async function publicList(queryJson: string) {
  const r = await listCitiesAndEvents(JSON.parse(queryJson) as EventQueryInput, { includeNonPublished: false });
  // a finished event must not stay in the list until the next clean-up
  const now = Date.now(), open = isMarketplaceMode() ? r.events.filter((e) => new Date(e.endsAt).getTime() > now) : r.events;
  return { ...r, events: open.map(withFee) };
}

const cachedList = unstable_cache(
  publicList,
  ["public-cities-and-events-v1"],
  { revalidate: PUBLIC_CATALOG_TTL_S, tags: [PUBLIC_CATALOG_TAG] }
);

const cachedDetail = unstable_cache(
  // Same visibility rule as the uncached call (drafts only outside production).
  async (slug: string) => { const d = await getEventDetail(slug); return d ? { ...d, event: withFee(d.event) } : d; },
  ["public-event-detail-v1"],
  { revalidate: PUBLIC_CATALOG_TTL_S, tags: [PUBLIC_CATALOG_TAG] }
);

/** An organiser's own ad tags for his event pages. */
export const getPublicTags = unstable_cache(async (orgId: string) => { const { getTags } = await import("./marketplace/links.ts"); return getTags(orgId); }, ["public-organiser-tags-v1"], { revalidate: PUBLIC_CATALOG_TTL_S, tags: [PUBLIC_CATALOG_TAG] });

/** Line-up, rules, photos and questions of an organiser's event. */
export const getPublicExtras = unstable_cache(async (eventId: string) => { const { getEventExtras } = await import("./marketplace/events.ts"); return getEventExtras(eventId); }, ["public-event-extras-v3"], { revalidate: PUBLIC_CATALOG_TTL_S, tags: [PUBLIC_CATALOG_TAG, EXTRAS_TAG] });
/** After sales: "12 people are coming" and "3 more needed" are counted again. The pages follow within 15 minutes. */
export function invalidateCounts(): void { try { revalidateTag(EXTRAS_TAG); } catch { /* outside a request */ } }

const cachedShopItem = unstable_cache(
  async (slug: string): Promise<ShopItem | null> => (await getShopBridge()?.list())?.find((x) => x.slug === slug) ?? null,
  ["public-shop-item-v1"],
  { revalidate: SHOP_TTL_S, tags: [PUBLIC_CATALOG_TAG] }
);
/** Nights, places and prices of one event from the one list. Checked again when the buyer books. */
export const getPublicShopItem = (slug: string): Promise<ShopItem | null> => cachedShopItem(slug).catch(() => null);

/** Stable cache key: drop undefined fields, sort keys. */
function queryKey(query: EventQueryInput): string {
  const entries = Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== "");
  entries.sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(Object.fromEntries(entries));
}

/**
 * The same list for the city / home / events-list pages (ISR 300s). A page's revalidate is the
 * lowest of its own and its cached reads', so these pages need their own 300s entry; edits still
 * reach them at once through the tag and invalidatePublicCatalog's revalidatePath.
 */
export const CITY_PAGE_TTL_S = MARKET ? 86_400 : 300;
const cachedCityList = unstable_cache(
  publicList,
  ["public-cities-and-events-city-pages-v1"],
  { revalidate: CITY_PAGE_TTL_S, tags: [PUBLIC_CATALOG_TAG] }
);

export function getPublicCitiesAndEvents(query: EventQueryInput = {}, opts: { ttl?: "event" | "city" } = {}) {
  return opts.ttl === "city" ? cachedCityList(queryKey(query)) : cachedList(queryKey(query));
}

export async function getPublicEventDetail(slug: string) {
  const d = await cachedDetail(slug);
  if (d || !MARKET || !(await getPublicShopItem(slug))) return d;
  return getEventDetail(slug).then((x) => (x ? { ...x, event: withFee(x.event) } : x)); // on sale, but "not found" was kept from before it was added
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

/**
 * The cached (ISR) public pages. Each is dropped on a catalogue write as well as by the tag,
 * so an edit shows on the next request instead of after the page's revalidate window.
 */
export const PUBLIC_ISR_ROUTES = [
  { path: "/", type: "page" },
  { path: "/events", type: "page" },
  { path: "/c/[city]", type: "page" },
  { path: "/c/[city]/events", type: "page" },
  { path: "/events/[slug]", type: "page" },
  { path: "/venues/[slug]", type: "page" },
  { path: "/artists/[slug]", type: "page" },
  { path: "/o/[orgSlug]", type: "page" },
  { path: "/sitemap.xml", type: undefined }
] as const;

/** Call after a successful change to events, tiers, offers, venues or cities. Never throws. */
export function invalidatePublicCatalog(): void {
  cityDirectory = null;
  try {
    revalidateTag(PUBLIC_CATALOG_TAG);
    for (const r of PUBLIC_ISR_ROUTES) {
      if (r.type) revalidatePath(r.path, r.type);
      else revalidatePath(r.path);
    }
  } catch {
    // Outside a request scope (tests, scripts): the TTL still bounds staleness.
  }
}

/** Reads the pages' data once after a change, so visitors never have to wake the database for it. */
export async function warmPublicCatalog(): Promise<number> {
  const { events } = await getPublicCitiesAndEvents({ city: "all" }, { ttl: "city" }), slugs = events.map((e) => e.slug);
  await Promise.all([getPublicCitiesAndEvents({}), getPublicCitiesAndEvents({}, { ttl: "city" }), ...[...new Set(events.map((e) => e.citySlug))].map((city) => getPublicCitiesAndEvents({ city }, { ttl: "city" }))]);
  for (let i = 0; i < slugs.length; i += 8) await Promise.all(slugs.slice(i, i + 8).map((s) => getPublicEventDetail(s).catch(() => null)));
  return slugs.length;
}
