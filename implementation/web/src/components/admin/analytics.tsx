"use client";

import { useState } from "react";
import { rs } from "@/components/market/ui";
import { saveCsv } from "@/components/organiser/csv";
import { DIM_NAME, type Dim, type Filter, filterQuery } from "@/lib/insights/dims";
import type { Group, Insights } from "@/lib/insights/service";
import { Bars, C, Cohort, Columns, Donut, Flow, Grid2, Heat, Lines, num, pct, Tile } from "./charts";
import { Card, Grid, ink, List, Pick, useData, Wait } from "./parts";
import { FunnelCard } from "./views";

/** The report parts both the super admin and organisers use. A tap on a part of a chart filters everything by it. */
export interface ReportProps { d: Insights; filter: Filter; set: (f: Filter) => void; hide?: Dim[]; /** the address of the same report with another filter or question */ load?: Load }
/** [address, key for private links] */
export type Load = (query: string) => [string, string | undefined];
const secs = (n: number | null) => (n === null ? "–" : n < 60 ? `${n} s` : `${Math.floor(n / 60)} min${n % 60 ? ` ${n % 60} s` : ""}`);
const parts = (g: Group[]) => g.map((x) => ({ name: x.name, value: x.visitors }));
type Metric = "visitors" | "views" | "form" | "paid" | "sales";
const METRIC: Record<Metric, string> = { visitors: "Visitors", views: "Pages seen", form: "Tapped Book", paid: "Paid", sales: "Sales" };

