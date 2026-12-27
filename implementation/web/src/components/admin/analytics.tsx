"use client";

import { useState } from "react";
import { rs } from "@/components/market/ui";
import { saveCsv } from "@/components/organiser/csv";
import { DIM_NAME, type Dim, type Filter } from "@/lib/insights/dims";
import type { Group, Insights } from "@/lib/insights/service";
import { Bars, C, Cohort, Columns, Donut, Heat, Lines, num, pct, Tile } from "./charts";
import { Card, Grid, ink, List, Pick } from "./parts";
import { FunnelCard } from "./views";

/** The report parts both the super admin and organisers use. A tap on a part of a chart filters everything by it. */
export interface ReportProps { d: Insights; filter: Filter; set: (f: Filter) => void; hide?: Dim[] }
const secs = (n: number | null) => (n === null ? "–" : n < 60 ? `${n} s` : `${Math.floor(n / 60)} min${n % 60 ? ` ${n % 60} s` : ""}`);
const parts = (g: Group[]) => g.map((x) => ({ name: x.name, value: x.visitors }));
type Metric = "visitors" | "views" | "form" | "paid" | "sales";
const METRIC: Record<Metric, string> = { visitors: "Visitors", views: "Pages seen", form: "Tapped Book", paid: "Paid", sales: "Sales" };

export function OverviewReport({ d, filter, set, hide = [] }: ReportProps) {
  const [m, setM] = useState<Metric>("visitors"), s = d.steps, b = d.before, sales = d.timeline.reduce((a, t) => a + t.sales, 0), orders = d.timeline.reduce((a, t) => a + t.paid, 0), to = (k: Dim) => (hide.includes(k) ? undefined : (name: string) => set({ ...filter, [k]: name }));
  const line = { visitors: d.timeline.map((t) => t.visitors), views: d.timeline.map((t) => t.views), form: d.timeline.map((t) => t.booked), paid: d.timeline.map((t) => t.paid), sales: d.timeline.map((t) => t.sales) }[m], was = m === "visitors" && d.timeline.some((t) => t.was) ? d.timeline.map((t) => t.was ?? 0) : null;
  const tile = (k: Metric, value: string, now?: number, then?: number, sub?: string) => <div className={`grid rounded-2xl [&>*]:w-full ${m === k ? "ring-2 ring-[#5b3df5]" : ""}`}><Tile label={METRIC[k]} value={value} now={b ? now : undefined} then={b ? then : undefined} vs={b?.label} sub={sub} onClick={() => setM(k)} /></div>;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">{tile("visitors", num(s.visitors), s.visitors, b?.steps.visitors)}{tile("views", num(d.views), undefined, undefined, s.visitors ? `${(d.views / s.visitors).toFixed(1)} for each visitor` : undefined)}{tile("form", num(s.form), s.form, b?.steps.form)}{tile("paid", num(orders), undefined, undefined, `${pct(orders, s.visitors)} of visitors`)}{tile("sales", rs(sales))}</div>
      <Card title={`${METRIC[m]} by ${d.short ? "hour" : "day"}`} note={was ? `The dashed line is ${b?.label ?? "the time before"}. Tap a number above to change the chart.` : "Tap a number above to change the chart."}><Lines height={230} labels={d.timeline.map((t) => t.label)} series={[{ name: METRIC[m], values: line, ...(m === "sales" ? { format: rs } : {}) }, ...(was ? [{ name: "Before", values: was, faint: true }] : [])]} /></Card>
      <Grid>
        <Card title="How they find you" note="Tap a part to look only at these visitors."><Donut label="Visitors" parts={parts(d.dims.channel)} pick={to("channel")} /></Card>
        <Card title="Phone or computer"><Donut label="Visitors" parts={parts(d.dims.os)} pick={to("os")} /></Card>
        <Card title="Cities" note="From their network, so not always exact."><Bars rows={d.dims.city.slice(0, 8).map((g) => ({ name: g.name, value: g.visitors, note: pct(g.visitors, s.visitors) }))} color={C[1]} /></Card>
        <Card title={hide.includes("event") ? "New or back" : "Most looked-at events"}>{hide.includes("event") ? <Donut label="Visitors" parts={parts(d.dims.who)} pick={to("who")} /> : <Bars rows={d.dims.event.slice(0, 8).map((g) => ({ name: g.name, value: g.visitors, note: `${num(g.form)} tapped Book` }))} />}</Card>
      </Grid>
    </div>
  );
}

