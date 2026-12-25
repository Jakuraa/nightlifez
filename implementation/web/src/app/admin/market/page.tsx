"use client";

import { useCallback, useEffect, useState } from "react";
import { InsightsView } from "@/components/market/InsightsView";
import { Box, call, day, Field, Go, inputCls, LoginBox, Num, rs, Stage } from "@/components/market/ui";

interface Org { id: string; name: string; status: string; phone: string | null; contact_name: string | null; submitted_at: string | null; review_note: string | null; paused: boolean; has_details: boolean }
interface Ev { id: string; title: string; date_label: string; venue_name: string; status: string; organization_id: string; price_inr: number; total_quota: number }
interface Order { code: string; event: string; when: string; qty: number; tickets: number; fee: number; total: number; buyer: string; paidAt: string; stage: string; organizationId: string }
interface Payout { id: string; organizationId: string; tickets: number; deductions: number; amount: number; orders: number; status: string; reference: string | null; createdAt: string; paidAt: string | null }
interface Data {
  organisers: Org[]; events: Ev[]; syncError: string | null;
  money: { totals: { sold: number; toCome: number; paidOut: number; owes: number }; fees: { total: number; gst: number; net: number }; collected: number; own: number; orders: Order[]; payouts: Payout[]; names: Record<string, string>; unknownCredits: { reference: string; d: string; amount_inr: number; narration: string }[]; bank: Record<string, { holder: string; account: string; ifsc: string }> };
}
interface Full { pan: string; bankHolder: string; bankAccount: string; ifsc: string; contactName: string; contactPhone: string; address: string; socialLink: string | null; gstin: string | null; idDocumentId: string | null }
const API = "/api/market/admin";

function Ref({ label, button, run }: { label: string; button: string; run: (ref: string) => Promise<string | void> }) {
  const [v, setV] = useState("");
  return <div className="mt-3 grid items-end gap-2 sm:grid-cols-[1fr_auto]"><Field label={label}><input className={inputCls} value={v} onChange={(e) => setV(e.target.value)} /></Field><Go quiet disabled={!v.trim()} run={() => run(v)}>{button}</Go></div>;
}

function Organiser({ o, reload }: { o: Org; reload: () => Promise<void> }) {
  const [d, setD] = useState<Full | null>(null), [note, setNote] = useState("");
  const decide = (decision: string) => async () => { await call(API, { action: "decide", id: o.id, decision, note }); await reload(); };
  return (
    <Box>
      <div className="flex items-start justify-between gap-3"><div><h3 className="font-extrabold">{o.name}</h3><p className="text-sm text-[#5e6473]">{o.contact_name ?? "Details not sent yet"}{o.phone ? ` · ${o.phone}` : ""}</p></div><b className="text-sm">{{ PENDING: o.has_details ? "Waiting for you" : "Not ready", APPROVED: "Approved", REJECTED: "Sent back", SUSPENDED: "On hold" }[o.status]}</b></div>
      {o.has_details && !d ? <div className="mt-3"><Go quiet run={async () => { const r = await fetch(`${API}?organiser=${o.id}`, { cache: "no-store" }); if (!r.ok) throw new Error("Please try again."); setD(((await r.json()) as { details: Full }).details); }}>See details</Go></div> : null}
      {d ? (<div className="mt-3 space-y-3 text-sm">
        <dl className="space-y-1.5">{[["Name", d.contactName], ["Mobile", d.contactPhone], ["Address", d.address], ["Link", d.socialLink ?? "none"], ["GST", d.gstin ?? "none"], ["PAN", d.pan], ["Account holder", d.bankHolder], ["Account", d.bankAccount], ["IFSC", d.ifsc]].map(([a, b]) => <div key={a} className="flex justify-between gap-4"><dt className="text-[#5e6473]">{a}</dt><dd className="break-all text-right font-bold">{b}</dd></div>)}</dl>
        {d.idDocumentId ? <img src={`/api/market/id-photo/${d.idDocumentId}`} alt="ID photo" className="w-full rounded-2xl border border-[#e4e6f0]" /> : null}
        <p className="rounded-2xl bg-[#f6f7fb] p-3 text-[#3b4050]">Check: the name on the ID, the PAN and the bank account are the same person or company. Call the mobile number once.</p>
        <Field label="Message to the organiser (needed to send back or hold)"><input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        <div className="grid gap-2 sm:grid-cols-3">{o.status !== "APPROVED" ? <Go run={decide("APPROVE")}>Approve</Go> : null}{o.status === "PENDING" ? <Go quiet run={decide("REJECT")}>Send back</Go> : null}{o.status === "APPROVED" ? <Go quiet run={decide("SUSPEND")}>Stop all sales</Go> : null}{o.status === "APPROVED" ? <Go quiet run={async () => { await call(API, { action: "pause", id: o.id, on: o.paused ? "no" : "yes" }); await reload(); }}>{o.paused ? "Start settlements" : "Pause settlements"}</Go> : null}</div>
      </div>) : null}
    </Box>
  );
}

