"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Accounts, EventBook, Line, LineKind, Settlement } from "@/lib/marketplace/accounts";
import { Card, Chip, ink, List, Panel, useData, Wait } from "@/components/admin/parts";
import { Bars } from "@/components/admin/charts";
import { saveCsv } from "@/components/organiser/csv";
import { rs } from "./ui";

const utc = (d: string) => new Date(`${d}T00:00:00Z`), iso = (d: Date) => d.toISOString().slice(0, 10);
export const today = () => new Date(Date.now() + 330 * 6e4).toISOString().slice(0, 10);
export const date = (d: string, year = false) => (d ? utc(d.slice(0, 10)).toLocaleDateString("en-IN", { day: "numeric", month: "short", ...(year ? { year: "numeric" as const } : {}), timeZone: "UTC" }) : "–");
/** Minus with a real sign, so a column of numbers reads well. */
export const signed = (n: number) => (n < 0 ? `−${rs(-n)}` : rs(n || 0));
const plus = (n: number) => (!n ? "₹0" : n < 0 ? `−${rs(-n)}` : `+${rs(n)}`);
export type Span = "month" | "last" | "year" | "own";
/** The Indian business year runs from April to March. */
export function spanOf(k: Exclude<Span, "own">): { from: string; to: string } {
  const t = today(), y = Number(t.slice(0, 4)), m = Number(t.slice(5, 7));
  if (k === "month") return { from: `${t.slice(0, 8)}01`, to: t };
  if (k === "last") return { from: iso(new Date(Date.UTC(y, m - 2, 1))), to: iso(new Date(Date.UTC(y, m - 1, 0))) };
  return { from: `${m >= 4 ? y : y - 1}-04-01`, to: t };
}
export function SpanPick({ value, set }: { value: { k: Span; from: string; to: string }; set: (v: { k: Span; from: string; to: string }) => void }) {
  const box = "mt-1 min-h-11 w-full rounded-xl border border-[#d5d8e6] bg-white px-3 text-base";
  return (
    <div className="space-y-3">
      <label className="flex max-w-md items-center gap-3 text-sm font-bold">Time<select className="min-h-11 min-w-0 flex-1 rounded-xl border border-[#d5d8e6] bg-white px-3 text-base font-semibold" value={value.k} onChange={(e) => { const k = e.target.value as Span; set(k === "own" ? { ...value, k } : { k, ...spanOf(k) }); }}><option value="month">This month</option><option value="last">Last month</option><option value="year">This business year, from April</option><option value="own">Choose days</option></select></label>
      {value.k === "own" ? <div className="grid max-w-md grid-cols-2 gap-3"><label className="text-sm font-bold">From<input type="date" className={box} max={today()} value={value.from} onChange={(e) => e.target.value && set({ ...value, from: e.target.value })} /></label><label className="text-sm font-bold">To<input type="date" className={box} max={today()} value={value.to} onChange={(e) => e.target.value && set({ ...value, to: e.target.value })} /></label></div> : null}
    </div>
  );
}

const KIND: Record<LineKind, [string, "good" | "bad" | "wait" | "main" | ""]> = { SALE: ["Sales", "good"], REFUND: ["Refund", "bad"], AD: ["Instagram ad", "wait"], BACK: ["Ad money back", "good"], SETTLED: ["Settlement", "main"] };
export const lineText = (l: Line) => (l.kind === "SALE" ? `${l.qty} ${l.qty === 1 ? "ticket" : "tickets"}, ${l.what}` : l.kind === "REFUND" ? `${l.qty} ${l.qty === 1 ? "ticket" : "tickets"} refunded, ${l.what}` : l.what);
const Row = ({ a, b, bold, tone }: { a: ReactNode; b: ReactNode; bold?: boolean; tone?: string }) => <div className={`flex items-baseline justify-between gap-4 py-2.5 ${bold ? "font-extrabold" : ""}`}><dt className={bold ? "" : ink}>{a}</dt><dd className={`shrink-0 text-right font-bold tabular-nums ${bold ? "text-lg" : ""} ${tone ?? ""}`}>{b}</dd></div>;

