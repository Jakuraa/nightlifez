"use client";

import { useEffect, useState } from "react";
import { call, Go } from "@/components/market/ui";
import { phoneKind } from "@/lib/trouble";

const API = "/api/market/push", bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
/** Notifications on this phone, also when the app is closed. TEAM: new reports. USER: our answers. */
export function Notify({ kind, text, nudge }: { kind: "TEAM" | "USER"; /** what comes, in one line */ text?: string; /** only shown while there is something to switch on */ nudge?: boolean }) {
  const [s, setS] = useState<"wait" | "no" | "iphone" | "blocked" | "off" | "on">("wait"), team = kind === "TEAM";
  useEffect(() => { void (async () => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return setS(/iPhone|iPad/.test(navigator.userAgent) ? "iphone" : "no"); if (Notification.permission === "denied") return setS("blocked");
    const r = await navigator.serviceWorker.getRegistration().catch(() => undefined), sub = await r?.pushManager.getSubscription().catch(() => null); setS(sub && Notification.permission === "granted" ? "on" : "off");
    if (sub && Notification.permission === "granted") void call(API, { kind, endpoint: sub.endpoint, device: phoneKind() }).catch(() => {});
  })(); }, [kind, team]);
  const on = async () => {
    if ((await Notification.requestPermission()) !== "granted") { setS(Notification.permission === "denied" ? "blocked" : "off"); return ""; }
    const r = await navigator.serviceWorker.register("/sw.js"); await navigator.serviceWorker.ready; const k = (await (await fetch(API, { cache: "no-store" })).json()) as { key?: string; error?: string }; if (!k.key) throw new Error(k.error ?? "Please try again.");
    const was = await r.pushManager.getSubscription(), key = bytes(k.key); if (was) await was.unsubscribe().catch(() => false);
    const sub = await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key as BufferSource }); await call(API, { kind, endpoint: sub.endpoint, device: phoneKind() }); setS("on"); return "";
  };
  if (s === "wait" || (s === "no" && !team) || (nudge && s !== "off")) return null;
  const box = "rounded-2xl bg-[#f6f7fb] p-4 text-sm";
  if (s === "no") return <p className={box}>This browser cannot show notifications. Please open this page in Chrome on your phone.</p>;
  if (s === "iphone") return <p className={box}>For notifications on an iPhone: open this page in Safari, tap Share, then “Add to Home Screen”. Open NIGHTLIFEZ from the Home Screen and come back here.</p>;
  if (s === "blocked") return <p className={box}>Notifications are blocked for this website. Tap the lock next to the address, choose Notifications, then Allow.</p>;
  if (s === "on") return <div className={box}><p className="font-bold text-[#0a6b3b]">Notifications are on for this phone.</p><div className="mt-3 grid grid-cols-2 gap-2"><Go quiet run={async () => { const r = await call<{ sent: number }>(API, { action: "test", kind }); if (!r.sent) throw new Error("It did not reach this phone. Please switch off and on again."); return "Sent. Look at your phone."; }}>Test</Go><Go quiet run={async () => { const r = await navigator.serviceWorker.getRegistration(), sub = await r?.pushManager.getSubscription(); if (sub) { await call(API, { action: "off", kind, endpoint: sub.endpoint }); await sub.unsubscribe(); } setS("off"); }}>Switch off</Go></div></div>;
  return <div className={box}><p className="font-bold">{text ?? (team ? "Get every new report on this phone" : "Get our answer on this phone")}</p><p className="mt-0.5 text-[#5e6473]">Also when the app is closed.</p><div className="mt-3"><Go quiet run={on}>Switch on notifications</Go></div></div>;
}
