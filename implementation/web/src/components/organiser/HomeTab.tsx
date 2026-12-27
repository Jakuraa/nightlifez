"use client";

import { call, Go, rs } from "@/components/market/ui";
import { Card, Chip } from "@/components/admin/parts";
import { Tile } from "@/components/admin/charts";
import type { TabProps } from "./OrganiserApp";
import { InstallCard } from "@/components/InstallApp";
import { alerts } from "./Events";
import { Share } from "./Share";
import { api, stateOf } from "./types";

/** Next step first. When everything is ready: today's numbers and the coming events. */
export function HomeTab({ d, o, go, org, reload }: TabProps) {
  const ev = d.events ?? [], owner = o.role === "OWNER", can = (p: (typeof o.powers)[number]) => o.powers.includes(p), live = ev.filter((e) => e.status === "PUBLISHED" && !e.over).sort((a, b) => a.starts.localeCompare(b.starts));
  const steps = [
    { done: true, t: "Your brand is ready", x: o.name, tab: "account" as const, b: "" },
    { done: ev.length > 0, t: "Add your first event", x: "Photo, place, time and tickets. You can do it before we approve you.", tab: "events" as const, b: "Add an event", id: "new" },
    { done: Boolean(o.details), t: "Send your details", x: "Your ID, bank account and UPI ID, so we can send your money.", tab: "account" as const, b: "Send details" },
    { done: o.status === "APPROVED", t: "We approve you", x: o.status === "REJECTED" ? "Please correct your details." : o.details ? "We are checking. You hear from us on WhatsApp, usually the same day." : "Comes after you send your details.", tab: "account" as const, b: o.status === "REJECTED" ? "Correct details" : "" },
    { done: ev.some((e) => e.status !== "DRAFT"), t: "Publish and share your link", x: "Send it to your people. They pay on WhatsApp.", tab: "events" as const, b: o.status === "APPROVED" ? "Publish" : "" }
  ], next = steps.findIndex((s) => !s.done);
  const sold = live.reduce((a, e) => a + e.sold, 0), todo = can("events") ? ev.flatMap((e) => alerts(e).map((t) => ({ e, t }))) : [], today = new Date(Date.now() + 330 * 6e4).toISOString().slice(0, 10), night = live.filter((e) => e.starts.slice(0, 10) <= today && !["member", "guide"].includes(e.extras.kind));
  return (
    <div className="space-y-4">
      {o.status === "SUSPENDED" ? <Card title="Your account is on hold"><p>{o.details?.review_note ?? "Please write to NIGHTLIFEZ on WhatsApp."}</p></Card> : null}
      {o.status === "APPROVED" && o.details?.status === "SUBMITTED" ? <Card title="We are checking your new details"><p>Your events keep selling. Settlements wait until we have checked your new bank details, usually the same day.</p></Card> : null}
      {o.newTerms ? <Card title="Our terms for organisers are new" note="New: you ask for your money yourself, free tickets, discount codes and ads."><p className="text-sm"><a className="font-bold text-[#5b3df5] underline" href="https://nightlifez.com/organiser-terms" target="_blank">Read the terms</a></p><div className="mt-3 sm:max-w-xs"><Go run={async () => { await call(api(org), { action: "terms" }); await reload(); }}>I agree</Go></div></Card> : null}
      {d.money?.ask && !d.money.ask.open && d.money.ask.canAsk > 0 && owner ? <button type="button" onClick={() => go("money")} className="flex w-full items-center justify-between gap-3 rounded-3xl bg-[#150f33] p-5 text-left text-white"><span><span className="block text-sm text-white/75">You can ask for</span><b className="text-2xl tabular-nums">{rs(d.money.ask.canAsk)}</b></span><span className="shrink-0 rounded-full bg-white px-4 py-2.5 text-sm font-bold text-[#150f33]">Request my money</span></button> : null}
      {owner && next >= 0 && o.status !== "SUSPENDED" ? <Card title="Get your first sale" note={`${steps.filter((s) => s.done).length} of ${steps.length} done`}>
        <div className="mb-4 h-2 overflow-hidden rounded-full bg-[#eef0f5]"><div className="h-full rounded-full bg-[#0f9d8a]" style={{ width: `${(steps.filter((s) => s.done).length / steps.length) * 100}%` }} /></div>
        <ol className="space-y-1">{steps.map((s, i) => <li key={s.t} className={`flex gap-3 rounded-2xl p-3 ${i === next ? "bg-[#f1eeff]" : ""}`}><span aria-hidden className={`grid size-7 shrink-0 place-items-center rounded-full text-sm font-black ${s.done ? "bg-[#e3f7ec] text-[#0a6b3b]" : i === next ? "bg-[#5b3df5] text-white" : "bg-[#eef0f5] text-[#5e6473]"}`}>{s.done ? "✓" : i + 1}</span><div className="min-w-0 flex-1"><b className={s.done ? "text-[#5e6473]" : ""}>{s.t}</b>{!s.done ? <p className="text-sm text-[#5e6473]">{s.x}</p> : null}{!s.done && s.b ? <button type="button" onClick={() => go(s.tab, "id" in s ? s.id : "")} className={`mt-2 min-h-11 rounded-full px-5 text-sm font-bold ${i === next ? "bg-[#5b3df5] text-white" : "border border-[#d5d8e6] bg-white"}`}>{s.b}</button> : null}</div></li>)}</ol>
      </Card> : null}
      {night.length && can("door") ? <Card title={night.length === 1 ? "Today" : `Today: ${night.length} events`}><ul className="space-y-3">{night.map((e) => <li key={e.id} className="flex flex-wrap items-center justify-between gap-3"><span className="min-w-0"><b className="block break-words">{e.title}</b><span className="text-sm text-[#5e6473]">{e.when}, {e.who.people} guests with tickets</span></span><button type="button" onClick={() => go("door", e.id)} className="min-h-11 rounded-full bg-[#5b3df5] px-5 text-sm font-bold text-white">Open the door list</button></li>)}</ul></Card> : null}
      {todo.length ? <Card title="Needs you"><ul className="divide-y divide-[#eef0f5]">{todo.slice(0, 8).map(({ e, t }) => <li key={e.id + t}><button type="button" onClick={() => go("events", e.id)} className="flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left"><span className="min-w-0"><b className="block text-[#a04a00] first-letter:uppercase">{t}</b><span className="block break-words text-sm text-[#5e6473]">{e.title}, {e.when}</span></span><span aria-hidden className="text-2xl text-[#5b3df5]">›</span></button></li>)}</ul></Card> : null}
      <InstallCard />
      {ev.length ? <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{d.money ? <><Tile label="Coming to you" value={rs(d.money.totals.toCome)} /><Tile label="Already settled" value={rs(d.money.totals.paidOut)} /></> : null}<Tile label="Tickets sold, coming events" value={String(sold)} />{can("insights") ? <Tile label="Visitors in 30 days" value={live.reduce((a, e) => a + e.views.visitors, 0).toLocaleString("en-IN")} /> : null}</div> : null}
      {live.length ? <Card title="On sale now"><ul className="divide-y divide-[#eef0f5]">{live.slice(0, 5).map((e) => { const [t, tone] = stateOf(e); return <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3 first:pt-0"><img src={e.photo} alt="" className="size-14 rounded-xl object-cover" /><div className="min-w-0 flex-1 basis-40">{can("events") ? <button type="button" onClick={() => go("events", e.id)} className="block break-words text-left font-bold leading-snug hover:underline">{e.title}</button> : <b className="block break-words leading-snug">{e.title}</b>}<span className="text-sm text-[#5e6473]">{e.when}</span><div className="mt-1 flex items-center gap-2 text-sm"><Chip tone={tone}>{t}</Chip><span className="tabular-nums">{e.sold} of {e.tickets} sold</span></div></div><div className="flex gap-2">{can("door") ? <button type="button" onClick={() => go("door", e.id)} className="min-h-11 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">Guest list</button> : null}<Share e={e} /></div></li>; })}</ul>{live.length > 5 && can("events") ? <button type="button" onClick={() => go("events")} className="mt-2 min-h-11 w-full rounded-full border border-[#d5d8e6] font-bold">See all {live.length} events</button> : null}</Card> : null}
    </div>
  );
}
