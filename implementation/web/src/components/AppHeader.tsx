"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { findLocationBySlug, type City } from "@nightlifez/shared";
import { LocationDirectoryModal } from "./LocationDirectoryModal";

interface AppHeaderProps {
    cities: City[];
    selectedCity?: string;
}

const SECONDARY_TABS = [
    { href: "/", label: "For You", match: (p: string) => p === "/" },
    { href: "/events", label: "Events", match: (p: string) => p.startsWith("/events") },
    { href: "/trips", label: "Trips", match: (p: string) => p.startsWith("/trips") },
    { href: "/memberships", label: "Memberships", match: (p: string) => p.startsWith("/memberships") },
    { href: "/organiser", label: "For Organisers", match: (p: string) => p.startsWith("/organiser") }
] as const;

export function AppHeader({ cities, selectedCity = "all" }: AppHeaderProps) {
    const pathname = usePathname();
    const router = useRouter();
    const [cityModalOpen, setCityModalOpen] = useState(false);
    const [searchQuery, setSearchQuery] = useState("");
    const [searchScope, setSearchScope] = useState("all");

    const activeCity = cities.find((c) => c.slug === selectedCity) ?? findLocationBySlug(selectedCity);
    const parentCity = activeCity?.parentSlug ? findLocationBySlug(activeCity.parentSlug) : null;
    const activeCityLabel = selectedCity === "all" ? "All Cities" : activeCity?.name ?? selectedCity;
    const activeLocality =
        selectedCity === "all"
            ? "India · Pan-city discovery"
            : parentCity
                ? `${parentCity.name} · ${activeCity?.state ?? ""}`
                : activeCity?.locality ?? (activeCity?.district && activeCity.district !== activeCity.name ? `${activeCity.district}, ${activeCity.state}` : activeCity?.state ?? "");

    function chooseCity(slug: string) {
        setCityModalOpen(false);
        const base =
            pathname === "/events" || pathname === "/trips" || pathname === "/memberships" || pathname === "/search"
                ? pathname
                : "/";
        router.push(slug === "all" ? base : `${base}?city=${encodeURIComponent(slug)}`);
    }

    function handleSearchSubmit(e: React.FormEvent) {
        e.preventDefault();
        const params = new URLSearchParams();
        if (searchQuery.trim()) params.set("q", searchQuery.trim());
        if (searchScope !== "all") params.set("type", searchScope);
        if (selectedCity !== "all") params.set("city", selectedCity);
        router.push(`/search?${params.toString()}`);
    }

    return (
        <>
        <header className="sticky top-0 z-40 border-b border-[#e4e6f0] bg-white/95 backdrop-blur-md">
            {/* Primary Header Row */}
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2.5 px-3 py-2.5 sm:px-6 lg:flex-nowrap lg:gap-4">
                <div className="flex min-w-0 items-center gap-2.5 sm:gap-4">
                    <Link
                        href="/"
                        className="flex shrink-0 items-center gap-2 text-base font-extrabold tracking-tight text-[#111319] sm:text-lg"
                    >
                        <svg
                            width="32"
                            height="32"
                            viewBox="0 0 64 64"
                            fill="none"
                            aria-hidden="true"
                            className="shrink-0"
                        >
                            <defs>
                                <linearGradient id="nlz-hdr-g" x1="0%" y1="0%" x2="100%" y2="100%">
                                    <stop offset="0%" stopColor="#5B3DF5" />
                                    <stop offset="100%" stopColor="#E11D48" />
                                </linearGradient>
                            </defs>
                            <rect width="64" height="64" rx="16" fill="url(#nlz-hdr-g)" />
                            <path d="M18 46V18H25L39 36V18H46V46H39L25 28V46H18Z" fill="#FFFFFF" />
                        </svg>
                        <span>NIGHTLIFEZ</span>
                    </Link>

                    <button
                        type="button"
                        onClick={() => setCityModalOpen(true)}
                        aria-label="Select city"
                        className="flex min-w-0 items-center gap-2 rounded-full border border-[#e4e6f0] bg-[#f6f7fb] px-3 py-1.5 text-left transition hover:border-[#5b3df5]"
                    >
                        <span className="text-[#5b3df5]" aria-hidden="true">
                            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor">
                                <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5a2.5 2.5 0 010-5 2.5 2.5 0 010 5z" />
                            </svg>
                        </span>
                        <span className="min-w-0">
                            <span className="block truncate text-xs font-bold text-[#111319] sm:text-sm">
                                {activeCityLabel}
                            </span>
                            <span className="hidden truncate text-[10px] text-[#5e6473] sm:block">
                                {activeLocality}
                            </span>
                        </span>
                        <span aria-hidden="true" className="text-xs text-[#5e6473]">
                            ▾
                        </span>
                    </button>
                </div>

                {/* Unified Search Bar */}
                <form
                    onSubmit={handleSearchSubmit}
                    className="order-3 flex w-full items-center overflow-hidden rounded-full border border-[#e4e6f0] bg-[#f6f7fb] pl-3 pr-1.5 transition focus-within:border-[#5b3df5] focus-within:bg-white lg:order-2 lg:max-w-lg lg:flex-1"
                >
                    <select
                        aria-label="Search category"
                        value={searchScope}
                        onChange={(e) => setSearchScope(e.target.value)}
                        className="hidden bg-transparent pr-2 text-xs font-semibold text-[#5e6473] outline-none sm:block"
                    >
                        <option value="all">All</option>
                        <option value="events">Events</option>
                        <option value="artists">Artists</option>
                    </select>
                    <span className="hidden h-4 w-px bg-[#cbd0e0] sm:block" aria-hidden="true" />
                    <input
                        type="search"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search events, parties, artists, venues..."
                        aria-label="Search NIGHTLIFEZ"
                        className="min-w-0 flex-1 bg-transparent px-2.5 py-2 text-xs text-[#111319] placeholder:text-[#5e6473] outline-none sm:text-sm"
                    />
                    <button
                        type="submit"
                        className="shrink-0 rounded-full bg-[#5b3df5] px-3.5 py-1.5 text-xs font-bold text-white transition hover:bg-[#4328d6]"
                    >
                        Search
                    </button>
                </form>

                {/* Account & Tickets */}
                <div className="order-2 flex shrink-0 items-center gap-2 lg:order-3">
                    <Link
                        href="/bookings"
                        className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition sm:text-sm ${pathname.startsWith("/bookings")
                            ? "border-[#5b3df5] bg-[#efeafe] text-[#5b3df5]"
                            : "border-[#e4e6f0] bg-white text-[#111319] hover:border-[#5b3df5]"
                            }`}
                    >
                        Tickets
                    </Link>
                    <Link
                        href="/account"
                        aria-label="Account and profile"
                        className={`flex h-9 w-9 items-center justify-center rounded-full border transition ${pathname.startsWith("/account")
                            ? "border-[#5b3df5] bg-[#efeafe] text-[#5b3df5]"
                            : "border-[#e4e6f0] bg-[#f6f7fb] text-[#111319] hover:border-[#5b3df5]"
                            }`}
                    >
                        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                            <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                            <circle cx="12" cy="7" r="4" />
                        </svg>
                    </Link>
                </div>
            </div>

            {/* Secondary Category Navigation */}
            <nav
                aria-label="Discovery categories"
                className="mx-auto flex max-w-7xl items-center gap-1 overflow-x-auto px-3 sm:gap-2 sm:px-6"
            >
                {SECONDARY_TABS.map((tab) => {
                    const active = tab.match(pathname);
                    const href =
                        selectedCity !== "all" && tab.href !== "/"
                            ? `${tab.href}?city=${encodeURIComponent(selectedCity)}`
                            : selectedCity !== "all" && tab.href === "/"
                                ? `/?city=${encodeURIComponent(selectedCity)}`
                                : tab.href;

                    return (
                        <Link
                            key={tab.href}
                            href={href}
                            className={`shrink-0 border-b-2 px-3 py-2.5 text-xs font-bold transition sm:px-4 sm:text-sm ${active
                                ? "border-[#5b3df5] text-[#5b3df5]"
                                : "border-transparent text-[#5e6473] hover:text-[#111319]"
                                }`}
                        >
                            {tab.label}
                        </Link>
                    );
                })}
            </nav>
        </header>

        {/* City Selector Dialog / A-Z India Directory (outside backdrop-blur header so fixed inset-0 is viewport-relative) */}
        <LocationDirectoryModal
            open={cityModalOpen}
            onClose={() => setCityModalOpen(false)}
            selectedCity={selectedCity}
            initialPopular={cities}
            onSelectCity={(slug) => chooseCity(slug)}
        />
        </>
    );
}
