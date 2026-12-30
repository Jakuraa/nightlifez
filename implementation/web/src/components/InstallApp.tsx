"use client";

import { useEffect, useState } from "react";

interface Prompt extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> }
declare global { interface Window { nlzInstall?: Prompt | null } }
export const isApp = () => window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
/** What works on this phone: tap = the browser installs it; chrome = this browser cannot, Chrome can; safari = leave the Instagram window first; the rest are steps. */
export type How = "tap" | "chrome" | "menu" | "samsung" | "firefox" | "iphone" | "safari" | null;
const HAVE = "nlz_app_installed";
export const markInstalled = () => { try { localStorage.setItem(HAVE, "1"); } catch { /* private window */ } dispatchEvent(new Event("nlz-install")); };
export const hasApp = () => { try { return isApp() || localStorage.getItem(HAVE) === "1"; } catch { return isApp(); } };
export function howFor(ua: string, offered: boolean, touch = 0): How {
  if (offered) return "tap";
  const inside = /Instagram|FBAN|FBAV|FB_IAB|WhatsApp|Snapchat|Line\/|Twitter|LinkedInApp|; wv\)/i.test(ua);
  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && touch > 1)) return inside ? "safari" : "iphone";
  if (!/Android/i.test(ua)) return null;
  if (inside) return "chrome";
  if (/SamsungBrowser/i.test(ua)) return "samsung";
  if (/Firefox/i.test(ua)) return "firefox";
  return /Chrome\//.test(ua) && !/EdgA|OPR|OPX|UCBrowser|MiuiBrowser|HeyTapBrowser|VivoBrowser|DuckDuckGo|YaBrowser/i.test(ua) ? "menu" : "chrome";
}
export const STEPS: Record<Exclude<How, null>, string> = {
  tap: "One tap. It is free and very small.",
  chrome: "This browser cannot install the app. Open it in Chrome, then tap Install.",
  menu: "Tap the three dots ⋮ at the top, then “Install app” or “Add to Home screen”.",
  samsung: "Tap the menu ☰ at the bottom, then “Add page to”, then “Home screen”.",
  firefox: "Tap the three dots ⋮, then “Install” or “Add app to Home screen”.",
  iphone: "Tap the share button, then “Add to Home Screen”. No share button? Tap ••• first.",
  safari: "Tap ••• at the top, then “Open in external browser”. Then add it to your Home Screen."
};
/** Android opens this same page in Chrome, and the install window comes up there. */
export function chromeLink(): string { const u = new URL(location.href); u.searchParams.set("install", "1"); return `intent://${u.host}${u.pathname}${u.search}#Intent;scheme=https;package=com.android.chrome;end`; }
/** The browser offers the install once and early, so a small script in the page head keeps the offer for this button. */
export function useInstall(): { can: How; run: () => Promise<boolean> } {
  const [can, setCan] = useState<How>(null);
  useEffect(() => {
    const read = () => setCan(hasApp() ? null : howFor(navigator.userAgent, Boolean(window.nlzInstall), navigator.maxTouchPoints));
    read(); addEventListener("nlz-install", read); return () => removeEventListener("nlz-install", read);
  }, []);
  return { can, run: async () => { const p = window.nlzInstall; if (!p) return false; await p.prompt(); const c = await p.userChoice.catch(() => ({ outcome: "dismissed" })); window.nlzInstall = null; if (c.outcome === "accepted") markInstalled(); else window.dispatchEvent(new Event("nlz-install")); return c.outcome === "accepted"; } };
}
export async function toOneApp() { const path = "/organiser/sell"; try { const r = await fetch("/api/auth/host-handoff", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ targetSurface: "public", targetPath: path }) }), j = (await r.json()) as { redirectUrl?: string }; if (r.ok && j.redirectUrl) { location.href = j.redirectUrl; return; } } catch { /* the login opens */ } location.href = `https://nightlifez.com${path}`; }
/** One card on the organiser's home page. It says exactly what to tap on this phone. */
export function InstallCard({ always }: { always?: boolean }) {
  const { can, run } = useInstall(), [hide, setHide] = useState(true), KEY = "nlz_org_install";
  useEffect(() => { try { setHide(!always && Date.now() - Number(localStorage.getItem(KEY) ?? 0) < 7 * 864e5); } catch { setHide(false); } }, [always]);
  const [old, setOld] = useState(false); useEffect(() => setOld(location.hostname.startsWith("partner.")), []);
  if (!can || hide) return null;
  if (old) return <section data-testid="install-card" className="flex items-start gap-4 rounded-3xl border border-[#e4e6f0] bg-white p-4 sm:p-5"><img src="/icons/icon-192x192.png" alt="" className="size-12 shrink-0 rounded-2xl" /><div><h2 className="font-extrabold">One app for your events and your tickets</h2><p className="mt-0.5 text-sm text-[#5e6473]">Open it on nightlifez.com and put it on your phone there. You stay logged in.</p><button type="button" onClick={() => void toOneApp()} className="mt-3 min-h-11 rounded-full nlz-rgb px-5 text-sm font-bold text-white">Open the app</button></div></section>;
  return (
    <section data-testid="install-card" className="flex items-start gap-4 rounded-3xl border border-[#e4e6f0] bg-white p-4 sm:p-5">
      <img src="/icons/icon-192x192.png" alt="" className="size-12 shrink-0 rounded-2xl" />
      <div className="min-w-0 flex-1"><h2 className="font-extrabold">Put NIGHTLIFEZ on your phone</h2>
        <p className="mt-0.5 text-sm text-[#5e6473]">{can === "tap" ? "Your tickets, and your own events if you have some, with one tap. The pass opens without internet too." : STEPS[can]}</p>
        <div className="mt-3 flex flex-wrap gap-2">{can === "tap" ? <button type="button" onClick={() => void run()} className="min-h-11 rounded-full nlz-rgb px-5 text-sm font-bold text-white">Install the app</button> : can === "chrome" ? <a href={chromeLink()} className="inline-flex min-h-11 items-center rounded-full nlz-rgb px-5 text-sm font-bold text-white">Install with Chrome</a> : null}{always ? null : <button type="button" onClick={() => { setHide(true); try { localStorage.setItem(KEY, String(Date.now())); } catch { /* private window */ } }} className="min-h-11 rounded-full px-3 text-sm font-bold text-[#5e6473]">Not now</button>}</div></div>
    </section>
  );
}
