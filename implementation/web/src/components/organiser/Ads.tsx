"use client";

import { useState } from "react";
import { call, day, Field, Go, inputCls, rs } from "@/components/market/ui";
import { num, Tile } from "@/components/admin/charts";
import { Card, Chip, Grid, List, Panel, Pick, useData, Wait } from "@/components/admin/parts";
import { adsFor, adText } from "@/lib/marketplace/adtext";
import type { SourceRow } from "@/lib/marketplace/links";
import type { TabProps } from "./OrganiserApp";
import { CopyButton, ShareBody } from "./Share";
import { api, type AdsData, type Ev } from "./types";

type Part = "results" | "run" | "own";
const STATE: Record<string, [string, "good" | "bad" | "wait" | "main" | ""]> = { WAITING: ["Waiting for your payment", "wait"], CHECKING: ["Checking your payment", "wait"], HELD: ["Our team checks it", "wait"], STARTING: ["Starting", "main"], RUNNING: ["Running", "good"], DONE: ["Finished", ""], STOPPED: ["Stopped", ""], REFUSED: ["Not started", "bad"] };
const META = "utm_source=meta&utm_campaign={{campaign.name}}&utm_content={{ad.name}}", GOOGLE = "utm_source=google&utm_campaign={campaignid}&utm_content={creative}";

/** Three simple parts: what brings buyers, let us run an ad, measure your own ads. Nothing has to be made by hand first. */
export function Ads({ d, o, org, openId }: TabProps & { openId: string }) {
  const { data, state, reload } = useData<AdsData>(api(org, "view=ads"), undefined, 120_000), onSale = (d.events ?? []).filter((e) => !e.over && e.status === "PUBLISHED"), live = (d.events ?? []).filter((e) => !e.over && e.status !== "CANCELLED");
  const [part, setPart] = useState<Part>(openId ? "run" : "results");
  if (!data) return <Wait state={state} reload={reload} />;
  return (
    <div className="space-y-4">
      <Pick<Part> label="Part" value={part} set={setPart} items={[["results", "What sells"], ["run", "Let us run an ad"], ["own", "My own ads"]]} />
      {part === "results" ? <Results data={data} org={org} reload={reload} live={live} channels={d.channels} start={() => setPart("run")} /> : part === "run" ? <Run data={data} org={org} reload={reload} events={onSale} first={openId} owner={o.role === "OWNER"} /> : <Own data={data} org={org} reload={reload} />}
    </div>
  );
}

