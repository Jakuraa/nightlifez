"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { STEPS, chromeLink, isApp, markInstalled, toOneApp, useInstall } from "./InstallApp";
import { lastRole } from "@/lib/roleSwitch";

const SMALL = "nlz_install_small"; // this visit only: the next visit shows the big window again
/** Never over a payment, the door scanner or the super admin. */
const QUIET = /^\/(admin|staff|offline)|\/(book|checkout|pay|payment)(\/|$)/;

export function PwaRuntime() {
  const path = usePathname() ?? "/", { can, run } = useInstall();
  const [ready, setReady] = useState(false), [big, setBig] = useState(false), [host, setHost] = useState("");

  useEffect(() => {
    // the installed app opens on the side that was used last
    const q = new URLSearchParams(location.search);
    if (q.get("app") === "1") { if (lastRole() === "organiser") { location.replace("/organiser/sell"); return; } history.replaceState(history.state, "", location.pathname + location.hash); }
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
    setHost(location.hostname);
    if (isApp()) { markInstalled(); return; }
    // installed earlier from Chrome: the browser can tell us
    (navigator as Navigator & { getInstalledRelatedApps?: () => Promise<unknown[]> }).getInstalledRelatedApps?.().then((l) => { if (l.length) markInstalled(); }).catch(() => undefined);
    const inside = /Instagram|FBAN|FBAV|FB_IAB|; wv\)/i.test(navigator.userAgent), guest = !/^\/organiser/.test(location.pathname) && !location.hostname.startsWith("partner.");
    let small = false; try { small = sessionStorage.getItem(SMALL) === "1"; } catch { /* private window */ }
    const t = setTimeout(() => { setReady(true); if (q.get("install") === "1" || (guest && !small && !inside)) setBig(true); }, q.get("install") === "1" ? 300 : 1500);
    return () => clearTimeout(t);
  }, []);

  if (!ready || !can || host.startsWith("admin.") || QUIET.test(path)) return null;
  const partner = host.startsWith("partner.");
  const shrink = () => { setBig(false); try { sessionStorage.setItem(SMALL, "1"); } catch { /* private window */ } };
  const go = () => { if (partner) void toOneApp(); else if (can === "tap") void run(); else setBig(true); };
  const main = "flex min-h-13 w-full items-center justify-center rounded-full nlz-rgb px-5 text-base font-extrabold text-white";

  if (big) return (
    <div data-testid="install-window" role="dialog" aria-modal="true" aria-label="Install the NIGHTLIFEZ app" className="fixed inset-0 z-[70] flex items-end justify-center bg-black/60 sm:items-center sm:p-4">
      <div className="w-full max-w-md rounded-t-3xl bg-white p-6 pb-[calc(1.5rem+env(safe-area-inset-bottom))] text-center text-[#111319] sm:rounded-3xl">
        <img src="/icons/icon-192x192.png" alt="" className="mx-auto size-20 rounded-3xl shadow-lg" />
        <h2 className="mt-4 text-2xl font-extrabold">Install the NIGHTLIFEZ app</h2>
        <p className="mt-1 text-[#5e6473]">Your tickets, chats and events in one place.</p>
        <p data-testid="install-steps" className="mt-4 rounded-2xl bg-[#f1f3f9] p-4 text-base font-semibold">{STEPS[can]}</p>
        <div className="mt-4 space-y-1">
          {can === "tap" ? <button type="button" onClick={() => void run()} className={main}>Install now</button> : can === "chrome" ? <a href={chromeLink()} className={main}>Install with Chrome</a> : null}
          <button type="button" onClick={shrink} className="min-h-11 w-full text-sm font-bold text-[#5e6473]">Continue in browser</button>
          {can === "tap" ? null : <button type="button" onClick={markInstalled} className="min-h-11 w-full text-sm font-bold text-[#5e6473]">I have installed it</button>}
        </div>
      </div>
    </div>
  );
  return (
    <button type="button" data-testid="install-button" onClick={go} className={`fixed right-3 z-[35] flex min-h-12 items-center gap-2 rounded-full border border-white/20 bg-[#111319] py-1.5 pl-1.5 pr-4 text-sm font-extrabold text-white shadow-xl md:bottom-4 ${/^\/events\/[^/]+/.test(path) ? "bottom-[calc(10rem+env(safe-area-inset-bottom))]" : "bottom-[calc(5rem+env(safe-area-inset-bottom))]"}`}>
      <img src="/icons/icon-192x192.png" alt="" className="size-9 rounded-full" />Install app
    </button>
  );
}
