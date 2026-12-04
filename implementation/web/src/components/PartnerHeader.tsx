"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { classifyHost, targetHostForSurface } from "@/lib/hostRouting";

interface PartnerHeaderProps {
  surfaceLabel?: string;
}

const PARTNER_NAV = [
  { href: "/organiser", label: "Organizer OS" },
  { href: "/promoter", label: "Promoter Portal" },
  { href: "/venue-portal", label: "Venue Portal" },
  { href: "/staff", label: "Staff Scanner" }
] as const;

export function PartnerHeader({ surfaceLabel = "Partner & Operations Hub" }: PartnerHeaderProps) {
  const pathname = usePathname();
  const router = useRouter();

  async function handleOpenPublicSite() {
    if (typeof window === "undefined") return;
    const surface = classifyHost(window.location.host);
    if (surface === "preview") {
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
    await fetch("/api/auth/signout", { method: "POST" }).catch(() => {});
    router.push("/account");
  }

  return (
    <header
      data-testid="partner-surface-header"
      className="sticky top-0 z-40 border-b border-[#e4e6f0] bg-white/95 backdrop-blur-md"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
        <div className="flex flex-wrap items-center gap-2.5">
          <Link href="/organiser" className="flex items-center gap-2 text-base font-extrabold tracking-tight text-[#111319]">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#5b3df5] text-xs font-black text-white">
              N
            </span>
            <span>NIGHTLIFEZ</span>
          </Link>
          <span className="rounded-full bg-[#efeafe] px-2.5 py-0.5 text-[11px] font-bold text-[#5b3df5]">
            {surfaceLabel}
          </span>
        </div>

        <nav aria-label="Partner workspace switcher" className="flex flex-wrap items-center gap-1.5 text-xs">
          {PARTNER_NAV.map((item) => {
            const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`rounded-full px-3 py-1 font-bold transition ${
                  active
                    ? "bg-[#5b3df5] text-white"
                    : "border border-[#e4e6f0] bg-[#f6f7fb] text-[#111319] hover:border-[#5b3df5]"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
          <Link
            href="/account"
            className="rounded-full border border-[#e4e6f0] bg-white px-3 py-1 font-bold text-[#111319] hover:border-[#5b3df5]"
          >
            Account
          </Link>
          <button
            type="button"
            onClick={() => void handleOpenPublicSite()}
            className="rounded-full border border-[#e4e6f0] bg-white px-3 py-1 font-bold text-[#111319] hover:border-[#5b3df5]"
          >
            Public Site ↗
          </button>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="rounded-full border border-[#fecaca] bg-white px-3 py-1 font-bold text-[#dc2626] hover:bg-[#fef2f2]"
          >
            Sign Out
          </button>
        </nav>
      </div>
    </header>
  );
}
