"use client";

import Link from "next/link";
import { prefetchFor } from "@/lib/prefetchPolicy";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import type { City } from "@nightlifez/shared";
import { cityBySlug } from "@/lib/cityName";
import { cityCookieString, cityEventsHref, cityFromPath, cityHomeHref } from "@/lib/cityRoutes";
import { BrandMark } from "./BrandMark";
import { LocationDirectoryModal } from "./LocationDirectoryModal";
import { NotificationBell } from "./NotificationBell";
import { PreviewPersonaBar } from "./PreviewPersonaBar";

interface AppHeaderProps {
  cities: City[];
  selectedCity?: string;
  isDemo?: boolean;
}

const SEARCH_MIN_CHARS = 2;

import { MARKET } from "@/lib/market";

const ALL_TABS = [
  { href: "/", label: "Discover", match: (p: string) => p === "/" || /^\/c\/[^/]+$/.test(p) },
  { href: "/events", label: "Events", match: (p: string) => p.startsWith("/events") || /^\/c\/[^/]+\/events/.test(p) },
  { href: "/inbox", label: "Inbox", match: (p: string) => p.startsWith("/inbox") },
  { href: "/host", label: "Host", match: (p: string) => p.startsWith("/host") },
  { href: "/circle", label: "Circle", match: (p: string) => p.startsWith("/circle") || p.startsWith("/u/") },
  { href: "/mates", label: "Mates", match: (p: string) => p.startsWith("/mates") },
  { href: "/trips", label: "Trips", match: (p: string) => p.startsWith("/trips") },
  {
    href: "/exclusive-access",
    label: "Exclusive Access",
    match: (p: string) => p.startsWith("/exclusive-access") || p.startsWith("/memberships")
  }
];
const CONSUMER_TABS = ALL_TABS.filter((t) =>
  MARKET ? t.href !== "/exclusive-access" && t.href !== "/trips" : t.href !== "/mates" && t.href !== "/trips" && t.href !== "/exclusive-access"
);

