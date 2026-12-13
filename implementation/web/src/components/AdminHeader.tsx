"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { classifyHost, targetHostForSurface } from "@/lib/hostRouting";
import { resetClientSession } from "@/lib/clientSession";

interface AdminHeaderProps {
  activePath?: string;
}

export function AdminHeader({ activePath = "/admin" }: AdminHeaderProps) {
  const router = useRouter();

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
      data-testid="admin-surface-header"
      className="sticky top-0 z-40 border-b border-white/10 bg-[#111319] text-white"
    >
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-3">
          <Link prefetch={false} href="/admin" className="flex items-center gap-2 text-sm font-extrabold tracking-tight text-white sm:text-base">
            <img
              src="/brand/nightlifez-header.png"
              alt="nightlifez logo"
              width={28}
              height={28}
              className="h-7 w-7 rounded-lg bg-[#0b0d14] object-contain"
            />
            <span className="lowercase">nightlifez</span>
          </Link>
          <span className="rounded-full bg-white/10 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-[#c4b5fd]">
            Platform Admin Governance
          </span>
        </div>

        <nav aria-label="Platform Admin navigation" className="flex flex-wrap items-center gap-2 text-xs">
          <Link prefetch={false}
            href="/admin"
            className={`rounded-full px-3 py-1 font-bold transition ${
              activePath.startsWith("/admin") ? "bg-[#5b3df5] text-white" : "text-white/80 hover:text-white"
            }`}
          >
            Console
          </Link>
          <Link prefetch={false}
            href="/account"
            className="rounded-full border border-white/20 px-3 py-1 font-bold text-white/90 hover:border-white"
          >
            Account &amp; Sessions
          </Link>
          <button
            type="button"
            onClick={() => void handleOpenPublicSite()}
            className="rounded-full border border-white/20 px-3 py-1 font-bold text-white/90 hover:border-white"
          >
            Public Site ↗
          </button>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="rounded-full border border-[#ef4444]/60 px-3 py-1 font-bold text-[#fca5a5] hover:bg-[#ef4444]/20"
          >
            Sign Out
          </button>
        </nav>
      </div>
    </header>
  );
}
