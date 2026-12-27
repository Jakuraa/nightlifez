"use client";

import { useState } from "react";
import type { Insights } from "@/lib/insights/service";
import type { Customer, OrderRow } from "@/lib/admin/customers";
import { call, day, Field, Go as Do, inputCls, rs, Stage } from "@/components/market/ui";
import { CopyButton } from "@/components/organiser/Share";
import { Bars, C, Lines, num, pct, Tile } from "./charts";
import { Card, Chip, Grid, ink, List, Panel, Pick, useData, Wait } from "./parts";

const CONTROL = "/api/admin/control", MARKET = "/api/market/admin";
export interface People { customers: Customer[]; orders: OrderRow[] }
export interface Control {
  setting: { ai: boolean; off: string[] }; health: { name: string; quality: string } | null;
  bookings: { last4: string; code: string; event: string; when: string; place: string; qty: number; total: number; buyer: string; age: number | null; gender: string; phone: string; at: string }[];
  areas: { key: string; area: string; date: string; people: number }[];
  days: { day: string; got: number; sent: number; followUps: number; failed: number }[]; problems: { at: string; kind: string; detail: string }[];
  events: { slug: string; name: string; city: string; price: number; org: string }[];
}
type Reload = () => Promise<void>;

// ---------- customers ----------
interface Chat { wa: string; name: string; history: { me: boolean; text: string }[]; lastIn: number; ad: string; stopped: boolean; ended: boolean; quietUntil: number; open: boolean }
const STAGE: Record<Customer["stage"], "good" | "main" | "wait" | ""> = { Paid: "good", "Payment sent": "main", "Filled the form": "wait", Chatting: "", Quiet: "" };
function ChatPanel({ c, orders, close, reload }: { c: Customer; orders: OrderRow[]; close: () => void; reload: Reload }) {
  const { data, state, reload: again } = useData<{ chat: Chat | null }>(`/api/admin/customers?chat=${c.id}`), [text, setText] = useState(""), k = data?.chat, mine = orders.filter((o) => o.phone === c.phone && !o.test);
  return (
    <Panel title={<>{c.name}<span className={`block text-sm font-medium ${ink}`}>{c.phone}</span></>} close={close}>
      <div className="flex flex-wrap items-center gap-2"><Chip tone={STAGE[c.stage]}>{c.stage}</Chip>{c.city ? <Chip>{c.city}</Chip> : null}<a href={`https://wa.me/${c.id}`} target="_blank" rel="noopener" className="ml-auto inline-flex min-h-10 items-center rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">Open in WhatsApp</a></div>
      {c.from ? <p className={`mt-3 text-sm ${ink}`}>Came from: {c.from}</p> : null}{c.note ? <p className={`mt-1 text-sm ${ink}`}>{c.note}</p> : null}
      {mine.length ? <ul className="mt-4 space-y-2">{mine.map((o) => <li key={o.code} className="rounded-2xl bg-[#f6f7fb] p-3 text-sm"><div className="flex justify-between gap-3"><b>{o.event}</b><b className="tabular-nums">{rs(o.total)}</b></div><div className={ink}>{o.when} · {o.qty} {o.qty === 1 ? "pass" : "passes"} · {o.code}</div><div className="mt-1.5"><OrderState s={o.status} /></div></li>)}</ul> : null}
      <h3 className="mt-5 font-extrabold">Chat</h3>
      {!data ? <Wait state={state} reload={again} /> : !k || !k.history.length ? <p className={`mt-2 text-sm ${ink}`}>No chat stored. This person has not written to our WhatsApp yet.</p> : (<>
        <ul className="mt-3 space-y-2">{k.history.map((m, i) => <li key={i} className={`max-w-[85%] whitespace-pre-line break-words rounded-2xl px-3.5 py-2.5 text-sm ${m.me ? "ml-auto bg-[#e3f7ec]" : "bg-[#f1f2f8]"}`}>{m.text}</li>)}</ul>
        <p className={`mt-2 text-xs ${ink}`}>The last 24 messages. Green is NIGHTLIFEZ.</p>
        <div className="mt-4 rounded-2xl border border-[#e4e6f0] p-3">
          {k.stopped ? <p className="text-sm font-bold">This customer asked us not to message.</p> : !k.open ? <p className="text-sm">Last message was more than 24 hours ago. WhatsApp does not allow a free message now. You can still open the chat in WhatsApp.</p> : (<>
            <Field label="Answer yourself" hint="Goes from the NIGHTLIFEZ number. The AI then stays quiet for one hour."><textarea className={`${inputCls} py-2`} rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></Field>
            <div className="mt-2"><Do disabled={!text.trim()} run={async () => { await call(CONTROL, { action: "say", wa: c.id, text }); setText(""); await again(); return "Sent."; }}>Send on WhatsApp</Do></div>
          </>)}
          <div className="mt-3"><Do quiet run={async () => { await call(CONTROL, { action: "quiet", wa: c.id, on: k.quietUntil ? "no" : "yes" }); await again(); await reload(); return k.quietUntil ? "The AI answers this chat again." : "The AI is quiet in this chat for 30 days."; }}>{k.quietUntil ? "Let the AI answer again" : "Stop the AI in this chat"}</Do></div>
        </div>
      </>)}
    </Panel>
  );
}
export function Customers({ p, reload }: { p: People; reload: Reload }) {
  const [stage, setStage] = useState<"all" | Customer["stage"]>("all"), [at, setAt] = useState<Customer | null>(null), c = p.customers, count = (s: Customer["stage"]) => c.filter((x) => x.stage === s).length;
  const names = ["Paid", "Payment sent", "Filled the form", "Chatting", "Quiet"] as const;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="People" value={num(c.length)} sub="one per phone number" /><Tile label="Paid" value={num(count("Paid"))} sub={pct(count("Paid"), c.length)} onClick={() => setStage("Paid")} /><Tile label="Payment sent, not paid" value={num(count("Payment sent"))} sub="call or write to them first" onClick={() => setStage("Payment sent")} /><Tile label="Form filled, no payment yet" value={num(count("Filled the form"))} onClick={() => setStage("Filled the form")} /></div>
      <Card title="Customers" note="Everyone who wrote to us or filled the booking form.">
        <div className="mb-3"><Pick label="Stage" value={stage} set={setStage} items={[["all", `All ${c.length}`], ...names.map((n) => [n, `${n} ${count(n)}`] as const)]} /></div>
        <List key={stage} rows={stage === "all" ? c : c.filter((x) => x.stage === stage)} id={(x) => x.id} step={12} open={setAt} search={(x) => `${x.name} ${x.phone} ${x.id} ${x.city} ${x.last} ${x.from}`} empty="Nobody in this group." cols={[{ name: "Customer", main: true, get: (x) => <>{x.name}<span className={`block text-xs font-medium ${ink}`}>{x.phone}</span></> }, { name: "Stage", left: true, get: (x) => <Chip tone={STAGE[x.stage]}>{x.stage}</Chip> }, { name: "Last message", left: true, get: (x) => <span className="line-clamp-2">{x.last || x.note || "–"}</span> }, { name: "City", get: (x) => x.city || "–" }, { name: "Orders", get: (x) => num(x.orders), sort: (x) => x.orders }, { name: "Spent", get: (x) => rs(x.spent), sort: (x) => x.spent, big: true }, { name: "Last seen", get: (x) => day(x.lastAt), sort: (x) => x.lastAt }]} />
      </Card>
      {at ? <ChatPanel c={at} orders={p.orders} close={() => setAt(null)} reload={reload} /> : null}
    </div>
  );
}

