"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { By, EventRow, Insights, Period, Steps } from "@/lib/insights/service";
import { Box, day, Go, LoginBox, rs } from "./ui";

const num = (n: number) => n.toLocaleString("en-IN"), part = (a: number, b: number) => (b ? `${a && a / b < 0.01 ? "<1" : Math.round((a / b) * 100)}%` : "");
const PERIODS: [Period, string][] = [["today", "Today"], ["yesterday", "Yesterday"], ["week", "7 days"], ["month", "30 days"]];
const STEPS: [keyof Steps, string][] = [["visitors", "Visited the website"], ["event", "Opened an event"], ["form", "Tapped Book"], ["typed", "Started typing"], ["filled", "Filled the form"], ["chat", "Reached WhatsApp"], ["paid", "Paid"]];
const BY: [By, string][] = [["ad", "Each ad"], ["show", "Event in the ad"], ["adcity", "City of the ad"], ["city", "City of the visitor"], ["hour", "Hour of the day"], ["phone", "Phone and app"], ["kind", "New or came back"]];
const secs = (n: number | null) => (n === null ? "" : n < 60 ? `${n} s` : `${Math.floor(n / 60)} min ${n % 60 ? `${n % 60} s` : ""}`.trim()), step = (k: keyof Steps) => STEPS.find((x) => x[0] === k)![1].toLowerCase();
const th = "whitespace-nowrap px-3 py-2.5 text-left text-xs font-bold text-[#5e6473]", td = "whitespace-nowrap px-3 py-2.5 tabular-nums";

function Table({ head, rows, empty }: { head: string[]; rows: (string | number)[][]; empty: string }) {
  if (!rows.length) return <p className="text-sm text-[#5e6473]">{empty}</p>;
  return <div className="-mx-5 overflow-x-auto"><table className="w-full border-collapse text-sm"><thead><tr>{head.map((h) => <th key={h} scope="col" className={th}>{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i} className="border-t border-[#eef0f5]">{r.map((c, j) => <td key={j} className={`${td} ${j ? "" : "min-w-36 max-w-56 !whitespace-normal font-bold"}`}>{c}</td>)}</tr>)}</tbody></table></div>;
}

function Move({ now, then, label }: { now: number; then?: number; label?: string }) {
  if (then === undefined) return null;
  const d = now - then;
  return <div className={`mt-1 text-xs font-semibold ${d > 0 ? "text-[#0a7a43]" : d < 0 ? "text-[#c02636]" : "text-[#5e6473]"}`}>{d ? `${d > 0 ? "▲" : "▼"} ${num(Math.abs(d))}` : "same"} <span className="font-medium text-[#5e6473]">vs {label} ({num(then)})</span></div>;
}

