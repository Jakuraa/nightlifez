"use client";

import { useState } from "react";

export function ShareInviteButton({
  path,
  title,
  text,
  label = "Invite +1",
  variant = "ghost",
  inviteTag = "plus1"
}: {
  path: string;
  title: string;
  text: string;
  label?: string;
  variant?: "ghost" | "light" | "icon";
  inviteTag?: string;
}) {
  const [status, setStatus] = useState<string | null>(null);

  function buildUrl(): string {
    const origin = typeof window !== "undefined" ? window.location.origin : "https://nightlifez.com";
    const sep = path.includes("?") ? "&" : "?";
    return `${origin}${path}${inviteTag ? `${sep}invite=${encodeURIComponent(inviteTag)}` : ""}`;
  }

  async function handleShare() {
    const url = buildUrl();
    const shareMessage = `${text}\n${url}`;
    try {
      if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
        await navigator.share({ title, text, url });
        setStatus("Shared");
      } else if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareMessage);
        setStatus("Link copied");
      } else {
        window.open(`https://wa.me/?text=${encodeURIComponent(shareMessage)}`, "_blank", "noopener,noreferrer");
        setStatus("Opened WhatsApp");
      }
      setTimeout(() => setStatus(null), 2200);
    } catch {
      // User dismissed share sheet; ignore silently.
    }
  }

  const className =
    variant === "icon"
      ? "flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-full border border-[#d5d8e6] bg-white text-[#111319] transition hover:border-[#1f4fe0]"
      : variant === "light"
      ? "inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-4 py-2 text-xs font-bold text-white transition hover:bg-white/20"
      : "inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-[#d5d8e6] bg-white px-4 py-2 text-xs font-bold text-[#111319] transition hover:border-[#1f4fe0]";

  return (
    <button
      type="button"
      aria-label={label}
      data-testid={variant === "icon" ? "sticky-share-btn" : "share-invite-btn"}
      onClick={() => void handleShare()}
      className={className}
    >
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="18" cy="5" r="3" />
        <circle cx="6" cy="12" r="3" />
        <circle cx="18" cy="19" r="3" />
        <path d="M8.59 13.51l6.83 3.98M15.41 6.51l-6.82 3.98" />
      </svg>
      {variant === "icon" ? null : <span>{status ?? label}</span>}
    </button>
  );
}