export function LiveReport({ d }: { d: Insights }) {
  const l = d.live, n = l?.minutes.reduce((a, x) => a + x, 0) ?? 0;
  if (!l) return <Card title="Right now"><p className={`text-sm ${ink}`}>Choose a time that includes today.</p></Card>;
  const few = (x: { name: string; people: number }[]) => <Bars rows={x.map((y) => ({ name: y.name, value: y.people }))} empty="Nobody right now." />;
  return (
    <div className="space-y-4">
      <section className="rounded-3xl bg-[#150f33] p-5 text-white"><p className="text-white/75">People in the last 30 minutes</p><p className="text-5xl font-extrabold tabular-nums tracking-tight">{num(n)}</p><p className="mt-1 text-sm text-white/75">{num(d.online)} of them in the last 5 minutes. This page refreshes every minute.</p></section>
      <Card title="Minute by minute"><Columns still height={110} unit="people" rows={l.minutes.map((v, i) => ({ name: i === 29 ? "now" : `−${29 - i} min`, value: v }))} /></Card>
      <div className="grid gap-4 lg:grid-cols-3"><Card title="They look at">{few(l.pages)}</Card><Card title="From">{few(l.cities)}</Card><Card title="With">{few(l.phones)}</Card></div>
    </div>
  );
}

const cols = (first: string) => [{ name: first, main: true, get: (g: Group) => g.name }, { name: "Visitors", get: (g: Group) => num(g.visitors), sort: (g: Group) => g.visitors }, { name: "Left at once", get: (g: Group) => (g.quick === null ? "–" : `${Math.round(g.quick * 100)}%`), sort: (g: Group) => g.quick ?? 0, big: true }, { name: "Usual time", get: (g: Group) => secs(g.seconds), sort: (g: Group) => g.seconds ?? 0, big: true }, { name: "Tapped Book", get: (g: Group) => num(g.form), sort: (g: Group) => g.form }, { name: "Paid", get: (g: Group) => num(g.paid), sort: (g: Group) => g.paid }, { name: "Paid rate", get: (g: Group) => pct(g.paid, g.visitors), sort: (g: Group) => g.paid / Math.max(1, g.visitors), big: true }, { name: "Sales", get: (g: Group) => rs(g.sales), sort: (g: Group) => g.sales }];
export const GroupTable = ({ rows, name, step = 8, open }: { rows: Group[]; name: string; step?: number; open?: (g: Group) => void }) => <List key={name} rows={rows} id={(g) => g.name} step={step} empty="No visitors yet." cols={cols(name)} open={open} search={rows.length > step ? (g) => g.name : undefined} />;

export function SourcesReport({ d, filter, set }: ReportProps) {
  const pay = d.dims.channel.filter((g) => g.paid);
  return (
    <div className="space-y-4">
      <Grid><Card title="Visitors by channel"><Donut label="Visitors" parts={parts(d.dims.channel)} pick={(n) => set({ ...filter, channel: n })} /></Card><Card title="Buyers by channel" note="The channel that brings visitors is not always the one that sells.">{pay.length ? <Donut label="Buyers" parts={pay.map((g) => ({ name: g.name, value: g.paid }))} pick={(n) => set({ ...filter, channel: n })} /> : <p className={`text-sm ${ink}`}>Shows with the first sale in this time.</p>}</Card></Grid>
      <Card title="Each channel"><GroupTable rows={d.dims.channel} name="Channel" /></Card>
      <Card title="Each ad, link and website" note="Tap one to look only at its visitors."><GroupTable rows={d.dims.source} name="Source" step={12} open={(g) => set({ ...filter, source: g.name })} /></Card>
      <Card title="First page they open"><GroupTable rows={d.dims.landing} name="Page" /></Card>
    </div>
  );
}

