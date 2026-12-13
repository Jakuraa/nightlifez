/**
 * The events-list filters (category, text, date window, price, distance) and sort, as a pure
 * function. The repository applies it on the server; the cached /events and /c/[city]/events
 * pages apply the same function in the browser from the URL's query string, so a filter
 * change is a client-side re-render, never a server request.
 */
import { getMinTierPrice, type EventQueryInput, type PulseEvent } from "@nightlifez/shared";

export type EventListFilters = Pick<EventQueryInput, "category" | "q" | "dateWindow" | "maxPriceInr" | "maxDistanceKm" | "sort">;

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
  return {
    category: (sp.get("category") || "all") as EventQueryInput["category"],
    dateWindow: (sp.get("dateWindow") || "all") as EventQueryInput["dateWindow"],
    maxPriceInr: num("maxPrice"),
    maxDistanceKm: num("maxDist"),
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
        e.summary.toLowerCase().includes(needle) ||
        e.category.toLowerCase().includes(needle) ||
        e.lineup.some((a) => a.name.toLowerCase().includes(needle))
    );
  }
  if (query.dateWindow === "weekend") {
    result = result.filter((e) => {
      const day = new Date(e.startsAt).getUTCDay();
      return day === 0 || day === 6 || day === 5;
    });
  } else if (query.dateWindow === "today") {
    result = result.slice(0, 2);
  } else if (query.dateWindow === "tomorrow") {
    result = result.slice(1, 4);
  }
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
