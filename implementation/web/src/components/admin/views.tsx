"use client";

import { useState } from "react";
import type { By, Insights } from "@/lib/insights/service";
import type { Story } from "@/lib/insights/story";
import type { AdsView, AdRow, PayRow, Way } from "@/lib/admin/ads";
import { day, rs } from "@/components/market/ui";
import { Bars, C, Funnel, Heat, Lines, num, pct, Split, Tile } from "./charts";
import { Card, Chip, Grid, ink, List, Panel, Pick, useData, Wait } from "./parts";

export type Go = (tab: string) => void;
const STEP: Record<string, string> = { visitors: "Visited the website", event: "Opened an event", form: "Tapped Book", typed: "Started the form", filled: "Finished the form", chat: "Reached WhatsApp", paid: "Paid" };
const LINE = ["visitors", "event", "form", "typed", "filled", "chat", "paid"] as const;
const secs = (n: number | null) => (n === null ? "–" : n < 60 ? `${n} s` : `${Math.floor(n / 60)} min${n % 60 ? ` ${n % 60} s` : ""}`);
export const rupee = (n: number) => (n >= 100 || Number.isInteger(n) ? rs(Math.round(n)) : `₹${n.toFixed(2)}`);
const share = (n: number | null) => (n === null ? "–" : `${Math.round(n * 100)}%`);
const Few = ({ n, need, what }: { n: number; need: number; what: string }) => (n < need ? <p className={`mt-4 rounded-xl bg-[#f6f7fb] p-3 text-xs ${ink}`}>Only {num(n)} {what} in this time. Wait for about {need} before you decide with these numbers.</p> : null);

interface Finding { tone: "bad" | "good" | "wait"; text: string; tip: string; tab: string }
/** What the numbers say, only when enough people are behind it. */
export function findings(d: Insights, ads?: AdsView | null): Finding[] {
  const s = d.steps, q = d.quality, b = d.behaviour, out: Finding[] = [];
  if (d.loss && d.loss.lost) out.push({ tone: "bad", text: `${Math.round(d.loss.share * 100)}% stop between “${STEP[d.loss.from]!.toLowerCase()}” and “${STEP[d.loss.to]!.toLowerCase()}”.`, tip: "This is the first thing to improve.", tab: "behaviour" });
  if (q.measured >= 30 && q.quick / q.measured > 0.5) out.push({ tone: "bad", text: `${pct(q.quick, q.measured)} leave within 10 seconds.`, tip: "The ad and the first screen may not match, or the page opens slowly.", tab: "behaviour" });
  if (b.speed.measured >= 20 && b.speed.slow / b.speed.measured > 0.25) out.push({ tone: "bad", text: `The page needs more than 4 seconds for ${pct(b.speed.slow, b.speed.measured)} of phones.`, tip: "Slow pages lose ad visitors.", tab: "behaviour" });
  const stop = [...b.form].sort((x, y) => y.people - x.people)[0]; if (stop && stop.people >= 5) out.push({ tone: "bad", text: `Booking form: ${stop.people} people, “${stop.name.toLowerCase()}”.`, tip: "This is the most common place to give up.", tab: "behaviour" });
  if (s.chat >= 5 && s.paid / s.chat < 0.2) out.push({ tone: "bad", text: `${s.chat} reached WhatsApp, ${s.paid} paid.`, tip: "Look at these chats and answer them yourself.", tab: "customers" });
  const shows = d.groups.show.filter((x) => x.name !== "Not from an ad" && x.visitors >= 40).sort((x, y) => y.form / y.visitors - x.form / x.visitors); if (shows[0] && shows.length > 1 && shows[0].form >= 5) out.push({ tone: "good", text: `“${shows[0].name}” brings the most booking taps (${pct(shows[0].form, shows[0].visitors)} of its visitors).`, tip: "Give this ad more money first.", tab: "ads" });
  if (ads?.connected && ads.total.spend >= 300 && !ads.total.booked) out.push({ tone: "bad", text: `${rupee(ads.total.spend)} spent on ads, nobody tapped Book.`, tip: "Check the ads before you spend more.", tab: "ads" });
  if (!out.length) out.push({ tone: "wait", text: s.visitors < 20 ? "Not enough visitors yet to say anything safely." : "Nothing unusual in this time.", tip: "Findings show here when enough people are behind them.", tab: "behaviour" });
  return out.slice(0, 4);
}
export function Findings({ list, go }: { list: Finding[]; go: Go }) {
  return <ul className="space-y-2">{list.map((f) => <li key={f.text}><button type="button" onClick={() => go(f.tab)} className="flex w-full items-start gap-3 rounded-2xl bg-[#f6f7fb] p-3 text-left text-sm hover:bg-[#eeeefa]"><Chip tone={f.tone === "bad" ? "bad" : f.tone === "good" ? "good" : ""}>{f.tone === "bad" ? "Fix" : f.tone === "good" ? "Good" : "Info"}</Chip><span className="min-w-0"><b>{f.text}</b><span className={`block ${ink}`}>{f.tip}</span></span></button></li>)}</ul>;
}
export const FunnelCard = ({ d }: { d: Insights }) => <Card title="Sales funnel" note="From the first page to the ticket."><Funnel worst={d.loss && d.loss.lost ? d.loss.to : undefined} steps={LINE.map((k) => ({ key: k, name: STEP[k]!, people: d.steps[k] }))} /></Card>;
export function TimeCard({ d }: { d: Insights }) {
  const short = d.period === "today" || d.period === "yesterday";
  return <Card title={short ? "Visitors by hour" : "Visitors by day"} note="Touch the chart to read a moment."><Lines labels={d.timeline.map((t) => t.label)} series={[{ name: "Visitors", values: d.timeline.map((t) => t.visitors) }, { name: "Tapped Book", values: d.timeline.map((t) => t.booked) }, { name: "Orders paid", values: d.timeline.map((t) => t.paid) }]} /></Card>;
}

