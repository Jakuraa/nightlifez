"use client";

import { useState } from "react";
import { call, Field, Go, inputCls } from "@/components/market/ui";
import { Card, Pick } from "@/components/admin/parts";
import type { Settings } from "@/lib/marketplace/settings";
import type { TabProps } from "./OrganiserApp";
import { BellSettings } from "@/components/bell/BellSettings";
import { Account } from "./Account";
import { Photo, PHOTO_HINT, PhotoField } from "./Photo";
import { HAS, VENUES } from "@/lib/marketplace/venueWords";
import { CopyButton } from "./Share";
import { api } from "./types";

type Part = "page" | "venue" | "new" | "bell" | "details";
/** The public page, what new listings start with, and the account itself. */
export function SettingsTab(p: TabProps) {
  const { d, o, org, reload } = p, first = d.settings, [part, setPart] = useState<Part>(o.details && o.status !== "REJECTED" && o.status !== "SUSPENDED" ? "page" : "details"), [s, setS] = useState<Settings | null>(first ?? null), [all, setAll] = useState(false), put = (x: Partial<Settings>) => setS((v) => (v ? { ...v, ...x } : v));
  const save = async () => { await call(api(org), { action: "settings", settings: s, everywhere: all }); await reload(); return "Saved."; };
  const url = `https://nightlifez.com/o/${first?.slug ?? ""}`, live = (d.events ?? []).filter((e) => !e.over && e.status !== "CANCELLED").length;
  const tick = (k: "showCount" | "noindex" | "tellSales", name: string, note: string) => s ? <label className="flex items-start gap-3"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[#1f4fe0]" checked={s[k]} onChange={(e) => put({ [k]: e.target.checked })} /><span><b className="block text-sm">{name}</b><span className="text-xs text-[#5e6473]">{note}</span></span></label> : null;
  return (
    <div className="space-y-4">
      <Pick<Part> label="Part" value={part} set={setPart} items={[["page", "Public page"], ["venue", "My venue"], ["new", "New events and messages"], ["bell", "Sound and notifications"], ["details", "My details"]]} />
      {part === "bell" ? <BellSettings side="ORG" q={`org=${encodeURIComponent(org)}`} /> : part === "details" || !s ? <Account {...p} /> : part === "venue" ? <Venue s={s} put={put} org={org} save={save} /> : part === "page" ? <>
        <Card title="Your public page" note="All your events on one page, with your story and your number.">
          {o.status === "APPROVED" ? <div className="mb-5 flex flex-wrap items-center gap-2 rounded-2xl bg-[#f6f7fb] p-3"><span className="min-w-0 flex-1 basis-60 break-all text-sm font-semibold">{url}</span><CopyButton text={url} /><a href={url} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center rounded-full border border-[#d5d8e6] bg-white px-4 text-sm font-bold">See page</a></div> : <p className="mb-5 rounded-2xl bg-[#fff1d6] p-3 text-sm font-semibold text-[#7a4f00]">Your page opens as soon as we approve your account.</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-2xl bg-[#f1f5ff] p-4 sm:col-span-2"><Field label="Phone number buyers can call" hint="Shows on your page, and new events start with it."><input className={inputCls} inputMode="tel" autoComplete="tel" value={s.phone} placeholder="98765 43210" onChange={(e) => put({ phone: e.target.value })} /></Field>{live ? <label className="mt-3 flex items-start gap-3 text-sm"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[#1f4fe0]" checked={all} onChange={(e) => setAll(e.target.checked)} /><span>Also put it on my {live} coming {live === 1 ? "event" : "events"}</span></label> : null}</div>
            <div className="sm:col-span-2"><Field label="About you" hint={`${s.about.length} of 400 letters. Who you are, what your events are like.`}><textarea className={`${inputCls} py-3`} rows={4} maxLength={400} value={s.about} onChange={(e) => put({ about: e.target.value })} /></Field></div>
            <Field label="Instagram name" hint="Buyers look at it before they pay. We also use it for collabs."><input className={inputCls} autoCapitalize="none" spellCheck={false} value={s.instagram} placeholder="yourbrand" onChange={(e) => put({ instagram: e.target.value })} /></Field>
            <PhotoField label="Cover photo" kind="EVENT" org={org} value={s.coverId} onDone={(id) => put({ coverId: id })} />
          </div><div className="mt-5 sm:max-w-xs"><Go run={save}>Save</Go></div></Card></>
        : <Card title="What new events start with" note="You can change it in each event. Events you have already are not changed.">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="City"><select className={inputCls} value={s.city} onChange={(e) => put({ city: e.target.value })}>{d.cities.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
            <Field label="Refund if a buyer can't come"><select className={inputCls} value={s.refund} onChange={(e) => put({ refund: e.target.value as Settings["refund"] })}><option value="none">No refund</option><option value="24h">Until 24 hours before</option><option value="48h">Until 48 hours before</option><option value="7d">Until 7 days before</option></select></Field>
            <Field label="Booking closes"><select className={inputCls} value={s.closes} onChange={(e) => put({ closes: e.target.value as Settings["closes"] })}><option value="start">When the event starts</option><option value="1h">1 hour before the start</option><option value="3h">3 hours before the start</option><option value="end">When the event ends</option></select></Field>
          </div>
          <div className="mt-5 space-y-4">{tick("showCount", "Show how many people are coming", "From 5 guests on.")}{tick("noindex", "Keep events out of Google", "They still show on nightlifez.com.")}</div>
          <h3 className="mt-6 font-extrabold">Messages to me</h3><div className="mt-3">{tick("tellSales", "Tell me on WhatsApp about sales", "Messages about money, approval and requests always come.")}</div>
          <div className="mt-5 sm:max-w-xs"><Go run={save}>Save</Go></div></Card>}
    </div>
  );
}
/** For organisers who own the place: told once, used in every event, and shown to guests. */
function Venue({ s, put, org, save }: { s: Settings; put: (x: Partial<Settings>) => void; org: string; save: () => Promise<string> }) {
  const v = s.venue, set = (x: Partial<Settings["venue"]>) => put({ venue: { ...v, ...x } });
  return <Card title="Do you own a place?" note="A club, a bar, a café, a studio or a farm. Tell us once: new events start with it, and guests see it on your page.">
    <div role="group" aria-label="Do you own a place?" className="grid max-w-xs grid-cols-2 gap-1 rounded-2xl bg-[#eceef3] p-1">{([[true, "Yes"], [false, "No"]] as const).map(([k, n]) => <button key={n} type="button" aria-pressed={v.on === k} onClick={() => set({ on: k })} className={`min-h-11 rounded-xl font-bold ${v.on === k ? "bg-white shadow-sm" : "text-[#5e6473]"}`}>{n}</button>)}</div>
    {v.on ? <div className="mt-5 grid gap-4 sm:grid-cols-2">
      <Field label="Name of the place"><input className={inputCls} maxLength={80} value={v.name} onChange={(e) => set({ name: e.target.value })} /></Field>
      <Field label="What is it?"><select className={inputCls} value={v.kind} onChange={(e) => set({ kind: e.target.value })}><option value="">Please choose</option>{VENUES.map((x) => <option key={x}>{x}</option>)}</select></Field>
      <div className="sm:col-span-2"><Field label="Full address"><input className={inputCls} maxLength={200} value={v.address} onChange={(e) => set({ address: e.target.value })} /></Field></div>
      <div className="sm:col-span-2"><p className="text-sm font-bold">Photos of the place</p><p className="text-xs text-[#5e6473]">4 or more work best: the entrance, the dance floor or stage, the seats, the bar or kitchen. {PHOTO_HINT}</p><div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">{v.photos.map((g, i) => <div key={g} className="relative"><img src={`/api/media/${g}`} alt="" className="aspect-[3/2] w-full rounded-2xl object-cover" /><button type="button" aria-label={`Remove photo ${i + 1}`} onClick={() => set({ photos: v.photos.filter((x) => x !== g) })} className="absolute right-1.5 top-1.5 grid size-9 place-items-center rounded-full bg-black/70 text-lg text-white">×</button></div>)}{v.photos.length < 8 ? <Photo add kind="EVENT" org={org} value="" onDone={(id) => set({ photos: [...v.photos, id] })} /> : null}</div></div>
      <Field label="How many people fit in?"><input className={inputCls} inputMode="numeric" value={v.people || ""} onChange={(e) => set({ people: Math.min(100000, Number(e.target.value.replace(/\D/g, "")) || 0) })} /></Field>
      <Field label="Open"><input className={inputCls} maxLength={120} value={v.hours} placeholder="Every day, 6 PM to 1 AM" onChange={(e) => set({ hours: e.target.value })} /></Field>
      <div className="sm:col-span-2"><p className="text-sm font-bold">What do you have?</p><div className="mt-2 flex flex-wrap gap-2">{HAS.map((h) => <button key={h} type="button" aria-pressed={v.has.includes(h)} onClick={() => set({ has: v.has.includes(h) ? v.has.filter((x) => x !== h) : [...v.has, h].slice(0, 16) })} className={`min-h-11 rounded-full border px-4 text-sm font-bold ${v.has.includes(h) ? "border-[#1f4fe0] bg-[#e3ebff] text-[#173bb0]" : "border-[#d5d8e6] bg-white"}`}>{h}</button>)}</div></div>
      <div className="sm:col-span-2"><Field label="About the place" hint={`${v.about.length} of 600 letters. What is special here?`}><textarea className={`${inputCls} py-3`} rows={4} maxLength={600} value={v.about} onChange={(e) => set({ about: e.target.value })} /></Field></div>
      <div className="sm:col-span-2"><Field label="Google Maps link" hint="Optional. In Google Maps tap Share, then copy the link."><input className={inputCls} inputMode="url" value={v.map} placeholder="https://maps.app.goo.gl/…" onChange={(e) => set({ map: e.target.value })} /></Field></div>
    </div> : null}
    <div className="mt-5 sm:max-w-xs"><Go run={save}>Save</Go></div></Card>;
}
