import { INDIA_LOCATIONS_CATALOG, INDIA_LOCATION_IMPORT_META } from "./india-locations-data.ts";
import type { City, LocationDirectoryResponse, LocationType } from "./types.ts";

export { INDIA_LOCATIONS_CATALOG, INDIA_LOCATION_IMPORT_META };

const CATALOG_BY_SLUG = new Map<string, City>(INDIA_LOCATIONS_CATALOG.map((c) => [c.slug, c]));

/**
 * Resolves any location slug (city, town, or neighbourhood locality) to its
 * canonical event-market parent city slug when `parentSlug` is defined.
 */
export function resolveLocationMarketSlug(slugOrAll?: string | null, catalog: readonly City[] = INDIA_LOCATIONS_CATALOG): string {
  if (!slugOrAll || slugOrAll === "all") return "all";
  const clean = slugOrAll.trim().toLowerCase();
  const hit = catalog === INDIA_LOCATIONS_CATALOG
    ? CATALOG_BY_SLUG.get(clean)
    : catalog.find((c) => c.slug.toLowerCase() === clean);
  if (hit?.parentSlug) {
    return hit.parentSlug;
  }
  return clean;
}

export function findLocationBySlug(slug?: string | null, catalog: readonly City[] = INDIA_LOCATIONS_CATALOG): City | null {
  if (!slug || slug === "all") return null;
  const clean = slug.trim().toLowerCase();
  return (catalog === INDIA_LOCATIONS_CATALOG ? CATALOG_BY_SLUG.get(clean) : catalog.find((c) => c.slug.toLowerCase() === clean)) ?? null;
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function findNearestLocation(
  latitude: number,
  longitude: number,
  catalog: readonly City[] = INDIA_LOCATIONS_CATALOG
): { location: City; distanceKm: number } | null {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  let best: { location: City; distanceKm: number } | null = null;
  for (const item of catalog) {
    if (item.isActive === false) continue;
    if (typeof item.latitude !== "number" || typeof item.longitude !== "number") continue;
    const dist = haversineKm(latitude, longitude, item.latitude, item.longitude);
    if (!best || dist < best.distanceKm) {
      best = { location: item, distanceKm: Math.round(dist * 10) / 10 };
    }
  }
  return best;
}

export function queryLocationDirectory(
  catalog: readonly City[],
  params: {
    q?: string;
    letter?: string;
    type?: LocationType | "ALL";
    countryCode?: string;
    popularOnly?: boolean;
    limit?: number;
    offset?: number;
  } = {}
): LocationDirectoryResponse {
  const active = catalog.filter((c) => c.isActive !== false && (!params.countryCode || (c.countryCode ?? "IN") === params.countryCode));
  const popular = active
    .filter((c) => c.isPopular)
    .sort((a, b) => a.name.localeCompare(b.name, "en-IN"));

  const q = params.q?.trim().toLowerCase() ?? "";
  const letter = params.letter?.trim().toUpperCase() ?? "";
  const typeFilter = params.type && params.type !== "ALL" ? params.type : null;

  let matched = active;
  if (params.popularOnly) {
    matched = matched.filter((c) => c.isPopular);
  }
  if (typeFilter) {
    matched = matched.filter((c) => (c.locationType ?? "TOWN") === typeFilter);
  }
  if (q) {
    matched = matched.filter((c) => {
      if (c.name.toLowerCase().includes(q)) return true;
      if (c.slug.toLowerCase().includes(q)) return true;
      if (c.state.toLowerCase().includes(q)) return true;
      if (c.district && c.district.toLowerCase().includes(q)) return true;
      if (c.localName && c.localName.toLowerCase().includes(q)) return true;
      if (c.locality && c.locality.toLowerCase().includes(q)) return true;
      if (c.aliases?.some((a) => a.toLowerCase().includes(q))) return true;
      return false;
    });
    // Rank exact prefix matches above substring matches
    matched = matched.slice().sort((a, b) => {
      const aExact = a.name.toLowerCase() === q ? 0 : a.name.toLowerCase().startsWith(q) ? 1 : a.aliases?.some((al) => al.toLowerCase().startsWith(q)) ? 2 : 3;
      const bExact = b.name.toLowerCase() === q ? 0 : b.name.toLowerCase().startsWith(q) ? 1 : b.aliases?.some((al) => al.toLowerCase().startsWith(q)) ? 2 : 3;
      if (aExact !== bExact) return aExact - bExact;
      if (a.isPopular !== b.isPopular) return a.isPopular ? -1 : 1;
      return a.name.localeCompare(b.name, "en-IN");
    });
  }

  const lettersSet = new Set<string>();
  for (const c of matched) {
    const first = c.name.trim().charAt(0).toUpperCase();
    if (/^[A-Z]$/.test(first)) lettersSet.add(first);
  }
  const lettersPresent = [...lettersSet].sort();

  if (letter && /^[A-Z]$/.test(letter)) {
    matched = matched.filter((c) => c.name.trim().charAt(0).toUpperCase() === letter);
  }

  const totalCount = matched.length;
  const offset = Math.max(0, params.offset ?? 0);
  const limit = Math.min(1000, Math.max(1, params.limit ?? 200));
  const items = matched.slice(offset, offset + limit);

  return { popular, items, totalCount, lettersPresent };
}
