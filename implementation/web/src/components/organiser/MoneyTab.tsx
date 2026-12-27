"use client";

import { day, rs, Stage } from "@/components/market/ui";
import { Card, List } from "@/components/admin/parts";
import { Tile } from "@/components/admin/charts";
import type { TabProps } from "./OrganiserApp";
import { saveCsv } from "./csv";

export function MoneyTab({ d, o }: TabProps) {
  const m = d.money; if (!m) return null;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Coming to you" value={rs(m.totals.toCome)} /><Tile label="Already settled" value={rs(m.totals.paidOut)} /><Tile label="Tickets sold" value={String(m.totals.passes)} /><Tile label="Your total sales" value={rs(m.totals.sold)} /></div>
      {m.totals.owes > 0 ? <Card title={`${rs(m.totals.owes)} to give back`}><p>For refunds of cancelled events. We take it from your next settlement.</p></Card> : null}
      {o.details?.payouts_paused ? <Card title="Settlements are on hold"><p>Please write to NIGHTLIFEZ on WhatsApp.</p></Card> : null}
      <Card title="Settlements" note={o.details?.account_last4 ? `Sent to your account ending ${o.details.account_last4}, the day after the sale.` : "Sent to the organiser's bank account, the day after the sale."}>
        <List rows={m.payouts} id={(p) => p.id} step={8} empty="Your first settlement shows here the day after your first sale." cols={[{ name: "Amount", main: true, get: (p) => <>{rs(p.amount)}<span className="block text-xs font-medium text-[#5e6473]">{p.orders} {p.orders === 1 ? "order" : "orders"}{p.deductions ? `, ${rs(p.deductions)} refunds taken` : ""}</span></> }, { name: "Bank reference", left: true, get: (p) => p.reference ?? "–" }, { name: "Date", get: (p) => day(p.paidAt ?? p.createdAt) }, { name: "State", get: (p) => <Stage s={p.status} /> }]} />
      </Card>
      <Card title="Sales" note="Your ticket price, without our booking fee." action={m.orders.length ? <button type="button" onClick={() => saveCsv("sales", [["Order", "Event", "Ticket", "Buyer", "Tickets", "Amount INR", "Paid at", "State"], ...m.orders.map((x) => [x.code, x.event, x.type, x.buyer, x.qty, x.tickets, day(x.paidAt), x.stage])])} className="min-h-11 shrink-0 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">Download</button> : undefined}>
        <List rows={m.orders} id={(x) => x.code} step={12} empty="No sales yet." search={(x) => `${x.buyer} ${x.event} ${x.code} ${x.type}`} cols={[{ name: "Buyer", main: true, get: (x) => <>{x.buyer}<span className="block text-xs font-medium text-[#5e6473]">{x.code} · {day(x.paidAt)}</span></> }, { name: "Event", left: true, get: (x) => x.event }, { name: "Tickets", get: (x) => x.qty, sort: (x) => x.qty }, { name: "Amount", get: (x) => rs(x.tickets), sort: (x) => x.tickets }, { name: "State", get: (x) => <Stage s={x.stage} /> }]} />
        <p className="mt-3 text-xs text-[#5e6473]">Checking with bank: we wait until the payment shows in our bank. After that it goes into your next settlement.</p>
      </Card>
    </div>
  );
}