export function AudienceReport({ d, filter, set }: ReportProps) {
  const s = d.steps.visitors, to = (k: Dim) => (n: string) => set({ ...filter, [k]: n }), sum = (rows: Insights["audience"], i: 0 | 1) => { const m = new Map<string, { a: number; b: number }>(); for (const r of rows) { const k = r.group.split(", ")[i] ?? "Not given", x = m.get(k) ?? { a: 0, b: 0 }; x.a += r.filled; x.b += r.paid; m.set(k, x); } return [...m].map(([name, v]) => ({ name, ...v })); };
  const sex = sum(d.audience, 0), age = sum(d.audience, 1).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="space-y-4">
      <Grid>
        <Card title="Cities" note="Tap a line in the table below to filter."><Columns rows={d.dims.city.slice(0, 10).map((g) => ({ name: g.name.length > 9 ? `${g.name.slice(0, 8)}…` : g.name, value: g.visitors }))} unit="visitors" color={C[1]} /></Card>
        <Card title="New or back"><Donut label="Visitors" parts={parts(d.dims.who)} pick={to("who")} /></Card>
        <Card title="Men and women" note="Of the people who filled the booking form."><Donut label="Filled the form" parts={sex.map((x) => ({ name: x.name, value: x.a }))} /></Card>
        <Card title="Age" note="Of the people who filled the booking form."><Bars rows={age.map((x) => ({ name: x.name, value: x.a, note: `${num(x.b)} paid` }))} empty="Nobody filled the form in this time." /></Card>
        <Card title="Phone system"><Donut label="Visitors" parts={parts(d.dims.os)} pick={to("os")} /></Card>
        <Card title="Browser or app" note="Counted since 28 December."><Donut label="Visitors" parts={parts(d.dims.browser)} pick={to("browser")} /></Card>
      </Grid>
      <Card title="Each city"><GroupTable rows={d.dims.city} name="City" open={(g) => set({ ...filter, city: g.name })} /></Card>
      <Card title="Internet" note={`As Android phones report it. ${num(s)} visitors.`}><Bars rows={d.dims.net.map((g) => ({ name: g.name, value: g.visitors, note: pct(g.visitors, s) }))} color={C[3]} /></Card>
    </div>
  );
}

export function BehaviourReport({ d, filter }: ReportProps) {
  const b = d.behaviour, q = d.quality, cut = Object.values(filter).some(Boolean);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Usual time on the page" value={secs(q.seconds)} sub={`measured on ${num(q.measured)}`} /><Tile label="Left within 10 seconds" value={pct(q.quick, q.measured)} /><Tile label="Read to the bottom" value={pct(q.deep, q.measured)} /><Tile label="Came back another day" value={pct(q.returning, q.measured)} /></div>
      <Grid>
        <FunnelCard d={d} />
        <Card title="Where the booking form loses people"><Bars rows={b.form.map((x) => ({ name: x.name, value: x.people }))} color={C[2]} empty="Nobody gave up in the form." />{d.formStops.length ? <p className={`mt-4 text-sm ${ink}`}><b className="text-[#111319]">Messages the form showed:</b> {d.formStops.map((x) => `${x.name} (${x.people})`).join(", ")}</p> : null}</Card>
        <Card title="Busy hours of the week" note="Indian time. Post and run ads when people are here." wide><Heat grid={b.heat} /></Card>
        <Card title="By hour"><Columns rows={d.dims.hour.map((g) => ({ name: g.name, value: g.visitors }))} unit="visitors" /></Card>
        <Card title="By weekday"><Columns rows={d.dims.weekday.map((g) => ({ name: g.name.slice(0, 3), value: g.visitors }))} unit="visitors" color={C[1]} /></Card>
        <Card title="How long they stay"><Bars rows={b.time.map((x) => ({ name: x.name, value: x.people, note: pct(x.people, q.measured) }))} /></Card>
        <Card title="How far they scroll"><Bars rows={b.scroll.map((x) => ({ name: x.name, value: x.people, note: pct(x.people, q.measured) }))} color={C[1]} /></Card>
        <Card title="What they tap" note={cut ? "Taps are counted for everybody together, so they do not show with a filter." : "Buttons and links, most used first."}><List rows={b.taps} id={(t) => t.page + t.name} step={8} empty={cut ? "Remove the filters to see the taps." : "No taps yet."} cols={[{ name: "Tap", main: true, get: (t) => <>{t.name}<span className={`block text-xs font-medium ${ink}`}>on {t.page}</span></> }, { name: "Taps", get: (t) => num(t.count) }]} /></Card>
        <Card title="Last page before leaving"><Bars rows={b.exits.map((x) => ({ name: x.name, value: x.people }))} color={C[2]} /></Card>
      </Grid>
    </div>
  );
}

