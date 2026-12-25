"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cityBySlug } from "@/lib/cityName";
import type { City, LocationDirectoryResponse } from "@nightlifez/shared";

interface LocationDirectoryModalProps {
  open: boolean;
  onClose: () => void;
  selectedCity: string;
  initialPopular: City[];
  onSelectCity: (slug: string, selectedItem?: City | null) => void;
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
const PAGE_LIMIT = 180;

const CITY_BADGE_MAP: Record<string, string> = {
  bengaluru: "BLR",
  mumbai: "BOM",
  "new-delhi": "DEL",
  hyderabad: "HYD",
  chennai: "MAA",
  goa: "GOA",
  coimbatore: "CJB",
  pune: "PNQ",
  kolkata: "CCU",
  jaipur: "JAI",
  chandigarh: "IXC",
  kochi: "COK",
  ahmedabad: "AMD",
  gurugram: "GGN"
};

export function LocationDirectoryModal({
  open,
  onClose,
  selectedCity,
  initialPopular,
  onSelectCity
}: LocationDirectoryModalProps) {
  const [search, setSearch] = useState("");
  const [activeLetter, setActiveLetter] = useState<string>("");
  const [offset, setOffset] = useState(0);
  const [directory, setDirectory] = useState<LocationDirectoryResponse>(() => {
    const popularSeed = initialPopular.filter((c) => c.isPopular);
    const seedItems = popularSeed.length > 0 ? popularSeed : initialPopular;
    return {
      popular: seedItems,
      items: seedItems,
      totalCount: seedItems.length,
      lettersPresent: ALPHABET
    };
  });
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [geoStatus, setGeoStatus] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const fetchLocations = useCallback(async (q: string, letter: string, nextOffset = 0, append = false) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ country: "IN", limit: String(PAGE_LIMIT), offset: String(nextOffset) });
      if (q.trim()) qs.set("q", q.trim());
      if (letter) qs.set("letter", letter);
      const res = await fetch(`/api/locations?${qs.toString()}`);
      if (!res.ok) {
        throw new Error(`Location lookup failed (${res.status})`);
      }
      const data = (await res.json()) as LocationDirectoryResponse;
      setDirectory((prev) =>
        append
          ? {
              ...data,
              items: [
                ...prev.items,
                ...data.items.filter((item) => !prev.items.some((existing) => existing.slug === item.slug))
              ]
            }
          : data
      );
      setOffset(nextOffset);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load India location directory.");
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setGeoStatus(null);
    const t = setTimeout(() => {
      searchInputRef.current?.focus();
    }, 50);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    // Typed search: one request 300 ms after typing stops, and only from 2 characters.
    const q = search.trim();
    if (q.length === 1) return;
    const handle = setTimeout(() => {
      void fetchLocations(search, activeLetter, 0, false);
    }, q ? 300 : 0);
    return () => clearTimeout(handle);
  }, [open, search, activeLetter, fetchLocations]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  async function handleUseCurrentLocation() {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setGeoStatus("GPS is unavailable on this browser. Pick a city manually below.");
      return;
    }
    setLocating(true);
    setGeoStatus("Requesting browser location permission...");
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const qs = new URLSearchParams({
            lat: String(pos.coords.latitude),
            lng: String(pos.coords.longitude),
            limit: "10"
          });
          const res = await fetch(`/api/locations?${qs.toString()}`);
          if (!res.ok) throw new Error("Could not resolve nearest city");
          const json = (await res.json()) as LocationDirectoryResponse;
          if (json.resolvedMarket) {
            onSelectCity(json.resolvedMarket.slug, json.resolvedMarket);
          } else {
            setGeoStatus("No nearby market found. Please select manually below.");
          }
        } catch {
          setGeoStatus("Could not resolve nearest market. Select manually below.");
        } finally {
          setLocating(false);
        }
      },
      (geoErr) => {
        setLocating(false);
        if (geoErr.code === geoErr.PERMISSION_DENIED) {
          setGeoStatus("Location permission blocked. Choose your city or area manually below.");
        } else {
          setGeoStatus("Unable to read current GPS location. Select manually below.");
        }
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
    );
  }

  if (!open) return null;

  const popularList = directory.popular.length > 0 ? directory.popular : initialPopular;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Select Location"
      data-testid="location-directory-modal"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
    >
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl">
        {/* TOP HEADER & SEARCH */}
        <div className="border-b border-[#e4e6f0] px-5 pb-4 pt-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-[#111319]">Select Location</h2>
              <p className="text-xs text-[#5e6473]">
                Discover events across India · LGD Urban Local Bodies &amp; Nightlife Hubs
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close location modal"
              className="rounded-full bg-[#f6f7fb] px-3.5 py-1.5 text-xs font-bold text-[#111319] hover:bg-[#e4e6f0]"
            >
              Close
            </button>
          </div>

          <div className="mt-3.5 flex flex-col gap-2.5 sm:flex-row">
            <div className="relative flex-1">
              <input
                ref={searchInputRef}
                type="search"
                value={search}
                onChange={(e) => {
                  const val = e.target.value;
                  setSearch(val);
                  if (val.trim()) setActiveLetter("");
                }}
                placeholder="Search city, town, area or locality across India"
                aria-label="Search city, area or locality"
                data-testid="location-search-input"
                className="w-full rounded-2xl border border-[#e4e6f0] bg-[#f6f7fb] px-4 py-2.5 text-sm text-[#111319] placeholder:text-[#5e6473] outline-none focus:border-[#5b3df5] focus:bg-white"
              />
            </div>

            <button
              type="button"
              onClick={() => void handleUseCurrentLocation()}
              disabled={locating}
              data-testid="use-current-location-btn"
              className="flex shrink-0 items-center justify-center gap-2 rounded-2xl border border-[#5b3df5] bg-[#efeafe] px-4 py-2.5 text-xs font-extrabold text-[#5b3df5] hover:bg-[#e3dbfd] disabled:opacity-60"
            >
              <span>◎</span>
              <span>{locating ? "Locating..." : "Use Current Location"}</span>
            </button>
          </div>

          {geoStatus ? (
            <p data-testid="location-geo-status" className="mt-2 rounded-xl bg-[#f6f7fb] px-3 py-1.5 text-xs font-semibold text-[#374151]">
              {geoStatus}
            </p>
          ) : null}
        </div>

        {/* SCROLLABLE BODY: POPULAR GRID + ALL CITIES A-Z */}
        <div className="flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {/* Popular Cities Section */}
          <div>
            <div className="mb-2.5 flex items-center justify-between">
              <h3 className="text-xs font-extrabold uppercase tracking-wide text-[#5e6473]">
                Popular Cities
              </h3>
              {selectedCity !== "all" ? (
                <button
                  type="button"
                  onClick={() => onSelectCity("all", null)}
                  className="text-xs font-bold text-[#5b3df5] hover:underline"
                >
                  Clear filter (Show All India)
                </button>
              ) : null}
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 md:grid-cols-5">
              <button
                type="button"
                onClick={() => onSelectCity("all", null)}
                data-testid="popular-city-all"
                className={`rounded-2xl border p-3 text-left transition ${
                  selectedCity === "all"
                    ? "border-[#5b3df5] bg-[#efeafe] text-[#5b3df5]"
                    : "border-[#e4e6f0] bg-white hover:border-[#5b3df5]"
                }`}
              >
                <div className="flex items-center justify-between text-xs font-extrabold">
                  <span>All Cities</span>
                  {selectedCity === "all" ? <span>✓</span> : null}
                </div>
                <div className="mt-0.5 text-[11px] text-[#5e6473]">Pan-India</div>
              </button>

              {popularList.slice(0, 14).map((c) => {
                const isSelected = selectedCity === c.slug;
                const badgeCode = CITY_BADGE_MAP[c.slug] ?? c.name.slice(0, 3).toUpperCase();
                return (
                  <button
                    key={c.slug}
                    type="button"
                    onClick={() => onSelectCity(c.slug, c)}
                    data-testid={`popular-city-${c.slug}`}
                    className={`rounded-2xl border p-3 text-left transition ${
                      isSelected
                        ? "border-[#5b3df5] bg-[#efeafe] text-[#5b3df5]"
                        : "border-[#e4e6f0] bg-white hover:border-[#5b3df5]"
                    }`}
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-1">
                      <span
                        className={`inline-flex h-6 min-w-[32px] items-center justify-center rounded-lg px-1.5 text-[10px] font-black ${
                          isSelected
                            ? "bg-[#5b3df5] text-white"
                            : "bg-[#f6f7fb] text-[#111319]"
                        }`}
                      >
                        {badgeCode}
                      </span>
                      {isSelected ? <span className="text-xs font-extrabold">✓</span> : null}
                    </div>
                    <div className="truncate text-xs font-extrabold">{c.name}</div>
                    <div className="mt-0.5 truncate text-[11px] text-[#5e6473]">
                      {c.locality ?? c.state}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* All Cities + A-Z Alphabet Directory */}
          <div>
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-extrabold uppercase tracking-wide text-[#5e6473]">
                All Cities &amp; Localities ({directory.totalCount.toLocaleString("en-IN")})
              </h3>
              {loading ? (
                <span className="text-xs font-bold text-[#5b3df5]">Searching India directory...</span>
              ) : null}
            </div>

            {/* A-Z Alphabet Selector */}
            <div
              role="group"
              aria-label="Filter cities by starting letter"
              data-testid="location-az-bar"
              className="mb-3 flex flex-wrap gap-1 rounded-2xl border border-[#e4e6f0] bg-[#f6f7fb] p-2"
            >
              <button
                type="button"
                onClick={() => setActiveLetter("")}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-extrabold transition ${
                  activeLetter === ""
                    ? "bg-[#5b3df5] text-white"
                    : "bg-white text-[#111319] hover:border-[#5b3df5]"
                }`}
              >
                All
              </button>
              {ALPHABET.map((ltr) => {
                const active = activeLetter === ltr;
                const available = directory.lettersPresent.includes(ltr) || active;
                return (
                  <button
                    key={ltr}
                    type="button"
                    disabled={!available && !search}
                    onClick={() => setActiveLetter(active ? "" : ltr)}
                    data-testid={`az-letter-${ltr}`}
                    className={`min-w-[26px] rounded-lg px-1.5 py-1 text-[11px] font-bold transition ${
                      active
                        ? "bg-[#5b3df5] text-white"
                        : available
                        ? "bg-white text-[#111319] hover:bg-[#efeafe] hover:text-[#5b3df5]"
                        : "cursor-not-allowed bg-transparent text-[#9ca3af]"
                    }`}
                  >
                    {ltr}
                  </button>
                );
              })}
            </div>

            {error ? (
              <div className="rounded-2xl border border-[#dc2626] bg-[#fef2f2] p-4 text-xs text-[#dc2626]">
                <div className="font-bold">{error}</div>
                <button
                  type="button"
                  onClick={() => void fetchLocations(search, activeLetter, 0, false)}
                  className="mt-2 rounded-lg bg-[#dc2626] px-3 py-1 font-bold text-white"
                >
                  Retry Search
                </button>
              </div>
            ) : loading && directory.items.length === 0 ? (
              <div
                data-testid="location-loading-state"
                className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3"
              >
                {Array.from({ length: 6 }).map((_, idx) => (
                  <div
                    key={idx}
                    className="h-14 animate-pulse rounded-xl border border-[#e4e6f0] bg-[#f6f7fb]"
                  />
                ))}
              </div>
            ) : !loading && directory.items.length === 0 ? (
              <div
                data-testid="location-empty-state"
                className="rounded-2xl border border-[#e4e6f0] bg-[#f6f7fb] p-6 text-center text-xs text-[#5e6473]"
              >
                No matching Indian cities, towns or localities found
                {search ? ` for "${search}"` : ""}.
              </div>
            ) : (
              <>
                <div
                  data-testid="location-results-grid"
                  className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3"
                >
                  {directory.items.map((item) => {
                    const isSelected = selectedCity === item.slug;
                    const parent = item.parentSlug ? cityBySlug(item.parentSlug, directory.popular) : null;
                    const subtitle =
                      item.locationType === "LOCALITY" && parent
                        ? `${parent.name} · ${item.district && item.district !== parent.name ? `${item.district}, ` : ""}${item.state}`
                        : item.district && item.district !== item.name
                        ? `${item.district}, ${item.state}`
                        : item.state;
                    return (
                      <button
                        key={item.slug}
                        type="button"
                        onClick={() => onSelectCity(item.slug, item)}
                        data-testid={`location-item-${item.slug}`}
                        className={`flex items-start justify-between gap-2 rounded-xl border px-3 py-2.5 text-left transition ${
                          isSelected
                            ? "border-[#5b3df5] bg-[#efeafe] text-[#5b3df5]"
                            : "border-[#e4e6f0] bg-white hover:border-[#5b3df5]"
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#111319]">
                            <span className="truncate">{item.name}</span>
                            {item.localName ? (
                              <span className="truncate text-[10px] font-normal text-[#5e6473]">
                                {item.localName}
                              </span>
                            ) : null}
                          </div>
                          <div className="truncate text-[11px] text-[#5e6473]">{subtitle}</div>
                        </div>
                        <span className="shrink-0 rounded-md bg-[#f6f7fb] px-1.5 py-0.5 text-[10px] font-bold text-[#5e6473]">
                          {isSelected ? "✓ Selected" : item.locationType ?? "CITY"}
                        </span>
                      </button>
                    );
                  })}
                </div>
                {directory.items.length < directory.totalCount ? (
                  <div className="mt-4 flex justify-center">
                    <button
                      type="button"
                      disabled={loadingMore}
                      onClick={() => void fetchLocations(search, activeLetter, offset + PAGE_LIMIT, true)}
                      data-testid="location-load-more-btn"
                      className="rounded-full border border-[#e4e6f0] bg-[#f6f7fb] px-5 py-2 text-xs font-bold text-[#111319] hover:border-[#5b3df5] disabled:opacity-60"
                    >
                      {loadingMore
                        ? "Loading more..."
                        : `Show more (${directory.items.length.toLocaleString("en-IN")} of ${directory.totalCount.toLocaleString("en-IN")})`}
                    </button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
