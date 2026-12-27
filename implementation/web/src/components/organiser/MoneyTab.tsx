"use client";

import { useState } from "react";
import { SettlementPanel } from "@/components/market/Accounts";
import { call, day, Go, rs, Stage } from "@/components/market/ui";
import { Card, List, Pick } from "@/components/admin/parts";
import { Tile } from "@/components/admin/charts";
import type { TabProps } from "./OrganiserApp";
import { Books } from "./Books";
import { saveCsv } from "./csv";
import { api } from "./types";

/** Three pages: ask for the money, the account, the costs. */
export function MoneyTab(p: TabProps) {
  const [part, setPart] = useState<"money" | "account" | "costs">("money");
  return <div className="space-y-4"><Pick label="Money pages" value={part} set={setPart} items={[["money", "My money"], ["account", "Accounts"], ["costs", "Profit"]]} />{part === "money" ? <Settle {...p} /> : <Books key={part} {...p} part={part} />}</div>;
}
function Settle({ d, o, org, reload }: TabProps) {
  const [pay, setPay] = useState(""), m = d.money; if (!m) return null;
  const k = m.ask;
  return (
    <div className="space-y-4">
      {pay ? <SettlementPanel url={api(org, `view=settlement&id=${pay}`)} close={() => setPay("")} /> : null}
      {k ? <section className="rounded-3xl bg-[#240a26] p-5 text-white sm:p-6"><p className="text-sm font-semibold text-white/75">{k.open ? "You asked for your money" : "You can ask for"}</p><p className="mt-1 text-4xl font-extrabold tabular-nums">{rs(k.open ? k.open.amount : k.canAsk)}</p>
        {k.open ? <p className="mt-2 text-white/85">Asked {day(k.open.at)}. We check it with our bank and send it. It usually reaches your account 2 to 3 hours after we send it.</p> : <p className="mt-2 text-white/85">{k.canAsk ? "All sales until yesterday. Usually in your account 2 to 3 hours after we send it." : "Sales open for you the day after the sale."}{k.today ? ` ${rs(k.today)} from today opens tomorrow.` : ""}</p>}
        {!k.open && k.canAsk > 0 && o.role === "OWNER" && !o.details?.payouts_paused ? <div className="mt-4 sm:max-w-xs"><Go run={async () => { await call(api(org), { action: "askMoney" }); await reload(); }}>Request my money</Go></div> : null}
        {!k.open && k.canAsk > 0 && o.role !== "OWNER" ? <p className="mt-3 text-sm font-semibold">Only the owner can ask for it.</p> : null}</section> : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Coming to you" value={rs(m.totals.toCome)} /><Tile label="Already settled" value={rs(m.totals.paidOut)} /><Tile label="Tickets sold" value={String(m.totals.passes)} /><Tile label="Your total sales" value={rs(m.totals.sold)} /></div>
      {m.totals.owes > 0 ? <Card title={`${rs(m.totals.owes)} to give back`}><p>For refunds of cancelled events. We take it from your next settlement.</p></Card> : null}
      {o.details?.payouts_paused ? <Card title="Settlements are on hold"><p>Please write to NIGHTLIFEZ on WhatsApp.</p></Card> : null}
      <Card title="Settlements" note={o.details?.account_last4 ? `Sent to your account ending ${o.details.account_last4}${o.details.upi_shown ? ` or UPI ID ${o.details.upi_shown}` : ""}. Tap one to see its tickets.` : "Sent to the organiser's bank account."}>
        <List rows={m.payouts} id={(p) => p.id} step={8} open={(p) => setPay(p.id)} empty="Your first settlement shows here after you ask for your money." cols={[{ name: "Amount", main: true, get: (p) => <>{rs(p.amount)}<span className="block text-xs font-medium text-[#5e6473]">{p.orders} {p.orders === 1 ? "order" : "orders"}{p.deductions ? `, ${rs(p.deductions)} refunds taken` : ""}{p.other ? `, ${p.other < 0 ? `${rs(-p.other)} for ads` : `${rs(p.other)} ad money back`}` : ""}</span></> }, { name: "Bank reference", left: true, get: (p) => p.reference ?? "–" }, { name: "Date", get: (p) => day(p.paidAt ?? p.createdAt) }, { name: "State", get: (p) => <Stage s={p.status} /> }]} />
      </Card>
      <Card title="Sales" note="Your ticket price, without our booking fee." action={m.orders.length ? <button type="button" onClick={() => saveCsv("sales", [["Order", "Event", "Ticket", "Buyer", "Tickets", "Amount INR", "Code", "Discount INR", "Paid at", "State"], ...m.orders.map((x) => [x.code, x.event, x.type, x.buyer, x.qty, x.tickets, x.promo, x.off, day(x.paidAt), x.stage])])} className="min-h-11 shrink-0 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">Download</button> : undefined}>
        <List rows={m.orders} id={(x) => x.code} step={12} empty="No sales yet." search={(x) => `${x.buyer} ${x.event} ${x.code} ${x.type}`} cols={[{ name: "Buyer", main: true, get: (x) => <>{x.buyer}<span className="block text-xs font-medium text-[#5e6473]">{x.code} · {day(x.paidAt)}</span></> }, { name: "Event", left: true, get: (x) => x.event }, { name: "Tickets", get: (x) => x.qty, sort: (x) => x.qty }, { name: "Amount", get: (x) => rs(x.tickets), sort: (x) => x.tickets }, { name: "State", get: (x) => <Stage s={x.stage} /> }]} />
        <p className="mt-3 text-xs text-[#5e6473]">Checking with bank: we wait until the payment shows in our bank. You can ask for your money before that; we send it as soon as the check is done.</p>
      </Card>
    </div>
  );
}