// ---------- orders ----------
const OrderState = ({ s }: { s: string }) => <Chip tone={s === "paid" ? "good" : /sent/.test(s) ? "main" : s === "new" ? "wait" : ""}>{({ new: "Did not press Send yet", paid: "Paid", "payment sent": "Payment sent" } as Record<string, string>)[s] ?? s.replace(/^./, (x) => x.toUpperCase())}</Chip>;
export function Orders({ p }: { p: People }) {
  const [f, setF] = useState<"all" | "paid" | "open" | "test">("all"), real = p.orders.filter((o) => !o.test), paid = real.filter((o) => o.status === "paid"), rows = f === "test" ? p.orders.filter((o) => o.test) : f === "paid" ? paid : f === "open" ? real.filter((o) => o.status !== "paid") : real;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Orders" value={num(real.length)} /><Tile label="Paid" value={num(paid.length)} sub={pct(paid.length, real.length)} /><Tile label="Sales" value={rs(paid.reduce((a, o) => a + o.total, 0))} /><Tile label="Not paid yet" value={rs(real.filter((o) => o.status !== "paid").reduce((a, o) => a + o.total, 0))} sub="value of open orders" /></div>
      <Card title="Orders" note="Unpaid orders are deleted after 14 days."><div className="mb-3"><Pick label="Which orders" value={f} set={setF} items={[["all", "All"], ["paid", "Paid"], ["open", "Not paid"], ["test", "Tests"]]} /></div>
        <List key={f} rows={rows} id={(o) => o.code} step={12} search={(o) => `${o.code} ${o.buyer} ${o.phone} ${o.event}`} empty="No orders in this group." cols={[{ name: "Order", main: true, get: (o) => <>{o.buyer || "No name"}<span className={`block text-xs font-medium ${ink}`}>{o.code} · {o.phone || "no number"}</span></> }, { name: "Event", left: true, get: (o) => <>{o.event}<span className={`block text-xs ${ink}`}>{o.when}</span></> }, { name: "State", left: true, get: (o) => <OrderState s={o.status} /> }, { name: "Passes", get: (o) => num(o.qty), sort: (o) => o.qty }, { name: "Total", get: (o) => rs(o.total), sort: (o) => o.total }, { name: "Who", get: (o) => [o.gender, o.age].filter(Boolean).join(", ") || "–", big: true }, { name: "Time", get: (o) => day(o.at), sort: (o) => o.at }]} />
      </Card>
    </div>
  );
}