function StoryPanel({ at, statsKey, close }: { at: { day: string; id: string; name: string }; statsKey?: string; close: () => void }) {
  const { data: s, state, reload } = useData<Story>(`/api/admin/visitor?day=${at.day}&id=${at.id}`, statsKey);
  return (
    <Panel title={at.name || "One visitor, step by step"} close={close}>
      {!s ? <Wait state={state} reload={reload} /> : (<>
        <dl className="grid grid-cols-2 gap-3 rounded-2xl bg-[#f6f7fb] p-4 text-sm">{([["Came from", s.from], ["City", s.city], ["Phone", s.phone], ["Time on site", secs(s.seconds)], ["Pages", num(s.pages)], ["First page opened in", s.load ? `${s.load.toFixed(1)} s` : "–"]] as const).map(([a, b]) => <div key={a}><dt className={`text-xs ${ink}`}>{a}</dt><dd className="font-bold">{b}</dd></div>)}</dl>
        {s.back ? <p className={`mt-3 text-sm ${ink}`}>This person was here before on another day.</p> : null}
        <ol className="mt-4 border-l-2 border-[#e4e6f0] pl-4">{s.steps.map((x, i) => <li key={i} className="relative pb-4 text-sm"><span className="absolute -left-[23px] top-1 size-3 rounded-full border-2 border-white" style={{ background: x.tone === "good" ? "#0f9d8a" : x.tone === "bad" ? "#d23a4c" : "#a9aec0" }} /><time className={`text-xs tabular-nums ${ink}`}>{new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", second: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(x.at))}</time><div className={x.tone ? "font-bold" : ""}>{x.text}</div></li>)}</ol>
      </>)}
    </Panel>
  );
}
const stepTone = (s: string) => (s === "Paid" ? "good" : /WhatsApp|Filled/.test(s) ? "main" : /form/i.test(s) ? "wait" : "");
export function Visitors({ d, statsKey, step = 8, plain }: { d: Insights; statsKey?: string; step?: number; /** without search and order */ plain?: boolean }) {
  const [at, setAt] = useState<{ day: string; id: string; name: string } | null>(null), [only, setOnly] = useState<"all" | "book" | "wa">("all");
  const rows = d.visitors.filter((v) => only === "all" || (only === "book" ? !/^(Only|Looked)/.test(v.step) : /WhatsApp|Paid/.test(v.step)));
  return (<>
    <div className="mb-3"><Pick label="Which visitors" value={only} set={setOnly} items={[["all", "Everybody"], ["book", "Tapped Book"], ["wa", "Reached WhatsApp"]]} /></div>
    <List rows={rows} id={(v) => v.day + v.id} step={step} open={(v) => setAt({ day: v.day, id: v.id, name: v.name })} search={plain ? undefined : (v) => `${v.from} ${v.city} ${v.phone} ${v.page} ${v.name}`} empty="No visitors in this group."
      cols={[{ name: "Visitor", main: true, get: (v) => <>{v.name || v.from}<span className={`block text-xs font-medium ${ink}`}>{v.name ? `${v.from} · ` : ""}{v.city}, {day(v.at)}</span></> }, { name: "Step reached", left: true, get: (v) => <Chip tone={stepTone(v.step)}>{v.step}</Chip> }, { name: "Last event", left: true, big: true, get: (v) => v.page }, { name: "Phone", get: (v) => v.phone, big: true }, { name: "Pages", get: (v) => num(v.pages), sort: plain ? undefined : (v) => v.pages }, { name: "Time", get: (v) => secs(v.seconds), sort: plain ? undefined : (v) => v.seconds ?? 0 }]} />
    <p className={`mt-3 text-xs ${ink}`}>Tap a visitor to see every step. A name shows only after someone fills the booking form.</p>
    {at ? <StoryPanel at={at} statsKey={statsKey} close={() => setAt(null)} /> : null}
  </>);
}

const BY: [By, string][] = [["ad", "Each ad"], ["show", "Event in the ad"], ["adcity", "City of the ad"], ["city", "City of the visitor"], ["hour", "Hour"], ["phone", "Phone"], ["kind", "New or back"]];
type Sub = "way" | "pages" | "compare" | "people" | "speed";
export function Behaviour({ d, statsKey, people = true }: { d: Insights; statsKey?: string; /** may open single visitors */ people?: boolean }) {
  const [sub, setSub] = useState<Sub>("way"), [by, setBy] = useState<By>("ad"), b = d.behaviour, q = d.quality, few = <Few n={d.steps.visitors} need={30} what="visitors" />;
  return (
    <div className="space-y-4">
      <Pick<Sub> label="Part" value={sub} set={setSub} items={[["way", "Where they stop"], ["pages", "Pages and taps"], ["compare", "Compare"], ...(people ? [["people", "Each visitor"] as const] : []), ["speed", "Speed"]]} />
      {sub === "way" ? (<>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Usual time on site" value={secs(q.seconds)} sub={`measured on ${num(q.measured)}`} /><Tile label="Left at once (10 seconds)" value={pct(q.quick, q.measured)} /><Tile label="Saw one page only" value={pct(q.onePage, q.measured)} /><Tile label="Came back another day" value={pct(q.returning, q.measured)} /></div>
        <Grid>
          <FunnelCard d={d} />
          <div className="min-w-0 space-y-4">
            <Card title="Where the booking form loses people" note={`${num(b.form.reduce((a, x) => a + x.people, 0))} opened it and did not finish.`}><Bars rows={b.form.map((x) => ({ name: x.name, value: x.people }))} color={C[2]} empty="Nobody gave up in the form." />{d.formStops.length ? <p className={`mt-4 text-sm ${ink}`}><b className="text-[#111319]">Messages the form showed:</b> {d.formStops.map((x) => `${x.name} (${x.people})`).join(", ")}</p> : null}</Card>
            <Card title="Who books" note="Age and gender that people typed."><List rows={d.audience} id={(a) => a.group} step={6} empty="Nobody filled the form in this time." cols={[{ name: "Group", main: true, get: (a) => a.group }, { name: "Filled", get: (a) => num(a.filled) }, { name: "Paid", get: (a) => num(a.paid) }, { name: "Sales", get: (a) => rs(a.sales) }]} /></Card>
          </div>
          <Card title="Busy hours of the week" note={d.period === "today" || d.period === "yesterday" ? "Choose 7 or 30 days for the full picture." : "Indian time. Run ads when people are here."} wide><Heat grid={b.heat} /></Card>
          <Card title="How long they stay"><Bars rows={b.time.map((x) => ({ name: x.name, value: x.people, note: pct(x.people, q.measured) }))} /></Card>
          <Card title="How far they scroll"><Bars rows={b.scroll.map((x) => ({ name: x.name, value: x.people, note: pct(x.people, q.measured) }))} color={C[1]} /></Card>
        </Grid>{few}
      </>) : null}
      {sub === "pages" ? <Grid>
        <Card title="First page" note="Where visitors land, and what happens there." wide><List rows={b.landing} id={(p) => p.path} step={6} empty="No visitors yet." first={2} cols={[{ name: "Page", main: true, get: (p) => p.name }, { name: "Visitors", get: (p) => num(p.visitors), sort: (p) => p.visitors }, { name: "Left at once", get: (p) => share(p.quick), sort: (p) => p.quick ?? 0 }, { name: "Tapped Book", get: (p) => num(p.booked), sort: (p) => p.booked }, { name: "Book rate", get: (p) => pct(p.booked, p.visitors), sort: (p) => p.booked / p.visitors }]} /></Card>
        <Card title="What they tap" note="Buttons and links, most used first."><List rows={b.taps} id={(t) => t.page + t.name} step={8} empty="Counting starts with the next visitor." search={(t) => `${t.name} ${t.page}`} first={2} cols={[{ name: "Tap", main: true, get: (t) => <>{t.name}<span className={`block text-xs font-medium ${ink}`}>on {t.page}</span></> }, { name: "Taps", get: (t) => num(t.count) }]} /></Card>
        <div className="min-w-0 space-y-4">
          <Card title="Nights they choose"><Bars rows={b.nights.map((n) => ({ name: `${n.name} · ${n.event}`, value: n.count }))} color={C[3]} empty="Counting starts with the next visitor." /></Card>
          <Card title="Last page before leaving"><Bars rows={b.exits.map((x) => ({ name: x.name, value: x.people }))} color={C[2]} /></Card>
        </div>
        <Card title="From page to page"><List rows={b.next} id={(x) => x.from + x.to} step={6} empty="Nobody opened a second page yet." first={2} cols={[{ name: "Way", main: true, get: (x) => <>{x.from} <span className={ink}>→</span> {x.to}</> }, { name: "People", get: (x) => num(x.people) }]} /></Card>
        <Card title="Pages per visitor"><Bars rows={b.depth.map((x) => ({ name: x.name, value: x.people, note: pct(x.people, d.steps.visitors) }))} color={C[1]} /></Card>
      </Grid> : null}
      {sub === "compare" ? <Card title="Compare" note="Look for what brings buyers, not only visitors."><Pick<By> label="Compare by" value={by} set={setBy} items={BY} /><div className="mt-4"><List key={by} rows={d.groups[by]} id={(g) => g.name} step={10} empty="No visitors yet." cols={[{ name: BY.find((x) => x[0] === by)![1], main: true, get: (g) => g.name }, { name: "Visitors", get: (g) => num(g.visitors), sort: (g) => g.visitors }, { name: "Left at once", get: (g) => share(g.quick), sort: (g) => g.quick ?? 0 }, { name: "Usual time", get: (g) => secs(g.seconds), sort: (g) => g.seconds ?? 0, big: true }, { name: "Tapped Book", get: (g) => num(g.form), sort: (g) => g.form }, { name: "WhatsApp", get: (g) => num(g.chat), sort: (g) => g.chat }, { name: "Paid", get: (g) => num(g.paid), sort: (g) => g.paid }, { name: "Sales", get: (g) => rs(g.sales), sort: (g) => g.sales }]} /></div><Few n={d.steps.form} need={30} what="people tapped Book" /></Card> : null}
      {sub === "people" && people ? <Card title="Each visitor" note={`${num(d.steps.visitors)} people. The newest 300 are listed.`}><Visitors d={d} statsKey={statsKey} step={12} /></Card> : null}
      {sub === "speed" ? <Grid>
        <div className="grid grid-cols-2 gap-3 lg:col-span-2 lg:grid-cols-3"><Tile label="Usual opening time" value={b.speed.middle === null ? "–" : `${(b.speed.middle / 1000).toFixed(1)} s`} sub={`on ${num(b.speed.measured)} real phones`} /><Tile label="Slower than 4 seconds" value={pct(b.speed.slow, b.speed.measured)} sub={`${num(b.speed.slow)} visitors`} /></div>
        <Card title="By phone" note="Seconds until the main picture shows."><Bars rows={b.speed.phones.map((p) => ({ name: p.name, value: p.seconds, note: `${num(p.people)} visitors` }))} format={(n) => `${n.toFixed(1)} s`} empty="Counting starts with the next visitor." /></Card>
        <Card title="Their internet" note="As Android phones report it."><Split parts={b.speed.nets.map((n) => ({ name: n.name, value: n.people }))} /></Card>
        <Card title="Phones and apps"><Split parts={d.phones.map((p) => ({ name: p.name, value: p.visitors }))} /></Card>
        <Card title="Cities of visitors" note="From the network, so not always exact."><Bars rows={d.cities.slice(0, 8).map((c) => ({ name: c.name, value: c.visitors, note: pct(c.visitors, d.steps.visitors) }))} color={C[1]} /></Card>
      </Grid> : null}
    </div>
  );
}

const STATUS: Record<string, [string, "good" | "bad" | "wait" | ""]> = { ACTIVE: ["Running", "good"], PAUSED: ["Off", ""], CAMPAIGN_PAUSED: ["Off", ""], ADSET_PAUSED: ["Off", ""], IN_PROCESS: ["Starting", "wait"], PENDING_REVIEW: ["In review", "wait"], DISAPPROVED: ["Rejected", "bad"], WITH_ISSUES: ["Has a problem", "bad"], DELETED: ["Deleted", ""], ARCHIVED: ["Deleted", ""] };
const WAYS: { name: string; get: (w: Way) => string; strong?: boolean }[] = [
  { name: "Spent", get: (w) => rupee(w.spend) }, { name: "Tapped the ad", get: (w) => num(w.clicks) }, { name: "Came to us", get: (w) => `${num(w.reached)} ${w.key === "web" ? "on the website" : "in WhatsApp"}` }, { name: "Saw the UPI payment", get: (w) => num(w.opened) },
  { name: "Cost for one who saw it", get: (w) => (w.opened && w.spend ? rupee(w.spend / w.opened) : "–") }, { name: "Paid", get: (w) => num(w.paid), strong: true }, { name: "Sales", get: (w) => rs(w.sales), strong: true }, { name: "Ad cost for one sale", get: (w) => (w.paid && w.spend ? rupee(w.spend / w.paid) : "–"), strong: true }
];
/** One plain sentence. A winner is named only when the sales are enough to tell them apart. */
export function winner(ways: Way[]): string {
  const [web, pay] = [ways.find((w) => w.key === "web"), ways.find((w) => w.key === "pay")]; if (!web || !pay || !pay.spend) return "The WhatsApp payment ads have not spent anything in this time.";
  if (web.paid + pay.paid < 6) { const o = web.opened && pay.opened && web.spend && web.opened + pay.opened >= 20 ? [web.spend / web.opened, pay.spend / pay.opened] : null; return `${web.paid + pay.paid ? "Too few sales to name a winner yet." : "No sale from an ad in this time yet."}${o ? ` So far a person who sees the payment costs ${rupee(o[0])} from the website ads and ${rupee(o[1])} from the WhatsApp ads.` : ""}`; }
  const back = (w: Way) => (w.spend ? w.sales / w.spend : 0), [a, b] = back(web) >= back(pay) ? [web, pay] : [pay, web]; if (back(a) < back(b) * 1.3) return "Both ways sell about the same for each rupee.";
  return `${a.name} sell more: ₹${back(a).toFixed(1)} back for each ₹1, against ₹${back(b).toFixed(1)}.`;
}
export function Ways({ ways }: { ways: Way[] }) {
  return <Card title="Website or WhatsApp payment?" note="Speed Meet and Strangers Affair only, same cities, same people. One ad opens the website, the other opens the UPI payment in WhatsApp."><div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr><th scope="col" className="sr-only">Step</th>{ways.map((w) => <th key={w.key} scope="col" className="pb-2 pl-3 text-right font-semibold">{w.key === "web" ? "Website" : "WhatsApp payment"}</th>)}</tr></thead><tbody>{WAYS.map((x) => <tr key={x.name} className="border-t border-[#eef0f5]"><th scope="row" className={`py-2 text-left font-normal ${ink}`}>{x.name}</th>{ways.map((w) => <td key={w.key} className={`py-2 pl-3 text-right tabular-nums ${x.strong ? "font-semibold" : ""}`}>{x.get(w)}</td>)}</tr>)}</tbody></table></div><p className="mt-4 rounded-2xl bg-[#f6f7fb] p-3 text-sm">{winner(ways)}</p></Card>;
}
export function Ads({ a, d }: { a: AdsView; d: Insights }) {
  const t = a.total, webSpend = Math.max(0, t.spend - a.pay.reduce((s, r) => s + r.spend, 0)), per = (n: number) => (n && webSpend ? rupee(webSpend / n) : "–"), each = (r: AdRow, n: number) => (n && r.spend ? rupee(r.spend / n) : "–");
  return (
    <div className="space-y-4">
      {!a.connected ? <Card title="Connect Meta to see spend here" note="One time, about 3 minutes. Until then you see what ad visitors do on the website, not what they cost."><ol className="list-decimal space-y-1.5 pl-5 text-sm"><li>Open Meta Business settings → Users → System users, and choose your system user.</li><li>Assign the ad account “Nightlifez Ads” with <b>View performance</b> only.</li><li>Generate a token for your app with the one permission <b>ads_read</b>.</li><li>In Cloudflare open <b>nightlifez-wa-ai → Settings → Variables and Secrets → Add</b>. Type <b>Secret</b>, name <b>META_ADS_TOKEN</b>, paste the token, press Deploy.</li></ol><p className={`mt-3 text-sm ${ink}`}>This key can only read. It cannot start, stop or change an ad. Do not send it in a chat.</p></Card> : null}
      {a.error ? <Card title="Meta did not answer fully"><p className="text-sm">{a.error}</p></Card> : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Spent on ads" value={a.connected ? rupee(t.spend) : "–"} sub={a.connected ? `shown ${num(t.shown)} times` : "Meta is not connected"} /><Tile label="Website visitors from ads" value={num(t.visitors)} sub={a.connected ? `${per(t.visitors)} each` : undefined} />
        <Tile label="Tapped Book" value={num(t.booked)} sub={a.connected ? `${per(t.booked)} each` : pct(t.booked, t.visitors)} /><Tile label="Sales from ads" value={rs(t.sales)} sub={a.connected && t.spend ? `₹${(t.sales / t.spend).toFixed(1)} back for each ₹1` : `${num(t.paid)} buyers`} />
      </div>
      {a.pay.length ? <Ways ways={a.ways} /> : null}
      {a.plans.length || a.purse ? <Card title="Budget" note="What is planned and what is left."><ul className="space-y-4">{a.plans.map((p) => <li key={p.name} className="text-sm"><div className="flex items-start justify-between gap-3"><b className="min-w-0 break-words">{p.name}</b><Chip tone={STATUS[p.status]?.[1] ?? ""}>{STATUS[p.status]?.[0] ?? p.status.toLowerCase().replace(/_/g, " ")}</Chip></div><div className="mt-2 h-2.5 overflow-hidden rounded-full bg-[#eef0f5]" aria-hidden="true"><div className="h-full rounded-full bg-[#5b3df5]" style={{ width: `${p.budget ? Math.max(0, Math.min(100, (1 - p.left / p.budget) * 100)) : 0}%` }} /></div><p className={`mt-1.5 ${ink}`}>{rupee(Math.max(0, p.budget - p.left))} of {rupee(p.budget)}{p.daily ? " a day" : ""} used, {rupee(p.left)} left{p.end ? `, ends ${day(p.end)}` : ""}</p></li>)}</ul>{a.purse ? <p className="mt-4 rounded-2xl bg-[#f6f7fb] p-3 text-sm">{a.purse.ok ? "The ad account is fine." : <b className="text-[#a81f30]">The ad account has a problem. Open Meta Ads Manager.</b>} {rupee(a.purse.spent)} spent since the start{a.purse.cap ? `. Meta stops the ads at ${rupee(a.purse.cap)}, so ${rupee(Math.max(0, a.purse.cap - a.purse.spent))} is left` : ""}.</p> : null}</Card> : null}
      {a.connected && a.days.length > 1 ? <Grid><Card title="Spend by day"><Lines labels={a.days.map((x) => new Date(x.day + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }))} series={[{ name: "Spent", values: a.days.map((x) => Math.round(x.spend)), format: rs }]} /></Card><Card title="Link taps by day"><Lines labels={a.days.map((x) => new Date(x.day + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }))} series={[{ name: "Link taps", values: a.days.map((x) => x.clicks) }]} /></Card></Grid> : null}
      {a.pay.length ? <><Card title="Each WhatsApp payment ad" note="The button opens the UPI payment in WhatsApp, not the website.">
        <List rows={a.pay} id={(r) => r.id} step={10} empty="No payment ads in this time." cols={[{ name: "Ad", main: true, get: (r) => <>{r.name}{r.status ? <span className="ml-2"><Chip tone={STATUS[r.status]?.[1] ?? ""}>{STATUS[r.status]?.[0] ?? r.status.toLowerCase().replace(/_/g, " ")}</Chip></span> : null}</> }, { name: "Spent", get: (r) => rupee(r.spend), sort: (r) => r.spend }, { name: "Taps", get: (r) => num(r.clicks), sort: (r) => r.clicks }, { name: "Chats", get: (r) => num(r.chats), sort: (r) => r.chats }, { name: "Saw the payment", get: (r) => num(r.opened), sort: (r) => r.opened, big: true }, { name: "Cost each", get: (r: PayRow) => (r.opened && r.spend ? rupee(r.spend / r.opened) : "–") }, { name: "Paid", get: (r) => num(r.paid), sort: (r) => r.paid }, { name: "Sales", get: (r) => rs(r.sales), sort: (r) => r.sales }]} />
      </Card></> : null}
      <Card title={a.pay.length ? "Each website ad" : "Each ad"} note="Meta's cost next to what these visitors did on your website.">
        <List rows={a.ads} id={(r) => r.id} step={10} empty="No ad visitors in this time." search={(r) => `${r.name} ${r.campaign}`} cols={[{ name: "Ad", main: true, get: (r) => <>{r.name}{r.status ? <span className="ml-2"><Chip tone={STATUS[r.status]?.[1] ?? ""}>{STATUS[r.status]?.[0] ?? r.status.toLowerCase().replace(/_/g, " ")}</Chip></span> : null}</> }, ...(a.connected ? [{ name: "Spent", get: (r: AdRow) => rupee(r.spend), sort: (r: AdRow) => r.spend }, { name: "Link taps", get: (r: AdRow) => num(r.clicks), sort: (r: AdRow) => r.clicks, big: true }] : []), { name: "Visitors", get: (r) => num(r.visitors), sort: (r) => r.visitors }, { name: "Left at once", get: (r) => share(r.quick), sort: (r) => r.quick ?? 0 }, { name: "Tapped Book", get: (r) => num(r.booked), sort: (r) => r.booked }, ...(a.connected ? [{ name: "Cost per Book", get: (r: AdRow) => each(r, r.booked) }] : []), { name: "Paid", get: (r) => num(r.paid), sort: (r) => r.paid }, { name: "Sales", get: (r) => rs(r.sales), sort: (r) => r.sales }]} />
        <Few n={t.booked} need={30} what="ad visitors tapped Book" />
      </Card>
      <Grid>
        <Card title="Which event name works" note="Ad visitors who tapped Book, in percent."><Bars rows={d.groups.show.filter((x) => x.name !== "Not from an ad").map((x) => ({ name: x.name, value: x.visitors ? (x.form / x.visitors) * 100 : 0, note: `${num(x.form)} of ${num(x.visitors)}` }))} format={(n) => `${n.toFixed(1)}%`} empty="Nobody from an ad tapped Book yet." /></Card>
        <Card title="Which ad city works" note="Ad visitors who tapped Book, in percent."><Bars rows={d.groups.adcity.filter((x) => x.name !== "Not from an ad").map((x) => ({ name: x.name, value: x.visitors ? (x.form / x.visitors) * 100 : 0, note: `${num(x.form)} of ${num(x.visitors)}` }))} format={(n) => `${n.toFixed(1)}%`} color={C[1]} empty="Nobody from an ad tapped Book yet." /></Card>
        {a.connected ? <><Card title="Who Meta shows it to" note="Money spent by gender and age."><Bars rows={a.who.slice(0, 8).map((x) => ({ name: x.name, value: x.spend, note: `${num(x.clicks)} taps` }))} format={rupee} color={C[3]} /></Card><Card title="Where the ads appear" note="Money spent by place."><Bars rows={a.where.slice(0, 8).map((x) => ({ name: x.name, value: x.spend, note: `${num(x.clicks)} taps` }))} format={rupee} color={C[2]} /></Card>{a.places.length ? <Card title="States where the ads ran" note="Money spent by state."><Bars rows={a.places.slice(0, 8).map((x) => ({ name: x.name, value: x.spend, note: `${num(x.clicks)} taps, ${x.clicks ? rupee(x.spend / x.clicks) : "–"} each` }))} format={rupee} /></Card> : null}{a.hours.length ? <Card title="Ad hours" note="What one tap costs in each hour. Lower is better."><Bars rows={a.hours.map((x) => ({ name: x.name, value: x.clicks ? x.spend / x.clicks : 0, note: `${num(x.clicks)} taps, ${rupee(x.spend)}` }))} format={rupee} color={C[1]} /></Card> : null}</> : null}
      </Grid>
      {a.updated ? <p className={`text-xs ${ink}`}>Meta numbers from {day(a.updated)}. They can change for a day.</p> : null}
    </div>
  );
}