/** What came in, what went out, what is still to come: the same sheet for the organiser and for NIGHTLIFEZ. */
export function AccountsView({ a, name, settlement, mine }: { a: Accounts; name: string; settlement: (id: string) => string; /** the organiser himself reads it */ mine?: boolean }) {
  const t = a.totals, [ev, setEv] = useState<EventBook | null>(null), [pay, setPay] = useState(""), [paper, setPaper] = useState(false), when = `${date(a.from, true)} to ${date(a.to, true)}`;
  const file = `${a.from}-to-${a.to}`, lines = [...a.lines].reverse();
  return (
    <div className="space-y-4">
      <Card title={mine ? "Your account with NIGHTLIFEZ" : `Account of ${name}`} note={when} action={<button type="button" onClick={() => setPaper(true)} className="min-h-11 shrink-0 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">Print or PDF</button>}>
        <dl className="divide-y divide-[#eef0f5] text-sm">
          <Row a="Open on the first day" b={signed(a.opening)} />
          <Row a={`Ticket sales${t.orders ? `, ${t.tickets} tickets` : ""}`} b={plus(t.sales)} />
          {t.refunds ? <Row a="Refunds to buyers" b={plus(-t.refunds)} /> : null}
          {t.ads ? <Row a="Instagram ads paid from sales" b={plus(-t.ads)} /> : null}
          {t.back ? <Row a="Ad money that came back" b={plus(t.back)} /> : null}
          <Row a={mine ? "Sent to your bank" : "Sent to the bank"} b={plus(-t.settled)} />
          <Row bold a={a.closing < 0 ? (mine ? "You owe us on the last day" : "Owes us on the last day") : mine ? "Still to come to you" : "Still to pay"} b={signed(a.closing)} tone={a.closing < 0 ? "text-[#a81f30]" : "text-[#0a6b3b]"} />
        </dl>
        {t.discounts ? <p className={`mt-3 text-sm ${ink}`}>Sales are after {rs(t.discounts)} of discounts with your codes.</p> : null}
      </Card>
      <Card title="Every movement" note="Sales are added up by day and event. Tap a settlement to see its tickets." action={a.lines.length ? <button type="button" onClick={() => saveCsv(`account-${file}`, [["Date", "Kind", "What", "Tickets", "In INR", "Out INR", "Balance INR", "Bank reference"], [a.from, "Open", "Open on the first day", "", "", "", a.opening, ""], ...a.lines.map((l) => [l.day, KIND[l.kind][0], lineText(l), l.qty || "", l.amount > 0 ? l.amount : "", l.amount < 0 ? -l.amount : "", l.balance, l.bank])])} className="min-h-11 shrink-0 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">Download</button> : undefined}>
        {!lines.length ? <p className={`text-sm ${ink}`}>Nothing moved in this time.</p> : <Moves lines={lines} open={setPay} />}
      </Card>
      <Card title="Result of each event" note={mine ? "Sales and other income, minus ads and your costs." : "Sales minus refunds, ads and the organiser's own costs."} action={a.events.length ? <button type="button" onClick={() => saveCsv(`events-${file}`, [["Event", "Date", "Tickets", "Sales INR", "Refunds INR", "Other income INR", "Ads INR", "Costs INR", "Result INR"], ...a.events.map((e) => [e.name, e.day, e.tickets, e.sales, e.refunds, e.income, e.ads, e.costs, e.profit])])} className="min-h-11 shrink-0 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">Download</button> : undefined}>
        <List rows={a.events} id={(e) => e.id || "none"} step={8} open={setEv} empty="No sales or costs in this time." cols={[{ name: "Event", main: true, get: (e) => <>{e.name}{e.day ? <span className={`block text-xs font-medium ${ink}`}>{date(e.day, true)}</span> : null}</> }, { name: "Tickets", get: (e) => e.tickets, sort: (e) => e.tickets }, { name: "Sales", get: (e) => rs(e.sales - e.refunds), sort: (e) => e.sales - e.refunds }, { name: "Costs", get: (e) => rs(e.ads + e.costs), sort: (e) => e.ads + e.costs }, { name: "Result", get: (e) => <b className={e.profit < 0 ? "text-[#a81f30]" : "text-[#0a6b3b]"}>{signed(e.profit)}</b>, sort: (e) => e.profit }]} />
        {a.events.length > 1 ? <div className="mt-3 border-t border-[#e4e6f0]"><Row bold a="All together" b={signed(t.profit)} tone={t.profit < 0 ? "text-[#a81f30]" : "text-[#0a6b3b]"} /></div> : null}
      </Card>
      {ev ? <Panel title={ev.name} close={() => setEv(null)}><dl className="divide-y divide-[#eef0f5] text-sm">{ev.types.map((x) => <Row key={x.name} a={`${x.name}, ${x.qty} ${x.qty === 1 ? "ticket" : "tickets"}`} b={rs(x.amount)} />)}<Row a="Ticket sales" b={rs(ev.sales - ev.refunds)} />{ev.income ? <Row a="Other income" b={plus(ev.income)} /> : null}{ev.ads ? <Row a="Ads" b={plus(-ev.ads)} /> : null}{ev.costs ? <Row a="Costs" b={plus(-ev.costs)} /> : null}<Row bold a={ev.profit < 0 ? "Loss" : "Profit"} b={signed(ev.profit)} tone={ev.profit < 0 ? "text-[#a81f30]" : "text-[#0a6b3b]"} /></dl>
        {ev.sales ? <div className="mt-5"><h3 className="mb-3 font-extrabold">Sales by ticket</h3><Bars rows={ev.types.map((x) => ({ name: x.name, value: x.amount, note: `${x.qty}` }))} format={rs} /></div> : null}</Panel> : null}
      {pay ? <SettlementPanel url={settlement(pay)} close={() => setPay("")} /> : null}
      {paper ? <Paper close={() => setPaper(false)} title="Account statement" sub={`${name} · ${when}`}><AccountPaper a={a} /></Paper> : null}
    </div>
  );
}
function Moves({ lines, open }: { lines: Line[]; open: (id: string) => void }) {
  const [n, setN] = useState(15);
  return <><ul className="divide-y divide-[#eef0f5]">{lines.slice(0, n).map((l, i) => { const inner = <><div className="min-w-0"><div className="flex flex-wrap items-center gap-x-2 gap-y-1"><Chip tone={KIND[l.kind][1]}>{KIND[l.kind][0]}</Chip><span className={`text-xs ${ink}`}>{date(l.day, true)}</span></div><p className="mt-1 break-words text-sm font-semibold">{lineText(l)}</p>{l.bank ? <p className={`break-all text-xs ${ink}`}>Bank reference {l.bank}</p> : null}</div><div className="shrink-0 text-right"><b className={`tabular-nums ${l.amount < 0 ? "text-[#a81f30]" : "text-[#0a6b3b]"}`}>{plus(l.amount)}</b><p className={`text-xs tabular-nums ${ink}`}>Balance {signed(l.balance)}</p></div></>; const c = "flex w-full items-start justify-between gap-4 py-3 text-left"; return <li key={`${l.day}${l.kind}${l.ref}${i}`}>{l.kind === "SETTLED" ? <button type="button" onClick={() => open(l.ref)} className={`${c} rounded-xl hover:bg-[#f7f7fd]`}>{inner}</button> : <div className={c}>{inner}</div>}</li>; })}</ul>
    {n < lines.length ? <button type="button" onClick={() => setN(n + 40)} className="mt-3 min-h-11 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">Show more</button> : null}</>;
}

