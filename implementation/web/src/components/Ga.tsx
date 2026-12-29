"use client";

import { useEffect } from "react";
import { visitor } from "@/lib/insights/track";

type W = Window & { dataLayer?: unknown[]; gtag?: (...a: unknown[]) => void };
export const GTM = "GTM-NGC7TK4K", STREAM = "G-T0NNJN6B8G", OFF = "nlz_no_ga";
const STAFF = /^\/(admin|organiser|promoter|creator|venue-portal|staff|lab|stats|share|offline|account|bookings)(\/|$)/, BOT = /bot|crawl|spider|headless|externalagent|lighthouse/i;
/** Our steps in Google's own words, so its shop reports work. */
export function gaEvent(e: string, path: string, x?: string): [string, Record<string, unknown>] | null {
  const slug = /^\/events\/([a-z0-9-]+)$/.exec(path)?.[1], item = slug ? { items: [{ item_id: slug, item_name: slug.replace(/-/g, " ") }] } : {};
  switch (e) {
    case "view": return slug ? ["view_item", item] : null;
    case "form": return ["begin_checkout", item]; case "wa": return ["generate_lead", { ...item, method: "whatsapp" }];
    case "err": return ["booking_form_error", { ...item, reason: String(x ?? "").replace(/\d{4,}/g, "").slice(0, 40) }];
    case "tap": return path.startsWith("/mates") && x ? ["mates_action", { action: x.replace(/\d{4,}/g, "").slice(0, 40) }] : null;
    default: return null;
  }
}
/**
 * Google Analytics on the public pages of nightlifez.com. It starts after the page is ready, so it never slows an ad visitor down.
 * No name, no phone number, no ad personalisation. Off for our own team, for robots, and for everybody who switched it off or asks not to be tracked.
 */
export function Ga() {
  useEffect(() => {
    const w = window as W, v = visitor(); if (location.hostname !== "nightlifez.com" || v.me || BOT.test(navigator.userAgent) || (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl) return; try { if (localStorage.getItem(OFF) === "1") return; } catch { return; }
    if (STAFF.test(location.pathname)) return;
    w.dataLayer ??= []; w.gtag ??= function () { w.dataLayer!.push(arguments); }; // eslint-disable-line prefer-rest-params
    w.gtag("js", new Date()); w.gtag("consent", "default", { ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied", analytics_storage: "granted" }); w.gtag("set", { client_id: v.v, allow_google_signals: false, allow_ad_personalization_signals: false });
    const hear = (e: Event) => { const d = (e as CustomEvent<{ e: string; p: string; x?: string }>).detail; if (STAFF.test(d.p)) return; const g = gaEvent(d.e, d.p, d.x); if (g) w.gtag!("event", g[0], { ...g[1], send_to: STREAM }); }; addEventListener("nlz-step", hear);
    const here = gaEvent("view", location.pathname); if (here) w.gtag("event", here[0], { ...here[1], send_to: STREAM });
    let on = false; const start = () => { if (on) return; on = true; for (const n of WAKE) removeEventListener(n, start); clearTimeout(t); const s = document.createElement("script"); s.async = true; s.src = `https://www.googletagmanager.com/gtm.js?id=${GTM}`; document.head.appendChild(s); }, WAKE = ["pointerdown", "scroll", "keydown"] as const;
    for (const n of WAKE) addEventListener(n, start, { passive: true, once: true }); const t = setTimeout(start, 3500);
    return () => { removeEventListener("nlz-step", hear); for (const n of WAKE) removeEventListener(n, start); clearTimeout(t); };
  }, []);
  return null;
}
