"use client";

import { useEffect, useRef, useState } from "react";
import type { PlatformNotification } from "@nightlifez/shared";
import { hasSignedInHint } from "@/lib/clientSession";

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<PlatformNotification[]>([]);
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // Zero network requests for anonymous browsers (PR #29 invariant).
    if (!hasSignedInHint()) return;
    fetch("/api/notifications", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.notifications && Array.isArray(d.notifications)) {
          setItems(d.notifications as PlatformNotification[]);
        }
        setLoaded(true);
      })
      .catch(() => setLoaded(true));
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    window.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  if (!hasSignedInHint() || !loaded) return null;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-label="Notifications"
        aria-expanded={open}
        data-testid="notification-bell-btn"
        onClick={() => setOpen((v) => !v)}
        className="relative flex h-9 w-9 items-center justify-center rounded-full border border-[#e5e8ef] bg-[#f7f8fa] text-[#111319] transition hover:border-[#1f4fe0]"
      >
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {items.length > 0 ? (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#5b3df5] px-1 text-[9px] font-bold text-white">
            {items.length > 9 ? "9+" : items.length}
          </span>
        ) : null}
      </button>

      {open ? (
        <div
          data-testid="notification-drawer"
          className="fixed inset-x-3 top-28 z-50 rounded-2xl border border-[#e4e6f0] bg-white p-3 shadow-xl sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-80"
        >
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-extrabold text-[#111319]">Updates</span>
            <a href="/account" className="text-[11px] font-bold text-[#1f4fe0] hover:underline">
              View all →
            </a>
          </div>
          {items.length === 0 ? (
            <p className="py-4 text-center text-xs text-[#5e6473]">No updates yet.</p>
          ) : (
            <ul className="max-h-64 space-y-2 overflow-y-auto">
              {items.slice(0, 5).map((n) => (
                <li key={n.id} className="rounded-xl bg-[#f6f7fb] p-2.5 text-xs">
                  <p className="font-bold text-[#111319]">{n.title}</p>
                  <p className="mt-0.5 text-[#5e6473]">{n.body}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
    </div>
  );
}
