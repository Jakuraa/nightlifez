import { findLocationBySlug, formatInr } from "@nightlifez/shared";
import { getPublicShopItem } from "@/lib/publicCatalog";

/** Our own night in each of its cities. The first event of each city is the one people know: Speed Meets. */
const TOWNS = [
  { city: "bengaluru", name: "Bengaluru", slug: "speed-meets", at: [12.97, 77.59] }, { city: "chennai", name: "Chennai", slug: "speed-meets-chennai", at: [13.08, 80.27] },
  { city: "hyderabad", name: "Hyderabad", slug: "speed-meets-hyderabad", at: [17.38, 78.49] }, { city: "coimbatore", name: "Coimbatore", slug: "speed-meets-coimbatore", at: [11.02, 76.96] },
  { city: "kochi", name: "Kochi", slug: "speed-meets-kochi", at: [9.97, 76.28] }
] as const;
const far = (a: readonly number[], b: readonly number[]) => { const r = Math.PI / 180, x = Math.sin(((b[0]! - a[0]!) * r) / 2) ** 2 + Math.cos(a[0]! * r) * Math.cos(b[0]! * r) * Math.sin(((b[1]! - a[1]!) * r) / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); };
interface Night { city: string; name: string; slug: string; day: string; place: string; price: number; was: number; pic: string | null; km: number | null }
/** Only cities where a night can really be booked now. Nearest first when we know where the visitor's city is. */
async function nights(from: readonly number[] | null): Promise<Night[]> {
  const l = await Promise.all(TOWNS.map(async (t): Promise<Night | null> => { const it = await getPublicShopItem(t.slug), n = it?.nights?.find((x) => x.left > 0); return it && n ? { city: t.city, name: t.name, slug: t.slug, day: n.d.split(",")[0]!, place: n.v ?? "", price: n.p, was: it.was && it.was > n.p ? it.was : 0, pic: it.pic ? `https://pay.nightlifez.com/qr/${it.pic}-1.jpg` : null, km: from ? Math.round(far(from, t.at)) : null } : null; }));
  const ok = l.filter((x): x is Night => x !== null); return from ? ok.sort((a, b) => a.km! - b.km!) : ok;
}
const Row = ({ n, first }: { n: Night; first?: boolean }) => (
  <a href={`/events/${n.slug}`} className={`flex min-h-16 items-center justify-between gap-3 rounded-2xl px-4 py-2.5 ${first ? "bg-white text-[#111319]" : "bg-white/12 text-white ring-1 ring-white/25"}`}>
    <span className="min-w-0"><b className="block text-base leading-tight">{n.name}</b><span className={`block truncate text-xs ${first ? "text-[#5e6473]" : "text-white/80"}`}>{n.day}{n.place ? `, ${n.place}` : ""}</span></span>
    <span className="shrink-0 rounded-full bg-[#5b3df5] px-4 py-2 text-sm font-extrabold text-white">Book {formatInr(n.price)}</span>
  </a>
);
/** True for the cities where our own night runs. */
export const hasOwnNight = (city: string) => TOWNS.some((t) => t.city === city);
/** First screen of the home page and of our own cities: what it is, what it costs, and one tap to book in your city. */
export async function Tonight({ city }: { /** on a city page only that city's night */ city?: string }) {
  const l = (await nights(null)).filter((n) => !city || n.city === city); if (!l.length) return null;
  const a = l[0]!;
  return (
    <section aria-label="Speed Meets" className="mx-auto max-w-7xl px-3 pt-3 sm:px-6 sm:pt-6">
      <div className="relative isolate overflow-hidden rounded-3xl bg-[#111319] text-white">
        {a.pic ? <><link rel="preload" as="image" href={a.pic} fetchPriority="high" /><img src={a.pic} alt="" fetchPriority="high" className="absolute inset-0 -z-20 h-52 w-full object-cover object-[50%_25%] lg:h-full lg:w-3/5" /><div className="absolute inset-0 -z-10 bg-[linear-gradient(180deg,rgba(17,19,25,.05)_0,rgba(17,19,25,.3)_5.5rem,rgba(17,19,25,.86)_9.5rem,#111319_12.9rem)] lg:bg-[linear-gradient(90deg,rgba(17,19,25,.1)_0,rgba(17,19,25,.35)_35%,#111319_60%)]" /></> : null}
        <div className="p-4 pt-28 sm:p-8 sm:pt-32 lg:ml-auto lg:w-1/2 lg:pt-10">
          <h1 className="text-[1.7rem] font-extrabold leading-[1.1] tracking-tight sm:text-4xl">Meet someone new every 5 minutes</h1>
          <p className="mt-2 text-sm text-white/85 sm:text-base">Speed Meets, every evening. Come alone, it&apos;s made for that 😊</p>
          <p className="mt-2 text-sm font-bold">{a.was ? <><s className="font-semibold text-white/70"><span className="sr-only">Later price </span>{formatInr(a.was)}</s> <span className="text-lg font-extrabold">{formatInr(a.price)}</span> <span className="ml-1 rounded-lg bg-[#d9f7e6] px-2 py-1 text-[#0a6b3b]">Save {formatInr(a.was - a.price)}</span></> : <span className="text-lg font-extrabold">{formatInr(a.price)}</span>}</p>
          <div className="mt-3 grid gap-2">{l.map((n, i) => <Row key={n.slug} n={n} first={i === 0} />)}</div>
          <p className="mt-3 text-xs text-white/80">50-50 places for women and men. Full refund if the night doesn&apos;t run.</p>
        </div>
      </div>
    </section>
  );
}
/** A city without a night of ours: the closest nights, instead of an empty page. */
export async function Nearest({ slug, name }: { slug: string; name: string }) {
  const c = findLocationBySlug(slug), p = c?.parentSlug ? findLocationBySlug(c.parentSlug) : null, at = [c, p].find((x) => typeof x?.latitude === "number" && typeof x.longitude === "number"), l = await nights(at ? [at.latitude!, at.longitude!] : null);
  const ask = `https://wa.me/919360403302?text=${encodeURIComponent(`Hi, I would like a Speed Meets night in ${name}`)}`;
  return (
    <section className="overflow-hidden rounded-3xl bg-[#111319] p-5 text-white sm:p-8">
      <h1 className="text-2xl font-extrabold leading-tight tracking-tight">{l.length ? `The closest night to ${name}` : `Events near ${name}`}</h1>
      <p className="mt-2 text-sm text-white/85">Meet someone new every 5 minutes. Come alone, it&apos;s made for that 😊</p>
      {l.length ? <div className="mt-4 grid gap-2">{l.map((n, i) => <div key={n.slug}><Row n={n} first={i === 0} />{n.km !== null && i === 0 && n.km > 20 ? <p className="mt-1 px-1 text-xs text-white/75">About {n.km} km from {name}</p> : null}</div>)}</div> : null}
      <a href={ask} className="mt-4 grid min-h-12 place-items-center rounded-full bg-[#157f45] px-5 text-center font-bold text-white">I want this in {name}</a>
      <p className="mt-2 text-center text-xs text-white/75">Opens WhatsApp, so we know where to come next.</p>
    </section>
  );
}
