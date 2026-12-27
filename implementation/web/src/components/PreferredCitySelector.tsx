"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { cityBySlug } from "@/lib/cityName";
import type { City, LocationDirectoryResponse } from "@nightlifez/shared";

interface PreferredCitySelectorProps {
  value: string;
  onChange: (slug: string) => void;
  testIdPrefix?: string;
}

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
const RECENT_STORAGE_KEY = "nlz_recent_cities_v1";
const PAGE_LIMIT = 80;

function formatCityState(city: Pick<City, "name" | "state">): string {
  return city.state ? `${city.name} — ${city.state}` : city.name;
}

function readRecentCities(): Array<{ slug: string; name: string; state: string }> {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 4) : [];
  } catch {
    return [];
  }
}

function writeRecentCity(city: Pick<City, "slug" | "name" | "state">) {
  if (typeof window === "undefined") return;
  try {
    const prev = readRecentCities().filter((c) => c.slug !== city.slug);
    const next = [{ slug: city.slug, name: city.name, state: city.state }, ...prev].slice(0, 4);
    window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota errors
  }
}

export function PreferredCitySelector({
  value,
  onChange,
  testIdPrefix = "preferred-city"
}: PreferredCitySelectorProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [activeLetter, setActiveLetter] = useState("");
  const [items, setItems] = useState<City[]>([]);
  const [popular, setPopular] = useState<City[]>([]);
  const [lettersPresent, setLettersPresent] = useState<string[]>(ALPHABET);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [highlightIdx, setHighlightIdx] = useState(-1);
  const [recentCities, setRecentCities] = useState<Array<{ slug: string; name: string; state: string }>>([]);

  // GPS state — explicit user confirmation before applying
  const [locating, setLocating] = useState(false);
  const [geoMessage, setGeoMessage] = useState<string | null>(null);
  const [gpsCandidate, setGpsCandidate] = useState<City | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const fetchSeqRef = useRef(0);

  // Resolve display label from authoritative catalog without any hardcoded city subset
  const resolvedCurrent = value && value !== "all" ? cityBySlug(value, [...items, ...popular]) : null;
  const displayLabel =
    value === "all" || !value
      ? "All Cities — Pan-India"
      : resolvedCurrent
      ? formatCityState(resolvedCurrent)
      : value;

  const fetchCities = useCallback(async (q: string, letter: string) => {
    const seq = ++fetchSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({
        country: "IN",
        limit: String(PAGE_LIMIT),
        offset: "0"
      });
      if (q.trim()) qs.set("q", q.trim());
      if (letter) qs.set("letter", letter);
      const res = await fetch(`/api/locations?${qs.toString()}`);
      if (!res.ok) throw new Error(`Could not load cities (${res.status})`);
      const data = (await res.json()) as LocationDirectoryResponse;
      if (seq !== fetchSeqRef.current) return;
      setItems(data.items ?? []);
      setPopular(data.popular ?? []);
      setLettersPresent(data.lettersPresent ?? ALPHABET);
      setTotalCount(data.totalCount ?? 0);
      setHighlightIdx(-1);
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      setError(err instanceof Error ? err.message : "Could not load city directory.");
    } finally {
      if (seq === fetchSeqRef.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setRecentCities(readRecentCities());
    const t = setTimeout(() => searchInputRef.current?.focus(), 40);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    // Typed search: one request 300 ms after typing stops, and only from 2 characters.
    const q = search.trim();
    if (q.length === 1) return;
    const handle = setTimeout(() => {
      void fetchCities(search, activeLetter);
    }, q ? 300 : 0);
    return () => clearTimeout(handle);
  }, [open, search, activeLetter, fetchCities]);

  useEffect(() => {
    if (!open) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [open]);

  function selectManualCity(city: Pick<City, "slug" | "name" | "state"> | null) {
    // Manual selection always overrides any previously detected GPS candidate
    setGpsCandidate(null);
    setGeoMessage(null);
    if (!city) {
      onChange("all");
      setOpen(false);
      return;
    }
    writeRecentCity(city);
    setRecentCities(readRecentCities());
    onChange(city.slug);
    setOpen(false);
  }

  function handleRequestGps() {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setGpsCandidate(null);
      setGeoMessage("Geolocation is not supported in this browser. Search and select your city manually.");
      return;
    }
    setLocating(true);
    setGpsCandidate(null);
    setGeoMessage("Requesting location permission…");
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const qs = new URLSearchParams({
            lat: String(pos.coords.latitude),
            lng: String(pos.coords.longitude),
            limit: "5"
          });
          const res = await fetch(`/api/locations?${qs.toString()}`);
          if (!res.ok) throw new Error("Location lookup failed");
          const json = (await res.json()) as LocationDirectoryResponse;
          const detected = json.resolvedMarket ?? null;
          if (!detected) {
            setGeoMessage("Your location falls outside our supported Indian city inventory. Choose manually below.");
          } else {
            setGpsCandidate(detected);
            setGeoMessage(`Detected ${formatCityState(detected)}. Confirm below or pick another city.`);
          }
        } catch {
          setGeoMessage("Could not match coordinates to a supported city. Select manually below.");
        } finally {
          setLocating(false);
        }
      },
      (geoErr) => {
        setLocating(false);
        setGpsCandidate(null);
        if (geoErr.code === geoErr.PERMISSION_DENIED) {
          setGeoMessage("Location permission denied. Search and select your city manually.");
        } else if (geoErr.code === geoErr.TIMEOUT) {
          setGeoMessage("Location request timed out. Search and select your city manually.");
        } else {
          setGeoMessage("Location unavailable right now. Search and select your city manually.");
        }
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 }
    );
  }

  const displayedCities = search.trim() || activeLetter ? items : popular.length > 0 ? popular : items;

  function handleListKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (displayedCities.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightIdx((prev) => Math.min(displayedCities.length - 1, prev + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightIdx((prev) => Math.max(0, prev - 1));
    } else if (e.key === "Enter" && highlightIdx >= 0 && displayedCities[highlightIdx]) {
      e.preventDefault();
      selectManualCity(displayedCities[highlightIdx]);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={open}
          data-testid={`${testIdPrefix}-trigger`}
          className="flex min-h-11 w-full flex-1 items-center justify-between gap-2 rounded-xl border border-[#e4e6f0] bg-white px-3 py-2 text-left text-sm text-[#111319] transition hover:border-[#a01aa6] focus:border-[#a01aa6] focus:outline-none"
        >
          <span className="truncate font-medium" data-testid={`${testIdPrefix}-value`}>
            {displayLabel}
          </span>
          <span className="shrink-0 text-xs font-bold text-[#a01aa6]">Change</span>
        </button>

        <button
          type="button"
          onClick={handleRequestGps}
          disabled={locating}
          data-testid={`${testIdPrefix}-gps-btn`}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#e4e6f0] bg-[#faf7fa] px-3.5 text-xs font-bold text-[#a01aa6] transition hover:border-[#a01aa6] hover:bg-[#fbebfb] disabled:opacity-60"
        >
          <span aria-hidden="true">◎</span>
          <span>{locating ? "Locating…" : "Use my current location"}</span>
        </button>
      </div>

      {/* Inline GPS result confirmation & status */}
      {geoMessage ? (
        <div
          role="status"
          data-testid={`${testIdPrefix}-gps-status`}
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e4e6f0] bg-[#f8f9fc] px-3 py-2 text-xs"
        >
          <span className="font-medium text-[#111319]">{geoMessage}</span>
          {gpsCandidate ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid={`${testIdPrefix}-gps-confirm`}
                onClick={() => selectManualCity(gpsCandidate)}
                className="rounded-full bg-[#a01aa6] px-3 py-1 text-xs font-bold text-white hover:bg-[#7f1285]"
              >
                Use {gpsCandidate.name}
              </button>
              <button
                type="button"
                data-testid={`${testIdPrefix}-gps-dismiss`}
                onClick={() => {
                  setGpsCandidate(null);
                  setGeoMessage(null);
                  setOpen(true);
                }}
                className="rounded-full border border-[#e4e6f0] bg-white px-3 py-1 text-xs font-semibold text-[#555c6e]"
              >
                Change manually
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Accessible searchable bottom sheet (mobile) / modal (desktop) */}
      {open ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Choose preferred city"
          data-testid={`${testIdPrefix}-dialog`}
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-0 sm:items-center sm:p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="flex max-h-[88vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:rounded-3xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="border-b border-[#e4e6f0] px-5 pb-3 pt-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-extrabold text-[#111319]">Select Preferred City</h3>
                  <p className="text-xs text-[#555c6e]">
                    Search across India&apos;s city inventory or detect your location.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="min-h-9 rounded-full bg-[#f6f7fb] px-3.5 text-xs font-bold text-[#111319] hover:bg-[#e4e6f0]"
                >
                  Close
                </button>
              </div>

              <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                <input
                  ref={searchInputRef}
                  type="search"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    if (e.target.value.trim()) setActiveLetter("");
                  }}
                  onKeyDown={handleListKeyDown}
                  placeholder="Type a city or state (e.g. Coimbatore, Kerala, Pune)..."
                  aria-label="Search city or state"
                  data-testid={`${testIdPrefix}-search`}
                  className="min-h-11 flex-1 rounded-xl border border-[#e4e6f0] bg-[#faf7fa] px-3.5 text-sm text-[#111319] placeholder:text-[#555c6e] outline-none focus:border-[#a01aa6] focus:bg-white"
                />
                <button
                  type="button"
                  onClick={handleRequestGps}
                  disabled={locating}
                  className="inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#a01aa6] bg-[#fbebfb] px-3.5 text-xs font-bold text-[#a01aa6] hover:bg-[#e3dbfd] disabled:opacity-60"
                >
                  <span aria-hidden="true">◎</span>
                  <span>{locating ? "Locating…" : "Use my current location"}</span>
                </button>
              </div>

              {geoMessage ? (
                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#faf7fa] px-3 py-2 text-xs">
                  <span className="text-[#111319]">{geoMessage}</span>
                  {gpsCandidate ? (
                    <button
                      type="button"
                      onClick={() => selectManualCity(gpsCandidate)}
                      className="rounded-full bg-[#a01aa6] px-3 py-1 text-xs font-bold text-white"
                    >
                      Use {formatCityState(gpsCandidate)}
                    </button>
                  ) : null}
                </div>
              ) : null}

              {/* A–Z Letter Quick Filter */}
              <div className="mt-2.5 flex items-center gap-1 overflow-x-auto pb-1 no-scrollbar">
                <button
                  type="button"
                  onClick={() => setActiveLetter("")}
                  className={`min-h-7 shrink-0 rounded-full px-2.5 text-[11px] font-bold ${
                    activeLetter === ""
                      ? "bg-[#a01aa6] text-white"
                      : "bg-[#f3f2fa] text-[#555c6e] hover:text-[#111319]"
                  }`}
                >
                  Popular
                </button>
                {ALPHABET.map((ltr) => {
                  const has = lettersPresent.includes(ltr);
                  const active = activeLetter === ltr;
                  return (
                    <button
                      key={ltr}
                      type="button"
                      disabled={!has}
                      onClick={() => setActiveLetter(ltr)}
                      className={`min-h-7 min-w-7 shrink-0 rounded-full px-1.5 text-[11px] font-bold ${
                        active
                          ? "bg-[#a01aa6] text-white"
                          : has
                          ? "bg-[#f3f2fa] text-[#111319] hover:bg-[#fbebfb] hover:text-[#a01aa6]"
                          : "text-[#cbd0e0]"
                      }`}
                    >
                      {ltr}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              {/* Clear & Recent */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                {value && value !== "all" ? (
                  <button
                    type="button"
                    data-testid={`${testIdPrefix}-clear`}
                    onClick={() => selectManualCity(null)}
                    className="text-xs font-bold text-[#a01aa6] hover:underline"
                  >
                    Clear selection (All Cities — Pan-India)
                  </button>
                ) : (
                  <span className="text-xs text-[#555c6e]">
                    {totalCount > 0 ? `${totalCount} matching locations` : "Select a city"}
                  </span>
                )}
              </div>

              {recentCities.length > 0 && !search.trim() && !activeLetter ? (
                <div>
                  <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-[#555c6e]">
                    Recently selected
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {recentCities.map((rc) => (
                      <button
                        key={rc.slug}
                        type="button"
                        onClick={() => selectManualCity(rc)}
                        className="min-h-8 rounded-full border border-[#e4e6f0] bg-[#faf7fa] px-3 text-xs font-semibold text-[#111319] hover:border-[#a01aa6]"
                      >
                        {formatCityState(rc)}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {error ? (
                <p role="alert" className="rounded-xl bg-rose-50 p-3 text-xs font-semibold text-rose-700">
                  {error}
                </p>
              ) : loading ? (
                <p className="py-6 text-center text-xs text-[#555c6e]">Searching Indian cities…</p>
              ) : displayedCities.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#555c6e]">
                  No cities match &ldquo;{search}&rdquo;. Try another city or state name.
                </p>
              ) : (
                <ul role="listbox" aria-label="Cities" className="grid gap-1.5 sm:grid-cols-2">
                  {displayedCities.map((c, idx) => {
                    const selected = c.slug === value;
                    const highlighted = idx === highlightIdx;
                    return (
                      <li key={c.slug} role="option" aria-selected={selected}>
                        <button
                          type="button"
                          data-testid={`${testIdPrefix}-option-${c.slug}`}
                          onClick={() => selectManualCity(c)}
                          className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition ${
                            selected
                              ? "border-[#a01aa6] bg-[#fbebfb] font-bold text-[#a01aa6]"
                              : highlighted
                              ? "border-[#a01aa6] bg-[#faf7fa] text-[#111319]"
                              : "border-[#e4e6f0] bg-white text-[#111319] hover:border-[#a01aa6]"
                          }`}
                        >
                          <span className="truncate">
                            <span className="font-bold">{c.name}</span>
                            {c.state ? (
                              <span className="text-[#555c6e]"> — {c.state}</span>
                            ) : null}
                          </span>
                          {selected ? <span aria-hidden="true">✓</span> : null}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