/** Everything inside one bank transfer. */
export function SettlementPanel({ url, close }: { url: string; close: () => void }) {
  const { data: s, state, reload } = useData<Settlement>(url), [paper, setPaper] = useState(false);
  if (paper && s) return <Paper close={() => setPaper(false)} title="Settlement statement" sub={`${s.organiser} · ${s.id}`}><SettlementPaper s={s} /></Paper>;
  return <Panel title={s ? `Settlement of ${rs(s.amount)}` : "Settlement"} close={close}>{!s ? <Wait state={state} reload={reload} /> : <div className="space-y-4 text-sm">
    <dl className="divide-y divide-[#eef0f5]"><Row a={`Tickets, ${s.orders.length} ${s.orders.length === 1 ? "order" : "orders"}`} b={rs(s.tickets)} />{s.deductions ? <Row a="Refunds taken back" b={plus(-s.deductions)} /> : null}{s.adjustments.map((x, i) => <Row key={i} a={x.what} b={plus(x.amount)} />)}<Row bold a={s.status === "PAID" ? "Sent to the bank" : "Will be sent"} b={rs(s.amount)} /></dl>
    <dl className="divide-y divide-[#eef0f5]"><Row a="Bank reference" b={<span className="break-all">{s.reference || "Not sent yet"}</span>} />{s.paidAt ? <Row a="Sent on" b={date(istDay(s.paidAt), true)} /> : null}{s.upi ? <Row a="UPI ID" b={s.upi} /> : s.account4 ? <Row a="Bank account" b={`ends with ${s.account4}`} /> : null}</dl>
    <div className="flex flex-wrap gap-2"><button type="button" onClick={() => setPaper(true)} className="min-h-11 rounded-full bg-[#a01aa6] px-5 font-bold text-white">Print or PDF</button><button type="button" onClick={() => saveCsv(`settlement-${s.id}`, [["Order", "Paid on", "Event", "Ticket", "Buyer", "Tickets", "Amount INR"], ...s.orders.map((o) => [o.code, istDay(o.day), o.event, o.type, o.buyer, o.qty, o.amount]), ...s.minus.map((o) => [o.code, "", o.event, "Refund", o.buyer, "", -o.amount]), ...s.adjustments.map((x) => ["", "", x.what, "", "", "", x.amount]), ["", "", "Sent", "", "", "", s.amount]])} className="min-h-11 rounded-full border border-[#d5d8e6] px-5 font-bold">Download</button></div>
    <h3 className="pt-2 font-extrabold">Tickets in this settlement</h3><ul className="divide-y divide-[#eef0f5]">{s.orders.map((o) => <li key={o.code} className="flex justify-between gap-3 py-2.5"><span className="min-w-0"><b className="break-words">{o.buyer}</b><span className={`block text-xs ${ink}`}>{o.qty} × {o.type || "Entry pass"}, {o.event}</span></span><b className="shrink-0 tabular-nums">{rs(o.amount)}</b></li>)}</ul></div>}</Panel>;
}
const istDay = (s: string) => new Date(Date.parse(s) + 330 * 6e4).toISOString().slice(0, 10);

