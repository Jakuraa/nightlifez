"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { arrive, track } from "@/lib/insights/track";

const STAFF = /^\/(admin|organiser|promoter|creator|venue-portal|staff|account|lab|stats|offline)(\/|$)/;
/** Counts one view per opened page. Staff pages are never counted. */
export function VisitTracker() {
  const path = usePathname() || "/", first = useRef(true), last = useRef("");
  useEffect(() => {
    if (first.current) { first.current = false; arrive(); }
    if (last.current === path) return;
    last.current = path;
    if (!STAFF.test(path)) track("view", path);
  }, [path]);
  // Time on the site: only while the page is really open in front. Sent after 10 seconds and when the visitor leaves.
  useEffect(() => {
    let from = document.hidden ? 0 : Date.now(), deep = 0, busy = false;
    const seen = () => { busy = false; const h = document.documentElement; deep = Math.max(deep, Math.min(100, Math.round(((h.scrollTop + innerHeight) / Math.max(1, h.scrollHeight)) * 100))); };
    const scroll = () => { if (!busy) { busy = true; requestAnimationFrame(seen); } };
    const send = () => { if (!from) return; const sec = Math.round((Date.now() - from) / 1000); if (sec < 1) return; from = Date.now(); if (!STAFF.test(location.pathname)) track("stay", location.pathname, { sec: Math.min(sec, 900), sc: deep }); };
    const turn = () => { if (document.hidden) { send(); from = 0; } else from = Date.now(); };
    const t = setTimeout(send, 10_000);
    addEventListener("scroll", scroll, { passive: true }); addEventListener("pagehide", send); document.addEventListener("visibilitychange", turn);
    return () => { clearTimeout(t); removeEventListener("scroll", scroll); removeEventListener("pagehide", send); document.removeEventListener("visibilitychange", turn); };
  }, []);
  return null;
}
