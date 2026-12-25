import type { Metadata } from "next";
import { CityPickerHero } from "@/components/CityPickerHero";
import { HomeFeed } from "@/components/home/HomeFeed";
import { cityOrder, MARKET } from "@/lib/market";
import { getPublicCitiesAndEvents } from "@/lib/publicCatalog";

// One cached HTML for every visitor without a chosen city. A visitor with a valid
// nlz_preferred_city cookie never reaches this page: the edge middleware rewrites / to their
// cached /c/<city> page. Old /?city=X links get a 308 to /c/X there too.
export const revalidate = 300;

export const metadata: Metadata = { alternates: { canonical: "/" } };

export default async function HomePage() {
  const { cities, events } = await getPublicCitiesAndEvents({}, { ttl: "city" });
  // Only cities where something is on.
  const busy = MARKET ? [...new Set(events.map((e) => e.citySlug))].map((s) => cities.find((c) => c.slug === s)).filter((c) => c !== undefined).sort((a, b) => cityOrder(a.slug) - cityOrder(b.slug)) : [];
  const popular = busy.length > 0 ? busy : cities.filter((c) => c.isPopular);
  return <HomeFeed city="all" beforeMain={<CityPickerHero popular={popular.length > 0 ? popular : cities} />} />;
}