/** A clean page for printing. "Save as PDF" is in the print window of every phone and computer. */
function Paper({ title, sub, close, children }: { title: string; sub: string; close: () => void; children: ReactNode }) {
  useEffect(() => { document.body.classList.add("nlz-paper-open"); const k = (e: KeyboardEvent) => { if (e.key === "Escape") close(); }; addEventListener("keydown", k); return () => { document.body.classList.remove("nlz-paper-open"); removeEventListener("keydown", k); }; }, [close]);
  return createPortal(
    <div className="nlz-paper fixed inset-0 z-[90] overflow-y-auto bg-white text-[#111319]" role="dialog" aria-modal="true" aria-label={title}>
      <style dangerouslySetInnerHTML={{ __html: "body.nlz-paper-open{overflow:hidden}@media print{body.nlz-paper-open{overflow:visible}body.nlz-paper-open>*:not(.nlz-paper){display:none!important}.nlz-paper{position:static!important;overflow:visible!important}.nlz-paper .noprint{display:none!important}@page{margin:14mm}}" }} />
      <div className="noprint sticky top-0 flex justify-between gap-3 border-b border-[#e4e6f0] bg-white p-3"><button type="button" onClick={close} className="min-h-11 rounded-full border border-[#d5d8e6] px-5 font-bold">Back</button><button type="button" onClick={() => window.print()} className="min-h-11 rounded-full bg-[#a01aa6] px-5 font-bold text-white">Print or save as PDF</button></div>
      <div className="mx-auto max-w-3xl p-5 sm:p-8"><header className="mb-6 flex items-start justify-between gap-4 border-b-2 border-[#111319] pb-4"><div className="min-w-0"><h1 className="text-2xl font-extrabold tracking-tight">{title}</h1><p className="break-words text-sm">{sub}</p></div><div className="shrink-0 text-right text-sm"><b>NIGHTLIFEZ</b><br />contact@nightlifez.com</div></header>{children}<p className="mt-8 text-xs text-[#5e6473]">Made on {date(today(), true)}. The booking fee is paid by the buyer to NIGHTLIFEZ and is not part of these amounts.</p></div>
    </div>, document.body);
}
const Th = ({ children, r }: { children: ReactNode; r?: boolean }) => <th className={`border-b border-[#9aa0b5] py-1.5 pr-2 align-bottom text-xs ${r ? "text-right" : "text-left"}`}>{children}</th>;
const Td = ({ children, r, b }: { children: ReactNode; r?: boolean; b?: boolean }) => <td className={`border-b border-[#e4e6f0] py-1.5 pr-2 align-top ${r ? "whitespace-nowrap text-right tabular-nums" : "break-words"} ${b ? "font-bold" : ""}`}>{children}</td>;
function AccountPaper({ a }: { a: Accounts }) {
  return <table className="w-full border-collapse text-[13px]"><thead><tr><Th>Date</Th><Th>What</Th><Th r>Amount</Th><Th r>Balance</Th></tr></thead><tbody><tr><Td>{date(a.from, true)}</Td><Td>Open on the first day</Td><Td r>{" "}</Td><Td r b>{signed(a.opening)}</Td></tr>{a.lines.map((l, i) => <tr key={i}><Td>{date(l.day, true)}</Td><Td>{KIND[l.kind][0]}: {lineText(l)}{l.bank ? <span className="block break-all text-xs">Bank reference {l.bank}</span> : null}</Td><Td r>{plus(l.amount)}</Td><Td r>{signed(l.balance)}</Td></tr>)}<tr><Td>{date(a.to, true)}</Td><Td b>Balance on the last day</Td><Td r>{" "}</Td><Td r b>{signed(a.closing)}</Td></tr></tbody></table>;
}
function SettlementPaper({ s }: { s: Settlement }) {
  return <><dl className="mb-6 grid gap-x-8 gap-y-1 text-sm sm:grid-cols-2">{([["Organiser", s.organiser], ["Account holder", s.legal], ["PAN", s.pan4 && `ends with ${s.pan4}`], ["GST number", s.gstin], s.upi ? ["UPI ID", s.upi] : ["Bank account", s.account4 && `ends with ${s.account4}`], ["Bank reference", s.reference || "Not sent yet"], ["Sent on", s.paidAt ? date(istDay(s.paidAt), true) : "–"], ["Amount", rs(s.amount)]] as const).filter(([, v]) => v).map(([k, v]) => <div key={k} className="flex justify-between gap-3 border-b border-[#eef0f5] py-1"><dt>{k}</dt><dd className="break-all text-right font-bold">{v}</dd></div>)}</dl>
    <table className="w-full border-collapse text-[13px]"><thead><tr><Th>Order</Th><Th>Event and ticket</Th><Th r>Tickets</Th><Th r>Amount</Th></tr></thead><tbody>{s.orders.map((o) => <tr key={o.code}><Td>{o.code}<span className="block text-xs">{date(istDay(o.day))}</span></Td><Td>{o.event}<span className="block text-xs">{o.type || "Entry pass"}, {o.buyer}</span></Td><Td r>{o.qty}</Td><Td r>{rs(o.amount)}</Td></tr>)}{s.minus.map((o) => <tr key={`m${o.code}`}><Td>{o.code}</Td><Td>Refund taken back: {o.event}, {o.buyer}</Td><Td r>{" "}</Td><Td r>{plus(-o.amount)}</Td></tr>)}{s.adjustments.map((x, i) => <tr key={i}><Td>{" "}</Td><Td>{x.what}</Td><Td r>{" "}</Td><Td r>{plus(x.amount)}</Td></tr>)}<tr><Td>{" "}</Td><Td b>Total sent</Td><Td r>{" "}</Td><Td r b>{rs(s.amount)}</Td></tr></tbody></table></>;
}
