"use client";

import { useState } from "react";
import { rs } from "@/components/market/ui";
import { Bars, C, Donut, Heat, Lines, num, pct, Tile } from "@/components/admin/charts";
import type { Sales } from "@/lib/insights/sales";
import { Card, Chip, Grid, List, Pick, useData, Wait } from "@/components/admin/parts";
import { BuyingReport, CompareReport, PathReport, Row, AudienceReport, BehaviourReport, ExploreReport, LiveReport, OverviewReport, ReturnReport, SourcesReport } from "@/components/admin/analytics";
import { JourneyReport } from "@/components/admin/journey";
import { FilterLine, TimePick, VisitorFilter } from "@/components/admin/filters";
import { findings, Findings } from "@/components/admin/views";
import { type Dim, type Filter, filterQuery, type Period } from "@/lib/insights/dims";
import type { TabProps } from "./OrganiserApp";
import { saveCsv } from "./csv";
import { api, type Numbers } from "./types";

const secs = (n: number | null) => (n === null ? "–" : n < 60 ? `${n} s` : `${Math.floor(n / 60)} min${n % 60 ? ` ${n % 60} s` : ""}`);
const when = (s: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(s));
type Part = "sales" | "future" | "visitors";
type View = "money" | "paths" | "compare" | "all" | "live" | "from" | "who" | "how" | "back" | "own" | "visits";
const VIEWS: [View, string][] = [["all", "Overview"], ["live", "Right now"], ["from", "Sources"], ["who", "Audience"], ["how", "Behaviour"], ["paths", "Paths"], ["money", "Buying"], ["back", "Coming back"], ["compare", "Compare"], ["own", "Explore"], ["visits", "Each visit"]];
const HIDE: Dim[] = ["organiser"];