export const ReturnReport = ({ d }: { d: Insights }) => <div className="space-y-4"><Card title="Who comes back" note="Of the people who came for the first time on a day, how many opened the site again on the days after."><Cohort rows={d.cohort} /></Card><Grid><Card title="New or back"><Donut label="Visitors" parts={parts(d.dims.who)} /></Card><Card title="Do they buy?"><GroupTable rows={d.dims.who} name="Visitors" /></Card></Grid></div>;

/** On a phone the choices stay in one row that slides, so the numbers start higher. */
export const Row = ({ children }: { children: React.ReactNode }) => <div className="-mx-4 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none] sm:mx-0 sm:overflow-visible sm:px-0 max-sm:[&_[role=group]]:w-max max-sm:[&_[role=group]]:flex-nowrap max-sm:[&_button]:shrink-0 max-sm:[&_button]:whitespace-nowrap">{children}</div>;
type Shape = "bars" | "pie" | "columns" | "table";
/** Put your own report together: what to compare, which number, which picture. */
export function ExploreReport({ d, filter, set, hide = [] }: ReportProps) {
  const [by, setBy] = useState<Dim>("city"), [m, setM] = useState<"visitors" | "form" | "chat" | "paid" | "sales">("visitors"), [shape, setShape] = useState<Shape>("bars");
  const names = { visitors: "Visitors", form: "Tapped Book", chat: "Reached WhatsApp", paid: "Buyers", sales: "Sales" } as const, f = m === "sales" ? rs : num, all = d.dims[by], ordered = by === "hour" || by === "weekday", rows = (ordered ? all : [...all].sort((a, b) => b[m] - a[m])).map((g) => ({ name: g.name, value: g[m] })), dims = (Object.keys(DIM_NAME) as Dim[]).filter((x) => !hide.includes(x));
  const box = "mt-1 min-h-11 w-full rounded-xl border border-[#d5d8e6] bg-white px-3 text-base font-semibold";
  return (
    <div className="space-y-4">
      <Card title="Make your own report" action={<button type="button" className="min-h-11 shrink-0 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold" onClick={() => saveCsv(`report-${by}`, [[DIM_NAME[by], "Visitors", "Left at once %", "Usual seconds", "Tapped Book", "Finished the form", "Reached WhatsApp", "Paid", "Sales INR"], ...all.map((g) => [g.name, g.visitors, g.quick === null ? "" : Math.round(g.quick * 100), g.seconds ?? "", g.form, g.filled, g.chat, g.paid, g.sales])])}>Download</button>}>
        <div className="grid gap-3 sm:grid-cols-2"><label className="text-sm font-bold">Compare<select className={box} value={by} onChange={(e) => setBy(e.target.value as Dim)}>{dims.map((x) => <option key={x} value={x}>{DIM_NAME[x]}</option>)}</select></label><label className="text-sm font-bold">Number<select className={box} value={m} onChange={(e) => setM(e.target.value as typeof m)}>{Object.entries(names).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></label></div>
        <div className="mt-3"><Pick<Shape> label="Picture" value={shape} set={setShape} items={[["bars", "Bars"], ["columns", "Columns"], ["pie", "Pie"], ["table", "Only the table"]]} /></div>
        {shape === "table" ? null : <div className="mt-6">{shape === "bars" ? <Bars rows={rows.slice(0, 15)} format={f} /> : shape === "pie" ? <Donut label={names[m]} parts={rows} format={f} pick={(n) => set({ ...filter, [by]: n })} /> : <Columns rows={rows.slice(0, 24).map((r) => ({ ...r, name: r.name.length > 10 ? `${r.name.slice(0, 9)}…` : r.name }))} format={f} height={200} />}</div>}
      </Card>
      <Card title={`Everything by ${DIM_NAME[by].toLowerCase()}`} note="Tap a line to filter all reports by it."><GroupTable rows={all} name={DIM_NAME[by]} step={15} open={(g) => set({ ...filter, [by]: g.name })} /></Card>
    </div>
  );
}
