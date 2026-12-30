import Link from "next/link";
import { AppHeader } from "@/components/AppHeader";
import { EventCard } from "@/components/EventCard";
import { EVENT_CITY_NAMES } from "@/lib/cityNames";
import { getPublicCitiesAndEvents } from "@/lib/publicCatalog";

const SAY = {
  paused: ["Booking is paused", "The organiser has stopped the sale for now. Passes already bought stay valid. Please look again later."],
  cancelled: ["This event is cancelled", "If you paid, you get the full amount back, with our fee. Write to us in the same WhatsApp chat if you have not heard from us."],
  over: ["This event is over", "Your old tickets are under My tickets. Here is what comes next."],
  unknown: ["This event is not open any more", "It is over, or the link has a mistake. Here is what you can book now."]
} as const;

/** A link in an ad, a story or a chat lives longer than the event. It leads to the next events, never to an empty page. */
export async function ClosedEvent({ state, title, city }: { state: keyof typeof SAY; title?: string; city?: string }) {
  const { cities, events } = await getPublicCitiesAndEvents(), near = city ? events.filter((e) => e.citySlug === city) : [], show = (near.length ? near : events).slice(0, 6), [head, text] = SAY[state], name = city && near.length ? EVENT_CITY_NAMES[city] : "";
  return (
    <div className="min-h-screen pb-10">
      <AppHeader cities={cities} selectedCity={city ?? "all"} />
      <main className="mx-auto max-w-6xl space-y-6 px-3 py-5 sm:px-6">
        <section className="rounded-3xl border border-[#e4e6f0] bg-white p-5 sm:p-8">
          {title ? <p className="font-bold text-[#1f4fe0]">{title}</p> : null}
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight sm:text-3xl">{head}</h1>
          <p className="mt-2 max-w-prose text-[#5e6473]">{text}</p>
          <div className="mt-5 flex flex-wrap gap-2"><Link prefetch={false} href={name ? `/c/${city}/events` : "/events"} className="inline-flex min-h-12 items-center rounded-full nlz-rgb px-6 font-bold">See {name ? `events in ${name}` : "all events"}</Link><Link prefetch={false} href="/bookings" className="inline-flex min-h-12 items-center rounded-full border border-[#d5d8e6] bg-white px-6 font-bold">My tickets</Link></div>
        </section>
        {show.length ? <section aria-label="Next events"><h2 className="mb-3 text-xl font-extrabold tracking-tight">Next{name ? ` in ${name}` : ""}</h2><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{show.map((e) => <EventCard key={e.id} event={e} />)}</div></section> : null}
      </main>
    </div>
  );
}