export default function MarketAdminPage() {
  const [d, setD] = useState<Data | null>(null), [state, setState] = useState<"load" | "login" | "ok" | "error">("load"), [tab, setTab] = useState<"insights" | "money" | "organisers" | "orders">("insights");
  const load = useCallback(async () => {
    const r = await fetch(API, { cache: "no-store" });
    if (r.status === 401 || r.status === 403) return setState("login");
    if (!r.ok) return setState("error");
    setD((await r.json()) as Data); setState("ok");
  }, []);
  useEffect(() => { void load().catch(() => setState("error")); }, [load]);
  const m = d?.money, waiting = d?.organisers.filter((o) => o.status === "PENDING" && o.has_details) ?? [], ready = m?.payouts.filter((p) => p.status === "READY") ?? [];
  const check = m?.orders.filter((o) => o.stage === "CHECKING") ?? [], refunds = m?.orders.filter((o) => o.stage === "REFUND DUE") ?? [];
  const bank = async (f: File | undefined) => { if (!f) return ""; if (!/\.(csv|txt|tsv)$/i.test(f.name)) throw new Error("Please download the statement as CSV from your bank."); const r = await call<{ read: number; added: number; matched: number }>(API, { action: "bank", csv: await f.text() }); await load(); return `${r.read} payments read, ${r.added} new, ${r.matched} orders matched.`; };
  const [file, setFile] = useState<File>();

  return (
    <main className="mx-auto min-h-screen max-w-4xl space-y-4 bg-[#f6f7fb] px-4 pb-24 pt-6 text-[#111319]">
      <header className="flex items-center gap-2.5"><img src="/brand/nightlifez-globe.png" alt="" className="size-9 rounded-xl" /><div><h1 className="font-extrabold leading-tight tracking-tight">NIGHTLIFEZ</h1><div className="text-sm text-[#5e6473]">Super admin</div></div></header>
      {state === "load" ? <p className="p-6 text-center text-[#5e6473]">Loading…</p> : null}
      {state === "error" ? <Box title="Something went wrong"><Go run={load}>Try again</Go></Box> : null}
      {state === "login" ? <LoginBox who="Send LOGIN from the owner's phone." /> : null}
      {d && m && state === "ok" ? (<>
        <nav className="grid grid-cols-4 gap-1.5 text-sm sm:text-base">{(["insights", "money", "organisers", "orders"] as const).map((x) => <button key={x} type="button" aria-pressed={tab === x} onClick={() => setTab(x)} className={`min-h-11 rounded-full font-bold capitalize ${tab === x ? "bg-[#111319] text-white" : "border border-[#e4e6f0] bg-white text-[#5e6473]"}`}>{x}{x === "organisers" && waiting.length ? ` (${waiting.length})` : ""}</button>)}</nav>
        {d.syncError ? <Box title="New orders could not be read">{d.syncError}</Box> : null}

        {tab === "insights" ? (<>
          {waiting.length ? <Box title={`${waiting.length} organiser${waiting.length > 1 ? "s" : ""} waiting for your approval`}><button type="button" className="min-h-12 w-full rounded-full bg-[#5b3df5] font-bold text-white" onClick={() => setTab("organisers")}>Check now</button></Box> : null}
          <InsightsView />
        </>) : null}
        {tab === "money" ? (<>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4"><Num big label="Money collected" value={rs(m.collected)} /><Num big label="Your booking fees" value={rs(m.fees.total)} /><Num label="To settle to organisers" value={rs(m.totals.toCome)} /><Num label="Your own events" value={rs(m.own)} /></div>
          <p className="px-1 text-sm text-[#5e6473]">From the fees, GST is ₹{m.fees.gst.toLocaleString("en-IN")} and ₹{m.fees.net.toLocaleString("en-IN")} is yours. Money for organisers is not your income.</p>
          <Box title="1. Match with your bank" note={check.length ? `${check.length} paid orders are not matched yet.` : "All orders are matched."}>
            <input type="file" accept=".csv,.txt,.tsv" aria-label="Bank statement" className="block w-full text-sm" onChange={(e) => setFile(e.target.files?.[0])} />
            <div className="mt-3"><Go quiet disabled={!file} run={() => bank(file)}>Read bank statement (CSV)</Go></div>
            {check.slice(0, 20).map((o) => <div key={o.code} className="mt-3 border-t border-[#eef0f5] pt-3"><div className="flex justify-between gap-3 text-sm"><span><b>{o.buyer}</b> · {o.event}<br /><span className="text-[#5e6473]">{o.code} · {day(o.paidAt)}</span></span><b className="tabular-nums">{rs(o.total)}</b></div><Ref label="UPI reference from your bank app (12 digits)" button="Money received" run={async (reference) => { await call(API, { action: "money", code: o.code, reference }); await load(); }} /></div>)}
            {m.unknownCredits.length ? <details className="mt-4 text-sm"><summary className="cursor-pointer font-bold">{m.unknownCredits.length} bank payments without an order</summary><ul className="mt-2 space-y-1 text-[#5e6473]">{m.unknownCredits.map((c) => <li key={c.reference}>{c.d} · <b>{rs(c.amount_inr)}</b> · {c.narration.slice(0, 60)}</li>)}</ul></details> : null}
          </Box>
          <Box title="2. Settle organisers" note="Yesterday's and older sales that are matched with your bank.">
            <Go run={async () => { const r = await call<{ made: { amount: number }[]; waiting: unknown[] }>(API, { action: "payouts" }); await load(); return r.made.length ? `${r.made.length} settlement${r.made.length > 1 ? "s" : ""} ready, total ${rs(r.made.reduce((a, x) => a + x.amount, 0))}.` : "Nothing to settle now."; }}>Prepare settlements</Go>
            {ready.map((p) => <div key={p.id} className="mt-4 rounded-2xl bg-[#f6f7fb] p-4"><div className="flex justify-between gap-3"><b>{m.names[p.organizationId]}</b><b className="text-xl tabular-nums">{rs(p.amount)}</b></div><p className="mt-1 text-sm text-[#5e6473]">{p.orders} {p.orders === 1 ? "order" : "orders"}, tickets {rs(p.tickets)}{p.deductions ? `, minus refunds ${rs(p.deductions)}` : ""}</p>{m.bank[p.organizationId] ? <p className="mt-2 select-all break-all text-sm"><b>{m.bank[p.organizationId]!.holder}</b><br />A/c {m.bank[p.organizationId]!.account}<br />IFSC {m.bank[p.organizationId]!.ifsc}</p> : null}<Ref label="NEFT / IMPS reference after you pay" button="Paid" run={async (reference) => { await call(API, { action: "paid", id: p.id, reference }); await load(); }} /></div>)}
          </Box>
          {refunds.length ? <Box title={`3. Refund ${refunds.length} buyer${refunds.length > 1 ? "s" : ""}`} note="Send the full amount back, then type the reference.">{refunds.map((o) => <div key={o.code} className="border-t border-[#eef0f5] py-3 first:border-0"><div className="flex justify-between text-sm"><span><b>{o.buyer}</b> · {o.event}<br />{o.code}</span><b>{rs(o.total)}</b></div><Ref label="Refund reference" button="Refunded" run={async (reference) => { await call(API, { action: "refunded", code: o.code, reference }); await load(); }} /></div>)}</Box> : null}
        </>) : null}

        {tab === "organisers" ? (<>
          {d.organisers.length === 0 ? <Box>No organisers yet. Share this link: <b className="break-all">{location.host.replace(/^admin\./, "partner.")}/organiser/sell</b></Box> : d.organisers.map((o) => <Organiser key={o.id + o.status} o={o} reload={load} />)}
          {d.events.length ? <Box title="Organisers' events"><ul className="divide-y divide-[#eef0f5]">{d.events.map((e) => <li key={e.id} className="flex items-center justify-between gap-3 py-3 text-sm"><div><b>{e.title}</b><br /><span className="text-[#5e6473]">{e.date_label} · {e.venue_name} · {m.names[e.organization_id]}</span></div>{e.status === "PUBLISHED" ? <Go quiet run={async () => { const reason = window.prompt("Stop this event and refund all buyers? Please write the reason."); if (!reason) return; await call(API, { action: "cancelEvent", id: e.id, org: e.organization_id, reason }); await load(); }}>Stop</Go> : <span>{e.status === "CANCELLED" ? "Cancelled" : e.status}</span>}</li>)}</ul></Box> : null}
        </>) : null}

        {tab === "orders" ? <Box title="Orders">{m.orders.length === 0 ? "No orders yet." : <ul className="divide-y divide-[#eef0f5]">{m.orders.map((o) => <li key={o.code} className="flex items-center justify-between gap-3 py-3 text-sm"><div className="min-w-0"><b>{o.buyer}</b> · {o.qty}<div className="truncate text-[#5e6473]">{o.event} · {m.names[o.organizationId]}</div><div className="text-xs text-[#5e6473]">{o.code} · {day(o.paidAt)}</div></div><div className="text-right"><b className="tabular-nums">{rs(o.total)}</b>{o.fee ? <div className="text-xs text-[#5e6473]">fee {rs(o.fee)}</div> : null}<div className="mt-1"><Stage s={o.stage} /></div></div></li>)}</ul>}</Box> : null}
        <p className="text-center text-sm"><a className="font-bold text-[#5b3df5]" href="/admin">Open all admin tools</a></p>
      </>) : null}
    </main>
  );
}
