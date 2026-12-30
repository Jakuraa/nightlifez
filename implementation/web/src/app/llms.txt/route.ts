import { formatInr, getMinTierPrice } from "@nightlifez/shared";
import { EVENT_CITY_NAMES } from "@/lib/cityNames";
import { getPublicCitiesAndEvents } from "@/lib/publicCatalog";
import { ABOUT, FAQ, SITE } from "@/lib/seo";

export const revalidate = 3600;
const cityName = (s: string) => EVENT_CITY_NAMES[s] ?? s.replace(/-/g, " ").replace(/\b[a-z]/g, (c) => c.toUpperCase());
/** For AI assistants: what this website is, and what is on, in plain text. Every line leads to the page with the current price. */
export async function GET() {
  const { events } = await getPublicCitiesAndEvents({}, { ttl: "city" }), now = Date.now(), l = events.filter((e) => !(Date.parse(e.endsAt || e.startsAt) < now)).sort((a, b) => a.startsAt.localeCompare(b.startsAt)), by = new Map<string, typeof l>(); for (const e of l) by.set(e.citySlug, [...(by.get(e.citySlug) ?? []), e]);
  const flat = (s: string) => s.replace(/[\r\n[\]()]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 140);
  const text = [`# NIGHTLIFEZ`, `> ${ABOUT}`, `## Pages`, `- [All events](${SITE}/events): every event on sale`, `- [Mates](${SITE}/mates): find a companion for a night, chat first, go together`, `- [How it works](${SITE}/how-it-works): booking, payment, refunds, selling tickets`, `- [Sell tickets](${SITE}/organiser/sell): for organisers, listing is free`, `- [Refunds](${SITE}/policies/refunds)`, `- [Contact](${SITE}/policies/contact)`, `## Questions and answers`, ...FAQ.map(([q, a]) => `### ${q}\n${a}`), `## Coming events`, `Prices and places change. The page of the event has the current ones.`,
    ...[...by].sort((a, b) => b[1].length - a[1].length).slice(0, 25).map(([c, x]) => `### ${cityName(c)}\n[All in ${cityName(c)}](${SITE}/c/${c}/events)\n${x.slice(0, 20).map((e) => `- [${flat(e.title)}](${SITE}/events/${e.slug}): ${flat(e.dateLabel)}, ${flat(e.venueName)}, from ${formatInr(getMinTierPrice(e.tiers))}`).join("\n")}`)].join("\n\n");
  return new Response(`${text}\n`, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}
