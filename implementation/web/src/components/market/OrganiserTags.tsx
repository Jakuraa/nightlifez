"use client";

import { useEffect, useState } from "react";
import type { Tags } from "@/lib/marketplace/links";

type Fbq = ((...a: unknown[]) => void) & { queue?: unknown[]; callMethod?: (...a: unknown[]) => void; loaded?: boolean; version?: string; push?: unknown };
type W = Window & { fbq?: Fbq; _fbq?: Fbq; dataLayer?: unknown[]; gtag?: (...a: unknown[]) => void };
const OFF = "nlz_no_ads";

/**
 * The organiser's own Meta pixel and Google tag, on his own event page only. They get: page seen, booking opened,
 * booking sent to WhatsApp. Never a name, an age or a phone number. A visitor can switch them off.
 */
export function OrganiserTags({ tags, name, price, by }: { tags: Tags; name: string; price: number; by: string }) {
  const [off, setOff] = useState(false);
  useEffect(() => {
    let no = (navigator as Navigator & { globalPrivacyControl?: boolean }).globalPrivacyControl === true;
    try { no ||= localStorage.getItem(OFF) === "1"; } catch { /* private window */ }
    if (no) { setOff(true); return; }
    const w = window as W, load = (src: string) => { const s = document.createElement("script"); s.async = true; s.src = src; document.head.appendChild(s); }, item = { value: price, currency: "INR" };
    if (tags.meta) {
      if (!w.fbq) { const f: Fbq = function (...a: unknown[]) { if (f.callMethod) f.callMethod(...a); else f.queue!.push(a); }; f.queue = []; f.loaded = true; f.version = "2.0"; f.push = f; w.fbq = f; w._fbq ??= f; load("https://connect.facebook.net/en_US/fbevents.js"); }
      w.fbq("set", "autoConfig", false, tags.meta); // no automatic reading of buttons and form fields
      w.fbq("init", tags.meta); w.fbq("trackSingle", tags.meta, "PageView"); w.fbq("trackSingle", tags.meta, "ViewContent", { content_name: name, content_type: "product", ...item });
    }
    if (tags.google) {
      if (!w.gtag) { w.dataLayer ??= []; w.gtag = function () { w.dataLayer!.push(arguments); }; w.gtag("js", new Date()); load(`https://www.googletagmanager.com/gtag/js?id=${tags.google}`); } // eslint-disable-line prefer-rest-params
      w.gtag("config", tags.google); w.gtag("event", "view_item", { send_to: tags.google, ...item, items: [{ item_name: name, price }] });
    }
    const done = new Set<string>();
    const hear = (e: Event) => {
      const what = (e as CustomEvent<string>).detail; if (done.has(what) || (what !== "form" && what !== "sent")) return; done.add(what);
      if (tags.meta) w.fbq!("trackSingle", tags.meta, what === "form" ? "InitiateCheckout" : "Lead", { content_name: name, ...item });
      if (tags.google) { w.gtag!("event", what === "form" ? "begin_checkout" : "generate_lead", { send_to: tags.google, ...item }); if (what === "sent" && tags.label) w.gtag!("event", "conversion", { send_to: `${tags.google}/${tags.label}`, ...item }); }
    };
    addEventListener("nlz", hear); return () => removeEventListener("nlz", hear);
  }, [tags, name, price]);
  return <p className="mx-auto max-w-5xl px-4 pb-4 text-center text-xs text-[#5e6473]">{off ? "Ad measuring is off on this phone." : <>{by} measures its ads here with {[tags.meta ? "Meta" : "", tags.google ? "Google" : ""].filter(Boolean).join(" and ")}. We never send your name or number. <button type="button" className="font-bold underline" onClick={() => { try { localStorage.setItem(OFF, "1"); } catch { /* private window */ } location.reload(); }}>Turn off</button></>}</p>;
}