function Results({ data, org, reload, live, channels, start }: { data: AdsData; org: string; reload: () => Promise<void>; live: Ev[]; channels: string[]; start: () => void }) {
  const [at, setAt] = useState<SourceRow | null>(null), [make, setMake] = useState(false), [f, setF] = useState({ name: "", channel: channels[0] ?? "", eventId: live[0]?.id ?? "" });
  const l = data.sources, spent = l.reduce((a, x) => a + x.spend, 0), paidRows = l.filter((x) => x.spend), sales = paidRows.reduce((a, x) => a + x.sales, 0), tickets = paidRows.reduce((a, x) => a + x.tickets, 0), canCost = (x: SourceRow) => !x.auto && (x.kind !== "Free" || x.src === "instagram");
  return (
    <>
      {spent ? <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Spent on ads" value={rs(spent)} /><Tile label="Sales from them" value={rs(sales)} /><Tile label="Cost of one ticket" value={tickets ? rs(Math.round(spent / tickets)) : "–"} /><Tile label="Back for each ₹1" value={`₹${(sales / spent).toFixed(1)}`} sub={sales >= spent ? "the ads pay for themselves" : "less than you spent"} /></div> : null}
      <Card title="Where your buyers come from" note="Filled in by itself. Every Meta and Google ad, every link, Instagram and search gets its own line." action={<button type="button" onClick={() => setMake(true)} className="min-h-11 shrink-0 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">+ Special link</button>}>
        <List rows={l} id={(x) => x.src || "direct"} step={12} open={setAt} empty="Shows with your first visitor. Share your event link." search={(x) => `${x.name} ${x.events}`} cols={[{ name: "From", main: true, get: (x) => <>{x.name}<span className="block text-xs font-medium text-[#5e6473]">{[x.kind === "Free" ? "no ad cost" : x.kind, x.events].filter(Boolean).join(" · ")}</span></> }, { name: "Visitors", get: (x) => num(x.visitors), sort: (x) => x.visitors }, { name: "Tapped Book", get: (x) => num(x.booked), sort: (x) => x.booked }, { name: "In WhatsApp", get: (x) => num(x.sent), sort: (x) => x.sent, big: true }, { name: "Tickets", get: (x) => num(x.tickets), sort: (x) => x.tickets }, { name: "Sales", get: (x) => rs(x.sales), sort: (x) => x.sales }, { name: "Spent", get: (x) => (x.spend ? rs(x.spend) : "–"), sort: (x) => x.spend }, { name: "One ticket costs", get: (x) => (x.spend && x.tickets ? rs(Math.round(x.spend / x.tickets)) : "–") }]} />
        <p className="mt-3 text-xs text-[#5e6473]">Visitors of the last 30 days, tickets and sales since the start.</p>
      </Card>
      {!data.ads.length && live.length ? <Card title="Need more people?" note="Choose a budget. We make the Instagram ad and run it for you."><button type="button" onClick={start} className="min-h-12 rounded-full bg-[#5b3df5] px-6 font-bold text-white">Start an ad</button></Card> : null}
      {make ? <Panel title="Special link" close={() => setMake(false)}><p className="mb-4 text-sm text-[#5e6473]">For an influencer, a WhatsApp group or a poster. Ads don&apos;t need it.</p>{!live.length ? <p className="text-sm">Add an event first.</p> : <div className="space-y-4"><Field label="Name" hint="Only you see it, for example Priya reel"><input className={inputCls} maxLength={40} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="Where will you use it?"><select className={inputCls} value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })}>{channels.map((c) => <option key={c}>{c}</option>)}</select></Field><Field label="Event"><select className={inputCls} value={f.eventId} onChange={(e) => setF({ ...f, eventId: e.target.value })}>{live.map((e) => <option key={e.id} value={e.id}>{e.title}, {e.when}</option>)}</select></Field><Go run={async () => { const r = await call<{ code: string; url: string }>(api(org), { action: "link", ...f }); await reload(); setMake(false); setAt({ src: r.code, name: f.name, kind: "Link", events: live.find((e) => e.id === f.eventId)?.title ?? "", visitors: 0, booked: 0, sent: 0, orders: 0, tickets: 0, sales: 0, spend: 0, auto: false, url: r.url }); setF({ ...f, name: "" }); }}>Make link</Go></div>}</Panel> : null}
      {at ? <Panel title={at.name} close={() => setAt(null)}>
        {at.url ? <ShareBody url={at.url} file={`link-${at.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`} text={at.events} /> : null}
        <div className="mt-4 grid grid-cols-2 gap-3"><Tile label="Visitors" value={num(at.visitors)} /><Tile label="Tapped Book" value={num(at.booked)} /><Tile label="Tickets" value={num(at.tickets)} /><Tile label="Sales" value={rs(at.sales)} /></div>
        {canCost(at) ? <Spend x={at} run={async (n) => { await call(api(org), { action: "spend", code: at.src, spend: n }); await reload(); setAt(null); }} /> : at.auto ? <p className="mt-4 text-sm text-[#5e6473]">We read the cost of this ad from Instagram every hour. It includes 18% GST.</p> : null}
        {at.kind === "Link" && at.url ? <div className="mt-4"><Go quiet run={async () => { if (!window.confirm("Delete this link from the table? The address keeps working.")) return; await call(api(org), { action: "linkOff", code: at.src }); await reload(); setAt(null); }}>Delete link</Go></div> : null}</Panel> : null}
    </>
  );
}
function Spend({ x, run }: { x: SourceRow; run: (n: number) => Promise<void> }) {
  const [v, setV] = useState(x.spend ? String(x.spend) : "");
  return <div className="mt-5 space-y-3 border-t border-[#eef0f5] pt-5"><Field label="Money you spent here so far (₹)" hint="Optional. Then you see what one ticket costs you."><input className={inputCls} inputMode="numeric" value={v} onChange={(e) => setV(e.target.value.replace(/\D/g, ""))} /></Field><Go run={() => run(Number(v || 0))}>Save</Go></div>;
}

