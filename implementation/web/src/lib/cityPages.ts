/**
 * Shared server helpers for the cached /c/[city] pages.
 */
import { findLocationBySlug, type City } from "@nightlifez/shared";
import { isAllowlistedCity } from "@/generated/cityAllowlist";
import { isCitySlugShape } from "@/lib/cityRoutes";
import { getPublicCitiesAndEvents } from "@/lib/publicCatalog";
import { listCitiesAndEvents } from "@/lib/repository";

/**
 * Cities with at least one published public event: pre-built at deploy. Any other known
 * location renders on its first visit (dynamicParams) and is then cached. A database error at
 * build time pre-builds nothing rather than failing the deploy.
 */
export async function cityStaticParams(): Promise<{ city: string }[]> {
  // Build workers run this in parallel; on a brand-new database their first schema bootstraps
  // can collide, so retry briefly before giving up.
  for (let attempt = 1; ; attempt++) {
    try {
      const { events } = await listCitiesAndEvents({}, { includeNonPublished: false });
      return [...new Set(events.map((e) => e.citySlug).filter((s) => isCitySlugShape(s)))].sort().map((city) => ({ city }));
    } catch (err) {
      if (attempt < 3) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
        continue;
      }
      console.warn("[city pages] generateStaticParams fell back to on-demand:", err instanceof Error ? err.message : err);
      return [];
    }
  }
}

/** The location a /c/[city] page is for, or null (-> 404) for an unknown slug. */
export async function resolveCityPage(slug: string): Promise<{ slug: string; name: string; city: City | null } | null> {
  if (!isCitySlugShape(slug)) return null;
  const { cities } = await getPublicCitiesAndEvents({ city: slug }, { ttl: "city" });
  const known = cities.find((c) => c.slug === slug) ?? findLocationBySlug(slug);
  if (!known && !isAllowlistedCity(slug)) return null;
  return { slug, name: known?.name ?? slug, city: known ?? null };
}
