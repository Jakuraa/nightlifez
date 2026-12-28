import Link from "next/link";
import { DISCOVERY_CATEGORIES, findLocationBySlug, formatInr } from "@nightlifez/shared";
import { AppHeader } from "@/components/AppHeader";
import {
  ArtistCard,
  CollectionCard,
  EmptyState,
  SectionHeader,
  VenueCard
} from "@/components/DiscoveryCards";
import { EventCard } from "@/components/EventCard";
import { HeroCarousel } from "@/components/HeroCarousel";
import { listArtists, listCollections, listVenues } from "@/lib/repository";
import { getPublicCitiesAndEvents } from "@/lib/publicCatalog";
import { cityEventsHref } from "@/lib/cityRoutes";
import { hasOwnNight, Nearest, Tonight } from "@/components/home/Tonight";
import { MARKET, ownOrder } from "@/lib/market";

function categoryHref(key: string, city: string) {
  return cityEventsHref(city, new URLSearchParams({ category: key }));
}

/**
 * The home feed for one city ("all" = every city). Rendered by the cached / and /c/[city]
 * pages: it reads only the public catalogue, never cookies, headers or the query string.
 */
export async function HomeFeed({ city, beforeMain }: { city: string; beforeMain?: React.ReactNode }) {

  const [{ cities, events }, artists, venues, collections] = await Promise.all([
    getPublicCitiesAndEvents({ city }, { ttl: "city" }),
    MARKET ? [] : listArtists(city),
    MARKET ? [] : listVenues(city), // organisers' places belong to their events, so there is no venue guide
    MARKET ? [] : listCollections()
  ]);

  const activeLoc = city === "all" ? null : cities.find((c) => c.slug === city) ?? findLocationBySlug(city);
  const parentLoc = activeLoc?.parentSlug ? findLocationBySlug(activeLoc.parentSlug) : null;
  const activeCityName =
    city === "all"
      ? "Your City"
      : parentLoc
      ? `${activeLoc?.name ?? city} (${parentLoc.name})`
      : activeLoc?.name ?? city;

  const featured = events.filter((e) => e.isFeatured);
  if (MARKET) featured.sort((a, b) => ownOrder(a) - ownOrder(b));
  const featuredIds = new Set(featured.map((e) => e.id));
  const nonFeatured = events.filter((e) => !featuredIds.has(e.id));
  const trending = nonFeatured.length > 0 ? nonFeatured : MARKET ? [] : events.slice().reverse();
  const now = Date.now();
  const weekendEvents = (MARKET ? nonFeatured : events).filter((e) => {
    if (MARKET && new Date(e.startsAt).getTime() > now + 5 * 864e5) return false;
    const day = new Date(e.startsAt).getUTCDay();
    return day === 0 || day === 6 || day === 5;
  });

  const own = MARKET && hasOwnNight(city) && events.length > 0;
  const ist = (iso: string) => new Date(new Date(iso).getTime() + 330 * 6e4).toISOString().slice(5, 10);
  const newYear = MARKET ? nonFeatured.filter((e) => ist(e.startsAt) === "12-31") : [];

  const allOffers = events.flatMap((e) =>
    e.offers.map((o) => ({ offer: o, eventTitle: e.title, eventSlug: e.slug }))
  );

  return (
    <div className="min-h-screen pb-14">
      <AppHeader cities={cities} selectedCity={city} />
      {beforeMain}
      {own ? <Tonight city={city} /> : null}

      <main className="mx-auto max-w-7xl space-y-10 px-3 py-6 sm:px-6">
        {MARKET && events.length > 0 ? <nav aria-label="Find an event" className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none] sm:mx-0 sm:px-0">{([["Today", { dateWindow: "today" }], ["Tomorrow", { dateWindow: "tomorrow" }], ["This weekend", { dateWindow: "weekend" }], ["Free", { free: "1" }], ["Under ₹500", { maxPrice: "500" }], ["Clubs", { category: "nightlife" }], ["Parties", { category: "parties" }], ["Meet people", { category: "meetups" }]] as [string, Record<string, string>][]).map(([n, q]) => <Link key={n} prefetch={false} rel="nofollow" href={cityEventsHref(city, new URLSearchParams(q))} className="inline-flex min-h-10 shrink-0 items-center rounded-xl border border-[#d9dce8] bg-white px-4 text-sm font-bold">{n}</Link>)}</nav> : null}
        {MARKET && events.length > 0 ? <Link prefetch={false} href="/crew" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 overflow-hidden rounded-3xl p-5 text-white sm:p-7" style={{ background: "radial-gradient(60% 120% at 100% 0%, #8b2be2aa, transparent 70%), radial-gradient(50% 120% at 0% 100%, #1f4fe099, transparent 70%), #0b0d14" }}><span className="min-w-0 flex-1 basis-64"><b className="block text-2xl font-extrabold leading-tight tracking-tight">Nobody to go with?</b><span className="mt-1 block text-white/90">Join a crew: four people who don&apos;t know each other yet, one night out.</span></span><span className="inline-flex min-h-12 items-center rounded-full bg-white px-6 font-extrabold text-[#111319]">Which night type am I?</span></Link> : null}
        {/* 1. Featured Hero Carousel */}
        {MARKET && city !== "all" && events.length === 0 ? <Nearest slug={city} name={activeLoc?.name ?? city} /> : null}
        {newYear.length > 0 ? <section><SectionHeader title="New Year's Eve 🎉" subtitle="31 December, book early" actionHref={cityEventsHref(city)} /><div className="flex gap-4 overflow-x-auto pb-2">{newYear.slice(0, 12).map((evt) => <EventCard key={`nye-${evt.id}`} event={evt} compact />)}</div></section> : null}
        {events.length > 0 && !own && !(MARKET && city === "all") ? (
          <HeroCarousel events={featured.length > 0 ? featured : events} />
        ) : null}

        {/* 2. Featured Experiences */}
        {MARKET && (city === "all" || events.length === 0) ? null : <section>
          <SectionHeader
            title={MARKET ? "Meet someone new" : "Featured Experiences"}
            subtitle={MARKET ? "One night, five names. Pick the one you like" : "Handpicked concerts, festivals & live showcases"}
            actionHref={cityEventsHref(city)}
          />
          {events.length === 0 ? (
            <EmptyState
              title="No featured events in this city yet"
              description="Switch to All Cities to explore live events across India."
              actionHref="/?city=all"
              actionLabel="Show All Cities"
            />
          ) : (
            <div className="flex gap-4 overflow-x-auto pb-2">
              {(featured.length > 0 ? featured : events).map((evt) => (
                <EventCard key={evt.id} event={evt} compact />
              ))}
            </div>
          )}
        </section>}

        {/* 3. Artist Discovery */}
        {artists.length > 0 ? (
        <section>
          <SectionHeader
            title="Artists on Tour"
            subtitle="Follow live performers & upcoming sets"
            actionHref={cityEventsHref(city)}
          />
          <div className="flex gap-3.5 overflow-x-auto pb-2">
            {artists.map((artist) => (
              <ArtistCard key={artist.slug} artist={artist} />
            ))}
          </div>
        </section>) : null}

        {/* 4. Trending Near Your City */}
        {trending.length > 0 ? (
        <section>
          <SectionHeader
            title={MARKET ? `More in ${activeCityName === "Your City" ? "Bengaluru" : activeCityName}` : `Trending in ${activeCityName}`}
            subtitle={MARKET ? "Parties, trips, games and more" : "Fast-filling rooms, comedy nights & skyline sets"}
            actionHref={cityEventsHref(city)}
          />
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {trending.slice(0, MARKET ? 9 : 3).map((evt) => (
              <EventCard key={evt.id} event={evt} />
            ))}
          </div>
        </section>) : null}

        {/* 5. This Weekend */}
        {!MARKET || weekendEvents.length > 0 ? (
        <section>
          <SectionHeader
            title="This Weekend"
            subtitle="Curated Friday–Sunday picks"
            actionHref={cityEventsHref(city, new URLSearchParams({ dateWindow: "weekend" }))}
          />
          <div className="flex gap-4 overflow-x-auto pb-2">
            {(weekendEvents.length > 0 ? weekendEvents : events).slice(0, MARKET ? 12 : undefined).map((evt) => (
              <EventCard key={`wknd-${evt.id}`} event={evt} compact />
            ))}
          </div>
        </section>) : null}

        {/* 6. Discover by Category */}
        {!MARKET || nonFeatured.length > 0 ? (
        <section>
          <SectionHeader
            title="Discover by Category"
            subtitle="Jump straight into what you feel like doing tonight"
          />
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
            {DISCOVERY_CATEGORIES.filter((c) => !MARKET || events.some((e) => e.category === c.key)).map((cat) => (
              <Link
                key={cat.key}
                href={categoryHref(cat.key, city)}
                className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-[#e4e6f0] bg-white p-3.5 text-center transition hover:-translate-y-0.5 hover:border-[#1f4fe0] hover:shadow-sm"
              >
                <span
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-sm font-extrabold text-white"
                  style={{ backgroundColor: cat.color }}
                >
                  {cat.label.slice(0, 2).toUpperCase()}
                </span>
                <span className="text-xs font-bold text-[#111319]">{cat.label}</span>
              </Link>
            ))}
          </div>
        </section>) : null}

        {/* 7. Popular Venues */}
        {venues.length > 0 ? (
        <section>
          <SectionHeader
            title="Popular Venues"
            subtitle="Explore seating zones, timings & facilities"
          />
          <div className="flex gap-4 overflow-x-auto pb-2">
            {venues.map((venue) => (
              <VenueCard key={venue.slug} venue={venue} />
            ))}
          </div>
        </section>) : null}

        {/* 8. Offers & Deals */}
        {allOffers.length > 0 ? (
          <section>
            <SectionHeader
              title="Offers & Promo Deals"
              subtitle="Instant savings applied at checkout"
            />
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {allOffers.slice(0, 6).map(({ offer, eventTitle, eventSlug }) => (
                <Link
                  key={offer.id}
                  href={`/events/${eventSlug}`}
                  className="flex flex-col justify-between rounded-2xl border border-[#e4e6f0] bg-white p-4 transition hover:border-[#1f4fe0]"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="rounded-full bg-[#ebf0ff] px-2.5 py-0.5 text-[11px] font-extrabold text-[#1f4fe0]">
                        CODE: {offer.code}
                      </span>
                      <span className="text-[11px] font-medium text-[#5e6473]">
                        Min {formatInr(offer.minOrderInr)}
                      </span>
                    </div>
                    <h3 className="mt-2.5 text-sm font-extrabold text-[#111319]">{offer.title}</h3>
                    <p className="mt-1 text-xs text-[#5e6473]">{offer.description}</p>
                  </div>
                  <div className="mt-3 border-t border-[#e4e6f0] pt-2 text-[11px] font-semibold text-[#1f4fe0]">
                    {eventTitle} →
                  </div>
                </Link>
              ))}
            </div>
          </section>
        ) : null}

        {/* 9. Editorial Collections */}
        {collections.length > 0 ? (
        <section>
          <SectionHeader
            title="Editorial Collections"
            subtitle="Curated guides for every mood"
          />
          <div className="flex gap-4 overflow-x-auto pb-2">
            {collections.map((col) => (
              <CollectionCard key={col.id} collection={col} />
            ))}
          </div>
        </section>) : null}
      </main>
    </div>
  );
}
