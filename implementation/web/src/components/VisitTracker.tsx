"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { arrive, flush, setMeter, track } from "@/lib/insights/track";

const STAFF = /^\/(admin|organiser|promoter|creator|venue-portal|staff|account|lab|stats|share|offline)(\/|$)/;
/** The offer page for organisers has the same address as their account: count it only while the offer is on screen. */
const staff = () => STAFF.test(location.pathname) && !document.querySelector("[data-organiser-offer]");
/** What was tapped, in words. Never anything a visitor typed. */
function nameOf(el: Element): string {
  const to = el.getAttribute("href") ?? "", ev = /^\/events\/([a-z0-9-]+)$/.exec(to)?.[1];
  return ev ? `event ${ev}` : (el.getAttribute("aria-label") || (el as HTMLElement).innerText || to).replace(/\d{6,}/g, "").replace(/\s+/g, " ").trim().slice(0, 32);
}
/** Counts what visitors do: pages, taps, time, scrolling, and how fast the page was on their phone. Staff pages are never counted. */
export function VisitTracker() {
  const path = usePathname() || "/", first = useRef(true), last = useRef("");
  useEffect(() => {
    if (first.current) { first.current = false; arrive(); }
    if (last.current === path) return;
    last.current = path;
    if (!staff()) track("view", path);
  }, [path]);
  useEffect(() => {
    let from = document.hidden ? 0 : Date.now(), deep = 0, busy = false, ld = 0, sent = false, idle = Date.now();
    const seen = () => { busy = false; const h = document.documentElement; deep = Math.max(deep, Math.min(100, Math.round(((h.scrollTop + innerHeight) / Math.max(1, h.scrollHeight)) * 100))); };
    const scroll = () => { idle = Date.now(); if (!busy) { busy = true; requestAnimationFrame(seen); } };
    let po: PerformanceObserver | undefined;
    try { po = new PerformanceObserver((l) => { const e = l.getEntries().at(-1); if (e) ld = Math.round(e.startTime); }); po.observe({ type: "largest-contentful-paint", buffered: true }); } catch { /* older phone */ }
    setMeter(() => {
      const sec = from ? Math.min(900, Math.round((Date.now() - from) / 1000)) : 0; if (from && sec) from = Date.now();
      const speed = !sent && ld ? { ld, net: (navigator as { connection?: { effectiveType?: string } }).connection?.effectiveType } : {}; if (!sent && ld) sent = true;
      return { sec: staff() ? 0 : sec, sc: deep, ...speed };
    });
    const leave = () => { if (!staff() || from === 0) flush(); from = 0; };
    const turn = () => { if (document.hidden) leave(); else from = idle = Date.now(); };
    const back = (e: PageTransitionEvent) => { if (e.persisted) { from = Date.now(); if (!staff()) track("back"); } };
    const tap = (e: MouseEvent) => {
      idle = Date.now(); if (staff()) return;
      const el = (e.target as Element | null)?.closest?.("a,button,summary,[role=button]"); if (!el || el.closest("[data-nt]")) return;
      const n = nameOf(el); if (n) track("tap", location.pathname, n);
    };
    // 10 seconds, then once a minute while someone is really reading.
    const t1 = setTimeout(() => { if (from && !staff()) flush(); }, 10_000), t2 = setInterval(() => { if (from && !staff() && Date.now() - idle < 60_000) flush(); }, 60_000);
    addEventListener("scroll", scroll, { passive: true }); addEventListener("pagehide", leave); addEventListener("pageshow", back); document.addEventListener("visibilitychange", turn); document.addEventListener("click", tap, true);
    return () => { clearTimeout(t1); clearInterval(t2); po?.disconnect(); setMeter(null); removeEventListener("scroll", scroll); removeEventListener("pagehide", leave); removeEventListener("pageshow", back); document.removeEventListener("visibilitychange", turn); document.removeEventListener("click", tap, true); };
  }, []);
  return null;
}