// ---------- events ----------
export interface Market {
  ads: import("@/lib/marketplace/adrun").AdRow[]; autoAds: boolean; meta: { connected: boolean; manage: boolean; active?: boolean; money?: number | null; error?: string } | null;
  organisers: Org[]; events: { id: string; title: string; date_label: string; venue_name: string; status: string; organization_id: string; price_inr: number; total_quota: number }[]; syncError: string | null;
  money: { totals: { sold: number; toCome: number; paidOut: number; owes: number }; fees: { total: number; gst: number; net: number }; collected: number; own: number; adBudget: number; asks: { id: string; org: string; amount: number; at: string; waits: { code: string; buyer: string; total: number }[] }[]; orders: { code: string; event: string; when: string; qty: number; tickets: number; fee: number; total: number; refund: number; buyer: string; paidAt: string; stage: string; organizationId: string }[]; payouts: { id: string; organizationId: string; tickets: number; deductions: number; other: number; amount: number; orders: number; status: string; reference: string | null; createdAt: string; paidAt: string | null }[]; names: Record<string, string>; unknownCredits: { reference: string; d: string; amount_inr: number; narration: string }[]; bank: Record<string, { holder: string; account: string; ifsc: string; upi: string }> };
}
export function Events({ d, c, m, reload, reloadMarket }: { d: Insights; c: Control | null; m: Market | null; reload: Reload; reloadMarket: Reload }) {
  const [cat, setCat] = useState("all"), off = new Set(c?.setting.off ?? []), gone = [...off].filter((s) => !d.events.some((e) => e.slug === s)).map((slug) => ({ slug, name: slug.replace(/-/g, " ").replace(/^./, (x) => x.toUpperCase()), category: "other", categoryName: "Stopped", city: "", organiser: "stopped by you", views: 0, visitors: 0, form: 0, filled: 0, paid: 0, sales: 0, live: false })), rows = [...gone, ...d.events.filter((e) => off.has(e.slug)), ...d.events.filter((e) => !off.has(e.slug))].filter((e) => (e.live || e.views || off.has(e.slug)) && (cat === "all" || e.category === cat)), [at, setAt] = useState<(typeof rows)[number] | null>(null);
  return (
    <div className="space-y-4">
      <Grid><Card title="Categories by views"><Bars rows={d.categories.map((x) => ({ name: x.name, value: x.views, note: `${num(x.events)} events` }))} /></Card><Card title="Most booking taps"><Bars rows={[...d.events].sort((a, b) => b.form - a.form).slice(0, 7).filter((e) => e.form).map((e) => ({ name: e.name.includes(e.city) ? e.name : `${e.name} · ${e.city}`, value: e.form, note: `${num(e.views)} views` }))} color={C[1]} empty="Nobody tapped Book in this time." /></Card></Grid>
      <Card title="All events" note={`${num(d.liveEvents)} on sale. Tap an event to open it or stop its sale.`}>
        <div className="mb-3"><Pick label="Category" value={cat} set={setCat} items={[["all", "All"], ...d.categories.filter((x) => x.events || x.views).map((x) => [x.id, x.name] as const)]} /></div>
        <List key={cat} rows={rows} id={(e) => e.slug} step={12} open={setAt} search={(e) => `${e.name} ${e.city} ${e.organiser}`} first={2} cols={[{ name: "Event", main: true, get: (e) => <>{e.name}{off.has(e.slug) ? <span className="ml-2"><Chip tone="bad">Stopped</Chip></span> : null}<span className={`block text-xs font-medium ${ink}`}>{[e.city, e.organiser].filter(Boolean).join(" · ")}</span></> }, { name: "Views", get: (e) => num(e.views), sort: (e) => e.views }, { name: "Tapped Book", get: (e) => num(e.form), sort: (e) => e.form }, { name: "Book rate", get: (e) => pct(e.form, e.visitors), sort: (e) => (e.visitors ? e.form / e.visitors : 0), big: true }, { name: "Sold", get: (e) => num(e.paid), sort: (e) => e.paid }, { name: "Sales", get: (e) => rs(e.sales), sort: (e) => e.sales }]} />
      </Card>
      {m?.events.length ? <Card title="Organisers' events" note="Stop cancels the event and marks all its buyers for a refund."><List rows={m.events} id={(e) => e.id} step={8} cols={[{ name: "Event", main: true, get: (e) => <>{e.title}<span className={`block text-xs font-medium ${ink}`}>{e.date_label} · {e.venue_name}</span></> }, { name: "Organiser", left: true, get: (e) => m.money.names[e.organization_id] ?? "–" }, { name: "Price", get: (e) => rs(e.price_inr) }, { name: "Passes", get: (e) => num(e.total_quota) }, { name: "State", get: (e) => (e.status === "PUBLISHED" ? <Do quiet run={async () => { const reason = window.prompt("Stop this event and refund all buyers? Please write the reason."); if (!reason) return; await call(MARKET, { action: "cancelEvent", id: e.id, org: e.organization_id, reason }); await reloadMarket(); }}>Stop</Do> : e.status === "CANCELLED" ? "Cancelled" : e.status) }]} /></Card> : null}
      {at ? <Panel title={at.name} close={() => setAt(null)}><p className={`text-sm ${ink}`}>{at.city} · {at.categoryName} · {at.organiser}</p><div className="mt-4 grid grid-cols-2 gap-3"><Tile label="Views" value={num(at.views)} /><Tile label="Visitors" value={num(at.visitors)} /><Tile label="Tapped Book" value={num(at.form)} sub={pct(at.form, at.visitors)} /><Tile label="Passes sold" value={num(at.paid)} sub={rs(at.sales)} /></div><div className="mt-5 space-y-3"><a href={`/events/${at.slug}`} target="_blank" className="flex min-h-12 items-center justify-center rounded-full border border-[#d5d8e6] font-bold">See the event page</a>
        {c ? <Do quiet run={async () => { const stop = !off.has(at.slug); if (stop && !window.confirm(`Stop selling ${at.name} on the website and in WhatsApp?`)) return; await call(CONTROL, { action: "sell", slug: at.slug, on: stop ? "no" : "yes" }); await reload(); setAt(null); }}>{off.has(at.slug) ? "Sell this event again" : "Stop selling this event"}</Do> : null}<p className={`text-xs ${ink}`}>The change shows on the website within about 3 minutes; new orders stop at once. Paid buyers keep their passes.</p></div></Panel> : null}
    </div>
  );
}