const BUDGETS = [500, 1000, 2000, 5000, 10000];
function Run({ data, org, reload, events, first, owner }: { data: AdsData; org: string; reload: () => Promise<void>; events: Ev[]; first: string; owner: boolean }) {
  const start = events.find((e) => e.id === first) ?? events[0], [f, setF] = useState({ eventId: start?.id ?? "", budget: "1000", days: 5, km: 25, ageMin: 21, ageMax: 40, who: "all", text: start ? adText(start) : "" }), [own, setOwn] = useState(false), [pay, setPay] = useState<{ url: string; total: number } | null>(null);
  const e = events.find((x) => x.id === f.eventId), paid = Number(f.budget) || 0, ads = adsFor(paid), most = e ? Math.max(1, Math.min(30, Math.floor((Date.parse(`${e.starts}:00Z`) - Date.now() - 330 * 6e4) / 864e5))) : 30, days = Math.min(f.days, most);
  const order = (payBy: "UPI" | "SALES") => async () => { const r = await call<{ pay?: { url: string; total: number }; status: string }>(api(org), { action: "ad", ...f, days, budget: paid, payBy }); await reload(); if (r.pay) { setPay(r.pay); return; } return "Your ad is on its way. You see it below."; };
  const cls = (on: boolean) => `min-h-11 rounded-full px-4 text-sm font-bold ${on ? "bg-[#111319] text-white" : "border border-[#d9dce8] bg-white"}`;
  return (
    <>
      {events.length && e ? <Grid>
        <Card title="Your Instagram ad" note="You choose the budget. We make the ad, start it, and stop it by ourselves.">
          <div className="space-y-5">
            <Field label="Event"><select className={inputCls} value={f.eventId} onChange={(x) => { const n = events.find((y) => y.id === x.target.value)!; setF({ ...f, eventId: n.id, text: own ? f.text : adText(n) }); }}>{events.map((x) => <option key={x.id} value={x.id}>{x.title}, {x.when}</option>)}</select></Field>
            <div><p className="text-sm font-bold">Budget</p><div className="mt-2 flex flex-wrap gap-2">{BUDGETS.map((b) => <button key={b} type="button" aria-pressed={paid === b} className={cls(paid === b)} onClick={() => setF({ ...f, budget: String(b) })}>{rs(b)}</button>)}</div><input aria-label="Another budget in rupees" className={`${inputCls} mt-3`} inputMode="numeric" value={f.budget} onChange={(x) => setF({ ...f, budget: x.target.value.replace(/\D/g, "").slice(0, 6) })} /></div>
            <Field label={`How long? ${days} ${days === 1 ? "day" : "days"}`} hint={paid ? `About ${rs(Math.round(ads / days))} a day` : undefined}><input type="range" min={1} max={most} value={days} onChange={(x) => setF({ ...f, days: Number(x.target.value) })} className="mt-2 h-8 w-full accent-[#5b3df5]" /></Field>
            <div className="grid grid-cols-2 gap-3"><Field label="Around the city"><select className={inputCls} value={f.km} onChange={(x) => setF({ ...f, km: Number(x.target.value) })}>{[20, 25, 40, 60].map((k) => <option key={k} value={k}>{k} km</option>)}</select></Field><Field label="For"><select className={inputCls} value={f.who} onChange={(x) => setF({ ...f, who: x.target.value })}><option value="all">Everybody</option><option value="women">Women</option><option value="men">Men</option></select></Field><Field label="Age from"><select className={inputCls} value={f.ageMin} onChange={(x) => setF({ ...f, ageMin: Number(x.target.value), ageMax: Math.max(f.ageMax, Number(x.target.value) + 5) })}>{[21, 23, 25, 28, 30, 35, 40].map((k) => <option key={k}>{k}</option>)}</select></Field><Field label="Age to"><select className={inputCls} value={f.ageMax} onChange={(x) => setF({ ...f, ageMax: Number(x.target.value) })}>{[26, 30, 35, 40, 45, 50, 55, 65].filter((k) => k >= f.ageMin + 3).map((k) => <option key={k}>{k}</option>)}</select></Field></div>
            <Field label="Text of the ad" hint={`${f.text.length} of 500 letters`}><textarea className={`${inputCls} py-3`} rows={7} maxLength={500} value={f.text} onChange={(x) => { setOwn(true); setF({ ...f, text: x.target.value }); }} /></Field>
          </div>
        </Card>
        <div className="space-y-4">
          <Card title="This is how it looks"><div className="mx-auto max-w-xs overflow-hidden rounded-2xl border border-[#e4e6f0]"><div className="flex items-center gap-2 p-3 text-sm"><img src="/brand/nightlifez-globe.png" alt="" className="size-8 rounded-full" /><div><b className="block leading-tight">nightlifez_ai</b><span className="text-xs text-[#5e6473]">Sponsored</span></div></div><img src={e.photo} alt="" className="aspect-square w-full object-cover" /><div className="flex items-center justify-between bg-[#f1f2f8] px-3 py-2.5 text-sm font-bold"><span>Get tickets</span><span aria-hidden>›</span></div><p className="line-clamp-4 whitespace-pre-line p-3 text-sm">{f.text}</p></div><p className="mt-3 text-center text-xs text-[#5e6473]">It opens your event page. It runs from the NIGHTLIFEZ page.</p></Card>
          <Card title="What you pay"><dl className="divide-y divide-[#eef0f5] text-sm">{([["Goes to Instagram", rs(ads)], ["18% GST on ads", rs(paid - ads)], ["Our work", "₹0"]] as const).map(([a, b]) => <div key={a} className="flex justify-between py-2.5"><dt className="text-[#5e6473]">{a}</dt><dd className="font-bold tabular-nums">{b}</dd></div>)}<div className="flex items-baseline justify-between py-3"><dt className="font-bold">You pay</dt><dd className="text-2xl font-extrabold tabular-nums">{rs(paid)}</dd></div></dl>
            {pay ? <div role="status" className="rounded-2xl bg-[#e3f7ec] p-4 text-center"><b>One step left</b><p className="mt-1 text-sm">Pay {rs(pay.total)} in our WhatsApp chat. The ad starts as soon as the money shows in our bank.</p><a href={pay.url} className="mt-3 block rounded-full bg-[#147a41] px-5 py-3.5 font-bold text-white">Pay on WhatsApp</a></div>
              : <div className="space-y-2"><Go disabled={paid < 300} run={order("UPI")}>{`Pay ${rs(paid)} by UPI`}</Go>{owner && data.fromSales >= 300 ? <Go quiet disabled={paid < 300 || paid > data.fromSales} run={order("SALES")}>{`Take it from my ticket money (${rs(data.fromSales)})`}</Go> : null}</div>}
            <p className="mt-3 text-xs text-[#5e6473]">From {rs(300)}. Instagram checks every ad first, usually within a day. Money that is not spent goes back into your next settlement. Nobody can promise how many tickets an ad sells. <a className="font-bold underline" href="https://nightlifez.com/organiser-terms#ads" target="_blank">Rules for ads</a></p></Card>
        </div>
      </Grid> : <Card title="Publish an event first"><p className="text-sm text-[#5e6473]">Ads open as soon as an event is on sale.</p></Card>}
      {data.ads.length ? <Card title="Your ads" note="Numbers come from Instagram every hour."><ul className="space-y-3">{data.ads.map((a) => { const [t, tone] = STATE[a.status] ?? [a.status, ""]; return <li key={a.id} className="rounded-2xl border border-[#e4e6f0] p-4"><div className="flex flex-wrap items-center justify-between gap-2"><b className="min-w-0 break-words">{a.event}</b><Chip tone={tone}>{t}</Chip></div><p className="mt-1 text-sm text-[#5e6473]">{rs(a.paid)}, until {day(a.ends)}{a.note ? `. ${a.note}` : ""}</p>
        {["RUNNING", "DONE", "STOPPED"].includes(a.status) ? <dl className="mt-3 grid grid-cols-3 gap-2 text-center sm:grid-cols-6">{([["Spent", rs(Math.round(a.spend * 1.18))], ["Views", num(a.shown)], ["People", num(a.reach)], ["Taps", num(a.clicks)], ["Tickets", num(a.tickets)], ["Sales", rs(a.sales)]] as const).map(([k, v]) => <div key={k} className="flex flex-col-reverse rounded-xl bg-[#f6f7fb] p-2"><dt className="text-xs text-[#5e6473]">{k}</dt><dd className="font-extrabold tabular-nums">{v}</dd></div>)}</dl> : null}
        <div className="mt-3 flex flex-wrap gap-2">{a.status === "WAITING" && a.orderCode ? <a className="inline-flex min-h-11 items-center rounded-full bg-[#147a41] px-5 text-sm font-bold text-white" href={`https://wa.me/919360403302?text=${encodeURIComponent(`Hi NIGHTLIFEZ, my ad budget for ${a.event}\nOrder: ${a.orderCode}`)}`}>Pay {rs(a.paid)} on WhatsApp</a> : null}{["WAITING", "HELD", "STARTING", "RUNNING"].includes(a.status) ? <Stop run={async () => { if (!window.confirm(a.status === "WAITING" ? "Remove this ad?" : "Stop this ad? Money that is not spent goes back into your next settlement.")) return; await call(api(org), { action: "adStop", id: a.id }); await reload(); }}>{a.status === "WAITING" ? "Remove" : "Stop this ad"}</Stop> : null}</div></li>; })}</ul></Card> : null}
    </>
  );
}
function Stop({ children, run }: { children: string; run: () => Promise<void> }) {
  const [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  return <span><button type="button" disabled={busy} className="min-h-11 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold text-[#a81f30] disabled:opacity-50" onClick={async () => { setBusy(true); setErr(""); try { await run(); } catch (e) { setErr(e instanceof Error ? e.message : "Please try again."); } finally { setBusy(false); } }}>{busy ? "Please wait…" : children}</button>{err ? <span role="alert" className="mt-1 block text-xs font-semibold text-[#c02636]">{err}</span> : null}</span>;
}

function Own({ data, org, reload }: { data: AdsData; org: string; reload: () => Promise<void> }) {
  const [paste, setPaste] = useState(""), t = data.tags, off = async (what: "meta" | "google") => { await call(api(org), { action: "tags", meta: what === "meta" ? "" : t.meta, google: what === "google" ? "" : t.google, label: what === "google" ? "" : t.label }); await reload(); };
  const step = (n: number, title: string, text: string) => <div className="flex gap-3"><span aria-hidden className="grid size-7 shrink-0 place-items-center rounded-full bg-[#5b3df5] text-sm font-black text-white">{n}</span><div><b>{title}</b><p className="text-sm text-[#5e6473]">{text}</p></div></div>;
  return (
    <Grid>
      <Card title="Your ads are found by themselves" note="Use your normal event link in any Meta or Google ad. We see the ad behind every visitor.">
        <div className="space-y-5">
          {step(1, "Use your event link in the ad", "The same link you share with your people.")}
          <div className="space-y-3">{step(2, "Want each ad on its own line?", "Copy this once into the ad. It works for all your ads and events.")}
            {([["Meta: field “URL parameters” in the ad, under Tracking", META], ["Google: field “Final URL suffix” in the account settings", GOOGLE]] as const).map(([n, v]) => <div key={n} className="rounded-2xl bg-[#f6f7fb] p-3"><p className="text-sm font-bold">{n}</p><p className="mt-1 break-all text-xs text-[#3b4050]">{v}</p><div className="mt-2"><CopyButton text={v}>Copy</CopyButton></div></div>)}</div>
          {step(3, "Look at “What sells”", "Tickets and sales of each ad come in by themselves. Type what you spent, and you see the cost of one ticket.")}
        </div>
      </Card>
      <Card title="Meta pixel and Google tag" note="So Meta and Google learn who books, and can show your ad to similar people.">
        {t.meta || t.google ? <ul className="mb-4 space-y-2">{t.meta ? <li className="flex items-center justify-between gap-3 rounded-2xl bg-[#e3f7ec] p-3 text-sm"><span><b>✓ Meta pixel</b><span className="block tabular-nums">{t.meta}</span></span><Stop run={() => off("meta")}>Remove</Stop></li> : null}{t.google ? <li className="flex items-center justify-between gap-3 rounded-2xl bg-[#e3f7ec] p-3 text-sm"><span><b>✓ Google tag</b><span className="block">{t.google}{t.label ? ` / ${t.label}` : ""}</span></span><Stop run={() => off("google")}>Remove</Stop></li> : null}</ul> : null}
        <Field label="Paste the code from Meta or Google" hint="The whole code or only the ID. We find the right part."><textarea className={`${inputCls} py-3 text-sm`} rows={4} value={paste} onChange={(e) => setPaste(e.target.value)} placeholder="fbq('init', '1234567890123456')  or  AW-1234567890" /></Field>
        <div className="mt-3"><Go disabled={!paste.trim()} run={async () => { const r = await call<{ meta: string; google: string }>(api(org), { action: "tags", paste }); setPaste(""); await reload(); return `Connected: ${[r.meta ? "Meta" : "", r.google ? "Google" : ""].filter(Boolean).join(" and ")}. It works on your pages within a few minutes.`; }}>Connect</Go></div>
        <p className="mt-4 text-sm text-[#5e6473]">They get three signals: page opened, booking started, sent to WhatsApp. The payment happens in WhatsApp, so paid tickets show here under “What sells”, not in Meta or Google. We never send names or numbers. Visitors can turn it off.</p>
      </Card>
    </Grid>
  );
}
