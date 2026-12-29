"use client";

import Link from "next/link";
import { prefetchFor } from "@/lib/prefetchPolicy";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { cityEventsHref, cityFromPath, cityHomeHref } from "@/lib/cityRoutes";

const PARTNER_OR_ADMIN_PREFIXES = ["/organiser", "/promoter", "/creator", "/venue-portal", "/staff", "/admin", "/stats", "/share"];

import { MARKET } from "@/lib/market";

const MARKET_TABS = [
  { href: "/", label: "For You", match: (p: string) => p === "/" || /^\/c\/[^/]+$/.test(p) },
  { href: "/events", label: "Events", match: (p: string) => p.startsWith("/events") || /^\/c\/[^/]+\/events/.test(p) },
  { href: "/mates", label: "Mates", match: (p: string) => p.startsWith("/mates") },
  { href: "/bookings", label: "Tickets", match: (p: string) => p.startsWith("/bookings") },
  { href: "/account", label: "Profile", match: (p: string) => p.startsWith("/account") }
];
const ICON: Record<string, string> = { "/": "M3 11l9-8 9 8v10h-6v-6H9v6H3z", "/events": "M4 6h16v14H4zM4 10h16M8 3v4m8-4v4", "/mates": "M8.5 11a3.2 3.2 0 100-6.400 3.200 3.200 0 000 6.400zM2.500 20c0-3.500 2.700-5.500 6-5.500s6 2 6 5.500M16 5a3.200 3.200 0 010 6M17.500 14.800c2.400.5 4 2.300 4 5.200", "/bookings": "M4 7h16v4a2 2 0 000 4v3H4v-3a2 2 0 000-4zM14 7v11", "/account": "M12 12a4 4 0 100-8 4 4 0 000 8zm-8 9c0-4 4-6 8-6s8 2 8 6" };
const BOTTOM_TABS = MARKET ? MARKET_TABS : [

  { href: "/", label: "For You", match: (p: string) => p === "/" || /^\/c\/[^/]+$/.test(p) },
  { href: "/events", label: "Events", match: (p: string) => p.startsWith("/events") || /^\/c\/[^/]+\/events/.test(p) },
  { href: "/trips", label: "Trips", match: (p: string) => p.startsWith("/trips") },
  {
    href: "/exclusive-access",
    label: "Exclusive",
    match: (p: string) => p.startsWith("/exclusive-access") || p.startsWith("/memberships")
  }
];

export function MobileBottomNav() {
  const pathname = usePathname() || "/";
  const [nonConsumerHost, setNonConsumerHost] = useState(false);
  const [activeCity, setActiveCity] = useState<string | null>(null);

  useEffect(() => {
    const h = window.location.hostname.toLowerCase();
    if (h.startsWith("admin.") || h.startsWith("partner.")) {
      setNonConsumerHost(true);
    }
    const fromUrl = cityFromPath(pathname) ?? new URLSearchParams(window.location.search).get("city")?.trim();
    if (fromUrl) {
      setActiveCity(fromUrl === "all" ? null : fromUrl);
      return;
    }
    const match = document.cookie.match(/(?:^|;\s*)nlz_preferred_city=([^;]+)/);
    if (match?.[1]) {
      const decoded = decodeURIComponent(match[1]);
      setActiveCity(decoded === "all" ? null : decoded);
    } else {
      setActiveCity(null);
    }
  }, [pathname]);

  // Hide consumer bottom nav on partner/admin portals and dedicated booking checkout flows
  if (
    nonConsumerHost ||
    PARTNER_OR_ADMIN_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)) ||
    pathname.startsWith("/checkout/") ||
    pathname.startsWith("/exclusive-access/join/") ||
    /^\/events\/[^/]+\/book/.test(pathname) ||
    /^\/events\/[^/]+$/.test(pathname)
  ) {
    return null;
  }

  return (
    <nav
      aria-label="Mobile navigation"
      data-testid="mobile-bottom-nav"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-[#e5e8ef] bg-white/95 backdrop-blur-md md:hidden nlz-safe-bottom"
    >
      <div className={`mx-auto grid max-w-lg ${BOTTOM_TABS.length === 5 ? "grid-cols-5" : "grid-cols-4"} px-1 pt-1`}>
        {BOTTOM_TABS.map((tab) => {
          const active = tab.match(pathname);
          const href =
            tab.href === "/"
              ? cityHomeHref(activeCity)
              : tab.href === "/events"
                ? cityEventsHref(activeCity)
                : activeCity && !MARKET
                  ? `${tab.href}?city=${encodeURIComponent(activeCity)}`
                  : tab.href;
          return (
            <Link prefetch={prefetchFor(href)}
              key={tab.href}
              href={href}
              className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl px-1 py-1 text-[11px] font-bold transition ${
                active ? "text-[#1f4fe0]" : "text-[#555c6e] hover:text-[#111319]"
              }`}
            >
              {MARKET ? <svg viewBox="0 0 24 24" className={`mb-0.5 size-6 rounded-lg p-0.5 ${active ? "bg-[#e3ebff]" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICON[tab.href] ?? ""} /></svg> : <span
                className={`mb-0.5 h-1 w-5 rounded-full transition ${
                  active ? "nlz-rgb" : "bg-transparent"
                }`}
                aria-hidden="true"
              />}
              <span className="truncate">{tab.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
