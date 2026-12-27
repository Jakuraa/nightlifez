"use client";

import { useState } from "react";
import type { Accounts as A, Entry } from "@/lib/marketplace/accounts";
import { AccountsView, date, SpanPick, spanOf, today, type Span } from "@/components/market/Accounts";
import { Card, ink, List, Pick, useData, Wait } from "@/components/admin/parts";
import { Tile } from "@/components/admin/charts";
import { call, Field, Go, inputCls, rs } from "@/components/market/ui";
import type { TabProps } from "./OrganiserApp";
import { api } from "./types";

type Data = A & { costKinds: string[]; incomeKinds: string[] };
/** The organiser's own bookkeeping: his account with us, and his costs, so that he sees the profit of each event. */
export function Books({ d, o, org, part }: TabProps & { part: "account" | "costs" }) {
  const [span, setSpan] = useState<{ k: Span; from: string; to: string }>({ k: "month", ...spanOf("month") });
  const { data, state, reload } = useData<Data>(api(org, `view=accounts&from=${span.from}&to=${span.to}`)), a = data;
  return (
    <div className="space-y-4">
      <SpanPick value={span} set={setSpan} />
      {!a ? <Wait state={state} reload={reload} /> : part === "account" ? <AccountsView mine a={a} name={o.name} settlement={(id) => api(org, `view=settlement&id=${id}`)} /> : (<>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Ticket sales" value={rs(a.totals.sales - a.totals.refunds)} /><Tile label="Other income" value={rs(a.totals.income)} /><Tile label="Costs and ads" value={rs(a.totals.costs + a.totals.adCosts)} sub={a.totals.adCosts ? `${rs(a.totals.adCosts)} of it for ads` : undefined} /><Tile label={a.totals.profit < 0 ? "Loss" : "Profit"} value={rs(Math.abs(a.totals.profit))} /></div>
        <Add org={org} events={d.events ?? []} a={a} done={reload} />
        <Card title="Your costs and other income" note="Only you and your accounts person see this."><List rows={a.entries} id={(x) => x.id} step={10} search={(x) => `${x.what} ${x.party} ${x.category} ${x.event}`} empty="Nothing typed in this time." cols={[{ name: "What", main: true, get: (x) => <>{x.what}<span className={`block text-xs font-medium ${ink}`}>{[x.category !== x.what ? x.category : "", x.party, x.event].filter(Boolean).join(" · ")}</span></> }, { name: "Day", get: (x) => date(x.day), sort: (x) => x.day }, { name: "Amount", get: (x) => <b className={x.kind === "INCOME" ? "text-[#0a6b3b]" : ""}>{x.kind === "INCOME" ? "+" : "−"}{rs(x.amount)}</b>, sort: (x) => x.amount }, { name: "Change", left: true, get: (x) => <Remove x={x} org={org} done={reload} /> }]} /></Card>
      </>)}
    </div>
  );
}
function Remove({ x, org, done }: { x: Entry; org: string; done: () => Promise<void> }) {
  return <button type="button" className="min-h-10 font-bold text-[#a81f30]" onClick={async () => { if (!window.confirm(`Remove “${x.what}”?`)) return; try { await call(api(org), { action: "bookOff", id: x.id }); } finally { await done(); } }}>Remove</button>;
}
function Add({ org, events, a, done }: { org: string; events: { id: string; title: string; when: string }[]; a: Data; done: () => Promise<void> }) {
  const [f, setF] = useState({ kind: "COST" as "COST" | "INCOME", category: a.costKinds[0]!, amount: "", what: "", party: "", day: today(), eventId: "" }), kinds = f.kind === "COST" ? a.costKinds : a.incomeKinds;
  return (
    <Card title="Add a cost or an income" note="Hall, DJ, staff, tickets sold at the door. Your profit is worked out from it.">
      <div className="space-y-4"><Pick label="Cost or income" value={f.kind} set={(kind) => setF({ ...f, kind, category: (kind === "COST" ? a.costKinds : a.incomeKinds)[0]! })} items={[["COST", "Cost"], ["INCOME", "Income"]]} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Amount (₹)"><input className={inputCls} inputMode="numeric" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/\D/g, "").slice(0, 9) })} /></Field>
          <Field label="Kind"><select className={inputCls} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{kinds.map((k) => <option key={k}>{k}</option>)}</select></Field>
          <Field label="Event"><select className={inputCls} value={f.eventId} onChange={(e) => setF({ ...f, eventId: e.target.value })}><option value="">Not for one event</option>{events.map((e) => <option key={e.id} value={e.id}>{e.title}, {e.when}</option>)}</select></Field>
          <Field label="Day"><input type="date" max={today()} className={inputCls} value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} /></Field>
          <Field label="Note" hint="Optional"><input className={inputCls} maxLength={80} value={f.what} onChange={(e) => setF({ ...f, what: e.target.value })} /></Field>
          <Field label={f.kind === "COST" ? "Paid to" : "Received from"} hint="Optional"><input className={inputCls} maxLength={60} value={f.party} onChange={(e) => setF({ ...f, party: e.target.value })} /></Field>
        </div>
        <div className="sm:max-w-xs"><Go disabled={!f.amount} run={async () => { await call(api(org), { action: "book", ...f, amount: Number(f.amount) }); setF({ ...f, amount: "", what: "", party: "" }); await done(); return "Added."; }}>{f.kind === "COST" ? "Add cost" : "Add income"}</Go></div></div>
    </Card>
  );
}
