"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import { EVENT_CITY_NAMES } from "@/lib/cityNames";
import type { PulseEvent } from "@nightlifez/shared";
import { EmptyState } from "@/components/DiscoveryCards";
import { EventCard } from "@/components/EventCard";
import { Panel } from "@/components/ui/Panel";
import { applyEventListFilters, EVENT_CATEGORY_FILTERS, parseEventListFilters, TIMES } from "@/lib/eventFilters";
import { categoryOf, KINDS } from "@/lib/marketplace/kinds";

const SORTS = [["featured", "Best first"], ["date_asc", "Soonest first"], ["price_asc", "Lowest price first"], ["price_desc", "Highest price first"]] as const;
const DATES = [["all", "Any date"], ["today", "Today"], ["tomorrow", "Tomorrow"], ["weekend", "This weekend"], ["week", "Next 7 days"]] as const;
const PRICES: [string, Record<string, string>][] = [["Any price", {}], ["Free", { free: "1" }], ["Under ₹500", { maxPrice: "500" }], ["Under ₹1,000", { maxPrice: "1000" }], ["Under ₹2,000", { maxPrice: "2000" }], ["₹2,000 and more", { minPrice: "2000" }]];
const DEFAULTS: Record<string, string> = { category: "all", dateWindow: "all", sort: "featured" };
/** everything that counts as a filter; the sort does not */
const KEYS = ["category", "dateWindow", "from", "to", "time", "free", "minPrice", "maxPrice", "maxDist", "tag", "type", "in", "by", "online", "find"];
const nice = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const pill = (on: boolean) => `inline-flex min-h-10 shrink-0 items-center rounded-full border px-4 text-sm font-bold ${on ? "border-[#111319] bg-[#111319] text-white" : "border-[#d9dce8] bg-white text-[#111319] hover:border-[#a01aa6]"}`;
const box = "mt-1 min-h-11 w-full rounded-xl border border-[#d5d8e6] bg-white px-3 text-base font-medium";

/**
 * Filters and sorts the city's events in the browser. The page HTML is cached and holds every
 * event; a filter is a query-string change made with history.pushState (Next keeps
 * useSearchParams in step), so it never requests the server. Links keep real hrefs for
 * crawlers and new tabs.
 */
