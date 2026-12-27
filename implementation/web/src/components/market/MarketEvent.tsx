import type { City, PulseEvent } from "@nightlifez/shared";
import { formatInr, getMinTierPrice } from "@nightlifez/shared";
import { AppHeader } from "@/components/AppHeader";
import type { ShopItem } from "@/lib/marketplace/bridge";
import type { Extras } from "@/lib/marketplace/events";
import type { Tags } from "@/lib/marketplace/links";
import { BookBar } from "./BookBar";
import { OrganiserTags } from "./OrganiserTags";
import { WhatsAppBooking } from "./WhatsAppBooking";

const HOW: [string, string][] = [["💬", "Sit with one person for 5 minutes"], ["🔔", "Your phone rings, a new person"], ["💜", "You both like each other? You both get the number"]];
/** The names our ads use. Every one of them is the same Speed Meets night. */
const clock = (s: string) => { const [h = 0, m = 0] = s.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`; };
const NAMES = ["Speed Meets", "Speed Strangers Affair", "Meet & Mingle", "Secret Relation", "Flirt & Connect"];
const card = "rounded-3xl border border-[#e4e6f0] bg-white p-5";

/** Event page when booking runs over WhatsApp: photo, what happens, and the booking form on one page. Shows only what we really know. */
export function MarketEvent({ event, address, item, cities, twins, tags, extras: x }: { extras?: (Extras & { refundText: string }) | null; event: PulseEvent; address: string; item: ShopItem | null; cities: City[]; /** the same night in the other cities */ twins: { city: string; slug: string }[]; /** the organiser's own ad tags */ tags?: Tags | null }) {
  const next = item?.nights?.find((n) => n.left > 0) ?? item?.nights?.[0];
  const price = next?.p ?? item?.price ?? getMinTierPrice(event.tiers), was = item?.was && item.was > price ? item.was : 0, meet = Boolean(item?.speed);
  const day = next?.d.split(",")[0] ?? item?.d ?? event.dateLabel;
  const facts: [string, string][] = [["When", item?.date ?? event.dateLabel], ...(x?.doors ? [["Doors", clock(x.doors)] as [string, string]] : []), ["Where", item?.place ?? address], ...(x?.dress ? [["Dress", x.dress] as [string, string]] : []), ["Age", "A 21+ night. Bring your ID."], ["By", event.organizerName]];
  const asked: [string, string][] = meet ? [
    ["Who will come?", "The places are 50-50: half for women, half for men. Every 5 minutes you sit with a new person."],
    ["Can I come alone?", "Yes, that is the best way 😊 You sit with someone from the first bell."],
    ["Where is it?", "At a known place. The name, address and map show when you choose your night."],
    ["How do I pay?", "By UPI inside WhatsApp. Your pass comes in the same chat, right after you pay."],
    ["Is my money safe?", "Yes. We run the night with 4 or more people. If it does not run, you get the full amount back."],
    ["Food and drinks?", "The full menu is there. Order what you like and pay the place directly."],
  ] : [
    ["How do I pay?", `By UPI inside WhatsApp.${item?.ask ? " We confirm your place first, and you pay only after that." : ""} Your pass comes in the same chat.`],
    ["Is my money safe?", "Yes. If the event is cancelled, you get the full amount back."],
    ...(x ? [["What if I can't come?", x.refundText] as [string, string]] : []), ...(x?.faq.map((f) => [f.q, f.a] as [string, string]) ?? []),
  ];
  const asks = (
          <section className={card}><h2 className="text-lg font-extrabold">People ask us</h2><div className="mt-2 divide-y divide-[#eef0f5]">{asked.map(([q, a], i) => <details key={q} open={i === 0} className="group py-1"><summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 font-bold [&::-webkit-details-marker]:hidden">{q}<span aria-hidden className="text-xl text-[#5b3df5] transition-transform group-open:rotate-45">+</span></summary><p className="pb-3 leading-relaxed text-[#3b4050]">{a}</p></details>)}</div></section>
  ), about = (
          <section className={card}><h2 className="text-lg font-extrabold">About</h2><p className="mt-2 whitespace-pre-line leading-relaxed text-[#3b4050]">{event.summary}</p>
            {x?.includes.length ? <><h3 className="mt-5 font-extrabold">Included</h3><ul className="mt-2 flex flex-wrap gap-2 text-sm font-semibold">{x.includes.map((i) => <li key={i} className="rounded-xl bg-[#e3f7ec] px-3 py-1.5 text-[#0a6b3b]">{i}</li>)}</ul></> : null}
            {x?.lineup.length ? <><h3 className="mt-5 font-extrabold">Line-up</h3><ul className="mt-2 grid gap-2 sm:grid-cols-2">{x.lineup.map((l) => <li key={l.name + l.role} className="rounded-2xl bg-[#f1eeff] px-4 py-3"><b className="block break-words">{l.name}</b>{l.role ? <span className="text-sm text-[#5e6473]">{l.role}</span> : null}</li>)}</ul></> : null}
            {x?.gallery.length ? <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3">{x.gallery.map((g) => <img key={g} src={`/api/media/${g}`} alt="" loading="lazy" className="aspect-square w-full rounded-2xl object-cover" />)}</div> : null}
            {x?.video || x?.map ? <div className="mt-5 flex flex-wrap gap-2">{x.video ? <a href={x.video} target="_blank" rel="noopener nofollow" className="inline-flex min-h-11 items-center rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">▶ Watch the video</a> : null}{x.map ? <a href={x.map} target="_blank" rel="noopener nofollow" className="inline-flex min-h-11 items-center rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">📍 Open map</a> : null}</div> : null}
            {x?.rules.length ? <><h3 className="mt-5 font-extrabold">House rules</h3><ul className="mt-2 list-disc space-y-1 pl-5 text-[#3b4050]">{x.rules.map((i) => <li key={i}>{i}</li>)}</ul></> : null}
            <dl className="mt-4 divide-y divide-[#eef0f5] border-t border-[#eef0f5] text-sm">{facts.map(([k, v]) => <div key={k} className="grid grid-cols-[4.5rem_1fr] gap-3 py-3"><dt className="font-bold text-[#5e6473]">{k}</dt><dd>{v}</dd></div>)}</dl>
            <a href="https://www.instagram.com/nightlifez_ai/" target="_blank" rel="noopener" className="mt-1 flex min-h-12 items-center font-bold text-[#5b3df5]">Follow @nightlifez_ai on Instagram</a></section>
  );
  return (
    <div className="min-h-screen pb-28 lg:pb-14">
      <AppHeader cities={cities} selectedCity={event.citySlug} />
      <main className="mx-auto grid max-w-5xl gap-4 px-3 py-3 sm:px-6 lg:grid-cols-[1fr_400px] lg:gap-5 lg:py-4">
        <div className="space-y-4 lg:space-y-5">
          <section className="overflow-hidden rounded-3xl border border-[#e4e6f0] bg-white">
            <img src={event.artworkUrl ?? "/art/evt-solstice.svg"} alt="" fetchPriority="high" className="aspect-[2/1] w-full object-cover object-[50%_25%] lg:aspect-[16/9]" />
            <div className="p-5">
              <h1 className="text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl">{event.title}</h1>
              {meet ? <p className="mt-1 text-lg font-bold leading-snug text-[#5b3df5]">Meet someone new every 5 minutes</p> : <p className="mt-1 font-bold text-[#5b3df5]">{item?.date ?? event.dateLabel}</p>}
              <p className="mt-2 text-[#3b4050]">{meet && next?.v ? <>📅 {day}, from 6 PM<br />📍 {next.v}, {item?.city ?? "Bengaluru"}</> : <>📍 {item?.place ?? address}</>}</p>
              <p className="mt-2 text-2xl font-extrabold tabular-nums">{was ? <s className="mr-2 text-lg font-bold text-[#5e6473]"><span className="sr-only">Later price </span>{formatInr(was)}</s> : null}{price && (item?.types?.length ?? 0) > 1 ? <span className="mr-1 text-base font-bold text-[#5e6473]">from</span> : null}{price ? formatInr(price) : (item?.types?.length ?? 0) > 1 ? "Free and paid" : "Free"}<span className="text-sm font-semibold text-[#5e6473]">{item?.unit ?? ""}</span>{was ? <span className="ml-2 inline-block rounded-lg bg-[#e3f7ec] px-2 py-1 align-middle text-sm font-bold text-[#0a7a43]">Save {formatInr(was - price)}</span> : null}</p>
              {meet ? <ul className="mt-4 flex flex-wrap gap-2 text-sm font-bold">{["50-50 places for women and men", "Come alone, it's made for that", "Full refund if the night doesn't run"].map((x) => <li key={x} className="rounded-xl bg-[#f1eeff] px-3 py-1.5 text-[#4a2fe0]">{x}</li>)}</ul> : null}
            </div>
          </section>
          {meet ? <section className={card}><h2 className="text-lg font-extrabold">How the night goes</h2><ol className="mt-3 space-y-3">{HOW.map(([i, t]) => <li key={t} className="flex items-center gap-3 font-semibold"><span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#f1eeff] text-xl">{i}</span>{t}</li>)}</ol><p className="mt-3 text-sm text-[#5e6473]">The place is open for you from 6 PM. First bell at 9:15 PM.</p></section> : null}
          <div className="lg:hidden"><div id="book" className="scroll-mt-28">{item ? <WhatsAppBooking item={item} plain /> : <Over />}</div></div>
          {meet && item ? <section className={card}>
            {item.theme && NAMES.includes(item.theme) ? <p className="text-[#3b4050]"><b>You are on the right page 😊</b> {NAMES.filter((n) => n !== item.theme).join(", ").replace(/, ([^,]*)$/, " and $1")} are all this same night, at the same price.</p> : null}
            {twins.length > 1 ? <nav aria-label="Your city" className="mt-3"><p className="text-sm font-bold">Your city</p><div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">{twins.map((t) => <a key={t.slug} href={`/events/${t.slug}`} aria-current={t.slug === item.slug ? "page" : undefined} className={`grid min-h-12 place-items-center rounded-xl border text-sm font-bold ${t.slug === item.slug ? "border-[#5b3df5] bg-[#ece8ff] text-[#4a2fe0]" : "border-[#d5d8e6]"}`}>{t.city}</a>)}</div></nav> : null}
          </section> : null}
          {meet ? <>{asks}{about}</> : <>{about}{asks}</>}
        </div>
        <aside className="hidden lg:block"><div className="sticky top-32">{item ? <WhatsAppBooking item={item} plain /> : <Over />}</div></aside>
      </main>
      {tags && (tags.meta || tags.google) ? <OrganiserTags tags={tags} name={event.title} price={price} by={event.organizerName} /> : null}
      {item ? <BookBar from={(item.types?.length ?? 0) > 1} price={price} was={was || undefined} date={day} /> : null}
    </div>
  );
}
const Over = () => <p className="rounded-3xl border border-[#e4e6f0] bg-white p-5 text-center font-bold">This one is done 🎉 <a className="text-[#5b3df5]" href="/events">See the next events</a></p>;