export function AppHeader({ cities, selectedCity = "all", isDemo: isDemoProp }: AppHeaderProps) {
  const pathname = usePathname() || "/";
  const router = useRouter();
  const [cityModalOpen, setCityModalOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchScope, setSearchScope] = useState("all");
  const [detectedDemo, setDetectedDemo] = useState(Boolean(isDemoProp));
  const [clientCity, setClientCity] = useState<string>(selectedCity);
  const [searchHint, setSearchHint] = useState<string | null>(null);

  useEffect(() => {
    if (selectedCity && selectedCity !== "all") {
      setClientCity(selectedCity);
      return;
    }
    if (typeof window !== "undefined") {
      const fromUrl = cityFromPath(pathname) ?? new URLSearchParams(window.location.search).get("city")?.trim();
      if (fromUrl) {
        setClientCity(fromUrl);
        return;
      }
      const match = document.cookie.match(/(?:^|;\s*)nlz_preferred_city=([^;]+)/);
      if (match?.[1]) {
        setClientCity(decodeURIComponent(match[1]));
        return;
      }
    }
    setClientCity(selectedCity);
  }, [selectedCity, pathname]);

  useEffect(() => {
    if (isDemoProp !== undefined) {
      setDetectedDemo(isDemoProp);
      return;
    }
    if (typeof window !== "undefined" && window.location.hostname.startsWith("demo.")) {
      setDetectedDemo(true);
    }
  }, [isDemoProp]);

  const effectiveCity = clientCity || selectedCity;
  const activeCity = cityBySlug(effectiveCity, cities);
  const parentCity = activeCity?.parentSlug ? cityBySlug(activeCity.parentSlug, cities) : null;
  const activeCityLabel = effectiveCity === "all" ? "All Cities" : activeCity?.name ?? effectiveCity;
  const activeLocality =
    effectiveCity === "all"
      ? "India · Pan-city discovery"
      : parentCity
        ? `${parentCity.name} · ${activeCity?.state ?? ""}`
        : activeCity?.locality ??
          (activeCity?.district && activeCity.district !== activeCity.name
            ? `${activeCity.district}, ${activeCity.state}`
            : activeCity?.state ?? "");

  function chooseCity(slug: string) {
    setCityModalOpen(false);
    setClientCity(slug);
    if (typeof document !== "undefined") {
      document.cookie = cityCookieString(slug, window.location.protocol === "https:");
    }
    // Discovery pages live at /c/<city>[/events] (cached per city); these client pages still
    // take ?city=.
    if (pathname === "/trips" || pathname === "/exclusive-access" || pathname === "/search") {
      router.push(`${pathname}?city=${encodeURIComponent(slug)}`);
      return;
    }
    const onEvents = pathname === "/events" || /^\/c\/[^/]+\/events/.test(pathname);
    router.push(onEvents ? cityEventsHref(slug) : cityHomeHref(slug));
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (searchQuery.trim().length < SEARCH_MIN_CHARS) {
      const hint = `Type at least ${SEARCH_MIN_CHARS} characters to search.`;
      setSearchHint(hint);
      const input = (e.currentTarget as HTMLFormElement).querySelector<HTMLInputElement>('input[type="search"]');
      input?.setCustomValidity(hint);
      input?.reportValidity();
      return;
    }
    setSearchHint(null);
    const params = new URLSearchParams();
    if (searchQuery.trim()) params.set("q", searchQuery.trim());
    if (searchScope !== "all") params.set("type", searchScope);
    if (effectiveCity !== "all") params.set("city", effectiveCity);
    if (MARKET) { // one search, on the list with all its filters
      const next = new URLSearchParams({ find: searchQuery.trim() }); router.push(cityEventsHref(effectiveCity, next)); return;
    }
    router.push(`/search?${params.toString()}`);
  }

  return (
    <>
      <PreviewPersonaBar />
      <header className="sticky top-0 z-40 border-b border-[#e5e8ef] bg-white/95 backdrop-blur-md nlz-safe-top">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2.5 px-3 py-2.5 sm:px-6 lg:flex-nowrap lg:gap-4">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-4">
            <BrandMark href="/" size={32} isDemo={detectedDemo} />

            <button
              type="button"
              onClick={() => setCityModalOpen(true)}
              aria-label="Select city"
              className="flex min-h-[40px] min-w-0 items-center gap-2 rounded-full border border-[#e5e8ef] bg-[#f7f8fa] px-3 py-1.5 text-left transition hover:border-[#1f4fe0]"
            >
              <span className="text-[#1f4fe0]" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                  <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 010-5 2.5 2.5 0 010 5z" />
                </svg>
              </span>
              <span className="min-w-0">
                <span className="block truncate text-xs font-bold text-[#111319] sm:text-sm">
                  {activeCityLabel}
                </span>
                <span className="hidden truncate text-[10px] text-[#555c6e] sm:block">
                  {activeLocality}
                </span>
              </span>
              <span aria-hidden="true" className="text-xs text-[#555c6e]">
                ▾
              </span>
            </button>
          </div>

          {/* Unified Search Bar */}
          <form
            onSubmit={handleSearchSubmit}
            className="order-3 flex w-full items-center overflow-hidden rounded-full border border-[#e5e8ef] bg-[#f7f8fa] pl-3 pr-1.5 transition focus-within:border-[#1f4fe0] focus-within:bg-white lg:order-2 lg:max-w-lg lg:flex-1"
          >
            <select
              aria-label="Search category"
              value={searchScope}
              onChange={(e) => setSearchScope(e.target.value)}
              className={`hidden bg-transparent pr-2 text-xs font-semibold text-[#555c6e] outline-none ${MARKET ? "" : "sm:block"}`}
            >
              <option value="all">All</option>
              <option value="events">Events</option>
              <option value="artists">Artists</option>
            </select>
            <span className={`hidden h-4 w-px bg-[#cbd0e0] ${MARKET ? "" : "sm:block"}`} aria-hidden="true" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                e.target.setCustomValidity("");
                if (searchHint) setSearchHint(null);
              }}
              minLength={SEARCH_MIN_CHARS}
              title={searchHint ?? undefined}
              aria-invalid={searchHint ? true : undefined}
              placeholder={MARKET ? "Event, place or organiser" : "Search events, parties, artists, venues..."}
              aria-label="Search nightlifez"
              className="min-w-0 flex-1 bg-transparent px-2.5 py-2 text-xs text-[#111319] placeholder:text-[#555c6e] outline-none sm:text-sm"
            />
            <button
              type="submit"
              className="shrink-0 rounded-full nlz-rgb px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-[#173bb0]"
            >
              Search
            </button>
          </form>
          {searchHint ? (
            <p role="status" className="order-4 w-full px-3 text-[11px] font-semibold text-[#b45309] lg:hidden">
              {searchHint}
            </p>
          ) : null}

          {/* Quick Wallet, Notifications & Profile actions */}
          <div className="order-2 flex shrink-0 items-center gap-1.5 sm:gap-2 lg:order-3">
            <NotificationBell />
            <Link prefetch={false}
              href="/bookings"
              className={`${MARKET ? "hidden sm:block " : "hidden sm:block "}rounded-full border px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${
                pathname.startsWith("/bookings")
                  ? "border-[#1f4fe0] bg-[#ebf0ff] text-[#1f4fe0]"
                  : "border-[#e5e8ef] bg-white text-[#111319] hover:border-[#1f4fe0]"
              }`}
            >
              {MARKET ? "My tickets" : "Tickets"}
            </Link>
            <Link prefetch={false}
              href="/account"
              aria-label="Account and profile"
              className={`flex h-9 w-9 items-center justify-center rounded-full border transition ${
                pathname.startsWith("/account")
                  ? "border-[#1f4fe0] bg-[#ebf0ff] text-[#1f4fe0]"
                  : "border-[#e5e8ef] bg-[#f7f8fa] text-[#111319] hover:border-[#1f4fe0]"
              }`}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                <circle cx="12" cy="7" r="4" />
              </svg>
            </Link>
          </div>
        </div>

        {/* Consumer-only Category Navigation (desktop & tablet; mobile uses bottom nav without duplicating top shortcuts) */}
        <nav
          aria-label="Discovery categories"
          data-testid="consumer-primary-nav"
          className="mx-auto hidden max-w-7xl items-center gap-1 overflow-x-auto px-3 sm:gap-2 sm:px-6 md:flex"
        >
          {CONSUMER_TABS.map((tab) => {
            const active = tab.match(pathname);
            const isDiscoveryTab =
              tab.href === "/" ||
              tab.href === "/events" ||
              tab.href === "/trips" ||
              tab.href === "/exclusive-access";
            const href =
              tab.href === "/"
                ? cityHomeHref(effectiveCity)
                : tab.href === "/events"
                  ? cityEventsHref(effectiveCity)
                  : isDiscoveryTab && effectiveCity !== "all"
                    ? `${tab.href}?city=${encodeURIComponent(effectiveCity)}`
                    : tab.href;

            return (
              <Link prefetch={prefetchFor(href)}
                key={tab.href}
                href={href}
                className={`shrink-0 border-b-2 px-3 py-2.5 text-xs font-bold transition sm:px-4 sm:text-sm ${
                  active
                    ? "border-[#1f4fe0] text-[#1f4fe0]"
                    : "border-transparent text-[#555c6e] hover:text-[#111319]"
                }`}
              >
                {tab.label}
              </Link>
            );
          })}
        </nav>
      </header>

      <LocationDirectoryModal
        open={cityModalOpen}
        onClose={() => setCityModalOpen(false)}
        selectedCity={effectiveCity}
        initialPopular={cities}
        onSelectCity={(slug) => chooseCity(slug)}
      />
    </>
  );
}
