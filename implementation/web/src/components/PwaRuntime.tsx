"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

import type {} from "./InstallApp";
import { lastRole } from "@/lib/roleSwitch";

const DISMISS_KEY = "nlz_pwa_install_dismissed_v1";

export function PwaRuntime() {
  const inside = /^\/(organiser|admin)/.test(usePathname() ?? ""); // these pages have their own install card
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState(true);
  const [isIosHint, setIsIosHint] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    // the installed app opens on the side that was used last
    if (new URLSearchParams(location.search).get("app") === "1") { if (lastRole() === "organiser") { location.replace("/organiser/sell"); return; } history.replaceState(history.state, "", location.pathname + location.hash); }

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    const alreadyStandalone =
      window.matchMedia?.("(display-mode: standalone)").matches ||
      (window.navigator as Navigator & { standalone?: boolean }).standalone === true;
    if (alreadyStandalone) return;

    let no = false;
    try {
      no = localStorage.getItem(DISMISS_KEY) === "1";
    } catch {
      // ignore storage errors
    }

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      window.nlzInstall = e as BeforeInstallPromptEvent;
      window.dispatchEvent(new Event("nlz-install"));
      if (no) return;
      setDeferredPrompt(e as BeforeInstallPromptEvent);
      setDismissed(false);
    };

    window.addEventListener("beforeinstallprompt", onBeforeInstall);

    const ua = window.navigator.userAgent;
    const isIos = /iPhone|iPad|iPod/i.test(ua) && !/CriOS|FxiOS/i.test(ua);
    if (isIos && !no) {
      setIsIosHint(true);
      setDismissed(false);
    }

    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
    };
  }, []);

  if (inside || dismissed || (!deferredPrompt && !isIosHint)) {
    return null;
  }

  function dismiss() {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, "1");
    } catch {
      // ignore
    }
  }

  async function installApp() {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice.catch(() => ({ outcome: "dismissed" as const }));
    if (choice.outcome === "accepted") {
      setDeferredPrompt(null);
      setDismissed(true);
    }
  }

  return (
    <div
      data-testid="pwa-install-banner"
      className="fixed bottom-20 left-3 right-3 z-40 mx-auto flex max-w-md items-center justify-between gap-3 rounded-2xl border border-[#ebe3eb] bg-white/95 p-3 shadow-lg backdrop-blur-md md:bottom-4"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <img
          src="/icons/icon-192x192.png"
          alt="nightlifez app icon"
          width={36}
          height={36}
          className="h-9 w-9 shrink-0 rounded-xl"
        />
        <div className="min-w-0">
          <div className="truncate text-xs font-extrabold text-[#111319]">install nightlifez</div>
          <div className="truncate text-[11px] text-[#555c6e]">
            {deferredPrompt
              ? "Fast tickets, RSVPs & instant pass wallet"
              : "Tap Share → Add to Home Screen"}
          </div>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {deferredPrompt ? (
          <button
            type="button"
            onClick={() => void installApp()}
            className="rounded-full bg-[#a01aa6] px-3.5 py-1.5 text-xs font-bold text-white"
          >
            Install
          </button>
        ) : null}
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss install prompt"
          className="rounded-full border border-[#ebe3eb] px-2.5 py-1.5 text-xs font-bold text-[#555c6e]"
        >
          ✕
        </button>
      </div>
    </div>
  );
}