/** The owner's numbers: visitors, events, categories, ads, sales. Refreshes every minute while it is open. */
export function InsightsView({ statsKey }: { statsKey?: string }) {
  const [period, setPeriod] = useState<Period>("today"), [d, setD] = useState<Insights | null>(null), [state, setState] = useState<"load" | "login" | "ok" | "error">("load");
  const [cat, setCat] = useState("all"), [q, setQ] = useState(""), [more, setMore] = useState(false), [by, setBy] = useState<By>("ad"), [sort, setSort] = useState<"views" | "form" | "paid">("views");
  const load = useCallback(async () => {
    const r = await fetch(`/api/admin/insights?period=${period}`, { cache: "no-store", headers: statsKey ? { "x-stats-key": statsKey } : {} });
    if (r.status === 401 || r.status === 403) return setState("login");
    if (!r.ok) return setState("error");
    setD((await r.json()) as Insights); setState("ok");
  }, [period, statsKey]);
  useEffect(() => { const go = () => void load().catch(() => setState((s) => (s === "ok" ? s : "error"))); go(); const t = setInterval(() => { if (!document.hidden) go(); }, 60_000); return () => clearInterval(t); }, [load]);
  const events = useMemo(() => (d?.events ?? []).filter((e) => (cat === "all" || e.category === cat) && (!q.trim() || `${e.name} ${e.city} ${e.organiser}`.toLowerCase().includes(q.trim().toLowerCase()))).sort((a: EventRow, b: EventRow) => b[sort] - a[sort] || b.views - a.views), [d, cat, q, sort]);
  if (state === "login") return <LoginBox who="Send LOGIN from the owner's phone." />;
  if (state === "error") return <Box title="The numbers could not be read"><Go run={load}>Try again</Go></Box>;
  if (!d) return <p className="p-6 text-center text-[#5e6473]">Loading…</p>;
  const top = Math.max(1, ...d.timeline.map((x) => x.visitors)), s = d.steps, shown = more ? events : events.slice(0, 15);
  return (
    <div className="space-y-4">
      <nav aria-label="Period" className="grid grid-cols-4 gap-2">{PERIODS.map(([k, n]) => <button key={k} type="button" aria-pressed={period === k} onClick={() => setPeriod(k)} className={`min-h-11 rounded-full text-sm font-bold ${period === k ? "bg-[#5b3df5] text-white" : "border border-[#e4e6f0] bg-white text-[#5e6473]"}`}>{n}</button>)}</nav>
      <p className="px-1 text-sm text-[#5e6473]" role="status"><b className={d.online ? "text-[#0a7a43]" : ""}>● {num(d.online)} on the website now</b> · updated {day(d.updated)}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{([["Visitors", num(s.visitors), s.visitors, d.before?.steps.visitors], ["Tapped Book", num(s.form), s.form, d.before?.steps.form], ["Tickets paid", num(d.events.reduce((a, e) => a + e.paid, 0)), 0, undefined], ["Sales", rs(d.events.reduce((a, e) => a + e.sales, 0)), 0, undefined]] as const).map(([l, v, n, b]) => <div key={l} className="rounded-2xl border border-[#e4e6f0] bg-white p-4"><div className="text-2xl font-extrabold tabular-nums tracking-tight">{v}</div><div className="text-sm text-[#5e6473]">{l}</div><Move now={n} then={b} label={d.before?.label} /></div>)}</div>

      <Box title="Sales funnel" note="How many people reach each step. The percent is of all visitors.">
        {d.loss && d.loss.lost ? <p className="mb-3 rounded-xl bg-[#fff1e6] p-3 text-sm text-[#7a3a00]"><b>Biggest loss:</b> {num(d.loss.lost)} of {num(s[d.loss.from])} people ({Math.round(d.loss.share * 100)}%) stop between “{step(d.loss.from)}” and “{step(d.loss.to)}”.</p> : null}
        <ol className="space-y-2">{STEPS.map(([k, n], i) => <li key={k} className="relative overflow-hidden rounded-xl bg-[#f6f7fb] px-3.5 py-3"><span aria-hidden="true" className="absolute inset-y-0 left-0 bg-[#e4deff]" style={{ width: `${s.visitors ? (s[k] / s.visitors) * 100 : 0}%` }} /><span className="relative flex justify-between gap-3 text-sm"><span className="font-semibold">{n}</span><b className="tabular-nums">{num(s[k])}{i ? <span className="ml-2 font-semibold text-[#5e6473]">{part(s[k], s.visitors)}</span> : null}</b></span></li>)}</ol>
        {d.formStops.length ? <p className="mt-3 text-sm text-[#5e6473]"><b className="text-[#111319]">Where the form stops people:</b> {d.formStops.map((x) => `${x.name} (${num(x.people)})`).join(", ")}</p> : null}
        {d.quality.measured >= s.visitors ? null : <p className="mt-2 text-xs text-[#5e6473]">“Started typing” is counted from 26 December.</p>}
      </Box>

      <Box title="How people use the website" note={d.quality.measured ? `Measured on ${num(d.quality.measured)} visitors.` : "Counting starts with the next visitor."}>
        {d.quality.measured ? <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">{([["Typical time on site", secs(d.quality.seconds)], ["Left within 10 seconds", part(d.quality.quick, d.quality.measured) || "0%"], ["Saw only one page", part(d.quality.onePage, d.quality.measured) || "0%"], ["Read to the bottom", part(d.quality.deep, d.quality.measured) || "0%"], ["Came back another day", part(d.quality.returning, d.quality.measured) || "0%"], ["Page views", num(d.views)]] as const).map(([l, v]) => <div key={l} className="rounded-xl bg-[#f6f7fb] p-3"><div className="text-lg font-extrabold tabular-nums">{v}</div><div className="text-xs text-[#5e6473]">{l}</div></div>)}</div> : null}
      </Box>

      <Box title="Compare" note="Find what brings buyers, not only visitors.">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Compare by">{BY.map(([k, n]) => <button key={k} type="button" aria-pressed={by === k} onClick={() => setBy(k)} className={`min-h-11 rounded-full px-4 text-sm font-bold ${by === k ? "bg-[#5b3df5] text-white" : "border border-[#d5d8e6] bg-white text-[#5e6473]"}`}>{n}</button>)}</div>
        <div className="mt-3"><Table empty="No visitors yet." head={[BY.find((x) => x[0] === by)![1], "Visitors", "Tapped Book", "Book %", "Started typing", "Filled", "WhatsApp", "Paid", "Sales", "Typical time", "Left in 10 s"]} rows={d.groups[by].map((a) => [a.name, num(a.visitors), num(a.form), part(a.form, a.visitors) || "0%", num(a.typed), num(a.filled), num(a.chat), num(a.paid), rs(a.sales), secs(a.seconds), a.quick === null ? "" : `${Math.round(a.quick * 100)}%`])} /></div>
        {s.form < 30 ? <p className="mt-3 text-xs text-[#5e6473]">Only {num(s.form)} people tapped Book in this time. Wait for about 30 before you stop or grow an ad because of this table.</p> : null}
      </Box>

      <Box title="Who books" note="Age and gender that people typed in the booking form."><Table empty="Nobody filled the form in this time." head={["Group", "Filled", "WhatsApp", "Paid", "Sales"]} rows={d.audience.map((a) => [a.group, num(a.filled), num(a.chat), num(a.paid), rs(a.sales)])} /></Box>

      <Box title={d.period === "today" || d.period === "yesterday" ? "Visitors by hour" : "Visitors by day"}>
        <div className="flex h-32 items-end gap-0.5" role="img" aria-label={d.timeline.filter((x) => x.visitors).map((x) => `${x.label}: ${x.visitors}`).join(", ") || "No visitors yet"}>{d.timeline.map((x) => <div key={x.label} title={`${x.label}: ${x.visitors} visitors, ${x.paid} paid`} className="flex h-full flex-1 flex-col justify-end text-center">{x.visitors ? <span className="text-[10px] font-bold tabular-nums text-[#5e6473]">{d.timeline.length > 16 && x.visitors < top / 3 ? "" : x.visitors}</span> : null}<span className={`block rounded-t ${x.paid ? "bg-[#1a9e55]" : "bg-[#5b3df5]"}`} style={{ height: `${Math.max(x.visitors ? 3 : 0, (x.visitors / top) * 84)}%` }} /></div>)}</div>
        <div className="mt-1.5 flex justify-between text-xs text-[#5e6473]"><span>{d.timeline[0]?.label}</span><span>{d.timeline.at(-1)?.label}</span></div>
        <p className="mt-2 text-xs text-[#5e6473]">Green: someone paid in that time.</p>
      </Box>

      <Box title="Categories"><Table empty="No events yet." head={["Category", "Events", "Views", "Visitors", "Tapped Book", "Paid", "Sales"]} rows={d.categories.map((c) => [c.name, num(c.events), num(c.views), num(c.visitors), num(c.form), num(c.paid), rs(c.sales)])} /></Box>

      <Box title="Events" note={`${num(d.liveEvents)} events are on sale now.`}>
        <div className="grid gap-2 sm:grid-cols-3">
          <input aria-label="Search events" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search event or organiser" className="min-h-11 rounded-xl border border-[#d5d8e6] bg-white px-3 text-base" />
          <select aria-label="Category" value={cat} onChange={(e) => setCat(e.target.value)} className="min-h-11 rounded-xl border border-[#d5d8e6] bg-white px-3 text-base"><option value="all">All categories</option>{d.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          <select aria-label="Order" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} className="min-h-11 rounded-xl border border-[#d5d8e6] bg-white px-3 text-base"><option value="views">Most views first</option><option value="form">Most booking taps first</option><option value="paid">Most tickets first</option></select>
        </div>
        <div className="mt-3"><Table empty="No event matches." head={["Event", "City", "Views", "Visitors", "Tapped Book", "Filled", "Paid", "Sales", "Organiser"]} rows={shown.map((e) => [e.name, e.city, num(e.views), num(e.visitors), num(e.form), num(e.filled), num(e.paid), rs(e.sales), e.organiser])} /></div>
        {events.length > 15 ? <button type="button" onClick={() => setMore(!more)} className="mt-3 min-h-11 w-full rounded-full border border-[#d5d8e6] text-sm font-bold">{more ? "Show less" : `Show all ${num(events.length)}`}</button> : null}
      </Box>

      <Box title="Messages for you" note="Paid bookings, booking requests, refunds.">{d.notes.length ? <ul className="space-y-2">{d.notes.map((n, i) => <li key={i} className="whitespace-pre-line break-words rounded-xl bg-[#f6f7fb] p-3 text-sm"><span className="text-xs text-[#5e6473]">{day(n.at)}</span>{"\n"}{n.text}</li>)}</ul> : <p className="text-sm text-[#5e6473]">Nothing yet.</p>}</Box>
      <Box title="Visitor list" note="A name shows only after someone fills the booking form."><Table empty="No visitors yet." head={["Time", "Came from", "City", "Phone", "Last event", "Pages", "Step reached", "Name"]} rows={d.visitors.map((v) => [day(v.at), v.from, v.city, v.phone, v.page, num(v.pages), v.step, v.name])} /></Box>
    </div>
  );
}
