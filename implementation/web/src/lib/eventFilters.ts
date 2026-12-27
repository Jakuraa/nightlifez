/**
 * The events-list filters (category, text, date window, price, distance) and sort, as a pure
 * function. The repository applies it on the server; the cached /events and /c/[city]/events
 * pages apply the same function in the browser from the URL's query string, so a filter
 * change is a client-side re-render, never a server request.
 */
import { getMinTierPrice, type EventQueryInput, type PulseEvent } from "@nightlifez/shared";

export type EventListFilters = Pick<EventQueryInput, "category" | "q" | "dateWindow" | "maxPriceInr" | "maxDistanceKm" | "sort"> & {
  /** Indian dates, YYYY-MM-DD */
  from?: string; to?: string;
  time?: string; minPriceInr?: number; free?: boolean;
  /** the finer category, the kind of listing, city, organiser */
  tag?: string; listing?: string; inCity?: string; by?: string; online?: boolean;
};
export const TIMES: readonly [string, string, number, number][] = [["morning", "Morning", 5, 12], ["day", "Afternoon", 12, 17], ["evening", "Evening", 17, 21], ["night", "Night", 21, 29]];
const IST = 330 * 6e4, DAY = 864e5, dayOf = (ms: number) => new Date(ms + IST).toISOString().slice(0, 10);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** First and last Indian day of an event. A night that ends at 2 AM belongs to the evening before. Our own nights repeat, so their label says how long. */
export function eventDays(e: Pick<PulseEvent, "startsAt" | "endsAt" | "dateLabel">): [string, string] {
  const a = dayOf(Date.parse(e.startsAt)), end = Date.parse(e.endsAt), b = Number.isFinite(end) ? dayOf(end - 6 * 36e5) : a;
  if (/^every night/i.test(e.dateLabel)) return [a, "9999-12-31"];
  const m = / to \w{3} (\d{1,2}) (\w{3})$/.exec(e.dateLabel), mo = m ? MONTHS.indexOf(m[2]!) : -1;
  if (m && mo >= 0) { const y = Number(a.slice(0, 4)), last = (year: number) => `${year}-${String(mo + 1).padStart(2, "0")}-${m[1]!.padStart(2, "0")}`; return [a, last(y) < a ? last(y + 1) : last(y)]; }
  return [a, b < a ? a : b];
}
/** Today, tomorrow and the coming (or running) Friday to Sunday, as Indian dates. */
export function dateWindow(key: string | undefined, now = Date.now()): [string, string] | null {
  if (key === "today") return [dayOf(now), dayOf(now)];
  if (key === "tomorrow") return [dayOf(now + DAY), dayOf(now + DAY)];
  if (key === "week") return [dayOf(now), dayOf(now + 6 * DAY)];
  if (key === "weekend") { const d = new Date(now + IST).getUTCDay(), to = (7 - d) % 7, from = Math.max(0, to - 2); return [dayOf(now + from * DAY), dayOf(now + to * DAY)]; }
  return null;
}

export const EVENT_CATEGORY_FILTERS = [
  { key: "all", label: "All Events" },
  { key: "concerts", label: "Concerts" },
  { key: "parties", label: "Parties" },
  { key: "festivals", label: "Festivals" },
  { key: "nightlife", label: "Nightlife" },
  { key: "comedy", label: "Comedy" },
  { key: "music", label: "Music" },
  { key: "sports", label: "Sports" },
  { key: "workshops", label: "Workshops" },
  { key: "meetups", label: "Meetups" },
  { key: "experiences", label: "Experiences" }
] as const;

/** Reads the list filters from a query string (the same names the old /events URLs used). */
export function parseEventListFilters(sp: URLSearchParams): EventListFilters {
  const num = (k: string) => {
    const n = Number(sp.get(k));
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const day = (k: string) => (/^\d{4}-\d\d-\d\d$/.test(sp.get(k) ?? "") ? sp.get(k)! : undefined), word = (k: string) => sp.get(k)?.slice(0, 80) || undefined;
  return {
    category: (sp.get("category") || "all") as EventQueryInput["category"],
    dateWindow: (sp.get("dateWindow") || "all") as EventQueryInput["dateWindow"],
    maxPriceInr: num("maxPrice"),
    maxDistanceKm: num("maxDist"), minPriceInr: num("minPrice"), free: sp.get("free") === "1" || undefined,
    q: word("find"), from: day("from"), to: day("to"), time: word("time"), tag: word("tag"), listing: word("type"), inCity: word("in"), by: word("by"), online: sp.get("online") === "1" || undefined,
    sort: (sp.get("sort") || "featured") as EventQueryInput["sort"]
  };
}

export function applyEventListFilters(events: readonly PulseEvent[], query: EventListFilters): PulseEvent[] {
  let result = events.slice();
  if (query.category && query.category !== "all") {
    result = result.filter((e) => e.category === query.category);
  }
  if (query.q && query.q.trim().length > 0) {
    const needle = query.q.trim().toLowerCase();
    result = result.filter(
      (e) =>
        e.title.toLowerCase().includes(needle) ||
        e.venueName.toLowerCase().includes(needle) ||
        e.organizerName.toLowerCase().includes(needle) ||
        e.summary.toLowerCase().includes(needle) ||
        e.category.toLowerCase().includes(needle) ||
        e.lineup.some((a) => a.name.toLowerCase().includes(needle))
    );
  }
  const win = query.from || query.to ? [query.from ?? "0000", query.to ?? "9999"] : dateWindow(query.dateWindow as string | undefined);
  if (win) result = result.filter((e) => { const [a, b] = eventDays(e); return a <= win[1]! && b >= win[0]!; });
  if (query.time) { const t = TIMES.find((x) => x[0] === query.time); if (t) result = result.filter((e) => { const h = new Date(Date.parse(e.startsAt) + IST).getUTCHours(), k = h < 5 ? h + 24 : h; return k >= t[2] && k < t[3]; }); }
  if (query.tag) result = result.filter((e) => e.tag === query.tag);
  if (query.listing) result = result.filter((e) => (e.listing ?? "event") === query.listing);
  if (query.inCity) result = result.filter((e) => e.citySlug === query.inCity);
  if (query.by) result = result.filter((e) => e.organizerName === query.by);
  if (query.online) result = result.filter((e) => e.online);
  // an event without prices on the list cannot be called free
  if (query.free) result = result.filter((e) => e.tiers.some((t) => t.priceInr === 0));
  if (query.minPriceInr) result = result.filter((e) => getMinTierPrice(e.tiers) >= query.minPriceInr!);
  if (query.maxPriceInr) {
    result = result.filter((e) => getMinTierPrice(e.tiers) <= query.maxPriceInr!);
  }
  if (query.maxDistanceKm) {
    result = result.filter((e) => (e.distanceKm ?? 5) <= query.maxDistanceKm!);
  }
  if (query.sort === "price_asc") {
    result.sort((a, b) => getMinTierPrice(a.tiers) - getMinTierPrice(b.tiers));
  } else if (query.sort === "price_desc") {
    result.sort((a, b) => getMinTierPrice(b.tiers) - getMinTierPrice(a.tiers));
  } else if (query.sort === "date_asc") {
    result.sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime());
  } else {
    result.sort((a, b) => Number(b.isFeatured) - Number(a.isFeatured));
  }
  return result;
}
