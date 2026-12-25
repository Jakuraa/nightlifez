import type { City, PulseEvent } from "@nightlifez/shared";
import { formatInr, getMinTierPrice } from "@nightlifez/shared";
import { AppHeader } from "@/components/AppHeader";
import type { ShopItem } from "@/lib/marketplace/bridge";
import { BookBar } from "./BookBar";
import { WhatsAppBooking } from "./WhatsAppBooking";

/** Event page when booking runs over WhatsApp: photo, facts and the booking form on one page. Shows only what we really know. */
export function MarketEvent({ event, address, item, cities }: { event: PulseEvent; address: string; item: ShopItem | null; cities: City[] }) {
  const price = item?.price ?? getMinTierPrice(event.tiers), was = item?.was && item.was > price ? item.was : 0, meet = Boolean(item?.speed);
  const facts: [string, string][] = [["When", item?.date ?? event.dateLabel], ["Where", item?.place ?? address], ["Age", "21 and above. Please carry an ID."], ["By", event.organizerName]];
  return (
    <div className="min-h-screen pb-28 lg:pb-14">
      <AppHeader cities={cities} selectedCity={event.citySlug} />
      <main className="mx-auto grid max-w-5xl gap-5 px-3 py-4 sm:px-6 lg:grid-cols-[1fr_400px]">
        <div className="space-y-5">
          <section className="overflow-hidden rounded-3xl border border-[#e4e6f0] bg-white">
            <img src={event.artworkUrl ?? "/art/evt-solstice.svg"} alt="" className="aspect-[16/11] w-full object-cover" />
            <div className="p-5"><h1 className="text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl">{event.title}</h1><p className="mt-1 font-bold text-[#5b3df5]">{item?.date ?? event.dateLabel}</p>
              <p className="mt-3 text-2xl font-extrabold tabular-nums">{was ? <s className="mr-2 text-lg font-bold text-[#5e6473]"><span className="sr-only">Later price </span>{formatInr(was)}</s> : null}{formatInr(price)}<span className="text-sm font-semibold text-[#5e6473]">{item?.unit ?? ""}</span></p></div>
          </section>
          <div className="lg:hidden"><div id="book" className="scroll-mt-28">{item ? <WhatsAppBooking item={item} plain /> : <Over />}</div></div>
          <section className="rounded-3xl border border-[#e4e6f0] bg-white p-5"><h2 className="text-lg font-extrabold">About</h2><p className="mt-2 leading-relaxed text-[#3b4050]">{event.summary}</p>
            <dl className="mt-4 divide-y divide-[#eef0f5] border-t border-[#eef0f5] text-sm">{facts.map(([k, v]) => <div key={k} className="grid grid-cols-[4.5rem_1fr] gap-3 py-3"><dt className="font-bold text-[#5e6473]">{k}</dt><dd>{v}</dd></div>)}</dl></section>
          {meet ? <section className="rounded-3xl border border-[#e4e6f0] bg-white p-5"><h2 className="text-lg font-extrabold">How the night goes</h2><ol className="mt-3 list-decimal space-y-2 pl-5 text-[#3b4050]"><li>Come to the place on your night. It is open for you from 6 PM.</li><li>First bell at 9:15 PM. You sit with one person for 5 minutes.</li><li>Your phone rings, next person.</li><li>Tell us who you liked. If they liked you too, you both get the number.</li></ol></section> : null}
          <section className="rounded-3xl border border-[#e4e6f0] bg-white p-5"><h2 className="text-lg font-extrabold">Good to know</h2><ul className="mt-3 list-disc space-y-2 pl-5 text-[#3b4050]"><li>Pay by UPI inside WhatsApp. Your pass comes in the same chat.</li>{item?.ask ? <li>We confirm your place first. You pay only after that.</li> : null}<li>{meet ? "Full refund if we cancel or fewer than 4 people book." : "Full refund if the event is cancelled."}</li>{meet ? <li>Food and drinks are paid at the place.</li> : null}</ul></section>
        </div>
        <aside className="hidden lg:block"><div className="sticky top-32">{item ? <WhatsAppBooking item={item} plain /> : <Over />}</div></aside>
      </main>
      {item ? <BookBar price={price} date={item.nights?.[0]?.d.split(",")[0] ?? item.d ?? event.dateLabel} /> : null}
    </div>
  );
}
const Over = () => <p className="rounded-3xl border border-[#e4e6f0] bg-white p-5 text-center font-bold">Booking for this event is closed. <a className="text-[#5b3df5]" href="/events">See other events</a></p>;
