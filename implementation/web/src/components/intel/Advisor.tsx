"use client";

import { useState } from "react";
import { Card, Chip, Grid, ink, List, Pick, useData, Wait } from "@/components/admin/parts";
import { num, Tile } from "@/components/admin/charts";
import { day, rs } from "@/components/market/ui";
import type { Advice, Area, Judged } from "@/lib/intel/advice";
import type { AdvisorView, OrgAdvisor, Review, TechNow } from "@/lib/intel/advisor";

const URGENT = { 1: ["Today", "bad"], 2: ["This week", "wait"], 3: ["When you have time", ""] } as const, TONE = { "Give more": "good", Keep: "main", Watch: "wait", Stop: "bad", "Too early": "" } as const;
type Part = "advice" | "ads" | "room" | "cost";
/** What to do, with the proof next to it. For the owner also: ads by paid bookings, how much more traffic fits, and what the servers take of ₹100. */
export function Advisor({ url, open }: { url: string; open: (tab: string) => void }) {
  const v = useData<AdvisorView | OrgAdvisor>(url, undefined, 15 * 60_000), [part, setPart] = useState<Part>("advice"), d = v.data; if (!d) return <Wait state={v.state} reload={v.reload} />; const owner = "tech" in d ? d : null;
  return <div className="space-y-4">
    <Pick<Part> label="Advisor" value={part} set={setPart} items={[["advice", `Advice (${d.advice.length})`], ["ads", "Ads by booking"], ...(owner ? [["room", "Capacity"] as const, ["cost", "Cost of ₹100"] as const] : [])]} />
    {part === "ads" ? <AdsPart list={d.ads} note={owner?.adsNote ?? "Since each ad started. With 18% GST."} partners={Boolean(owner)} /> : part === "room" && owner ? <RoomPart t={owner.tech} /> : part === "cost" && owner ? <CostPart d={owner} /> : <AdvicePart list={d.advice} open={open} checked={owner?.checked} />}
    <p className={`text-xs ${ink}`} role="status">Made {day(d.at)} from your own counted numbers, with fixed rules. It costs nothing and never guesses a number.</p>
  </div>;
}
function AdvicePart({ list, open, checked }: { list: Advice[]; open: (t: string) => void; checked?: AdvisorView["checked"] }) {
  const areas = [...new Set(list.map((a) => a.area))], [area, setArea] = useState<Area | "all">("all"), l = list.filter((a) => area === "all" || a.area === area);
  return <>
    {areas.length > 1 ? <Pick<Area | "all"> label="Area" value={area} set={setArea} items={[["all", "All"], ...areas.map((a) => [a, a] as const)]} /> : null}
    {l.length ? <ul className="space-y-3">{l.map((a) => <li key={a.id}><One a={a} open={open} /></li>)}</ul> : <Card title="Nothing needs you now"><p className={`text-sm ${ink}`}>No number is far from normal, or there are too few visitors to say it safely. With more traffic more advice comes.</p></Card>}
    {checked ? <Card title="Checked for you"><ul className="divide-y divide-[#eef0f5] text-sm">{checked.map((c) => <li key={c.name} className="flex items-start justify-between gap-3 py-2.5"><span><b>{c.name}</b><span className={`block ${ink}`}>{c.say}</span></span><Chip tone={c.ok === null ? "wait" : c.ok ? "good" : "bad"}>{c.ok === null ? "Look yourself" : c.ok ? "Good" : "Look"}</Chip></li>)}</ul></Card> : null}
  </>;
}
const Line = ({ name, children }: { name: string; children: React.ReactNode }) => <div className="grid gap-0.5 py-2 sm:grid-cols-[9rem_1fr] sm:gap-3"><dt className={`text-xs font-bold sm:text-sm ${ink}`}>{name}</dt><dd>{children}</dd></div>;
function One({ a, open }: { a: Advice; open: (t: string) => void }) {
  const [t, tone] = URGENT[a.level];
  return <article className="rounded-3xl border border-[#e4e6f0] bg-white p-4 sm:p-5">
    <div className="flex flex-wrap items-center gap-2"><Chip tone={tone}>{t}</Chip><Chip>{a.area}</Chip>{a.alert ? <Chip tone="bad">Alert</Chip> : null}</div>
    <h3 className="mt-2 break-words text-base font-extrabold sm:text-lg">{a.title}</h3><p className="mt-1 text-sm">{a.seen} {a.matters}</p>
    <div className="mt-3 rounded-2xl bg-[#f1f5ff] p-3 text-sm"><b>Do this:</b> {a.todo}</div>
    <div className="mt-3 flex flex-wrap items-center gap-2"><button type="button" onClick={() => open(a.tab)} className="min-h-11 rounded-full nlz-rgb px-5 text-sm font-bold text-white">Open it</button></div>
    <details className="mt-2 text-sm"><summary className={`flex min-h-11 cursor-pointer items-center font-bold ${ink}`}>Proof, cost and risk</summary><dl className="divide-y divide-[#eef0f5]">
      <Line name="Measured"><ul>{a.proof.map((m) => <li key={m.name} className="break-words">{m.name}: <b className="tabular-nums">{m.value}</b></li>)}</ul><span className={`text-xs ${ink}`}>{a.source}. {a.period}.</span></Line>
      <Line name="Only a guess">{a.guess}</Line><Line name="If you do nothing">{a.ifNot}</Line><Line name="What it can bring">{a.impact}</Line><Line name="Cost once">{a.build}</Line><Line name="Cost each month">{a.monthly}</Line><Line name="How sure">{a.sure}</Line><Line name="Risk">{a.risk}</Line><Line name="How to check it">{a.measure}</Line><Line name="Way back">{a.undo}</Line></dl></details>
  </article>;
}
function AdsPart({ list, note, partners }: { list: Judged[] | null; note: string; partners: boolean }) {
  if (!list) return <Card title="Ads"><p className="text-sm">{note}</p></Card>; const spend = list.reduce((a, x) => a + x.spend, 0), paid = list.reduce((a, x) => a + x.paid, 0), sales = list.reduce((a, x) => a + x.sales, 0);
  return <><div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Spent on ads" value={rs(Math.round(spend))} /><Tile label="Paid bookings" value={num(paid)} /><Tile label="Ad cost for one booking" value={paid ? rs(Math.round(spend / paid)) : "–"} /><Tile label="Sales from ads" value={rs(Math.round(sales))} /></div>
    <Card title="Which ad deserves the money" note={note}><List rows={list} id={(a) => a.id} step={12} empty="No ad in this time." first={2} cols={[{ name: "Ad", main: true, get: (a) => <>{a.name}<span className={`block text-xs font-medium ${ink}`}>{a.why}</span></> }, { name: "Advice", left: true, get: (a) => <Chip tone={TONE[a.verdict]}>{a.verdict}</Chip> }, { name: "Spent", get: (a) => rs(Math.round(a.spend)), sort: (a) => a.spend }, { name: "Visitors", big: true, get: (a) => num(a.visitors), sort: (a) => a.visitors }, { name: "Paid", get: (a) => num(a.paid), sort: (a) => a.paid }, { name: "For one booking", get: (a) => (a.cost === null ? "–" : rs(Math.round(a.cost))), sort: (a) => a.cost ?? 1e9 }, { name: "Stays", get: (a) => (a.left === null ? "–" : `${a.left < 0 ? "−" : ""}${rs(Math.abs(a.left))}`), sort: (a) => a.left ?? -1e9 }]} /><p className={`mt-3 text-xs ${ink}`}>Clicks and views never decide here. {partners ? "“Stays” is what is left after partners and the ad. It shows when you typed under Settings what you keep of ₹100." : "“Stays” is your ticket money minus the ad."}</p></Card></>;
}
const m = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : num(n));
function RoomPart({ t }: { t: TechNow | null }) {
  if (!t?.load) return <Card title="Capacity"><p className="text-sm">{t ? "One full day must be counted first." : "The servers could not be read just now."}</p></Card>; const l = t.load, d = t.tech.db, five = t.rooms.find((r) => r.stops);
  return <><div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Calls a day" value={m(l.runs)} sub={`average of ${l.days} full ${l.days === 1 ? "day" : "days"}`} /><Tile label="Busiest hour" value={num(l.peakHour)} sub={`${(l.peakHour / 3600).toFixed(1)} each second`} /><Tile label="Safe up to" value={t.safe === null ? "–" : `${t.safe}×`} sub="today's traffic, under the limit" /><Tile label="Database" value={`${d.open} of ${d.max}`} sub={`connections, ${d.ms} ms, ${d.mb} MB`} /></div>
    <Card title="If more people come" note="Calculated from today's average and Cloudflare's price list. A calculation, not a promise."><List rows={t.rooms} id={(r) => String(r.times)} step={6} cols={[{ name: "Traffic", main: true, get: (r) => (r.times === 1 ? "Like now" : `${r.times} times`) }, { name: "Calls a month", get: (r) => m(r.runs) }, { name: "Computing", big: true, get: (r) => `${(r.cpuMs / 6e7).toFixed(1)} hours` }, { name: "Of the plan", get: (r) => `${Math.round(r.share * 100)}%` }, { name: "Cloudflare a month", get: (r) => `$${r.usd.toFixed(2)}` }, { name: "Under the limit", left: true, get: (r) => <Chip tone={r.stops ? "bad" : "good"}>{r.stops ? "Stops" : "Yes"}</Chip> }]} />
      <p className="mt-3 text-sm">{t.rooms[0]!.first} is used up first. {five ? `At ${five.times} times the traffic, the spending limit of $2 above the plan would stop the website. Raise it in Cloudflare, Billing, Spend limits, before a big campaign.` : "Even 10 times the traffic stays under the spending limit."} Loopixer uses the same plan, its use comes on top.</p></Card>
    <Grid><Card title="What to do first, before you pay for more"><ol className="list-decimal space-y-2 pl-5 text-sm"><li>Keep public pages in the copy near the visitor (done, 45 seconds).</li><li>Keep machines out that only read (done in Cloudflare).</li><li>Look at the slowest program: {t.tech.slowest ? `${t.tech.slowest.name}, ${num(t.tech.slowest.ms)} ms for one call` : "nothing stands out"}.</li><li>Pay for more only when the plan is above 80%, or more than 70% of the database connections are open.</li></ol></Card>
      <Card title="Database growth" note="One measure a day.">{t.tech.history.length > 1 ? <List rows={[...t.tech.history].reverse()} id={(h) => h.day} step={7} cols={[{ name: "Day", main: true, get: (h) => h.day }, { name: "MB", get: (h) => h.mb }, { name: "Calls", get: (h) => num(h.runs) }, { name: "Errors", get: (h) => num(h.errors) }]} /> : <p className={`text-sm ${ink}`}>The first measure was made today. The growth shows from tomorrow, the forecast after 5 days.</p>}</Card></Grid></>;
}
function CostPart({ d }: { d: AdvisorView }) {
  const s = d.share; if (!s) return <Card title="Cost"><p className="text-sm">The money could not be read just now.</p></Card>;
  return <><div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Income, 28 days" value={rs(s.revenue)} /><Tile label="Cloudflare a month" value={s.server === null ? "–" : rs(s.server)} sub={s.server === null ? "Connect Cloudflare under Technical" : `$${d.tech?.bill.usd}, at ₹${s.rate} for a dollar`} /><Tile label="Of ₹100 income" value={s.per100 === null ? "–" : `₹${s.per100}`} sub="your aim: ₹2 to ₹5" /></div>
    <Card title={s.per100 === null ? "Not enough to say" : s.per100 <= 5 ? "Inside your aim" : "Above your aim"}><p className="text-sm">{s.per100 === null ? "There must be income in the last 28 days and a Cloudflare bill." : s.per100 <= 5 ? "The servers take a small part. There is nothing to cut here." : `The cost is almost fixed. It is above the aim because income is still small: with ${rs((s.server ?? 0) * 20)} of income in 28 days it is inside. Sell more, do not cut the servers.`}</p><p className={`mt-3 text-xs ${ink}`}>₹{s.rate} for one dollar is an assumption. Neon, Meta and other bills count when you type them under Results.</p></Card></>;
}
/** This week against the week before, in a few lines. */
export function WeekCard({ r, title = "This week", children }: { r: Review; title?: string; children?: React.ReactNode }) {
  return <Card title={title} note={`${day(`${r.from}T06:00:00Z`).split(",")[0]} to ${day(`${r.to}T06:00:00Z`).split(",")[0]}, compared with the 7 days before.`}><List rows={r.numbers} id={(n) => n.name} step={8} cols={[{ name: "What", main: true, get: (n) => n.name }, { name: "Now", get: (n) => (n.money ? rs(n.now) : num(n.now)) }, { name: "Before", get: (n) => (n.money ? rs(n.before) : num(n.before)) }, { name: "Change", get: (n) => (n.before ? <b className={n.now >= n.before ? "text-[#0a6b3b]" : "text-[#b42335]"}>{n.now >= n.before ? "+" : "−"}{Math.abs(Math.round(((n.now - n.before) / n.before) * 100))}%</b> : "–") }]} />{children}</Card>;
}