/** The organiser's own visitors and buyers. Same reports the NIGHTLIFEZ team uses, cut to his events. */
export function NumbersTab({ d: home, org, go, openId }: TabProps & { openId: string }) {
  const [period, setPeriod] = useState<Period>("week"), [event, setEvent] = useState(openId), [days, setDays] = useState<"7" | "30" | "90">("30"), [part, setPart] = useState<Part>("sales"), [view, setView] = useState<View>("all"), [filter, setFilter] = useState<Filter>({}), money = part !== "visitors";
  const { data: d, state, reload } = useData<Numbers>(money ? null : api(org, `view=insights&period=${period}${event ? `&event=${event}` : ""}${filterQuery(filter)}`), undefined, view === "live" ? 60_000 : 120_000);
  const events = (home.events ?? []).filter((e) => e.status !== "DRAFT"), hide: Dim[] = event ? [...HIDE, "event", "category"] : HIDE, cut = Object.values(filter).some(Boolean), old = d ? d.period !== period : false, props = d ? { d, filter, set: setFilter, hide, load: (q: string): [string, undefined] => [api(org, `view=insights&period=${period}${event ? `&event=${event}` : ""}${q}`), undefined] } : null;
  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between"><Pick<Part> label="Part" value={part} set={setPart} items={[["sales", "Sales"], ["future", "Forecast"], ["visitors", "Visitors"]]} /><select aria-label="Event" value={event} onChange={(e) => setEvent(e.target.value)} className="min-h-11 max-w-full rounded-xl border border-[#d5d8e6] bg-white px-3 text-base font-semibold sm:max-w-72"><option value="">All my events</option>{events.map((e) => <option key={e.id} value={e.id}>{e.title}, {e.when}</option>)}</select></div>
      {part === "future" ? <p className="text-sm text-[#5e6473]">Coming events only.</p> : part === "sales" ? <Pick label="Time" value={days} set={setDays} items={[["7", "7 days"], ["30", "30 days"], ["90", "90 days"]]} /> : <><div className="flex flex-wrap items-center gap-1.5"><Row><TimePick value={period} set={setPeriod} /></Row><VisitorFilter filter={filter} set={setFilter} options={d?.options} hide={hide} /></div><FilterLine filter={filter} set={setFilter} hide={hide} /></>}
      {money ? <SalesView org={org} event={event} days={days} future={part === "future"} go={go} /> : !d || !props ? <Wait state={state} reload={reload} /> : !d.steps.visitors && !cut && !d.customers.buyers ? <Card title="No visitors in this time"><p className="text-[#5e6473]">Share your event link. Everybody who opens it shows here within a minute.</p><button type="button" onClick={() => go("events")} className="mt-4 min-h-12 rounded-full nlz-rgb px-6 font-bold text-white">Share my event</button></Card> : (<div className={`space-y-4 ${old ? "opacity-50" : ""}`}>
        <Row><Pick<View> label="Report" value={view} set={setView} items={VIEWS} /></Row>
        {view === "all" ? <><OverviewReport {...props} /><Card title="What the numbers say"><Findings list={findings(d).map((f) => (f.tab === "customers" ? { ...f, tip: "Remind your people: the payment and the pass are in their WhatsApp chat." } : f))} go={(t: string) => (t === "ads" ? go("ads") : setView("how"))} /></Card></> : null}
        {view === "live" ? <LiveReport d={d} /> : null}
        {view === "from" ? <SourcesReport {...props} /> : null}
        {view === "who" ? <><div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Buyers so far" value={num(d.customers.buyers)} sub="all your events" /><Tile label="Came back for another event" value={num(d.customers.back)} sub={pct(d.customers.back, d.customers.buyers)} /><Tile label="One buyer spends" value={rs(d.customers.each)} /><Tile label="Came to the event" value={pct(d.customers.came, d.customers.sold)} sub={`${num(d.customers.came)} of ${num(d.customers.sold)}, past events`} /></div><AudienceReport {...props} /></> : null}
        {view === "how" ? <BehaviourReport {...props} /> : null}
        {view === "paths" ? <><PathReport {...props} /><JourneyReport d={d} /></> : null}
        {view === "money" ? <BuyingReport {...props} /> : null}
        {view === "compare" ? <CompareReport {...props} /> : null}
        {view === "back" ? <ReturnReport d={d} /> : null}
        {view === "own" ? <ExploreReport {...props} /> : null}
        {view === "visits" ? <Card title="Each visit" note="The newest 60. No names and no phone numbers."><List rows={d.visitors.map((v, i) => ({ ...v, k: `${v.at}${i}` }))} id={(v) => v.k} step={12} empty="No visitors in this time." cols={[{ name: "From", main: true, get: (v) => <>{v.from}<span className="block text-xs font-medium text-[#5e6473]">{v.city}, {when(v.at)}</span></> }, { name: "Step reached", left: true, get: (v) => <Chip tone={v.step === "Paid" ? "good" : /WhatsApp|Filled/.test(v.step) ? "main" : ""}>{v.step}</Chip> }, { name: "Event", left: true, big: true, get: (v) => v.page }, { name: "Phone", big: true, get: (v) => v.phone }, { name: "Time", get: (v) => secs(v.seconds) }]} /></Card> : null}
      </div>)}
    </div>
  );
}

const change = (a: number, b: number) => (b ? `${a >= b ? "+" : "−"}${Math.abs(Math.round(((a - b) / b) * 100))}% to the time before` : undefined);
/** Sales and forecast, from paid orders. Everything here can be downloaded. */
function SalesView({ org, event, days, future, go }: { org: string; event: string; days: "7" | "30" | "90"; future: boolean; go: TabProps["go"] }) {
  const { data: d, state, reload } = useData<Sales>(api(org, `view=sales&days=${days}${event ? `&event=${event}` : ""}`), undefined, 120_000);
  if (!d) return <Wait state={state} reload={reload} />;
  const t = d.totals, dl = <button type="button" className="min-h-11 shrink-0 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold" onClick={() => saveCsv("analytics", [["Day", "Tickets", "Sales INR"], ...d.days.map((x) => [x.label, x.tickets, x.sales]), [], ["Ticket", "Event", "Price INR", "Sold", "Of", "Sales INR", "State"], ...d.types.map((x) => [x.name, x.event, x.price, x.sold, x.cap, x.sales, x.state]), [], ["Code", "Bookings", "Tickets", "Discount INR", "Sales INR"], ...d.codes.map((x) => [x.code, x.orders, x.tickets, x.off, x.sales]), [], ["When they buy", "Tickets"], ...d.lead.map((x) => [x.name, x.value])])}>Download</button>;
  const tips = d.tips.length ? <Card title="Do this now"><ul className="space-y-2">{d.tips.map((x) => <li key={x.text} className={`flex items-start justify-between gap-3 rounded-2xl p-3.5 text-sm ${x.tone === "act" ? "bg-[#fff1d6]" : x.tone === "good" ? "bg-[#e3f7ec]" : "bg-[#f1f5ff]"}`}><span>{x.text}</span>{x.go ? <button type="button" onClick={() => go(x.go!)} className="min-h-9 shrink-0 rounded-full bg-white px-3 text-xs font-bold">Open</button> : null}</li>)}</ul></Card> : null;
  if (future) return (<>
    {tips}
    {!d.forecast.length ? <Card title="No event on sale"><p className="text-sm text-[#5e6473]">Publish an event and its forecast shows here.</p></Card> : <>{d.forecast.filter((f) => f.how !== "too early").map((f) => <Card key={f.id} title={f.title} note={`${f.when}, ${f.daysLeft ? `${f.daysLeft} ${f.daysLeft === 1 ? "day" : "days"} left` : "today"}`}>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Sold now" value={num(f.sold)} sub={`${pct(f.sold, f.cap)} of ${num(f.cap)}`} /><Tile label="Sells each day" value={String(f.perDay)} sub={f.need ? `you need ${num(f.need)} to sell out` : "all sold"} /><Tile label="Likely in the end" value={f.how === "too early" ? "–" : num(f.expected)} sub={f.how === "too early" ? "needs 3 sold tickets first" : `between ${num(f.low)} and ${num(f.high)}`} /><Tile label="Sold out on" value={f.soldOutOn ?? "–"} sub={f.soldOutOn ? "at today's speed" : f.how === "too early" ? undefined : "not at today's speed"} /></div>
      <div className="mt-4" aria-hidden><div className="relative h-4 overflow-hidden rounded-full bg-[#eef0f5]"><div className="absolute inset-y-0 left-0 bg-[#c9c0ff]" style={{ width: `${(f.expected / Math.max(1, f.cap)) * 100}%` }} /><div className="absolute inset-y-0 left-0 nlz-rgb-bar" style={{ width: `${(f.sold / Math.max(1, f.cap)) * 100}%` }} /></div><p className="mt-1.5 text-xs text-[#5e6473]">Dark: sold. Light: likely in the end.</p></div>
      <p className="mt-3 text-sm text-[#3b4050]">{f.last ? <>At the same distance to the start, <b>{f.last.title}</b> had sold <b>{num(f.last.sold)}</b>. You are {f.sold >= f.last.sold ? "ahead" : "behind"}. </> : null}{f.how === "too early" ? null : `A guess from ${f.how}, not a promise.`}</p>
    </Card>)}{d.forecast.some((f) => f.how === "too early") ? <Card title="Too early for a forecast" note="It starts with 3 sold tickets."><List rows={d.forecast.filter((f) => f.how === "too early")} id={(f) => f.id} step={12} cols={[{ name: "Event", main: true, get: (f) => <>{f.title}<span className="block text-xs font-medium text-[#5e6473]">{f.when}</span></> }, { name: "Days left", get: (f) => num(f.daysLeft), sort: (f) => f.daysLeft }, { name: "Sold", get: (f) => `${num(f.sold)} of ${num(f.cap)}`, sort: (f) => f.sold }, { name: "To sell each day", get: (f) => num(f.need), sort: (f) => f.need }]} /></Card> : null}</>}</>);
  return (<>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Your sales" value={rs(t.sales)} sub={d.before ? change(t.sales, d.before.sales) : undefined} /><Tile label="Tickets" value={num(t.tickets)} sub={t.free ? `${num(t.free)} of them free` : d.before ? change(t.tickets, d.before.tickets) : undefined} /><Tile label="One booking brings" value={t.perOrder ? rs(t.perOrder) : "–"} sub={`${num(t.orders)} ${t.orders === 1 ? "booking" : "bookings"}`} /><Tile label="Booked, not paid yet" value={rs(d.open.money)} sub={`${num(d.open.orders)} ${d.open.orders === 1 ? "booking" : "bookings"}, last 3 days`} /></div>
    {tips}
    <Card title="Sales by day" note="Your ticket price, without our fee." action={dl}><Lines labels={d.days.map((x) => x.label)} series={[{ name: "Sales", values: d.days.map((x) => x.sales), format: rs }]} /></Card>
    {d.curve ? <Card title="Tickets sold so far" note={d.curve.past ? "Next to your last event, at the same distance to the start." : "All tickets of this event, added up."}><Lines labels={d.curve.labels} series={[{ name: "This event", values: d.curve.now }, ...(d.curve.past ? [{ name: "Last event", values: d.curve.past }] : [])]} /></Card> : null}
    <Card title="Ticket types" note={event ? undefined : "Events on sale now."}><List rows={d.types} id={(x) => x.event + x.name} step={10} empty="No event on sale." cols={[{ name: "Ticket", main: true, get: (x) => <>{x.name}<span className="block text-xs font-medium text-[#5e6473]">{x.event}</span></> }, { name: "State", left: true, get: (x) => <Chip tone={x.state === "On sale" ? "main" : x.state === "Sold out" ? "good" : ""}>{x.state}</Chip> }, { name: "Price", get: (x) => (x.price ? rs(x.price) : "Free"), sort: (x) => x.price }, { name: "Sold", get: (x) => `${num(x.sold)} of ${num(x.cap)}`, sort: (x) => x.sold }, { name: "Full", get: (x) => pct(x.sold, x.cap), sort: (x) => x.sold / Math.max(1, x.cap) }, { name: "Sales", get: (x) => rs(x.sales), sort: (x) => x.sales }]} /></Card>
    <Grid>
      <Card title="How early they buy" note="Tickets by days before the event."><Bars rows={d.lead.map((x) => ({ ...x, note: pct(x.value, t.tickets) }))} empty="Shows with your first sale." /></Card>
      <Card title="Which tickets bring the money">{d.types.some((x) => x.sales) ? <Donut label="Sales" format={rs} parts={[...d.types].sort((a, b) => b.sales - a.sales).map((x) => ({ name: event ? x.name : `${x.name}, ${x.event}`, value: x.sales }))} /> : <p className="text-sm text-[#5e6473]">Shows with your first sale.</p>}</Card>
      <Card title="Tickets in one booking"><Bars rows={d.size} color={C[1]} empty="Shows with your first sale." /></Card>
      <Card title="When they buy" note="Indian time. Post one hour before the dark fields." wide><Heat grid={d.heat} /></Card>
      <Card title="Discount codes"><List rows={d.codes} id={(x) => x.code} step={6} empty="No code used yet. Make codes under Events." cols={[{ name: "Code", main: true, get: (x) => x.code }, { name: "Tickets", get: (x) => num(x.tickets), sort: (x) => x.tickets }, { name: "Discount given", get: (x) => rs(x.off) }, { name: "Sales", get: (x) => rs(x.sales), sort: (x) => x.sales }]} /></Card>
      <Card title="When people arrive" note="From your door scans."><Bars rows={d.door?.times ?? []} color={C[2]} empty="Shows after your first event with the scanner." />{d.door ? <p className="mt-3 text-sm text-[#5e6473]">{num(d.door.came)} came, {num(d.door.sold)} tickets were out.</p> : null}</Card>
      {d.answers.map((a) => <Card key={a.q} title={a.q} note="Answers from the booking form"><Bars rows={a.rows} />{a.more ? <p className="mt-2 text-sm text-[#5e6473]">and {a.more} more answers</p> : null}</Card>)}
    </Grid></>);
}