export function EventsBrowser({ events }: { events: PulseEvent[] }) {
  const sp = useSearchParams(), pathname = usePathname() || "/events", [open, setOpen] = useState(false), [today, setToday] = useState("");
  useEffect(() => setToday(new Date(Date.now() + 330 * 6e4).toISOString().slice(0, 10)), []);
  const filters = useMemo(() => parseEventListFilters(new URLSearchParams(sp.toString())), [sp]);
  const visible = useMemo(() => applyEventListFilters(events, filters), [events, filters]);
  const current = (k: string) => sp.get(k) ?? DEFAULTS[k] ?? "", on = KEYS.filter((k) => sp.get(k) && sp.get(k) !== DEFAULTS[k]);
  // only choices that lead somewhere
  const has = useMemo(() => { const list = (f: (e: PulseEvent) => string | undefined) => { const m = new Map<string, number>(); for (const e of events) { const v = f(e); if (v) m.set(v, (m.get(v) ?? 0) + 1); } return [...m].sort((a, b) => b[1] - a[1]); }; return { cat: new Set<string>(events.map((e) => e.category)), tag: list((e) => (categoryOf(e.tag) ? e.tag : undefined)), type: list((e) => e.listing ?? "event"), city: list((e) => e.citySlug), by: list((e) => e.organizerName), online: events.some((e) => e.online) }; }, [events]);

  function href(overrides: Record<string, string>) {
    const next = new URLSearchParams(sp.toString());
    next.delete("city");
    for (const [k, v] of Object.entries(overrides)) {
      if (!v || v === DEFAULTS[k]) next.delete(k);
      else next.set(k, v);
    }
    const qs = next.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }
  const go = (overrides: Record<string, string>, replace = false) => window.history[replace ? "replaceState" : "pushState"](null, "", href(overrides));
  const chip = (key: string, to: Record<string, string>, active: boolean, children: ReactNode) => { const target = href(to); return (
    <a key={key} href={target} rel="nofollow" aria-current={active ? "true" : undefined} className={pill(active)} onClick={(e: MouseEvent<HTMLAnchorElement>) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); window.history.pushState(null, "", target); }}>{children}</a>); };
  const city = (id: string) => EVENT_CITY_NAMES[id] ?? id.replace(/-/g, " ").replace(/\b[a-z]/g, (x) => x.toUpperCase()), none = Object.fromEntries(KEYS.map((k) => [k, ""]));
  const text: Record<string, (v: string) => string> = { category: (v) => EVENT_CATEGORY_FILTERS.find((c) => c.key === v)?.label ?? v, dateWindow: (v) => DATES.find(([k]) => k === v)?.[1] ?? v, from: (v) => `From ${nice(v)}`, to: (v) => `Until ${nice(v)}`, time: (v) => TIMES.find(([k]) => k === v)?.[1] ?? v, free: () => "Free", minPrice: (v) => `From ₹${Number(v).toLocaleString("en-IN")}`, maxPrice: (v) => `Under ₹${Number(v).toLocaleString("en-IN")}`, maxDist: (v) => `Within ${v} km`, tag: (v) => categoryOf(v)?.label ?? v, type: (v) => KINDS.find((k) => k.id === v)?.name ?? v, in: city, by: (v) => `By ${v}`, online: () => "Online", find: (v) => `“${v}”` };
  const pick = (label: string, key: string, options: [string, string][]) => <label className="text-sm font-bold">{label}<select className={box} value={sp.get(key) ?? ""} onChange={(e) => go({ [key]: e.target.value })}><option value="">All</option>{options.map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>;

  return (
    <>
      <div className="space-y-3" data-testid="event-filters">
        <div className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0"><button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)} className={`${pill(on.length > 0)} gap-2`}><svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4" /></svg>Filters{on.length ? ` (${on.length})` : ""}</button>{DATES.filter(([k]) => k !== "all").map(([k, n]) => { const sel = current("dateWindow") === k && !sp.get("from") && !sp.get("to"); return chip(k, { dateWindow: sel ? "" : k, from: "", to: "" }, sel, n); })}{PRICES.slice(1, 2).map(([n, to]) => chip(n, sp.get("free") ? { free: "" } : { minPrice: "", maxPrice: "", ...to }, Boolean(sp.get("free")), n))}</div>
        <div className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">{EVENT_CATEGORY_FILTERS.filter((c) => c.key === "all" || has.cat.has(c.key) || current("category") === c.key).map((c) => chip(c.key, { category: c.key }, current("category") === c.key, c.label))}</div>
        {open ? <Panel title="Filters" close={() => setOpen(false)}><div className="space-y-6">
          <fieldset><legend className="mb-2 font-extrabold">When</legend><div className="flex flex-wrap gap-2">{DATES.map(([k, n]) => chip(k, { dateWindow: k, from: "", to: "" }, current("dateWindow") === k && !sp.get("from") && !sp.get("to"), n))}</div>
            <div className="mt-3 grid grid-cols-2 gap-3"><label className="text-sm font-bold">From<input type="date" className={box} min={today || undefined} value={sp.get("from") ?? ""} onChange={(e) => go({ from: e.target.value, dateWindow: "", ...(sp.get("to") && e.target.value > sp.get("to")! ? { to: "" } : {}) })} /></label><label className="text-sm font-bold">Until<input type="date" className={box} min={sp.get("from") || today || undefined} value={sp.get("to") ?? ""} onChange={(e) => go({ to: e.target.value, dateWindow: "" })} /></label></div>
            <div className="mt-3 flex flex-wrap gap-2">{TIMES.map(([k, n]) => chip(k, { time: sp.get("time") === k ? "" : k }, sp.get("time") === k, n))}</div></fieldset>
          <fieldset><legend className="mb-2 font-extrabold">Price</legend><div className="flex flex-wrap gap-2">{PRICES.map(([n, to]) => { const all = { free: "", minPrice: "", maxPrice: "", ...to }; return chip(n, all, Object.entries(all).every(([k, v]) => (sp.get(k) ?? "") === v), n); })}</div></fieldset>
          <fieldset className="grid gap-4"><legend className="mb-2 font-extrabold">What and where</legend>
            {has.city.length > 1 ? pick("City", "in", has.city.map(([k, n]) => [k, `${city(k)} (${n})`])) : null}
            {has.tag.length > 1 ? pick("Kind of event", "tag", has.tag.map(([k, n]) => [k, `${categoryOf(k)!.label} (${n})`])) : null}
            {has.type.length > 1 ? pick("Listing", "type", has.type.map(([k, n]) => [k, `${KINDS.find((x) => x.id === k)?.name ?? k} (${n})`])) : null}
            {has.by.length > 1 ? pick("Organiser", "by", [...has.by].sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => [k, `${k} (${n})`])) : null}
            {has.online ? <div>{chip("online", { online: sp.get("online") ? "" : "1" }, Boolean(sp.get("online")), "Online only")}</div> : null}</fieldset>
          <div className="sticky bottom-0 -mx-4 -mb-4 grid grid-cols-2 gap-2 border-t border-[#eef0f5] bg-white p-4"><button type="button" onClick={() => go(none)} className="min-h-12 rounded-full border border-[#d5d8e6] font-bold">Clear all</button><button type="button" onClick={() => setOpen(false)} className="min-h-12 rounded-full bg-[#a01aa6] font-bold text-white">Show {visible.length}</button></div>
        </div></Panel> : null}
        <div className="flex flex-wrap items-center gap-2 text-sm"><b role="status" className="mr-1">{visible.length} {visible.length === 1 ? "event" : "events"}</b>{on.map((k) => <button key={k} type="button" aria-label={`Remove ${text[k]!(sp.get(k)!)}`} onClick={() => go({ [k]: "" })} className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#f9e6fa] px-3 font-semibold text-[#7f1285]">{text[k]!(sp.get(k)!)}<span aria-hidden className="text-base leading-none">×</span></button>)}{on.length ? <button type="button" onClick={() => go(none)} className="min-h-9 px-1 font-bold text-[#5e6473] underline">Clear all</button> : null}<label className="ml-auto flex items-center gap-2 font-bold"><span className="sr-only">Sort</span><select aria-label="Sort" className="min-h-10 rounded-xl border border-[#d9dce8] bg-white px-2 text-sm font-bold" value={current("sort")} onChange={(e) => go({ sort: e.target.value })}>{SORTS.map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label></div>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          title="No events match these filters"
          description={sp.get("find") && pathname !== "/events" ? "Nothing in this city. Look in all cities, or remove a filter." : "Remove a filter, or choose another day."}
          actionHref={sp.get("find") && pathname !== "/events" ? `/events?find=${encodeURIComponent(sp.get("find")!)}&city=all` : pathname}
          actionLabel={sp.get("find") && pathname !== "/events" ? "Look in all cities" : "Clear all filters"}
        />
      ) : (
        <EventGrid events={visible} />
      )}
    </>
  );
}

export function EventGrid({ events }: { events: PulseEvent[] }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" data-testid="event-grid">
      {events.map((evt) => (
        <EventCard key={evt.id} event={evt} />
      ))}
    </div>
  );
}
