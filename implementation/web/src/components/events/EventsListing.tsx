import { Suspense } from "react";
import { findLocationBySlug } from "@nightlifez/shared";
import { AppHeader } from "@/components/AppHeader";
import { ArtistCard } from "@/components/DiscoveryCards";
import { EventGrid, EventsBrowser } from "@/components/events/EventsBrowser";
import { extractLocalityFromAddress } from "@/lib/eventFilters";
import { getPublicCitiesAndEvents } from "@/lib/publicCatalog";
import { Nearest } from "@/components/home/Tonight";
import { MARKET } from "@/lib/market";
import { listArtists, listVenues } from "@/lib/repository";

/**
 * The events list for one city ("all" = every city), rendered by the cached /events and
 * /c/[city]/events pages. It holds every listed event; category, locality, date, price,
 * distance and sort are applied in the browser (EventsBrowser), so the HTML is the same for
 * every visitor.
 */
export async function EventsListing({ city }: { city: string }) {
  const [{ cities, events }, artists, venues] = await Promise.all([
    getPublicCitiesAndEvents({ city }, { ttl: "city" }),
    MARKET ? [] : listArtists(city),
    listVenues(city)
  ]);
  const activeLoc = city === "all" ? null : cities.find((c) => c.slug === city) ?? findLocationBySlug(city);
  const parentLoc = activeLoc?.parentSlug ? findLocationBySlug(activeLoc.parentSlug) : null;

  const cityNameBySlug = new Map(cities.map((c) => [c.slug, c.name]));
  const venueLocalityBySlug = new Map<string, string>();
  for (const venue of venues) {
    const label = extractLocalityFromAddress(venue.address, cityNameBySlug.get(venue.citySlug));
    if (label) venueLocalityBySlug.set(venue.slug, label);
  }
  const eventLocalities: Record<string, string> = {};
  for (const evt of events) {
    const label = venueLocalityBySlug.get(evt.venueSlug);
    if (label) eventLocalities[evt.id] = label;
  }

  return (
    <div className="min-h-screen pb-14">
      <AppHeader cities={cities} selectedCity={city} />

      <main className="mx-auto max-w-7xl space-y-6 px-3 py-6 sm:px-6">
        <div>
          <h1 className="text-2xl font-extrabold text-[#111319] sm:text-3xl">Discover Live Events</h1>
          <p className="mt-1 text-sm text-[#5e6473]">
            {activeLoc
              ? parentLoc
                ? `${activeLoc.name} · Showing live events in ${parentLoc.name}, ${activeLoc.state}`
                : `${activeLoc.name}${activeLoc.state ? `, ${activeLoc.state}` : ""} · Concerts, festivals, comedy & nightlife`
              : "Concerts, festivals, comedy specials & nightlife curated for you."}
          </p>
        </div>

        {artists.length > 0 ? (
          <section>
            <h2 className="mb-3 text-base font-extrabold text-[#111319]">Featured Artists</h2>
            <div className="flex gap-3 overflow-x-auto pb-2">
              {artists.slice(0, 6).map((artist) => (
                <ArtistCard key={artist.slug} artist={artist} />
              ))}
            </div>
          </section>
        ) : null}

        {/* Before hydration (and for crawlers) the full, unfiltered list is in the HTML. */}
        {MARKET && city !== "all" && events.length === 0 ? (
          <Nearest slug={city} name={activeLoc?.name ?? city} />
        ) : (
          <Suspense fallback={<EventGrid events={events} />}>
            <EventsBrowser events={events} eventLocalities={eventLocalities} />
          </Suspense>
        )}
      </main>
    </div>
  );
}
