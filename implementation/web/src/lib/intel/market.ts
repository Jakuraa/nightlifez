/** What others in the business make. Only published numbers, each with its source. */
export const CHECKED = "2026-12-28";
export interface Rival { name: string; what: string; year: string; numbers: string; learn: string; url: string }
export const RIVALS: Rival[] = [
  { name: "BookMyShow", what: "Biggest ticket company in India", year: "2024-25", numbers: "Revenue ₹1,831 crore, profit ₹192 crore. Live events ₹756 crore, up 66%.", learn: "About ₹10 of every ₹100 stay as profit. Ticket fees carry the profit, big shows alone do not.", url: "https://www.exchange4media.com/marketing-news/fy25-bookmyshow-boosts-ad-spend-by-21-151065.html" },
  { name: "District by Zomato", what: "Events, movies and dining in one app", year: "2025-26", numbers: "Revenue ₹973 crore, still making a loss.", learn: "They buy growth with money. You win with small groups, WhatsApp and local events they do not serve.", url: "https://inc42.com/features/kkr-backs-bookmyshow-as-live-entertainment-becomes-its-next-growth-engine" },
  { name: "Skillbox", what: "Music events and artists", year: "2024-25", numbers: "Revenue ₹29.9 crore, up 19% (from a company database).", learn: "A focused event company reaches this size with its own event brands.", url: "https://www.indianstartuptimes.com/?p=28820" },
  { name: "Townscript", what: "Tickets for organisers, owned by BookMyShow", year: "2026", numbers: "Takes 1.99% + ₹10 and 1.99% for the payment, buyers pay 2% more.", learn: "Organisers compare fees. Sell them more buyers, not only a page.", url: "https://www.ticketfairy.com/compare/ticketing/india" }
];
export interface Listing { slug: string; title: string; cat: string; city: string; day: string; price: number; /** NIGHTLIFEZ or an organiser of ours sells it, or it is only listed from outside */ side: "own" | "organiser" | "outside"; visitors: number; form: number; paid: number }
export interface Gap { cat: string; city: string; weekday: string; price: number; events: number; visitors: number; each: number; usual: number }
const WD = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"], median = (l: number[]) => (l.length ? [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)]! : 0);
export const weekday = (day: string) => WD[new Date(`${day}T00:00:00Z`).getUTCDay()]!;
/** Where many people look and few events exist. Judged only with enough visitors. */
export function gaps(list: Listing[], city: string | null = null): Gap[] {
  const l = city ? list.filter((e) => e.city === city) : list, seen = l.reduce((a, e) => a + e.visitors, 0), usual = l.length ? seen / l.length : 0, by = new Map<string, Listing[]>(); if (seen < 100) return [];
  for (const e of l) { const k = `${e.cat}|${e.city}`; by.set(k, [...(by.get(k) ?? []), e]); }
  return [...by.values()].map((g) => { const v = g.reduce((a, e) => a + e.visitors, 0), days = new Map<string, number>(); for (const e of g) days.set(weekday(e.day), (days.get(weekday(e.day)) ?? 0) + e.visitors + 5 * e.form + 20 * e.paid); return { cat: g[0]!.cat, city: g[0]!.city, weekday: [...days].sort((a, b) => b[1] - a[1])[0]![0], price: median(g.map((e) => e.price).filter(Boolean)), events: g.length, visitors: v, each: Math.round(v / g.length), usual: Math.round(usual) }; })
    .filter((g) => g.visitors >= 25 && g.each >= usual * 1.4).sort((a, b) => b.each - a.each).slice(0, 6);
}
export interface MarketDay { events: number; cities: Record<string, { n: number; mid: number }>; cats: Record<string, { n: number; mid: number }> }
export function marketOf(list: Listing[]): MarketDay {
  const cut = (f: (e: Listing) => string) => { const m: MarketDay["cities"] = {}; for (const k of new Set(list.map(f))) { const g = list.filter((e) => f(e) === k); m[k] = { n: g.length, mid: median(g.map((e) => e.price).filter(Boolean)) }; } return m; };
  return { events: list.length, cities: cut((e) => e.city), cats: cut((e) => e.cat) };
}
