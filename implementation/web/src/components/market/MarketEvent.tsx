import { ReportButton } from "@/components/report/ReportButton";
import type { City, PulseEvent } from "@nightlifez/shared";
import { EVENT_CITY_NAMES } from "@/lib/cityNames";
import { formatInr, getMinTierPrice } from "@nightlifez/shared";
import { AppHeader } from "@/components/AppHeader";
import type { ShopItem } from "@/lib/marketplace/bridge";
import type { PublicExtras } from "@/lib/marketplace/events";
import { kindOf } from "@/lib/marketplace/kinds";
import type { Tags } from "@/lib/marketplace/links";
import { eventLd, ld } from "@/lib/seo";
import { AskToJoin } from "./AskToJoin";
import { BookBar } from "./BookBar";
import { OrganiserTags } from "./OrganiserTags";
import { Reserve } from "./Reserve";
import { VenueBlock } from "./VenueBlock";
import { MatesSpot } from "@/components/mates/Teaser";
import { WhatsAppBooking } from "./WhatsAppBooking";

const HOW: [string, string][] = [["💬", "Sit with one person for 5 minutes"], ["🔔", "Your phone rings, a new person"], ["💜", "You both like each other? You both get the number"]];
/** The names our ads use. Every one of them is the same Speed Meets night. */
const clock = (s: string) => { const [h = 0, m = 0] = s.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`; };
const NAMES = ["Speed Meets", "Speed Strangers Affair", "Meet & Mingle", "Secret Relation", "Flirt & Connect"];
const card = "rounded-3xl border border-[#e4e6f0] bg-white p-5";

/** Event page when booking runs over WhatsApp: photo, what happens, and the booking form on one page. Shows only what we really know. */
export function MarketEvent({ event, address, item, cities, twins, tags, extras: x }: { extras?: PublicExtras | null; event: PulseEvent; address: string; item: ShopItem | null; cities: City[]; /** the same night in the other cities */ twins: { city: string; slug: string }[]; /** the organiser's own ad tags */ tags?: Tags | null }) {
  const next = item?.nights?.find((n) => n.left > 0) ?? item?.nights?.[0];
  const price = next?.p ?? item?.price ?? getMinTierPrice(event.tiers), walk = x?.walkin.length ? x.walkin.find((t) => t.now === price) ?? (x.walkin.length === (item?.types?.length ?? 1) ? [...x.walkin].sort((a, b) => a.now - b.now)[0] : undefined) : undefined, was = item?.was && item.was > price ? item.was : walk?.now === price ? walk.door : 0, meet = Boolean(item?.speed);
  const day = next?.d.split(",")[0] ?? item?.d ?? event.dateLabel;
  const kind = kindOf(x?.kind), missing = x?.minGuests ? Math.max(0, x.minGuests - x.going) : 0, phone = x?.phone ?? "", which = { event: undefined, class: undefined, call: "Which time?", member: "Which membership?", guide: undefined }[kind.id];
  const facts: [string, string][] = [["When", (x ? null : item?.date) ?? event.dateLabel], ...(x?.doors ? [["Doors", clock(x.doors)] as [string, string]] : []), ["Where", x?.online ? "Online. The link comes with your pass." : item?.place ?? address], ...(x?.pickups.length ? [["Pickup", x.pickups.map((q) => `${q.place}${q.time ? `, ${clock(q.time)}` : ""}`).join(" · ")] as [string, string]] : []), ...(x?.daily && kind.id !== "member" ? [["Entry", "Your pass works once on each day."] as [string, string]] : []), ...(x?.dress ? [["Dress", x.dress] as [string, string]] : []), ["Age", x ? (x.online ? "For people from 21 up." : "For people from 21 up. Bring your ID.") : "A 21+ night. Bring your ID."], ["By", event.organizerName]];
  const asked: [string, string][] = meet ? [
    ["Who will come?", "The places are 50-50: half for women, half for men. Every 5 minutes you sit with a new person."],
    ["Can I come alone?", "Yes, that is the best way 😊 You sit with someone from the first bell."],
    ["Where is it?", "At a known place. The name, address and map show when you choose your night."],
    ["How do I pay?", "By UPI inside WhatsApp. Your pass comes in the same chat, right after you pay."],
    ["Is my money safe?", "Yes. We run the night with 4 or more people. If it does not run, you get the full amount back."],
    ["Food and drinks?", "The full menu is there. Order what you like and pay the place directly."],
  ] : [
    ...(x?.reserve.on ? [["Can I pay at the venue?", "Yes. Reserve here and wait for the yes of the organiser. A ticket is safer: your place is sure as soon as you pay."] as [string, string]] : []),
    ["How do I pay?", `By UPI inside WhatsApp.${item?.ask ? " We confirm your place first, and you pay only after that." : ""} Your pass comes in the same chat.`],
    ["Is my money safe?", x?.minGuests ? `Yes. It runs with ${x.minGuests} or more people. If it does not run, you get the full amount back.` : "Yes. If the event is cancelled, you get the full amount back."],
    ...(phone ? [["Can I pay the organiser directly?", "Please pay only here. A payment outside NIGHTLIFEZ has no pass and no refund."] as [string, string]] : []),
    ...(x ? [["What if I can't come?", x.refundText] as [string, string]] : []), ...(x?.faq.map((f) => [f.q, f.a] as [string, string]) ?? []),
  ];
  // "who is going" needs one night at one place
  const mates = Boolean(item && !meet && !item.pass && !item.test && !item.theme && (item.nights?.length ?? 0) <= 1 && !x?.online && !x?.approve && x?.crew !== false && (kind.id === "event" || kind.id === "class"));
  const asks = (
          <section className={card}><h2 className="text-lg font-extrabold">People ask us</h2><div className="mt-2 divide-y divide-[#eef0f5]">{asked.map(([q, a], i) => <details key={q} open={i === 0} className="group py-1"><summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 font-bold [&::-webkit-details-marker]:hidden">{q}<span aria-hidden className="text-xl text-[#1f4fe0] transition-transform group-open:rotate-45">+</span></summary><p className="pb-3 leading-relaxed text-[#3b4050]">{a}</p></details>)}</div></section>
  ), about = (
          <section className={card}><h2 className="text-lg font-extrabold">About</h2><p className="mt-2 whitespace-pre-line leading-relaxed text-[#3b4050]">{event.summary}</p>
            {x?.includes.length ? <><h3 className="mt-5 font-extrabold">Included</h3><ul className="mt-2 flex flex-wrap gap-2 text-sm font-semibold">{x.includes.map((i) => <li key={i} className="rounded-xl bg-[#e3f7ec] px-3 py-1.5 text-[#0a6b3b]">{i}</li>)}</ul></> : null}
            {x?.lineup.length ? <><h3 className="mt-5 font-extrabold">Line-up</h3><ul className="mt-2 grid gap-2 sm:grid-cols-2">{x.lineup.map((l) => <li key={l.name + l.role} className="rounded-2xl bg-[#f1f5ff] px-4 py-3"><b className="block break-words">{l.name}</b>{l.role ? <span className="text-sm text-[#5e6473]">{l.role}</span> : null}</li>)}</ul></> : null}
            {x?.gallery.length ? <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3">{x.gallery.map((g) => <img key={g} src={`/api/media/${g}`} alt="" loading="lazy" className="aspect-[3/2] w-full rounded-2xl object-cover" />)}</div> : null}
            {x?.video || x?.map ? <div className="mt-5 flex flex-wrap gap-2">{x.video ? <a href={x.video} target="_blank" rel="noopener nofollow" className="inline-flex min-h-11 items-center rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">▶ Watch the video</a> : null}{x.map ? <a href={x.map} target="_blank" rel="noopener nofollow" className="inline-flex min-h-11 items-center rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">📍 Open map</a> : null}</div> : null}
            {x?.rules.length ? <><h3 className="mt-5 font-extrabold">House rules</h3><ul className="mt-2 list-disc space-y-1 pl-5 text-[#3b4050]">{x.rules.map((i) => <li key={i}>{i}</li>)}</ul></> : null}
            <dl className="mt-4 divide-y divide-[#eef0f5] border-t border-[#eef0f5] text-sm">{facts.map(([k, v]) => <div key={k} className="grid grid-cols-[4.5rem_1fr] gap-3 py-3"><dt className="font-bold text-[#5e6473]">{k}</dt><dd>{v}{k === "Where" && !x?.online && !meet && v ? <a className="ml-2 inline-block font-bold text-[#1f4fe0]" target="_blank" rel="noopener" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(v.includes(",") ? v : `${v}, ${EVENT_CITY_NAMES[event.citySlug] ?? ""}`)}`}>Open map</a> : null}</dd></div>)}</dl>
            {x ? null : <a href="https://www.instagram.com/nightlifez_ai/" target="_blank" rel="noopener" className="mt-1 flex min-h-12 items-center font-bold text-[#1f4fe0]">Follow @nightlifez_ai on Instagram</a>}</section>
  ), org = x ? (
          <section aria-label="The organiser" className={card}>
            <div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><p className="text-sm text-[#5e6473]">Organised by</p><h2 className="break-words text-lg font-extrabold"><a href={`/o/${x.org.slug}`} className="hover:underline">{x.org.name}</a></h2></div>{x.org.checked ? <span className="rounded-xl bg-[#e3f7ec] px-3 py-1.5 text-sm font-bold text-[#0a6b3b]">✓ Checked by NIGHTLIFEZ</span> : null}</div>
            {phone ? <><p className="mt-3 text-[#3b4050]">Do you have a question first? Call and ask.</p><a href={`tel:+91${phone}`} className="mt-3 flex min-h-13 items-center justify-center gap-2 rounded-full border-2 border-[#1f4fe0] px-5 py-3 font-bold text-[#173bb0]"><svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden="true"><path d="M6.6 10.8a15 15 0 006.6 6.6l2.2-2.2a1 1 0 011-.25 11.4 11.4 0 003.6.57 1 1 0 011 1V20a1 1 0 01-1 1A17 17 0 013 4a1 1 0 011-1h3.500a1 1 0 011 1c0 1.25.2 2.45.57 3.57a1 1 0 01-.25 1z" /></svg>Call {phone.slice(0, 5)} {phone.slice(5)}</a></> : null}
            <div className="mt-3 flex flex-wrap gap-2 text-sm font-bold"><a href={`/o/${x.org.slug}`} className="inline-flex min-h-11 items-center rounded-full border border-[#d5d8e6] px-4">{x.org.events > 1 ? `All ${x.org.events} events` : "About the organiser"}</a>{x.org.instagram ? <a href={`https://www.instagram.com/${x.org.instagram}/`} target="_blank" rel="noopener nofollow" className="inline-flex min-h-11 items-center rounded-full border border-[#d5d8e6] px-4">@{x.org.instagram}</a> : null}</div>
            <p className="mt-3 rounded-2xl bg-[#fff8e8] p-3 text-sm text-[#6b4700]"><b>Pay only here.</b> Your pass and your refund come from NIGHTLIFEZ. Money sent to a personal number is not covered.</p></section>
  ) : null, book = item ? (x?.approve ? <AskToJoin item={item} by={event.organizerName} which={which} /> : <div className="space-y-3"><WhatsAppBooking item={item} plain which={which} />{x?.reserve.on && !x.online ? <Reserve slug={item.slug} by={event.organizerName} max={x.reserve.max} note={x.reserve.note} save={x.walkin[0]} /> : null}</div>) : <Over photos={x?.photosLink} />;
  const facts4 = x?.noindex || x?.unlisted ? null : eventLd(event, { address, city: EVENT_CITY_NAMES[event.citySlug] ?? event.citySlug, price, online: Boolean(x?.online), soldOut: Boolean(item && (item.nights ? item.nights.every((n) => n.left < 1) : item.left !== undefined && item.left < 1)) });
  return (
    <div className="min-h-screen pb-28 lg:pb-14">
      {facts4 ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ld(facts4) }} /> : null}
      <AppHeader cities={cities} selectedCity={event.citySlug} />
      <main className="mx-auto grid max-w-5xl gap-4 px-3 py-3 sm:px-6 lg:grid-cols-[1fr_400px] lg:gap-5 lg:py-4">
        <div className="space-y-4 lg:space-y-5">
          <section className="overflow-hidden rounded-3xl border border-[#e4e6f0] bg-white">
            <img src={event.artworkUrl ?? "/art/evt-solstice.svg"} alt="" fetchPriority="high" className={x ? "aspect-[3/2] w-full object-cover lg:aspect-[16/9]" : "aspect-[2/1] w-full object-cover object-[50%_25%] lg:aspect-[16/9]"} />
            <div className="p-5">
              <h1 className="text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl">{event.title}</h1>
              {meet ? <p className="mt-1 text-lg font-bold leading-snug text-[#1f4fe0]">Meet someone new every 5 minutes</p> : <p className="mt-1 font-bold text-[#1f4fe0]">{(x ? null : item?.date) ?? event.dateLabel}</p>}
              <p className="mt-2 text-[#3b4050]">{meet && next?.v ? <>📅 {day}, from 6 PM<br />📍 {next.v}, {item?.city ?? "Bengaluru"}</> : x?.online ? <>💻 Online</> : <>📍 {item?.place ?? address}</>}</p>
              <p className="mt-2 text-2xl font-extrabold tabular-nums">{was ? <s className="mr-2 text-lg font-bold text-[#5e6473]"><span className="sr-only">{walk ? "Price at the door " : "Later price "}</span>{formatInr(was)}</s> : null}{price && (item?.types?.length ?? 0) > 1 ? <span className="mr-1 text-base font-bold text-[#5e6473]">from</span> : null}{price ? formatInr(price) : (item?.types?.length ?? 0) > 1 ? "Free and paid" : "Free"}<span className="text-sm font-semibold text-[#5e6473]">{item?.unit ?? ""}</span>{was ? <span className="ml-2 inline-block rounded-lg bg-[#e3f7ec] px-2 py-1 align-middle text-sm font-bold text-[#0a7a43]">Save {formatInr(was - price)}</span> : null}</p>
              {walk ? <p className="mt-1 text-sm font-semibold text-[#3b4050]">{formatInr(walk.door)} at the door. Book here and pay {formatInr(walk.now)}.</p> : x?.walkin.length ? <p className="mt-1 text-sm font-semibold text-[#3b4050]">Cheaper here than at the door: save up to {formatInr(Math.max(...x.walkin.map((t) => t.door - t.now)))}.</p> : null}
              {x?.rests.length ? <p className="mt-2 text-sm font-semibold text-[#3b4050]">{x.rests.length === 1 && (item?.types?.length ?? 1) <= 1 ? `You pay ${formatInr(x.rests[0]!.now)} now and ${formatInr(x.rests[0]!.rest)} at the venue.` : "For some tickets you pay a part now and the rest at the venue."}</p> : null}
              {x && (kind.id !== "event" || x.online || missing || (x.showCount && x.going >= 5) || x.balance) ? <ul className="mt-4 flex flex-wrap gap-2 text-sm font-bold">{[kind.id !== "event" ? kind.name : "", x.online ? "Online" : "", x.showCount && x.going >= 5 ? `${x.going} people are coming` : "", missing ? `${missing} more ${missing === 1 ? "person" : "people"} needed to run it` : "", x.balance ? "Balanced: women and men" : ""].filter(Boolean).map((t) => <li key={t} className="rounded-xl bg-[#f1f5ff] px-3 py-1.5 text-[#173bb0]">{t}</li>)}</ul> : null}
              {meet ? <ul className="mt-4 flex flex-wrap gap-2 text-sm font-bold">{["50-50 places for women and men", "Come alone, it's made for that", "Full refund if the night doesn't run"].map((x) => <li key={x} className="rounded-xl bg-[#f1f5ff] px-3 py-1.5 text-[#173bb0]">{x}</li>)}</ul> : null}
            </div>
          </section>
          {meet ? <section className={card}><h2 className="text-lg font-extrabold">How the night goes</h2><ol className="mt-3 space-y-3">{HOW.map(([i, t]) => <li key={t} className="flex items-center gap-3 font-semibold"><span aria-hidden className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#f1f5ff] text-xl">{i}</span>{t}</li>)}</ol><p className="mt-3 text-sm text-[#5e6473]">The place is open for you from 6 PM. First bell at 9:15 PM.</p></section> : null}
          <div className="lg:hidden"><div id="book" className="scroll-mt-28">{book}</div></div>
          {mates ? <MatesSpot slug={event.slug} title={event.title} /> : null}
          {org ? <div className="lg:hidden">{org}</div> : null}
          {meet && item ? <section className={card}>
            {item.theme && NAMES.includes(item.theme) ? <p className="text-[#3b4050]"><b>You are on the right page 😊</b> {NAMES.filter((n) => n !== item.theme).join(", ").replace(/, ([^,]*)$/, " and $1")} are all this same night, at the same price.</p> : null}
            {twins.length > 1 ? <nav aria-label="Your city" className="mt-3"><p className="text-sm font-bold">Your city</p><div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">{twins.map((t) => <a key={t.slug} href={`/events/${t.slug}`} aria-current={t.slug === item.slug ? "page" : undefined} className={`grid min-h-12 place-items-center rounded-xl border text-sm font-bold ${t.slug === item.slug ? "border-[#1f4fe0] bg-[#e3ebff] text-[#173bb0]" : "border-[#d5d8e6]"}`}>{t.city}</a>)}</div></nav> : null}
          </section> : null}
          {meet ? <>{asks}{about}</> : <>{about}{x?.spot ? <VenueBlock v={x.spot} title={`The place: ${event.venueName}`} /> : null}{asks}</>}
          <p className="px-1"><ReportButton ask={{ kind: "spam", event: event.slug, stage: event.title, title: "Report this event" }}>Is something wrong with this event? Report it</ReportButton></p>
        </div>
        <aside className="hidden lg:block"><div className="sticky top-32 space-y-4">{book}{org}</div></aside>
      </main>
      {tags && (tags.meta || tags.google) ? <OrganiserTags tags={tags} name={event.title} price={price} by={event.organizerName} /> : null}
      {item ? <BookBar label={x?.approve ? "Ask to join" : undefined} from={(item.types?.length ?? 0) > 1} price={price} was={was || undefined} date={x ? event.dateLabel : day} /> : null}
    </div>
  );
}
const Over = ({ photos }: { photos?: string }) => <div className="rounded-3xl border border-[#e4e6f0] bg-white p-5 text-center font-bold"><p>This one is done 🎉 <a className="text-[#1f4fe0]" href="/events">See the next events</a></p>{photos ? <a href={photos} target="_blank" rel="noopener nofollow" className="mt-4 block rounded-full nlz-rgb px-5 py-3.5 text-white">See the photos</a> : null}</div>;