// ---------- WhatsApp ----------
export function Requests({ c, reload }: { c: Control; reload: Reload }) {
  if (!c.bookings.length && !c.areas.length) return <p className={`text-sm ${ink}`}>No booking waits for your answer.</p>;
  return <div className="space-y-3">{c.bookings.map((b) => <Ask key={b.code} title={`${b.event}, ${b.qty} ${b.qty === 1 ? "pass" : "passes"}, ${rs(b.total)}`} text={`${b.buyer}${b.age ? `, ${b.age}` : ""}${b.gender ? `, ${b.gender}` : ""} · ${b.phone} · ${b.when}${b.place ? ` · ${b.place}` : ""}`} needPlace={!b.place} open run={async (answer, place, cap) => { const r = await call<{ text: string }>(CONTROL, { action: "booking", last4: b.last4, answer, place, cap }); await reload(); return r.text; }} />)}
    {c.areas.map((a) => <Ask key={a.key + a.date} title={`${a.area}, ${new Date(a.date + "T00:00:00Z").toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}`} text={`${a.people} ${a.people === 1 ? "person asks" : "people ask"} for this area. Not paid.`} needPlace run={async (answer, place) => { const r = await call<{ text: string }>(CONTROL, { action: "area", key: a.key, date: a.date, answer: answer === "no" ? "no" : "yes", place }); await reload(); return r.text; }} />)}</div>;
}
function Ask({ title, text, needPlace, open, run }: { title: string; text: string; needPlace?: boolean; open?: boolean; run: (answer: string, place: string, cap: string) => Promise<string> }) {
  const [place, setPlace] = useState(""), [cap, setCap] = useState("");
  return <div className="rounded-2xl bg-[#f6f7fb] p-4"><b>{title}</b><p className={`mt-0.5 text-sm ${ink}`}>{text}</p>{needPlace ? <div className="mt-3"><Field label="Place" hint="Name and street, with a comma"><input className={inputCls} value={place} onChange={(e) => setPlace(e.target.value)} /></Field></div> : null}<div className="mt-3 grid gap-2 sm:grid-cols-2"><Do disabled={needPlace && !place.trim()} run={() => run("ok", place, "")}>Yes, send the payment</Do><Do quiet run={() => run("no", "", "")}>No, not possible</Do></div>{open ? <div className="mt-2 grid items-end gap-2 sm:grid-cols-2"><Field label="Open for more people"><input className={inputCls} inputMode="numeric" maxLength={3} placeholder="How many places" value={cap} onChange={(e) => setCap(e.target.value.replace(/\D/g, ""))} /></Field><Do quiet disabled={!cap || (needPlace && !place.trim())} run={() => run("open", place, cap)}>Open these places</Do></div> : null}</div>;
}
export function WhatsApp({ c, p, reload }: { c: Control; p: People | null; reload: Reload }) {
  const l = c.days.slice(-14), sum = (k: "got" | "sent" | "followUps" | "failed") => l.reduce((a, x) => a + x[k], 0), st = (p?.customers ?? []).filter((x) => x.chat).reduce<Record<string, number>>((m, x) => ({ ...m, [x.stage]: (m[x.stage] ?? 0) + 1 }), {});
  return (
    <div className="space-y-4">
      {c.health ? <p className="rounded-2xl bg-white p-4 text-sm"><Chip tone={c.health.quality === "GREEN" ? "good" : c.health.quality === "YELLOW" ? "wait" : c.health.quality === "RED" ? "bad" : ""}>{c.health.quality === "GREEN" ? "Number is healthy" : c.health.quality === "YELLOW" ? "Number needs care" : c.health.quality === "RED" ? "Number is in danger" : "Number: no rating yet"}</Chip> <span className="ml-1">Meta shows your WhatsApp as <b>{c.health.name}</b>.{c.health.quality === "GREEN" ? "" : " Send fewer messages people did not ask for."}</span></p> : null}
      <Card title={c.setting.ai ? "The AI answers customers" : "The AI is switched off"} note={c.setting.ai ? "It answers ad and website customers day and night." : "Customers get no answer, no payment picture and no pass from the bot. Please answer them yourself."} action={<Chip tone={c.setting.ai ? "good" : "bad"}>{c.setting.ai ? "On" : "Off"}</Chip>}><div className="max-w-xs"><Do quiet={c.setting.ai} run={async () => { if (c.setting.ai && !window.confirm("Switch the AI off for all customers? Payments and passes from the bot stop too.")) return; await call(CONTROL, { action: "ai", on: c.setting.ai ? "no" : "yes" }); await reload(); }}>{c.setting.ai ? "Switch the AI off" : "Switch the AI on"}</Do></div></Card>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Messages from customers" value={num(sum("got"))} sub="last 14 days" /><Tile label="Messages from us" value={num(sum("sent"))} /><Tile label="Reminders sent" value={num(sum("followUps"))} /><Tile label="Failed" value={num(sum("failed"))} sub={pct(sum("failed"), sum("sent") + sum("failed"))} /></div>
      <Grid>
        <Card title="Bookings waiting for you"><Requests c={c} reload={reload} /></Card>
        <Card title="Messages by day" note="Counted from 26 December."><Lines labels={l.map((x) => new Date(x.day + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }))} series={[{ name: "From customers", values: l.map((x) => x.got) }, { name: "From us", values: l.map((x) => x.sent) }]} /></Card>
        <Card title="Where chats are now" note="All customers in WhatsApp."><Bars rows={["Paid", "Payment sent", "Filled the form", "Chatting", "Quiet"].map((n) => ({ name: n, value: st[n] ?? 0 }))} /></Card>
        <Card title="Problems" note="The newest 20."><List rows={c.problems} id={(x) => x.at + x.kind + x.detail} step={5} empty="No failed messages." cols={[{ name: "What", main: true, get: (x) => <span className="capitalize">{x.kind.toLowerCase()}</span> }, { name: "Detail", left: true, get: (x) => <span className="break-all text-xs">{x.detail}</span> }, { name: "Time", get: (x) => x.at.replace("T", " ") }]} /></Card>
      </Grid>
    </div>
  );
}

