/**
 * The events-list filters (category, text, date window, price, distance, locality) and sort,
 * as pure functions. The repository applies the core filters on the server; the cached /events
 * and /c/[city]/events pages apply the same function in the browser from the URL's query string,
 * so a filter change is a client-side re-render, never a server request.
 */
import { getMinTierPrice, type EventQueryInput, type PulseEvent } from "@nightlifez/shared";

export type EventListFilters = Pick<
  EventQueryInput,
  "category" | "q" | "dateWindow" | "maxPriceInr" | "maxDistanceKm" | "sort"
> & {
  locality?: string;
};

export interface EventListContext {
  eventLocalities?: Record<string, string>;
  favoriteCategories?: readonly string[];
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

const INDIAN_STATES_AND_REGIONS = new Set([
  "india",
  "karnataka",
  "maharashtra",
  "tamil nadu",
  "goa",
  "north goa",
  "south goa",
  "telangana",
  "kerala",
  "delhi",
  "new delhi",
  "uttar pradesh",
  "west bengal",
  "rajasthan",
  "gujarat",
  "punjab",
  "haryana",
  "andhra pradesh",
  "madhya pradesh",
  "bihar",
  "odisha",
  "assam",
  "chandigarh",
  "puducherry"
]);

export function slugifyLocality(label: string): string {
  return label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Extracts a concise neighbourhood / locality label from a formatted venue address
 * (e.g. "North Aerospace Corridor, Yelahanka, Bengaluru, Karnataka 560064" -> "Yelahanka").
 */
export function extractLocalityFromAddress(address: string | null | undefined, cityName?: string): string | null {
  if (!address || typeof address !== "string") return null;
  const parts = address
    .split(",")
    .map((p) => p.replace(/\b\d{6}\b/g, "").trim())
    .filter(Boolean);
  if (parts.length < 2) return null;

  const cityLower = cityName?.trim().toLowerCase() ?? "";
  const candidates = parts.filter((part) => {
    const low = part.toLowerCase();
    if (low === cityLower) return false;
    if (INDIAN_STATES_AND_REGIONS.has(low)) return false;
    return true;
  });

  if (candidates.length === 0) return null;
  // In standard Indian addresses the neighbourhood immediately precedes city/state.
  const picked = candidates[candidates.length - 1];
  return picked.length >= 2 && picked.length <= 40 ? picked : null;
}

/**
 * Conservative, stable ranking boost for signed-in users with optional interest preferences.
 * - Never hides any event.
 * - Preserves featured events above non-featured events.
 * - Within each group, moves matching categories ahead while preserving relative order.
 */
export function rankEventsByInterests(
  events: readonly PulseEvent[],
  favoriteCategories?: readonly string[]
): PulseEvent[] {
  if (!favoriteCategories || favoriteCategories.length === 0) return events.slice();
  const preferred = new Set(favoriteCategories.map((c) => c.trim().toLowerCase()).filter(Boolean));
  if (preferred.size === 0) return events.slice();

  return events
    .map((event, index) => ({
      event,
      index,
      featuredRank: event.isFeatured ? 1 : 0,
      interestRank: preferred.has(event.category.toLowerCase()) ? 1 : 0
    }))
    .sort((a, b) => {
      if (b.featuredRank !== a.featuredRank) return b.featuredRank - a.featuredRank;
      if (b.interestRank !== a.interestRank) return b.interestRank - a.interestRank;
      return a.index - b.index;
    })
    .map((entry) => entry.event);
}

/** Reads the list filters from a query string (the same names the old /events URLs used). */
export function parseEventListFilters(sp: URLSearchParams): EventListFilters {
  const num = (k: string) => {
    const n = Number(sp.get(k));
    return Number.isFinite(n) && n > 0 ? n : undefined;
  };
  const rawLocality = sp.get("locality")?.trim().toLowerCase() ?? "";
  return {
    category: (sp.get("category") || "all") as EventQueryInput["category"],
    dateWindow: (sp.get("dateWindow") || "all") as EventQueryInput["dateWindow"],
    maxPriceInr: num("maxPrice"),
    maxDistanceKm: num("maxDist"),
    locality: rawLocality && rawLocality !== "all" ? slugifyLocality(rawLocality) : undefined,
    sort: (sp.get("sort") || "featured") as EventQueryInput["sort"]
  };
}

export function applyEventListFilters(
  events: readonly PulseEvent[],
  query: EventListFilters,
  context?: EventListContext
): PulseEvent[] {
  let result = events.slice();
  if (query.category && query.category !== "all") {
    result = result.filter((e) => e.category === query.category);
  }
  if (query.locality && query.locality !== "all" && context?.eventLocalities) {
    const wanted = slugifyLocality(query.locality);
    result = result.filter((e) => {
      const label = context.eventLocalities?.[e.id];
      return Boolean(label && slugifyLocality(label) === wanted);
    });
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
    result = rankEventsByInterests(result, context?.favoriteCategories);
  }
  return result;
}
