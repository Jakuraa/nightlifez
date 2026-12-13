"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { City, LocationDirectoryResponse } from "@nightlifez/shared";
import { LocationDirectoryModal } from "@/components/LocationDirectoryModal";
import { cityCookieString, cityHomeHref } from "@/lib/cityRoutes";

/**
 * City picker on the static home page (shown to visitors who have not chosen a city).
 * Choosing a city records it in the nlz_preferred_city cookie (browser only) and opens the
 * city's cached page; on later visits the edge middleware rewrites / to that page.
 */
export function CityPickerHero({ popular }: { popular: City[] }) {
  const router = useRouter();
  const [modalOpen, setModalOpen] = useState(false);
  const [geoStatus, setGeoStatus] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);

  function choose(slug: string) {
    document.cookie = cityCookieString(slug, window.location.protocol === "https:");
    setModalOpen(false);
    router.push(cityHomeHref(slug));
  }

  function useGps() {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setGeoStatus("Location is unavailable on this browser. Pick your city below.");
      return;
    }
    setLocating(true);
    setGeoStatus("Finding the nearest city…");
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const qs = new URLSearchParams({
            lat: pos.coords.latitude.toFixed(2),
            lng: pos.coords.longitude.toFixed(2),
            limit: "10"
          });
          const res = await fetch(`/api/locations?${qs.toString()}`);
          if (!res.ok) throw new Error("lookup failed");
          const json = (await res.json()) as LocationDirectoryResponse;
          const nearest = json.resolvedMarket ?? json.items?.[0] ?? null;
          if (nearest) {
            choose(nearest.slug);
            return;
          }
          setGeoStatus("We could not match your location to a city. Pick your city below.");
        } catch {
          setGeoStatus("We could not match your location to a city. Pick your city below.");
        } finally {
          setLocating(false);
        }
      },
      () => {
        setLocating(false);
        setGeoStatus("Location permission was denied. Pick your city below.");
      },
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 600000 }
    );
  }

  return (
    <section
      data-testid="city-picker"
      className="mx-auto mt-6 max-w-7xl rounded-3xl border border-[#e4e6f0] bg-white px-4 py-5 sm:px-6"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-[#111319] sm:text-2xl">Pick your city</h1>
          <p className="mt-1 text-xs text-[#5e6473] sm:text-sm">
            See what is on near you tonight. You can change it any time from the header.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={useGps}
            disabled={locating}
            data-testid="city-picker-gps"
            className="min-h-[40px] rounded-full border border-[#5b3df5] bg-[#efeafe] px-4 text-xs font-bold text-[#5b3df5] disabled:opacity-60"
          >
            {locating ? "Locating…" : "Use my location"}
          </button>
          <button
            type="button"
            onClick={() => setModalOpen(true)}
            data-testid="city-picker-search"
            className="min-h-[40px] rounded-full border border-[#e4e6f0] bg-white px-4 text-xs font-bold text-[#111319] hover:border-[#5b3df5]"
          >
            Search all cities
          </button>
        </div>
      </div>
      {geoStatus ? (
        <p role="status" data-testid="city-picker-status" className="mt-3 text-xs font-semibold text-[#5e6473]">
          {geoStatus}
        </p>
      ) : null}
      <ul className="mt-4 flex flex-wrap gap-2" data-testid="city-picker-list" aria-label="Popular cities">
        {popular.map((c) => (
          <li key={c.slug}>
            <a
              href={cityHomeHref(c.slug)}
              onClick={(e) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                e.preventDefault();
                choose(c.slug);
              }}
              data-city={c.slug}
              className="inline-flex min-h-[40px] items-center rounded-full border border-[#e4e6f0] bg-[#f6f7fb] px-4 text-xs font-bold text-[#111319] transition hover:border-[#5b3df5]"
            >
              {c.name}
            </a>
          </li>
        ))}
      </ul>
      <LocationDirectoryModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        selectedCity="all"
        initialPopular={popular}
        onSelectCity={(slug) => choose(slug)}
      />
    </section>
  );
}