// ---------- money and organisers ----------
function Ref({ label, button, run }: { label: string; button: string; run: (ref: string) => Promise<string | void> }) {
  const [v, setV] = useState("");
  return <div className="mt-3 grid items-end gap-2 sm:grid-cols-[1fr_auto]"><Field label={label}><input className={inputCls} value={v} onChange={(e) => setV(e.target.value)} /></Field><Do quiet disabled={!v.trim()} run={() => run(v)}>{button}</Do></div>;
}
export function Money({ d, reload }: { d: Market; reload: Reload }) {
  const m = d.money, check = m.orders.filter((o) => o.stage === "CHECKING"), refunds = m.orders.filter((o) => o.stage === "REFUND DUE"), ready = m.payouts.filter((p) => p.status === "READY"), [file, setFile] = useState<File>(), [showAll, setShowAll] = useState(false), [at, setAt] = useState<Market["money"]["orders"][number] | null>(null);
  const bank = async () => { if (!file) return ""; if (!/\.(csv|txt|tsv)$/i.test(file.name)) throw new Error("Please download the statement as CSV from your bank."); const r = await call<{ read: number; added: number; matched: number }>(MARKET, { action: "bank", csv: await file.text() }); await reload(); return `${r.read} payments read, ${r.added} new, ${r.matched} orders matched.`; };
  return (
    <div className="space-y-4">
      {d.syncError ? <Card title="New orders could not be read"><p className="text-sm">{d.syncError}</p></Card> : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Money collected" value={rs(m.collected)} /><Tile label="Your booking fees" value={rs(m.fees.total)} sub={`GST ${rs(m.fees.gst)}, yours ${rs(m.fees.net)}`} /><Tile label="To settle to organisers" value={rs(m.totals.toCome)} sub="not your income" /><Tile label="Your own events" value={rs(m.own)} sub={m.adBudget ? `plus ${rs(m.adBudget)} ad budgets, not income` : undefined} /></div>
      <Grid>
        <Card title="1. Match with your bank" note={check.length ? `${check.length} paid orders are not matched yet.` : "All orders are matched."}>
          <input type="file" accept=".csv,.txt,.tsv" aria-label="Bank statement" className="block w-full text-sm" onChange={(e) => setFile(e.target.files?.[0])} /><div className="mt-3"><Do quiet disabled={!file} run={bank}>Read bank statement (CSV)</Do></div>
          {check.slice(0, showAll ? 500 : 10).map((o) => <div key={o.code} className="mt-3 border-t border-[#eef0f5] pt-3"><div className="flex justify-between gap-3 text-sm"><span><b>{o.buyer}</b> · {o.event}<br /><span className={ink}>{o.code} · {day(o.paidAt)}</span></span><b className="tabular-nums">{rs(o.total)}</b></div><Ref label="UPI reference from your bank app (12 digits)" button="Money received" run={async (reference) => { await call(MARKET, { action: "money", code: o.code, reference }); await reload(); }} /><div className="mt-2"><Do quiet run={async () => { if (!window.confirm(`${o.buyer}, ${rs(o.total)}: the money is not in your bank? The ticket stops working and leaves the accounts.`)) return; await call(MARKET, { action: "notReceived", code: o.code }); await reload(); }}>Money not in my bank</Do></div></div>)}{check.length > 10 && !showAll ? <button type="button" onClick={() => setShowAll(true)} className="mt-3 min-h-11 font-bold text-[#5b3df5]">Show all {check.length}</button> : null}
          {m.unknownCredits.length ? <details className="mt-4 text-sm"><summary className="cursor-pointer font-bold">{m.unknownCredits.length} bank payments without an order</summary><ul className={`mt-2 space-y-1 ${ink}`}>{m.unknownCredits.map((c) => <li key={c.reference} className="break-words">{c.d} · <b>{rs(c.amount_inr)}</b> · {c.narration.slice(0, 60)}</li>)}</ul></details> : null}
        </Card>
        <Card title="2. Organisers ask for their money" note="Send it within the day. We tell them it takes 2 to 3 hours after you send it.">
          {!ready.length && !m.asks.length ? <p className={`mb-4 text-sm ${ink}`}>Nobody asks for money now.</p> : null}
          {m.asks.map((q) => <div key={q.id} className="mb-4 rounded-2xl bg-[#fff1d6] p-4"><div className="flex justify-between gap-3"><b>{m.names[q.org]}</b><b className="text-xl tabular-nums">{rs(q.amount)}</b></div><p className="mt-1 text-sm">Asked {day(q.at)}. {q.waits.length ? `${q.waits.length} ${q.waits.length === 1 ? "payment is" : "payments are"} not matched with your bank yet: ${q.waits.slice(0, 6).map((w) => `${w.buyer} ${rs(w.total)} (${w.code})`).join(", ")}. Match them on the left, then this becomes ready by itself.` : "Being prepared."}</p>{q.waits.length ? <div className="mt-3"><Do quiet run={async () => { await call(MARKET, { action: "payPart", org: q.org }); await reload(); }}>Pay the matched part now</Do></div> : null}</div>)}
          {ready.length ? null : <details className="mb-2"><summary className="cursor-pointer text-sm font-bold text-[#5b3df5]">Pay organisers who did not ask</summary><div className="mt-3">
          <Do quiet run={async () => { const r = await call<{ made: { amount: number }[] }>(MARKET, { action: "payouts" }); await reload(); return r.made.length ? `${r.made.length} settlement${r.made.length > 1 ? "s" : ""} ready, total ${rs(r.made.reduce((a, x) => a + x.amount, 0))}.` : "Nothing to settle now."; }}>Prepare settlements</Do></div></details>}
          {ready.map((p) => <div key={p.id} className="mt-4 rounded-2xl bg-[#f6f7fb] p-4"><div className="flex justify-between gap-3"><b>{m.names[p.organizationId]}</b><b className="text-xl tabular-nums">{rs(p.amount)}</b></div><p className={`mt-1 text-sm ${ink}`}>{p.orders} {p.orders === 1 ? "order" : "orders"}, tickets {rs(p.tickets)}{p.deductions ? `, minus refunds ${rs(p.deductions)}` : ""}{p.other ? `, ads ${p.other < 0 ? "−" : "+"}${rs(Math.abs(p.other))}` : ""}</p>{m.bank[p.organizationId] ? <p className="mt-2 select-all break-all text-sm"><b>{m.bank[p.organizationId]!.holder}</b><br />A/c {m.bank[p.organizationId]!.account}<br />IFSC {m.bank[p.organizationId]!.ifsc}{m.bank[p.organizationId]!.upi ? <><br />UPI {m.bank[p.organizationId]!.upi}</> : null}</p> : <p className="mt-2 rounded-xl bg-[#ffe6e8] p-3 text-sm font-semibold text-[#8f1a2a]">The bank details are new. Check and approve them under Organisers first, then pay.</p>}{m.bank[p.organizationId] ? <div className="mt-3 flex flex-wrap gap-2"><CopyButton text={m.bank[p.organizationId]!.account}>Copy account</CopyButton><CopyButton text={m.bank[p.organizationId]!.ifsc}>Copy IFSC</CopyButton>{m.bank[p.organizationId]!.upi ? <CopyButton text={m.bank[p.organizationId]!.upi}>Copy UPI ID</CopyButton> : null}<CopyButton text={String(p.amount)}>Copy amount</CopyButton></div> : null}<PaidRef upi={Boolean(m.bank[p.organizationId]?.upi)} amount={p.amount} run={async (reference, via) => { await call(MARKET, { action: "paid", id: p.id, reference, via }); await reload(); }} /></div>)}
        </Card>
        {refunds.length ? <Card title={`3. Refund ${refunds.length} buyer${refunds.length > 1 ? "s" : ""}`} note="Send this amount back, then type the reference.">{refunds.map((o) => <div key={o.code} className="border-t border-[#eef0f5] py-3 first:border-0"><div className="flex justify-between text-sm"><span><b>{o.buyer}</b> · {o.event}<br />{o.code}</span><b>{rs(o.refund)}</b></div><Ref label="Refund reference" button="Refunded" run={async (reference) => { await call(MARKET, { action: "refunded", code: o.code, reference }); await reload(); }} /></div>)}</Card> : null}
      </Grid>
      {at ? <OrderPanel o={at} close={() => setAt(null)} reload={reload} organiser={m.names[at.organizationId] ?? "–"} /> : null}
      <Card title="Paid orders" note="Tap an order to refund it."><List rows={m.orders} id={(o) => o.code} step={8} open={setAt} search={(o) => `${o.code} ${o.buyer} ${o.event}`} empty="No paid orders yet." cols={[{ name: "Buyer", main: true, get: (o) => <>{o.buyer}<span className={`block text-xs font-medium ${ink}`}>{o.code} · {day(o.paidAt)}</span></> }, { name: "Event", left: true, get: (o) => o.event }, { name: "Organiser", get: (o) => m.names[o.organizationId] ?? "–", big: true }, { name: "Total", get: (o) => rs(o.total), sort: (o) => o.total }, { name: "Your fee", get: (o) => rs(o.fee), sort: (o) => o.fee }, { name: "State", get: (o) => <Stage s={o.stage} /> }]} /></Card>
    </div>
  );
}
function OrderPanel({ o, organiser, close, reload }: { o: Market["money"]["orders"][number]; organiser: string; close: () => void; reload: Reload }) {
  const [only, setOnly] = useState<"all" | "ticket">("all"), [reason, setReason] = useState(""), own = !o.fee, open = ["CHECKING", "MATCHED", "READY", "PAID", "FREE"].includes(o.stage);
  return <Panel title={<>{o.buyer}<span className={`block text-sm font-medium ${ink}`}>{o.code}</span></>} close={close}><div className="space-y-4 text-sm">
    <dl className="space-y-2">{([["Event", o.event], ["Organiser", organiser], ["Tickets", String(o.qty)], ["Buyer paid", rs(o.total)], ["Organiser gets", rs(own ? 0 : o.tickets)], ["Your fee", rs(o.fee)], ["Paid", day(o.paidAt)]] as const).filter(([k]) => !(own && /Organiser gets|Your fee/.test(k))).map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className={ink}>{k}</dt><dd className="text-right font-bold">{v}</dd></div>)}</dl><Stage s={o.stage} />
    {open ? <div className="space-y-4 border-t border-[#eef0f5] pt-4"><h3 className="font-extrabold">Refund this order</h3>{!own && o.total ? <Pick label="How much" value={only} set={setOnly} items={[["all", `Everything ${rs(o.total)}`], ["ticket", `Ticket only ${rs(o.tickets)}`]]} /> : null}<p className={ink}>{o.stage === "PAID" && !own ? "The organiser has this money already. It is taken from the next settlement." : "The ticket stops working at once."}{only === "ticket" ? " Your fee stays with you." : ""}</p><Field label="Reason"><input className={inputCls} maxLength={120} value={reason} onChange={(e) => setReason(e.target.value)} /></Field><Do disabled={reason.trim().length < 3} run={async () => { await call(MARKET, { action: "refund", code: o.code, reason, only }); await reload(); close(); }}>Put on the refund list</Do></div> : null}</div></Panel>;
}
interface Org { id: string; name: string; status: string; phone: string | null; contact_name: string | null; submitted_at: string | null; review_note: string | null; paused: boolean; has_details: boolean; details_status: string | null }
interface Full { pan: string; bankHolder: string; bankAccount: string; ifsc: string; upiId?: string; contactName: string; contactPhone: string; address: string; socialLink: string | null; gstin: string | null; idDocumentId: string | null }
/** Sent to the bank account or to the UPI ID: the settlement shows the organiser which one. */
function PaidRef({ upi, amount, run }: { upi: boolean; amount: number; run: (ref: string, via: "BANK" | "UPI") => Promise<string | void> }) {
  const [via, setVia] = useState<"BANK" | "UPI">("BANK");
  return <div className="mt-3">{upi ? <><Pick label="Sent by" value={via} set={setVia} items={[["BANK", "Sent to bank"], ["UPI", "Sent to UPI ID"]]} />{via === "UPI" && amount > 100_000 ? <p className={`mt-2 text-sm ${ink}`}>Most UPI apps stop at ₹1,00,000 a day. For this amount NEFT is safer.</p> : null}</> : null}<Ref label={via === "UPI" ? "UPI reference (UTR) after you pay" : "NEFT / IMPS reference after you pay"} button="Paid" run={(r) => run(r, via)} /></div>;
}
const orgState = (o: Org) => ({ PENDING: o.has_details ? "Waiting for you" : "Not ready", APPROVED: o.details_status === "SUBMITTED" ? "New bank, UPI or ID to check" : "Approved", REJECTED: "Sent back", SUSPENDED: "On hold" })[o.status] ?? o.status;
function OrgPanel({ o, close, reload }: { o: Org; close: () => void; reload: Reload }) {
  const { data, state, reload: again } = useData<{ details: Full }>(o.has_details ? `${MARKET}?organiser=${o.id}` : null), [note, setNote] = useState(""), d = data?.details, decide = (decision: string) => async () => { await call(MARKET, { action: "decide", id: o.id, decision, note }); await reload(); close(); };
  return (
    <Panel title={<>{o.name}<span className={`block text-sm font-medium ${ink}`}>{orgState(o)}</span></>} close={close}>
      {!o.has_details ? <p className="text-sm">This organiser has not sent the details yet.</p> : !d ? <Wait state={state} reload={again} /> : (<div className="space-y-4 text-sm">
        <dl className="space-y-1.5">{[["Name", d.contactName], ["Mobile", d.contactPhone], ["Address", d.address], ["Link", d.socialLink ?? "none"], ["GST", d.gstin ?? "none"], ["PAN", d.pan], ["Account holder", d.bankHolder], ["Account", d.bankAccount], ["IFSC", d.ifsc], ["UPI ID", d.upiId || "none"]].map(([a, b]) => <div key={a} className="flex justify-between gap-4"><dt className={ink}>{a}</dt><dd className="break-all text-right font-bold">{b}</dd></div>)}</dl>
        {d.idDocumentId ? <img src={`/api/market/id-photo/${d.idDocumentId}`} alt="ID photo" className="w-full rounded-2xl border border-[#e4e6f0]" /> : null}
        <p className="rounded-2xl bg-[#f6f7fb] p-3">Check: the name on the ID, the PAN, the bank account and the UPI ID are the same person or company. Call the mobile number once.</p>
        <Field label="Message to the organiser (needed to send back or hold)"><input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <div className="grid gap-2">{o.status !== "APPROVED" || o.details_status === "SUBMITTED" ? <Do run={decide("APPROVE")}>Approve</Do> : null}{o.details_status === "SUBMITTED" && o.status !== "SUSPENDED" ? <Do quiet run={decide("REJECT")}>Send back</Do> : null}{o.status === "APPROVED" ? <Do quiet run={decide("SUSPEND")}>Stop all sales</Do> : null}{o.status === "APPROVED" ? <Do quiet run={async () => { await call(MARKET, { action: "pause", id: o.id, on: o.paused ? "no" : "yes" }); await reload(); close(); }}>{o.paused ? "Start settlements" : "Pause settlements"}</Do> : null}</div>
      </div>)}
    </Panel>
  );
}
const ADS: Record<string, [string, "good" | "bad" | "wait" | "main" | ""]> = { WAITING: ["Not paid", ""], CHECKING: ["Match the payment", "wait"], HELD: ["Waits for you", "bad"], STARTING: ["Starting", "main"], RUNNING: ["Running", "good"], DONE: ["Finished", ""], STOPPED: ["Stopped", ""], REFUSED: ["Not started", ""] };
/** Ads of organisers run by themselves. The owner sees only what needs him. */
function OrgAds({ d, reload }: { d: Market; reload: Reload }) {
  const x = d.meta, l = d.ads.filter((a) => a.status !== "WAITING" && !(a.status === "REFUSED" && !a.spend)), problem = !x?.connected ? "The Meta key is missing, so no ad can start." : !x.manage ? "Our Meta key can only read. Ads of organisers wait until it may also manage ads. In Meta: Business settings, Users, System users, Employee, Assign assets, Ad accounts, Nightlifez Ads, switch on “Manage campaigns”." : x.active === false ? "Meta has paused your ad account." : x.money !== null && x.money !== undefined && x.money < 500 ? `Only ${rs(x.money)} of ad money is left in Meta. Add money, or the ads stop.` : "";
  return <Card title="Ads for organisers" note="They pay, the ad starts by itself, spend and tickets come back every hour." action={<Chip tone={problem ? "bad" : d.autoAds ? "good" : "wait"}>{problem ? "Needs you" : d.autoAds ? "Automatic" : "By hand"}</Chip>}>
    {problem ? <p className="mb-4 rounded-2xl bg-[#ffe6e8] p-4 text-sm font-semibold text-[#8f1a2a]">{problem}</p> : null}
    <List rows={l} id={(a) => a.id} step={6} empty="No ads yet." cols={[{ name: "Ad", main: true, get: (a) => <>{a.event}<span className={`block text-xs font-medium ${ink}`}>{a.organiser}, until {day(a.ends)}</span></> }, { name: "State", left: true, get: (a) => <><Chip tone={ADS[a.status]?.[1] ?? ""}>{ADS[a.status]?.[0] ?? a.status}</Chip>{a.note ? <span className={`mt-1 block text-xs ${ink}`}>{a.note}</span> : null}{a.status === "HELD" ? <span className="mt-2 block rounded-xl bg-[#f6f7fb] p-2 text-xs whitespace-pre-line">{a.text}</span> : null}</> }, { name: "Paid", get: (a) => rs(a.paid) }, { name: "Spent", get: (a) => rs(Math.round(a.spend)) }, { name: "Tickets", get: (a) => num(a.tickets) }, { name: "", get: (a) => (a.status === "HELD" ? <span className="grid gap-2"><Do run={async () => { await call(MARKET, { action: "adStart", id: a.id }); await reload(); }}>Start</Do><Do quiet run={async () => { if (!window.confirm("Refuse this ad? The money goes back into the organiser's next settlement.")) return; await call(MARKET, { action: "adStop", id: a.id }); await reload(); }}>Refuse</Do></span> : a.status === "RUNNING" ? <Do quiet run={async () => { if (!window.confirm("Stop this ad?")) return; await call(MARKET, { action: "adStop", id: a.id }); await reload(); }}>Stop</Do> : null) }]} />
    <div className="mt-4 max-w-xs"><Do quiet run={async () => { await call(MARKET, { action: "autoAds", on: d.autoAds ? "no" : "yes" }); await reload(); }}>{d.autoAds ? "Let me start every ad by hand" : "Start ads automatically"}</Do></div></Card>;
}
export function Organisers({ d, reload }: { d: Market; reload: Reload }) {
  const [at, setAt] = useState<Org | null>(null), sold = (id: string) => d.money.orders.filter((o) => o.organizationId === id).reduce((a, o) => a + o.total, 0);
  return <div className="space-y-4"><OrgAds d={d} reload={reload} /><Card title="Organisers" note={<>New organisers join here: <b className="break-all text-[#111319]">partner.nightlifez.com</b></>}><List rows={d.organisers} id={(o) => o.id} step={10} open={setAt} search={(o) => `${o.name} ${o.contact_name} ${o.phone}`} empty="No organisers yet." cols={[{ name: "Organiser", main: true, get: (o) => <>{o.name}<span className={`block text-xs font-medium ${ink}`}>{[o.contact_name, o.phone].filter(Boolean).join(" · ")}</span></> }, { name: "State", left: true, get: (o) => <Chip tone={o.details_status === "SUBMITTED" && o.status !== "SUSPENDED" ? "wait" : o.status === "APPROVED" ? "good" : o.status === "SUSPENDED" ? "bad" : ""}>{orgState(o)}</Chip> }, { name: "Events", get: (o) => num(d.events.filter((e) => e.organization_id === o.id).length) }, { name: "Sales", get: (o) => rs(sold(o.id)), sort: (o) => sold(o.id) }, { name: "Settlements", get: (o) => (o.paused ? "Paused" : "On") }]} />{at ? <OrgPanel o={at} close={() => setAt(null)} reload={reload} /> : null}</Card></div>;
}
