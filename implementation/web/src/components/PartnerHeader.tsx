"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { BrandMark } from "./BrandMark";
import { classifyHost, targetHostForSurface } from "@/lib/hostRouting";
import { resetClientSession } from "@/lib/clientSession";

interface PartnerHeaderProps {
  surfaceLabel?: string;
}

const PARTNER_NAV = [
  { href: "/organiser", label: "Organizer OS" },
  { href: "/creator", label: "Creator Portal" },
  { href: "/promoter", label: "Partner Tools" },
  { href: "/promoter/apply", label: "Creator Apply" },
  { href: "/venue-portal", label: "Venue Portal" },
  { href: "/staff", label: "Staff Scanner" }
] as const;

export function PartnerHeader({ surfaceLabel = "Partner & Operations Hub" }: PartnerHeaderProps) {
  const pathname = usePathname() || "/organiser";
  const router = useRouter();
  const isDemo =
    typeof window !== "undefined" && window.location.hostname.startsWith("demo.");

  async function handleOpenPublicSite() {
    if (typeof window === "undefined") return;
    const surface = classifyHost(window.location.host);
    if (surface === "preview" || surface === "demo") {
      router.push("/");
      return;
    }
    try {
      const res = await fetch("/api/auth/host-handoff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetSurface: "public", targetPath: "/" })
      });
      if (res.ok) {
        const json = (await res.json()) as { redirectUrl?: string };
        if (json.redirectUrl) {
          window.location.href = json.redirectUrl;
          return;
        }
      }
    } catch {
      // Fallback to public root navigation
    }
    window.location.href = `${window.location.protocol}//${targetHostForSurface("public", window.location.host)}/`;
  }

  async function handleSignOut() {
    resetClientSession();
    await fetch("/api/auth/signout", { method: "POST" }).catch(() => {});
    router.push("/account");
  }

  return (
    <header
      data-testid="partner-surface-header"
      className="sticky top-0 z-40 border-b border-[#e5e3f1] bg-white/95 backdrop-blur-md"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
        <BrandMark href="/organiser" size={30} subtitle={surfaceLabel} isDemo={isDemo} />

        <nav aria-label="Partner workspace switcher" className="flex flex-wrap items-center gap-1.5 text-xs">
          {PARTNER_NAV.map((item) => {
            const active =
              item.href === "/promoter"
                ? pathname === "/promoter"
                : pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link prefetch={false}
                key={item.href}
                href={item.href}
                className={`rounded-full px-3 py-1.5 font-bold transition ${
                  active
                    ? "bg-[#5b3df5] text-white"
                    : "border border-[#e5e3f1] bg-[#f7f6fc] text-[#111319] hover:border-[#5b3df5]"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
          <Link prefetch={false}
            href="/account"
            className="rounded-full border border-[#e5e3f1] bg-white px-3 py-1.5 font-bold text-[#111319] hover:border-[#5b3df5]"
          >
            Account
          </Link>
          <button
            type="button"
            onClick={() => void handleOpenPublicSite()}
            className="rounded-full border border-[#e5e3f1] bg-white px-3 py-1.5 font-bold text-[#111319] hover:border-[#5b3df5]"
          >
            Public Site ↗
          </button>
          {pathname !== "/account" ? (
            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="rounded-full border border-[#fecaca] bg-white px-3 py-1.5 font-bold text-[#dc2626] hover:bg-[#fef2f2]"
            >
              Sign Out
            </button>
          ) : null}
        </nav>
      </div>
    </header>
  );
}
