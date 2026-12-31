import Link from "next/link";
import { notFound } from "next/navigation";
import { formatInr, getMinTierPrice, SEED_CITIES } from "@nightlifez/shared";
import { AppHeader } from "@/components/AppHeader";
import { CopyShareButton } from "@/components/CopyShareButton";
import { FollowHostButton } from "@/components/FollowHostButton";
import { getPublicCitiesAndEvents } from "@/lib/publicCatalog";
import { getPublicStorefront } from "@/lib/sellerGuestService";
import { EventCard } from "@/components/EventCard";
import { MARKET } from "@/lib/market";
import { HOUSE_ORG_ID } from "@/lib/marketplace/config";
import { getSettings } from "@/lib/marketplace/settings";
import { VenueBlock } from "@/components/market/VenueBlock";

// Cached for every visitor (ISR, like the event page): no cookies, headers or query string are
// read here. Dropped on any catalogue write by invalidatePublicCatalog().
export const revalidate = 3600;
export const dynamicParams = true;

/** Nothing is pre-built at deploy; each organiser storefront page renders on its first visit, then is cached. */
export function generateStaticParams(): { orgSlug: string }[] {
  return [];
}

export default async function OrganiserStorefrontPage({
  params
}: {
  params: Promise<{ orgSlug: string }>;
}) {
  const { orgSlug } = await params;
  const [storefront, { cities }] = await Promise.all([
    getPublicStorefront(orgSlug),
    getPublicCitiesAndEvents()
  ]);

  if (!storefront) {
    notFound();
  }

  const { organization, upcomingEvents, promotedEvents } = storefront;
  if (MARKET) {
    const { events } = await getPublicCitiesAndEvents({ city: "all" }, { ttl: "city" }), mine = events.filter((e) => e.organizationId === organization.id), phone = (organization.publicContactPhone ?? "").replace(/\D/g, ""), insta = (organization.instagramHandle ?? "").replace(/^@/, "");
    if (organization.id === HOUSE_ORG_ID) notFound();
    const venue = await getSettings(organization.id).then((s) => (s.venue.on ? s.venue : null)).catch(() => null);
    return (
      <div className="min-h-screen pb-16">
        <AppHeader cities={cities.length > 0 ? cities : SEED_CITIES} />
        <main className="mx-auto max-w-5xl space-y-6 px-3 py-4 sm:px-6">
          <section className="overflow-hidden rounded-3xl border border-[#e4e6f0] bg-white">
            {organization.coverArtworkUrl ? <img src={organization.coverArtworkUrl} alt="" className="aspect-[5/2] w-full object-cover sm:aspect-[4/1]" /> : null}
            <div className="p-5 sm:p-8">
              <div className="flex flex-wrap items-center gap-3"><h1 className="break-words text-2xl font-extrabold tracking-tight sm:text-3xl">{organization.name}</h1><span className="rounded-xl bg-[#e3f7ec] px-3 py-1.5 text-sm font-bold text-[#0a6b3b]">✓ Checked by NIGHTLIFEZ</span></div>
              {organization.bioIntro ? <p className="mt-3 max-w-prose whitespace-pre-line leading-relaxed text-[#3b4050]">{organization.bioIntro}</p> : null}
              <div className="mt-5 flex flex-wrap gap-2 text-sm font-bold">{/^[6-9]\d{9}$/.test(phone) ? <a href={`tel:+91${phone}`} className="inline-flex min-h-12 items-center rounded-full nlz-rgb px-6 text-white">Call {phone.slice(0, 5)} {phone.slice(5)}</a> : null}{insta ? <a href={`https://www.instagram.com/${insta}/`} target="_blank" rel="noopener nofollow" className="inline-flex min-h-12 items-center rounded-full border border-[#d5d8e6] px-5">@{insta}</a> : null}<CopyShareButton path={`/o/${organization.slug}`} label="Copy the link" /></div>
              <p className="mt-4 text-sm text-[#5e6473]">Call with your questions, and book here. Your pass and your refund come from NIGHTLIFEZ.</p>
            </div>
          </section>
          <section><h2 className="mb-3 px-1 text-lg font-extrabold">{mine.length ? "Coming events" : "No events right now"}</h2>{mine.length ? <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{mine.map((e) => <EventCard key={e.id} event={e} />)}</div> : <p className="px-1 text-[#5e6473]">New events show here. <Link href="/events" className="font-bold text-[#1f4fe0]">See all events</Link></p>}</section>
          {venue ? <VenueBlock v={venue} title={venue.name} address={venue.address} map={venue.map} /> : null}
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f6f7fb] pb-16">
      <AppHeader cities={cities.length > 0 ? cities : SEED_CITIES} />

      <main className="mx-auto max-w-5xl space-y-8 px-3 py-6 sm:px-6">
        <section className="overflow-hidden rounded-3xl border border-[#e4e6f0] bg-white shadow-sm">
          <div className="relative h-40 w-full bg-gradient-to-r from-[#111319] via-[#122a7a] to-[#1f4fe0] sm:h-52">
            {organization.coverArtworkUrl ? (
              <img
                src={organization.coverArtworkUrl}
                alt={`${organization.name} cover`}
                className="h-full w-full object-cover opacity-80"
              />
            ) : null}
          </div>

          <div className="space-y-4 p-5 sm:p-8">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-2xl font-extrabold text-[#111319] sm:text-3xl">
                    {organization.name}
                  </h1>
                  {organization.isVerified ? (
                    <span className="inline-flex items-center rounded-full bg-[#dcfce7] px-2.5 py-0.5 text-[11px] font-extrabold text-[#059669]">
                      Verified Organiser ✓
                    </span>
                  ) : null}
                </div>
                <div className="text-xs font-semibold text-[#5e6473]">
                  {organization.tenureLabel} · Rating {organization.rating}% · City: {organization.citySlug}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <FollowHostButton organizationId={organization.id} organizationName={organization.name} />
                <CopyShareButton path={`/o/${organization.slug}`} label="Copy Storefront Link" />
              </div>
            </div>

            {organization.bioIntro ? (
              <p className="max-w-2xl text-sm leading-relaxed text-[#374151]">{organization.bioIntro}</p>
            ) : null}

            <div className="flex flex-wrap gap-2 pt-1 text-xs">
              {organization.instagramHandle ? (
                <span className="rounded-full bg-[#ebf0ff] px-3 py-1 font-bold text-[#1f4fe0]">
                  IG: {organization.instagramHandle}
                </span>
              ) : null}
              {organization.publicContactPhone ? (
                <span className="rounded-full bg-[#f6f7fb] px-3 py-1 font-semibold text-[#111319]">
                  Contact: {organization.publicContactPhone}
                </span>
              ) : null}
              {organization.publicContactEmail ? (
                <span className="rounded-full bg-[#f6f7fb] px-3 py-1 font-semibold text-[#111319]">
                  {organization.publicContactEmail}
                </span>
              ) : null}
              {organization.socialLinks.map((link) => (
                <a
                  key={`${link.platform}-${link.url}`}
                  href={link.url}
                  target="_blank"
                  rel="noreferrer"
                  className="rounded-full border border-[#e4e6f0] px-3 py-1 font-bold text-[#111319] hover:border-[#1f4fe0]"
                >
                  {link.platform} ↗
                </a>
              ))}
            </div>
          </div>
        </section>

        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-lg font-extrabold text-[#111319]">
              Upcoming Events ({upcomingEvents.length})
            </h2>
          </div>

          {upcomingEvents.length === 0 ? (
            <div className="rounded-2xl border border-[#e4e6f0] bg-white p-6 text-sm text-[#5e6473]">
              No published public events scheduled right now.
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              {upcomingEvents.map((evt) => {
                const minPrice = getMinTierPrice(evt.tiers);
                const remaining = evt.tiers.reduce((sum, t) => sum + t.remainingQuota, 0);
                return (
                  <article
                    key={evt.id}
                    className="flex flex-col justify-between rounded-2xl border border-[#e4e6f0] bg-white p-5 shadow-sm"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-bold uppercase text-[#1f4fe0]">
                        <span>{evt.category}</span>
                        <span>{remaining > 0 ? `${remaining} passes left` : "Sold Out"}</span>
                      </div>
                      <h3 className="text-base font-extrabold text-[#111319]">{evt.title}</h3>
                      <p className="text-xs font-medium text-[#5e6473]">
                        {evt.dateLabel} · {evt.venueName}
                      </p>
                      <p className="line-clamp-2 text-xs text-[#374151]">{evt.summary}</p>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#e4e6f0] pt-3">
                      <div className="text-sm font-extrabold text-[#111319]">
                        {minPrice > 0 ? `From ${formatInr(minPrice)}` : "Free"}
                      </div>
                      <div className="flex items-center gap-2">
                        <CopyShareButton path={`/events/${evt.slug}`} label="Share" />
                        <Link prefetch={false}
                          href={`/events/${evt.slug}/book`}
                          className="rounded-xl nlz-rgb px-4 py-2 text-xs font-extrabold text-white"
                        >
                          {evt.approvalRequired ? "Request Spot" : "Book Passes"}
                        </Link>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {organization.promotedListingsEnabled && promotedEvents.length > 0 ? (
          <section className="space-y-4">
            <h2 className="text-lg font-extrabold text-[#111319]">
              Recommended by {organization.name}
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              {promotedEvents.map((evt) => (
                <Link
                  key={evt.id}
                  href={`/events/${evt.slug}`}
                  className="rounded-2xl border border-[#e4e6f0] bg-white p-4 transition hover:border-[#1f4fe0]"
                >
                  <div className="text-[11px] font-bold text-[#1f4fe0]">
                    By {evt.organizerName}
                  </div>
                  <div className="mt-1 text-sm font-extrabold text-[#111319]">{evt.title}</div>
                  <div className="mt-0.5 text-xs text-[#5e6473]">
                    {evt.dateLabel} · From {formatInr(getMinTierPrice(evt.tiers))}
                  </div>
                </Link>
              ))}
            </div>
          </section>
        ) : null}
      </main>
    </div>
  );
}
