"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from "react";
import type { PulseEvent } from "@nightlifez/shared";
import { EmptyState } from "@/components/DiscoveryCards";
import { EventCard } from "@/components/EventCard";
import { getClientSession } from "@/lib/clientSession";
import {
  applyEventListFilters,
  EVENT_CATEGORY_FILTERS,
  parseEventListFilters,
  slugifyLocality
} from "@/lib/eventFilters";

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
const DEFAULTS: Record<string, string> = {
  category: "all",
  locality: "",
  dateWindow: "all",
  sort: "featured",
  maxPrice: "",
  maxDist: ""
};

/**
 * Filters and sorts the city's events in the browser. The page HTML is cached and holds every
 * event; a filter is a query-string change made with history.pushState (Next keeps
 * useSearchParams in step), so it never requests the server. Links keep real hrefs for
 * crawlers and new tabs.
 *
 * When a visitor is signed in (nlz_si hint present) and has optional interest preferences,
 * Relevance sort applies a conservative tie-break boost without hiding any events.
 */
export function EventsBrowser({
  events,
  eventLocalities = {}
}: {
  events: PulseEvent[];
  eventLocalities?: Record<string, string>;
}) {
  const sp = useSearchParams();
  const pathname = usePathname() || "/events";
  const [favoriteCategories, setFavoriteCategories] = useState<string[]>([]);
  const [useInterestBoost, setUseInterestBoost] = useState(true);

  useEffect(() => {
    let cancelled = false;
    // Zero requests for anonymous visitors (no nlz_si hint); shared single lookup when signed in.
    void getClientSession().then((session) => {
      if (cancelled || !session?.user) return;
      const raw = session.user.favoriteCategories;
      if (Array.isArray(raw)) {
        setFavoriteCategories(raw.filter((v): v is string => typeof v === "string" && v.trim().length > 0));
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const localityOptions = useMemo(() => {
    const counts = new Map<string, { key: string; label: string; count: number }>();
    for (const evt of events) {
      const label = eventLocalities[evt.id];
      if (!label) continue;
      const key = slugifyLocality(label);
      if (!key) continue;
      const existing = counts.get(key);
      if (existing) existing.count += 1;
      else counts.set(key, { key, label, count: 1 });
    }
    return Array.from(counts.values()).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [events, eventLocalities]);

  const filters = useMemo(() => parseEventListFilters(new URLSearchParams(sp.toString())), [sp]);
  const activeInterests = useInterestBoost && filters.sort === "featured" ? favoriteCategories : undefined;
  const visible = useMemo(
    () =>
      applyEventListFilters(events, filters, {
        eventLocalities,
        favoriteCategories: activeInterests
      }),
    [events, filters, eventLocalities, activeInterests]
  );

  const current = (k: string) => sp.get(k) ?? DEFAULTS[k] ?? "";
  const activeLocalityLabel = localityOptions.find((l) => l.key === current("locality"))?.label ?? null;
  const interestBoostActive = Boolean(activeInterests && activeInterests.length > 0 && filters.sort === "featured");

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
      {localityOptions.length > 0 ? (
        <div className="space-y-1.5" data-testid="locality-filters">
          <p className="text-[11px] font-bold uppercase tracking-wide text-[#5e6473]">Neighbourhoods</p>
          <div className="flex gap-2 overflow-x-auto pb-1">
            <Chip
              to={{ locality: "" }}
              active={!current("locality")}
              className={`inline-flex min-h-[40px] shrink-0 items-center whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
                !current("locality")
                  ? "border-[#111319] bg-[#111319] text-white"
                  : "border-[#e4e6f0] bg-white text-[#111319] hover:border-[#5b3df5]"
              }`}
            >
              All Areas
            </Chip>
            {localityOptions.map((loc) => (
              <Chip
                key={loc.key}
                to={{ locality: loc.key }}
                active={current("locality") === loc.key}
                className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-xs font-bold transition ${
                  current("locality") === loc.key
                    ? "border-[#5b3df5] bg-[#5b3df5] text-white"
                    : "border-[#e4e6f0] bg-white text-[#111319] hover:border-[#5b3df5]"
                }`}
              >
                <span>{loc.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                    current("locality") === loc.key ? "bg-white/20 text-white" : "bg-[#f3f4f8] text-[#5e6473]"
                  }`}
                >
                  {loc.count}
                </span>
              </Chip>
            ))}
          </div>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2" data-testid="event-sorts">
          {SORTS.map((s) => (
            <Chip
              key={s.key}
              to={{ sort: s.key }}
              active={current("sort") === s.key}
              className={`inline-flex min-h-[36px] items-center rounded-full border px-3 py-1.5 font-bold transition ${
                current("sort") === s.key
                  ? "border-[#5b3df5] bg-[#efeafe] text-[#5b3df5]"
                  : "border-[#e4e6f0] bg-white text-[#111319] hover:border-[#5b3df5]"
              }`}
            >
              {s.label}
            </Chip>
          ))}
        </div>

        {interestBoostActive ? (
          <div
            data-testid="interest-boost-pill"
            className="inline-flex items-center gap-2 rounded-full border border-[#ddd6fe] bg-[#f5f3ff] px-3 py-1 text-[11px] font-semibold text-[#5b3df5]"
          >
            <span>Boosted by your interests</span>
            <button
              type="button"
              onClick={() => setUseInterestBoost(false)}
              className="underline hover:text-[#3b22b8]"
            >
              Pause
            </button>
            <a href="/account" className="underline hover:text-[#3b22b8]">
              Edit
            </a>
          </div>
        ) : favoriteCategories.length > 0 && filters.sort === "featured" ? (
          <button
            type="button"
            onClick={() => setUseInterestBoost(true)}
            className="text-[11px] font-semibold text-[#5b3df5] underline"
          >
            Use my interests for Relevance
          </button>
        ) : null}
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
          title={activeLocalityLabel ? `No events in ${activeLocalityLabel} match these filters` : "No events match these filters"}
          description="Try clearing your neighbourhood, price, distance, or date filters."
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
