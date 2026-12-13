"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useMemo, type MouseEvent, type ReactNode } from "react";
import type { PulseEvent } from "@nightlifez/shared";
import { EmptyState } from "@/components/DiscoveryCards";
import { EventCard } from "@/components/EventCard";
import { applyEventListFilters, EVENT_CATEGORY_FILTERS, parseEventListFilters } from "@/lib/eventFilters";

const SORTS = [
  { key: "featured", label: "Relevance" },
  { key: "date_asc", label: "Date: Soonest" },
  { key: "price_asc", label: "Price: Low to High" },
  { key: "price_desc", label: "Price: High to Low" }
] as const;
const DATE_WINDOWS = [
  { key: "all", label: "Any Date" },
  { key: "today", label: "Today" },
  { key: "tomorrow", label: "Tomorrow" },
  { key: "weekend", label: "This Weekend" }
] as const;
const PRICE_FILTERS = [
  { key: "", label: "Any Price" },
  { key: "1000", label: "Under ₹1,000" },
  { key: "2000", label: "Under ₹2,000" },
  { key: "4000", label: "Under ₹4,000" }
] as const;
const DISTANCE_FILTERS = [
  { key: "", label: "Any Distance" },
  { key: "5", label: "Within 5 km" },
  { key: "10", label: "Within 10 km" }
] as const;
const DEFAULTS: Record<string, string> = { category: "all", dateWindow: "all", sort: "featured", maxPrice: "", maxDist: "" };

/**
 * Filters and sorts the city's events in the browser. The page HTML is cached and holds every
 * event; a filter is a query-string change made with history.pushState (Next keeps
 * useSearchParams in step), so it never requests the server. Links keep real hrefs for
 * crawlers and new tabs.
 */
export function EventsBrowser({ events }: { events: PulseEvent[] }) {
  const sp = useSearchParams();
  const pathname = usePathname() || "/events";
  const filters = useMemo(() => parseEventListFilters(new URLSearchParams(sp.toString())), [sp]);
  const visible = useMemo(() => applyEventListFilters(events, filters), [events, filters]);
  const current = (k: string) => sp.get(k) ?? DEFAULTS[k] ?? "";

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

  function Chip({ to, active, className, children }: { to: Record<string, string>; active: boolean; className: string; children: ReactNode }) {
    const target = href(to);
    return (
      <a
        href={target}
        aria-current={active ? "true" : undefined}
        onClick={(e: MouseEvent<HTMLAnchorElement>) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          window.history.pushState(null, "", target);
        }}
        className={className}
      >
        {children}
      </a>
    );
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="event-sorts">
        {SORTS.map((s) => (
          <Chip
            key={s.key}
            to={{ sort: s.key }}
            active={current("sort") === s.key}
            className={`rounded-full border px-3 py-1.5 font-bold transition ${
              current("sort") === s.key
                ? "border-[#5b3df5] bg-[#efeafe] text-[#5b3df5]"
                : "border-[#e4e6f0] bg-white text-[#111319] hover:border-[#5b3df5]"
            }`}
          >
            {s.label}
          </Chip>
        ))}
      </div>

      <div className="space-y-2.5 rounded-2xl border border-[#e4e6f0] bg-white p-4" data-testid="event-filters">
        <div className="flex flex-wrap gap-2">
          {EVENT_CATEGORY_FILTERS.map((c) => (
            <Chip
              key={c.key}
              to={{ category: c.key }}
              active={current("category") === c.key}
              className={`rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
                current("category") === c.key
                  ? "border-[#5b3df5] bg-[#5b3df5] text-white"
                  : "border-[#e4e6f0] bg-[#f6f7fb] text-[#111319]"
              }`}
            >
              {c.label}
            </Chip>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {DATE_WINDOWS.map((d) => (
            <Chip
              key={d.key}
              to={{ dateWindow: d.key }}
              active={current("dateWindow") === d.key}
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                current("dateWindow") === d.key
                  ? "border-[#111319] bg-[#111319] text-white"
                  : "border-[#e4e6f0] bg-white text-[#5e6473]"
              }`}
            >
              {d.label}
            </Chip>
          ))}
          {PRICE_FILTERS.map((p) => (
            <Chip
              key={p.label}
              to={{ maxPrice: p.key }}
              active={current("maxPrice") === p.key}
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                current("maxPrice") === p.key
                  ? "border-[#5b3df5] bg-[#efeafe] text-[#5b3df5]"
                  : "border-[#e4e6f0] bg-white text-[#5e6473]"
              }`}
            >
              {p.label}
            </Chip>
          ))}
          {DISTANCE_FILTERS.map((dist) => (
            <Chip
              key={dist.label}
              to={{ maxDist: dist.key }}
              active={current("maxDist") === dist.key}
              className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                current("maxDist") === dist.key
                  ? "border-[#059669] bg-[#dcfce7] text-[#059669]"
                  : "border-[#e4e6f0] bg-white text-[#5e6473]"
              }`}
            >
              {dist.label}
            </Chip>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState
          title="No events match these filters"
          description="Try clearing your price, distance, or date filters."
          actionHref={pathname}
          actionLabel="Reset Filters"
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
