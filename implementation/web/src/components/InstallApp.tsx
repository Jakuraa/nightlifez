"use client";

import { useEffect, useState } from "react";

interface Prompt extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> }
declare global { interface Window { nlzInstall?: Prompt | null } }
export const isApp = () => window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
/** The browser offers the install only once and early, so PwaRuntime keeps the offer for this button. */
export function useInstall(): { can: "tap" | "iphone" | "menu" | null; run: () => Promise<boolean> } {
  const [can, setCan] = useState<"tap" | "iphone" | "menu" | null>(null);
  useEffect(() => {
    const read = () => { const ua = navigator.userAgent; setCan(isApp() ? null : window.nlzInstall ? "tap" : /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? "iphone" : /Android/i.test(ua) ? "menu" : null); };
    read(); addEventListener("nlz-install", read); addEventListener("appinstalled", read); return () => { removeEventListener("nlz-install", read); removeEventListener("appinstalled", read); };
  }, []);
  return { can, run: async () => { const p = window.nlzInstall; if (!p) return false; await p.prompt(); const c = await p.userChoice.catch(() => ({ outcome: "dismissed" })); window.nlzInstall = null; window.dispatchEvent(new Event("nlz-install")); return c.outcome === "accepted"; } };
}
async function toOneApp() { const path = "/organiser/sell"; try { const r = await fetch("/api/auth/host-handoff", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ targetSurface: "public", targetPath: path }) }), j = (await r.json()) as { redirectUrl?: string }; if (r.ok && j.redirectUrl) { location.href = j.redirectUrl; return; } } catch { /* the login opens */ } location.href = `https://nightlifez.com${path}`; }
/** One card on the organiser's home page. It says exactly what to tap on this phone. */
export function InstallCard({ always }: { always?: boolean }) {
  const { can, run } = useInstall(), [hide, setHide] = useState(true), KEY = "nlz_org_install";
  useEffect(() => { try { setHide(!always && Date.now() - Number(localStorage.getItem(KEY) ?? 0) < 7 * 864e5); } catch { setHide(false); } }, [always]);
  const [old, setOld] = useState(false); useEffect(() => setOld(location.hostname.startsWith("partner.")), []);
  if (!can || hide) return null;
  if (old) return <section data-testid="install-card" className="flex items-start gap-4 rounded-3xl border border-[#e4e6f0] bg-white p-4 sm:p-5"><img src="/icons/icon-192x192.png" alt="" className="size-12 shrink-0 rounded-2xl" /><div><h2 className="font-extrabold">One app for your events and your tickets</h2><p className="mt-0.5 text-sm text-[#5e6473]">Open it on nightlifez.com and put it on your phone there. You stay logged in.</p><button type="button" onClick={() => void toOneApp()} className="mt-3 min-h-11 rounded-full bg-[#a01aa6] px-5 text-sm font-bold text-white">Open the app</button></div></section>;
  return (
    <section data-testid="install-card" className="flex items-start gap-4 rounded-3xl border border-[#e4e6f0] bg-white p-4 sm:p-5">
      <img src="/icons/icon-192x192.png" alt="" className="size-12 shrink-0 rounded-2xl" />
      <div className="min-w-0 flex-1"><h2 className="font-extrabold">Put NIGHTLIFEZ on your phone</h2>
        <p className="mt-0.5 text-sm text-[#5e6473]">{can === "tap" ? "Your tickets, and your own events if you have some, with one tap. The pass opens without internet too." : can === "iphone" ? <>Open this page in Safari. Tap the share button <svg viewBox="0 0 24 24" className="inline size-5 align-text-bottom" fill="none" stroke="currentColor" strokeWidth="1.8" aria-label="Share"><path d="M12 15V3m0 0L8 7m4-4l4 4M5 12v8h14v-8" /></svg>, then “Add to Home Screen”.</> : "Tap the three dots of your browser, then “Add to Home screen” or “Install app”."}</p>
        <div className="mt-3 flex flex-wrap gap-2">{can === "tap" ? <button type="button" onClick={() => void run()} className="min-h-11 rounded-full bg-[#a01aa6] px-5 text-sm font-bold text-white">Install the app</button> : null}{always ? null : <button type="button" onClick={() => { setHide(true); try { localStorage.setItem(KEY, String(Date.now())); } catch { /* private window */ } }} className="min-h-11 rounded-full px-3 text-sm font-bold text-[#5e6473]">Not now</button>}</div></div>
    </section>
  );
}