export function OverviewReport({ d, filter, set, hide = [] }: ReportProps) {
  const [m, setM] = useState<Metric>("visitors"), s = d.steps, b = d.before, sales = d.timeline.reduce((a, t) => a + t.sales, 0), orders = d.timeline.reduce((a, t) => a + t.paid, 0), to = (k: Dim) => (hide.includes(k) ? undefined : (name: string) => set({ ...filter, [k]: name }));
  const line = { visitors: d.timeline.map((t) => t.visitors), views: d.timeline.map((t) => t.views), form: d.timeline.map((t) => t.booked), paid: d.timeline.map((t) => t.paid), sales: d.timeline.map((t) => t.sales) }[m], was = m === "visitors" && d.timeline.some((t) => t.was) ? d.timeline.map((t) => t.was ?? 0) : null;
  const tile = (k: Metric, value: string, now?: number, then?: number, sub?: string) => <div className={`grid rounded-2xl [&>*]:w-full ${m === k ? "ring-2 ring-[#a01aa6]" : ""}`}><Tile label={METRIC[k]} value={value} now={b ? now : undefined} then={b ? then : undefined} vs={b?.label} sub={sub} onClick={() => setM(k)} /></div>;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">{tile("visitors", num(s.visitors), s.visitors, b?.steps.visitors)}{tile("views", num(d.views), undefined, undefined, s.visitors ? `${d.engage.pages.toFixed(1)} for each visitor` : undefined)}{tile("form", num(s.form), s.form, b?.steps.form)}{tile("paid", num(orders), d.buying.was ? d.buying.orders : undefined, d.buying.was?.orders, d.buying.was ? undefined : `${pct(orders, s.visitors)} of visitors`)}{tile("sales", rs(sales), d.buying.was ? d.buying.sales : undefined, d.buying.was?.sales)}</div>
      <Health d={d} />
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

const up = (now: number, then: number | null | undefined) => (then === null || then === undefined ? null : then ? Math.round(((now - then) / then) * 100) : now ? 100 : 0);
/** "+12%" beside a number, compared with the same time before. */
export const Change = ({ now, then, less }: { now: number; then: number | null | undefined; /** less is better */ less?: boolean }) => { const p = up(now, then); if (p === null) return null; const good = less ? p < 0 : p > 0; return <span className={`whitespace-nowrap text-xs font-bold tabular-nums ${p === 0 ? ink : good ? "text-[#0a6b3b]" : "text-[#b42335]"}`}>{p > 0 ? "▲" : p < 0 ? "▼" : ""} {p > 999 ? "999+" : Math.abs(p)}%</span>; };
/** How good the visits are, in one line of numbers. */
function Health({ d }: { d: Insights }) {
  const e = d.engage, w = e.was, b = d.buying, rate = (x: number) => `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`, conv = d.steps.visitors ? d.steps.paid / d.steps.visitors : 0, old = d.before?.steps.visitors ? d.before.steps.paid / d.before.steps.visitors : null;
  const l: [string, string, React.ReactNode][] = [["Engaged visits", rate(e.engaged), <Change key="a" now={e.engaged} then={w?.engaged} />], ["Bounce rate", rate(e.bounced), <Change key="b" now={e.bounced} then={w?.bounced} less />], ["Usual time", secs(e.seconds), <Change key="c" now={e.seconds ?? 0} then={w?.seconds} />], ["Visitors who pay", rate(conv), <Change key="d" now={conv} then={old} />], ["One order", b.orders ? rs(Math.round(b.sales / b.orders)) : "–", <Change key="e" now={b.orders ? b.sales / b.orders : 0} then={b.was?.orders ? b.was.sales / b.was.orders : null} />], ["Sales per visitor", d.steps.visitors ? rs(Math.round(b.sales / d.steps.visitors)) : "–", null]];
  return <section aria-label="Quality of the visits" className="grid grid-cols-2 gap-x-5 gap-y-4 rounded-3xl border border-[#e4e6f0] bg-white p-5 sm:grid-cols-3 lg:grid-cols-6">{l.map(([n, v, c]) => <div key={n}><p className={`text-xs ${ink}`}>{n}</p><p className="text-lg font-extrabold tabular-nums">{v}</p>{c}</div>)}</section>;
}
/** What people did, one line for each action. */
const Actions = ({ d }: { d: Insights }) => <Card title="What people did" note="People who did it, out of all visitors. The arrow compares with the time before."><ul className="space-y-3">{d.actions.map((a) => <li key={a.name}><div className="mb-1 flex items-baseline justify-between gap-3 text-sm"><span className="font-semibold">{a.name}</span><span className="flex shrink-0 items-baseline gap-2 tabular-nums"><Change now={a.people} then={a.was} /><b>{num(a.people)}</b><span className={`w-9 text-right text-xs ${ink}`}>{pct(a.people, d.steps.visitors)}</span></span></div><div className="h-1.5 overflow-hidden rounded-full bg-[#f1f2f8]"><div className="h-full rounded-full" style={{ width: `${d.steps.visitors ? (a.people / d.steps.visitors) * 100 : 0}%`, background: C[0] }} /></div></li>)}</ul></Card>;

/** Money: orders, what sells, how fast they decide, and what is still open. */
export function BuyingReport({ d, filter, set }: ReportProps) {
  const b = d.buying, w = b.was, tile = (n: string, v: string, now: number, then?: number, sub?: string) => <Tile label={n} value={v} now={w ? now : undefined} then={w ? then : undefined} vs={w ? d.before?.label : undefined} sub={sub} />;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{tile("Sales", rs(b.sales), b.sales, w?.sales)}{tile("Orders", num(b.orders), b.orders, w?.orders)}{tile("Tickets", num(b.tickets), b.tickets, w?.tickets)}<Tile label="Not paid yet" value={num(b.open.orders)} sub={b.open.orders ? `${rs(b.open.sales)} is waiting` : "nothing is waiting"} /></div>
      <Card title="Sales over time"><Lines height={220} labels={d.timeline.map((t) => t.label)} series={[{ name: "Sales", values: d.timeline.map((t) => t.sales), format: rs }]} /></Card>
      <Grid>
        <Card title="Where the money comes from" note="Sales by channel. Tap a part to filter.">{d.dims.channel.some((g) => g.sales) ? <Donut label="Sales" format={rs} parts={[...d.dims.channel].sort((a, x) => x.sales - a.sales).map((g) => ({ name: g.name, value: g.sales }))} pick={(n) => set({ ...filter, channel: n })} /> : <p className={`text-sm ${ink}`}>Shows with the first sale in this time.</p>}</Card>
        <Card title="First order or again" note={`${num(b.buyers)} buyers in this time.`}><Donut label="Buyers" parts={[{ name: "First order", value: b.buyers - b.again }, { name: "Bought before", value: b.again }]} /></Card>
        <Card title="From the first page to the payment" note="How long they take to decide."><Bars rows={b.wait.map((x) => ({ name: x.name, value: x.people }))} empty="Shows with the first sale in this time." /></Card>
        <Card title="How much one order is"><Bars rows={b.spend.map((x) => ({ name: x.name, value: x.people }))} color={C[1]} empty="Shows with the first sale in this time." /></Card>
      </Grid>
      <Card title="Which tickets sell"><List rows={b.items.map((x, i) => ({ ...x, k: `${x.event}${x.name}${i}` }))} id={(x) => x.k} step={10} empty="No sale in this time." cols={[{ name: "Ticket", main: true, get: (x) => <>{x.name}<span className={`block text-xs font-medium ${ink}`}>{x.event}</span></> }, { name: "Sold", get: (x) => num(x.tickets), sort: (x) => x.tickets }, { name: "Sales", get: (x) => rs(x.sales), sort: (x) => x.sales }, { name: "Share", get: (x) => pct(x.sales, b.sales), big: true }]} /></Card>
    </div>
  );
}
/** The way through the website, and the funnel cut by anything. */
export function PathReport({ d, hide = [] }: ReportProps) {
  const [by, setBy] = useState<Dim>("os"), dims = (Object.keys(DIM_NAME) as Dim[]).filter((x) => !hide.includes(x)), steps: [string, (g: Group) => number][] = [["Visitors", (g) => g.visitors], ["Event", (g) => g.event], ["Book", (g) => g.form], ["Form sent", (g) => g.filled], ["WhatsApp", (g) => g.chat], ["Paid", (g) => g.paid]], rows = d.dims[by].slice(0, 12), avg = d.steps.visitors ? d.steps.paid / d.steps.visitors : 0;
  return (
    <div className="space-y-4">
      <Card title="Paths of your visitors" note="From where they come, over the first page, to how far they got."><Flow rows={d.flow} /></Card>
      <Card title="Funnel by group" note="Each step in percent of the group. Green pays more often than usual, red less."><label className="mb-4 block text-sm font-bold sm:max-w-xs">Compare<select className="mt-1 min-h-11 w-full rounded-xl border border-[#d5d8e6] bg-white px-3 text-base font-semibold" value={by} onChange={(e) => setBy(e.target.value as Dim)}>{dims.map((x) => <option key={x} value={x}>{DIM_NAME[x]}</option>)}</select></label>
        <div className="overflow-x-auto"><table className="w-full min-w-[34rem] text-sm"><thead><tr className={`text-right text-xs ${ink}`}><th className="pb-2 text-left">{DIM_NAME[by]}</th>{steps.map(([n]) => <th key={n} className="pb-2 pl-2">{n}</th>)}</tr></thead><tbody>{rows.map((g) => <tr key={g.name} className="border-t border-[#eef0f5] text-right tabular-nums"><th scope="row" className="max-w-40 break-words py-2 text-left font-semibold">{g.name}</th>{steps.map(([n, f], i) => { const p = g.visitors ? f(g) / g.visitors : 0; return <td key={n} className="py-2 pl-2">{i ? <><span className={i === 5 && g.visitors >= 20 ? (p > avg * 1.15 ? "font-bold text-[#0a6b3b]" : p < avg * 0.85 ? "font-bold text-[#b42335]" : "font-bold") : ""}>{pct(f(g), g.visitors)}</span><span className={`block text-xs ${ink}`}>{num(f(g))}</span></> : <b>{num(f(g))}</b>}</td>; })}</tr>)}</tbody></table></div></Card>
    </div>
  );
}
/** Two groups of visitors side by side, for example Android and iPhone, or Chennai and Bengaluru. */
export function CompareReport({ d, filter, hide = [], load }: ReportProps) {
  const dims = (Object.keys(DIM_NAME) as Dim[]).filter((x) => !hide.includes(x) && (d.options[x]?.length ?? 0) > 1), [by, setBy] = useState<Dim>(dims.includes("city") ? "city" : dims[0] ?? "os"), o = d.options[by] ?? [], [a, setA] = useState(""), [b, setB] = useState(""), A = o.includes(a) ? a : o[0] ?? "", B = o.includes(b) ? b : o.find((x) => x !== A) ?? "";
  const q = (v: string) => load?.(filterQuery({ ...filter, [by]: v })) ?? [null, undefined] as const, [ua, ka] = q(A), [ub, kb] = q(B), x = useData<Insights>(A ? ua : null, ka), y = useData<Insights>(B ? ub : null, kb), [m, setM] = useState<Metric>("visitors"), box = "mt-1 min-h-11 w-full rounded-xl border border-[#d5d8e6] bg-white px-3 text-base font-semibold";
  if (!dims.length) return <Card title="Not enough to compare yet"><p className={ink}>It opens when visitors come from two cities, phones or channels.</p></Card>;
  const val = (z: Insights) => ({ visitors: z.timeline.map((t) => t.visitors), views: z.timeline.map((t) => t.views), form: z.timeline.map((t) => t.booked), paid: z.timeline.map((t) => t.paid), sales: z.timeline.map((t) => t.sales) })[m];
  const lines: [string, (z: Insights) => number, (n: number) => string, boolean?][] = [["Visitors", (z) => z.steps.visitors, num], ["Pages per visitor", (z) => z.engage.pages, (n) => n.toFixed(1)], ["Usual time", (z) => z.engage.seconds ?? 0, (n) => secs(n)], ["Engaged visits", (z) => z.engage.engaged, (n) => `${Math.round(n * 100)}%`], ["Bounce rate", (z) => z.engage.bounced, (n) => `${Math.round(n * 100)}%`, true], ["Tapped Book", (z) => z.steps.form / Math.max(1, z.steps.visitors), (n) => `${(n * 100).toFixed(1)}%`], ["Sent the form", (z) => z.steps.filled / Math.max(1, z.steps.visitors), (n) => `${(n * 100).toFixed(1)}%`], ["Paid", (z) => z.steps.paid / Math.max(1, z.steps.visitors), (n) => `${(n * 100).toFixed(1)}%`], ["Orders", (z) => z.buying.orders, num], ["Sales", (z) => z.buying.sales, rs], ["One order", (z) => (z.buying.orders ? z.buying.sales / z.buying.orders : 0), (n) => rs(Math.round(n))]];
  return (
    <div className="space-y-4">
      <Card title="Compare two groups"><div className="grid gap-3 sm:grid-cols-3"><label className="text-sm font-bold">Compare by<select className={box} value={by} onChange={(e) => { setBy(e.target.value as Dim); setA(""); setB(""); }}>{dims.map((z) => <option key={z} value={z}>{DIM_NAME[z]}</option>)}</select></label>{([[A, setA, "First group"], [B, setB, "Second group"]] as const).map(([v, f, n]) => <label key={n} className="text-sm font-bold">{n}<select className={box} value={v} onChange={(e) => f(e.target.value)}>{o.map((z) => <option key={z}>{z}</option>)}</select></label>)}</div></Card>
      {!x.data || !y.data ? <Wait state={x.data ? y.state : x.state} reload={async () => { await Promise.all([x.reload(), y.reload()]); }} /> : <><Card title={METRIC[m]}><div className="mb-4"><Pick<Metric> label="Number" value={m} set={setM} items={Object.entries(METRIC) as [Metric, string][]} /></div><Lines height={220} labels={x.data.timeline.map((t) => t.label)} series={[{ name: A, values: val(x.data), ...(m === "sales" ? { format: rs } : {}) }, { name: B, values: val(y.data), ...(m === "sales" ? { format: rs } : {}) }]} /></Card>
        <Card title="Side by side" note="The better one is bold."><table className="w-full text-sm"><thead><tr className={`text-xs ${ink}`}><th className="pb-2 text-left">Number</th><th className="pb-2 pl-3 text-right"><span className="mr-1.5 inline-block size-2.5 rounded-sm" style={{ background: C[0] }} />{A}</th><th className="pb-2 pl-3 text-right"><span className="mr-1.5 inline-block size-2.5 rounded-sm" style={{ background: C[1] }} />{B}</th></tr></thead><tbody>{lines.map(([n, f, fmt, less]) => { const p = f(x.data!), r2 = f(y.data!), win = p === r2 ? 0 : p > r2 !== Boolean(less) ? 1 : 2; return <tr key={n} className="border-t border-[#eef0f5] tabular-nums"><th scope="row" className="py-2 text-left font-medium">{n}</th><td className={`py-2 pl-3 text-right ${win === 1 ? "font-extrabold" : ""}`}>{fmt(p)}</td><td className={`py-2 pl-3 text-right ${win === 2 ? "font-extrabold" : ""}`}>{fmt(r2)}</td></tr>; })}</tbody></table></Card></>}
    </div>
  );
}
/** Any question against any other: cities by hour, ads by phone, events by channel. */
function CrossCard({ d, filter, hide = [], load }: ReportProps) {
  const dims = (Object.keys(DIM_NAME) as Dim[]).filter((x) => !hide.includes(x)), [x, setX] = useState<Dim>("channel"), [y, setY] = useState<Dim>("os"), [m, setM] = useState<"visitors" | "form" | "paid" | "sales">("visitors"), other = x === y ? dims.find((z) => z !== x)! : y, [u, k] = load?.(`${filterQuery(filter)}&cross=${x},${other}`) ?? [null, undefined], q = useData<Insights>(u, k), p = q.data?.pivot, box = "mt-1 min-h-11 w-full rounded-xl border border-[#d5d8e6] bg-white px-3 text-base font-semibold";
  void d;
  return <Card title="Two questions at once" note="For example: which city at which hour, or which ad on which phone." action={p ? <button type="button" className="min-h-11 shrink-0 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold" onClick={() => saveCsv(`report-${x}-${other}`, [[DIM_NAME[x], ...p.cols], ...p.rows.map((r) => [r.name, ...r.cells.map((c) => c[m])])])}>Download</button> : undefined}>
    <div className="mb-4 grid gap-3 sm:grid-cols-3"><label className="text-sm font-bold">Lines<select className={box} value={x} onChange={(e) => setX(e.target.value as Dim)}>{dims.map((z) => <option key={z} value={z}>{DIM_NAME[z]}</option>)}</select></label><label className="text-sm font-bold">Columns<select className={box} value={other} onChange={(e) => setY(e.target.value as Dim)}>{dims.filter((z) => z !== x).map((z) => <option key={z} value={z}>{DIM_NAME[z]}</option>)}</select></label><label className="text-sm font-bold">Number<select className={box} value={m} onChange={(e) => setM(e.target.value as typeof m)}><option value="visitors">Visitors</option><option value="form">Tapped Book</option><option value="paid">Buyers</option><option value="sales">Sales</option></select></label></div>
    {!p ? <Wait state={q.state} reload={q.reload} /> : p.rows.length ? <Grid2 cols={p.cols} rows={p.rows.map((r) => ({ name: r.name, values: r.cells.map((c) => c[m]) }))} format={m === "sales" ? rs : num} /> : <p className={`text-sm ${ink}`}>No visitors in this time.</p>}</Card>;
}
export function LiveReport({ d }: { d: Insights }) {
  const l = d.live, n = l?.minutes.reduce((a, x) => a + x, 0) ?? 0;
  if (!l) return <Card title="Right now"><p className={`text-sm ${ink}`}>Choose a time that includes today.</p></Card>;
  const few = (x: { name: string; people: number }[]) => <Bars rows={x.map((y) => ({ name: y.name, value: y.people }))} empty="Nobody right now." />;
  return (
    <div className="space-y-4">
      <section className="rounded-3xl bg-[#240a26] p-5 text-white"><p className="text-white/75">People in the last 30 minutes</p><p className="text-5xl font-extrabold tabular-nums tracking-tight">{num(n)}</p><p className="mt-1 text-sm text-white/75">{num(d.online)} of them in the last 5 minutes. This page refreshes every minute.</p></section>
      <Card title="Minute by minute"><Columns still height={110} unit="people" rows={l.minutes.map((v, i) => ({ name: i === 29 ? "now" : `−${29 - i} min`, value: v }))} /></Card>
      <div className="grid gap-4 lg:grid-cols-3"><Card title="They look at">{few(l.pages)}</Card><Card title="From">{few(l.cities)}</Card><Card title="With">{few(l.phones)}</Card></div>
    </div>
  );
}

