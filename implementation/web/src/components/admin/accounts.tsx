"use client";

import { useState } from "react";
import type { Accounts, Entry, OwnerAccounts } from "@/lib/marketplace/accounts";
import type { Category, Contact } from "@/lib/marketplace/contacts";
import { AccountsView, date, signed, SpanPick, spanOf, today, type Span } from "@/components/market/Accounts";
import { call, day, Field, Go, inputCls, rs } from "@/components/market/ui";
import { saveCsv } from "@/components/organiser/csv";
import { useFilters } from "./filters";
import { Bars, C, num, Tile } from "./charts";
import { Card, Chip, Grid, ink, List, Pick, useData, Wait } from "./parts";

const MARKET = "/api/market/admin", two = (n: number) => `${n < 0 ? "−" : ""}₹${Math.abs(n).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const KINDS = ["Commission", "GST paid", "Meta top-up"];
const month = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
/** The owner's books: what he earned, and how much of the money in the bank belongs to somebody else. */
export function OwnerBooks({ part = "" }: { part?: string }) {
  const on = (k: string) => !part || part === "all" || part === k;
  const [span, setSpan] = useState<{ k: Span; from: string; to: string }>({ k: "month", ...spanOf("month") }), [org, setOrg] = useState<{ id: string; name: string } | null>(null);
  const q = `from=${span.from}&to=${span.to}`, all = useData<OwnerAccounts>(`${MARKET}?view=accounts&${q}`), one = useData<Accounts>(org ? `${MARKET}?view=accounts&org=${encodeURIComponent(org.id)}&${q}` : null), d = all.data;
  const flt = useFilters<OwnerAccounts["organisers"][number]>(d?.organisers ?? [], [{ key: "sales", name: "Ticket sales", kind: "money", get: (o) => o.sales }, { key: "fees", name: "Your fee", kind: "money", get: (o) => o.fees }, { key: "owed", name: "Open today", kind: "money", get: (o) => o.owed }], "books");
  if (org) return <div className="space-y-4"><button type="button" onClick={() => { setOrg(null); window.scrollTo(0, 0); }} className="min-h-11 rounded-full border border-[#d5d8e6] bg-white px-5 font-bold">Back to all organisers</button><h2 className="text-xl font-extrabold tracking-tight">{org.name}</h2><SpanPick value={span} set={setSpan} />{one.data ? <AccountsView a={one.data} name={org.name} settlement={(id) => `${MARKET}?view=settlement&id=${id}`} /> : <Wait state={one.state} reload={one.reload} />}</div>;
  if (!d) return <Wait state={all.state} reload={all.reload} />;
  const n = d.now, p = d.period, line = (a: string, b: string, x: { bold?: boolean; note?: string } = {}) => <div className={`flex items-baseline justify-between gap-4 py-2.5 ${x.bold ? "text-base font-extrabold" : ""}`}><dt className={x.bold ? "" : ink}>{a}{x.note ? <span className="block text-xs">{x.note}</span> : null}</dt><dd className="shrink-0 font-bold tabular-nums">{b}</dd></div>;
  return (
    <div className="space-y-4">
      {on("now") ? <><section className="rounded-3xl bg-[#0b0d14] p-5 text-white sm:p-6"><p className="text-sm font-semibold text-white/75">You can take now</p><p className="mt-1 text-4xl font-extrabold tabular-nums">{two(n.free)}</p><p className="mt-2 max-w-2xl text-white/85">Your commission without GST, plus sales of your own events, minus what you took already. Only money your bank statement has shown.</p></section>
      <Grid>
        <Card title="Whose money is in the bank" note="Of all ticket payments matched with your bank.">
          <dl className="divide-y divide-[#eef0f5] text-sm">{line("Organisers", two(n.organisers + n.debts), { note: "Never spend this. Pay it when they ask." })}{line("Buyers who wait for a refund", two(n.refunds))}{line("Ad budgets of organisers", two(n.ads), { note: "For your Meta balance." })}{line("GST inside your fees", two(n.gst), { note: "Keep it for the tax payment." })}{line("Yours", two(n.mine))}{n.debts ? line("Organisers must give back", two(-n.debts), { note: "For refunds of tickets they were already paid for. Taken from their next sales." }) : null}{line("Should be in the bank", two(n.bank), { bold: true })}</dl>
          <p className="mt-3 text-sm">{n.balanced ? <Chip tone="good">The books are balanced</Chip> : <Chip tone="bad">The books do not add up. Please tell us.</Chip>}{n.checking ? <span className={`ml-2 ${ink}`}>{rs(n.checking)} more is paid, but not matched with the bank yet.</span> : null}</p>
        </Card>
        <Take draws={d.draws} done={all.reload} />
      </Grid></> : null}
      <SpanPick value={span} set={setSpan} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Your booking fees" value={rs(p.fees)} sub={`GST ${two(p.gst)}, yours ${two(p.net)}`} /><Tile label="Your own events" value={rs(p.own)} /><Tile label="Tickets of organisers" value={rs(p.tickets)} sub="their money" /><Tile label="Sent to organisers" value={rs(p.settled)} sub={p.refunded ? `${rs(p.refunded)} back to buyers` : undefined} /></div>
      {on("orgs") ? <Card title="Organisers" note="Tap one to see every movement, the same page the organiser sees." action={d.organisers.length ? <button type="button" onClick={() => saveCsv(`commission-${d.from}-to-${d.to}`, [["Organiser", "Tickets", "Ticket sales INR", "Your fee INR", "Fee without GST INR", "Sent INR", "Open today INR"], ...d.organisers.map((o) => [o.name, o.tickets, o.sales, o.fees, o.net, o.settled, o.owed])])} className="min-h-11 shrink-0 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">Download</button> : undefined}>
        <div className="mb-3">{flt.bar}</div><List rows={flt.list} id={(o) => o.id} step={12} search={(o) => o.name} open={(o) => { setOrg(o); window.scrollTo(0, 0); }} empty="No sales of organisers in this time." cols={[{ name: "Organiser", main: true, get: (o) => o.name }, { name: "Tickets", get: (o) => num(o.tickets), sort: (o) => o.tickets }, { name: "Sales", get: (o) => rs(o.sales), sort: (o) => o.sales }, { name: "Your fee", get: (o) => rs(o.fees), sort: (o) => o.fees }, { name: "Sent", get: (o) => rs(o.settled), sort: (o) => o.settled }, { name: "Open today", get: (o) => <b className={o.owed < 0 ? "text-[#a81f30]" : ""}>{signed(o.owed)}</b>, sort: (o) => o.owed }]} />
      </Card> : null}
      {on("months") && d.months.length ? <Card title="Month by month" note="Your fees without GST."><Bars rows={d.months.map((m) => ({ name: month(m.month), value: Math.round(m.net + m.own), note: m.own ? `${rs(m.own)} from your own events` : `${rs(m.sales)} ticket sales` }))} format={rs} color={C[1]} /></Card> : null}
    </div>
  );
}
function Take({ draws, done }: { draws: Entry[]; done: () => Promise<void> }) {
  const [f, setF] = useState({ category: KINDS[0]!, amount: "", what: "", day: today() });
  return (
    <Card title="Money you took out" note="Write it down when you move money out of the ticket account. Payments to organisers and refunds are counted by themselves.">
      <div className="space-y-4"><Pick label="What for" value={f.category} set={(category) => setF({ ...f, category })} items={KINDS.map((k) => [k, k] as const)} />
        <div className="grid grid-cols-2 gap-3"><Field label="Amount (₹)"><input className={inputCls} inputMode="numeric" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/\D/g, "").slice(0, 9) })} /></Field><Field label="Day"><input type="date" max={today()} className={inputCls} value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} /></Field></div>
        <Go disabled={!f.amount} run={async () => { await call(MARKET, { action: "draw", ...f }); setF({ ...f, amount: "" }); await done(); return "Written down."; }}>Write it down</Go></div>
      {draws.length ? <div className="mt-5"><List rows={draws} id={(x) => x.id} step={5} cols={[{ name: "What", main: true, get: (x) => x.category }, { name: "Day", get: (x) => date(x.day, true) }, { name: "Amount", get: (x) => rs(x.amount) }, { name: "Change", left: true, get: (x) => <button type="button" className="min-h-10 font-bold text-[#a81f30]" onClick={async () => { if (!window.confirm("Remove this line?")) return; try { await call(MARKET, { action: "drawOff", id: x.id }); } finally { await done(); } }}>Remove</button> }]} /></div> : null}
    </Card>
  );
}

const CAT: Record<Category, string> = { ORGANISER: "Organisers", TEAM: "Their teams", GUEST: "Guests" }, shown = (p: string) => (p.length === 12 && p.startsWith("91") ? `+91 ${p.slice(2, 7)} ${p.slice(7)}` : `+${p}`);
/** Every WhatsApp number, organisers and guests in separate groups. */
export function ContactBook() {
  const { data, state, reload } = useData<{ contacts: Contact[] }>(`${MARKET}?view=contacts`), [c, setC] = useState<Category>("ORGANISER");
  if (!data) return <Wait state={state} reload={reload} />;
  const of = (k: Category) => data.contacts.filter((x) => x.category === k), rows = of(c);
  return <Card title="WhatsApp numbers" note="Saved by themselves from logins, chats and bookings. Organisers and guests are kept apart." action={rows.length ? <button type="button" onClick={() => saveCsv(`whatsapp-${CAT[c].toLowerCase().replace(/ /g, "-")}`, [["Phone", "Name", "Group", "From", "First seen", "Last seen"], ...rows.map((x) => [shown(x.phone).replace("+", ""), x.name, CAT[x.category], x.source, x.first.slice(0, 10), x.last.slice(0, 10)])])} className="min-h-11 shrink-0 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">Download</button> : undefined}>
    <div className="mb-3"><Pick label="Group" value={c} set={setC} items={(Object.keys(CAT) as Category[]).map((k) => [k, `${CAT[k]} ${of(k).length}`] as const)} /></div>
    <List key={c} rows={rows} id={(x) => x.phone} step={15} search={(x) => `${x.name} ${x.phone} ${shown(x.phone)}`} empty="Nobody in this group yet." cols={[{ name: "Number", main: true, get: (x) => <>{x.name || "No name yet"}<span className={`block text-xs font-medium ${ink}`}>{shown(x.phone)}</span></> }, { name: "From", left: true, get: (x) => x.source }, { name: "First seen", get: (x) => day(x.first), sort: (x) => x.first, big: true }, { name: "Last seen", get: (x) => day(x.last), sort: (x) => x.last }, { name: "Chat", left: true, get: (x) => <a className="inline-flex min-h-10 items-center font-bold text-[#0a6b3b]" href={`https://wa.me/${x.phone}`} target="_blank" rel="noopener">WhatsApp</a> }]} />
  </Card>;
}
