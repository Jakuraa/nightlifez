import type { MetadataRoute } from "next";
import { getPublicCitiesAndEvents } from "@/lib/publicCatalog";
import { isCitySlugShape } from "@/lib/cityRoutes";

// Cached like the pages it lists; rebuilt at most hourly or on a catalogue write.
export const revalidate = 3600;

const SITE = (process.env.NEXT_PUBLIC_SITE_URL || "https://nightlifez.com").replace(/\/$/, "");

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const { events } = await getPublicCitiesAndEvents({}, { ttl: "city" });
  const citySlugs = [...new Set(events.map((e) => e.citySlug).filter((s) => isCitySlugShape(s)))].sort();
  const now = new Date();
  return [
    { url: `${SITE}/`, lastModified: now, changeFrequency: "daily", priority: 1 },
    { url: `${SITE}/events`, lastModified: now, changeFrequency: "hourly", priority: 0.9 },
    { url: `${SITE}/mates`, lastModified: now, changeFrequency: "daily", priority: 0.8 },
    ...["how-it-works", "terms", "organiser-terms", "privacy", "policies/refunds", "policies/contact", "policies/support"].map((p) => ({ url: `${SITE}/${p}`, lastModified: new Date("2026-12-27"), changeFrequency: "monthly" as const, priority: 0.3 })),
    ...citySlugs.flatMap((city) => [
      { url: `${SITE}/c/${city}`, lastModified: now, changeFrequency: "daily" as const, priority: 0.8 },
      { url: `${SITE}/c/${city}/events`, lastModified: now, changeFrequency: "hourly" as const, priority: 0.8 }
    ]),
    ...events.map((e) => ({ url: `${SITE}/events/${e.slug}`, lastModified: now, changeFrequency: "daily" as const, priority: 0.7 }))
  ];
}