const cols = (first: string) => [{ name: first, main: true, get: (g: Group) => g.name }, { name: "Visitors", get: (g: Group) => <span className="inline-flex items-baseline gap-1.5">{g.was ? <Change now={g.visitors} then={g.was.visitors} /> : null}{num(g.visitors)}</span>, sort: (g: Group) => g.visitors }, { name: "Left at once", get: (g: Group) => (g.quick === null ? "–" : `${Math.round(g.quick * 100)}%`), sort: (g: Group) => g.quick ?? 0, big: true }, { name: "Usual time", get: (g: Group) => secs(g.seconds), sort: (g: Group) => g.seconds ?? 0, big: true }, { name: "Tapped Book", get: (g: Group) => num(g.form), sort: (g: Group) => g.form }, { name: "Paid", get: (g: Group) => num(g.paid), sort: (g: Group) => g.paid }, { name: "Paid rate", get: (g: Group) => pct(g.paid, g.visitors), sort: (g: Group) => g.paid / Math.max(1, g.visitors), big: true }, { name: "Sales", get: (g: Group) => rs(g.sales), sort: (g: Group) => g.sales }];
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
        <Actions d={d} />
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
export function ExploreReport({ d, filter, set, hide = [], load }: ReportProps) {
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
      {load ? <CrossCard d={d} filter={filter} set={set} hide={hide} load={load} /> : null}
      <Card title={`Everything by ${DIM_NAME[by].toLowerCase()}`} note="Tap a line to filter all reports by it."><GroupTable rows={all} name={DIM_NAME[by]} step={15} open={(g) => set({ ...filter, [by]: g.name })} /></Card>
    </div>
  );
}
