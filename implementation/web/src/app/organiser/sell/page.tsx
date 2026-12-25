"use client";

import { useCallback, useEffect, useState } from "react";
import { Box, call, day, Field, Go, inputCls, LoginBox, Num, rs, smallPhoto, Stage } from "@/components/market/ui";

interface Ev { views?: { views: number; visitors: number; form: number }; slug: string; id: string; title: string; status: string; photo: string; photoId: string; venueName: string; venueAddress: string; about: string; category: string; city: string; price: number; buyerPays: number; tickets: number; sold: number; starts: string; ends: string; when: string }
interface Details { status: string; contact_name: string; contact_phone: string; address: string; social_link: string | null; gstin: string | null; pan_last4: string; account_last4: string; review_note: string | null; payouts_paused: boolean }
interface Money {
  totals: { sold: number; passes: number; toCome: number; paidOut: number; owes: number };
  orders: { code: string; event: string; when: string; qty: number; tickets: number; buyer: string; paidAt: string; stage: string }[];
  payouts: { id: string; amount: number; deductions: number; orders: number; status: string; reference: string | null; createdAt: string; paidAt: string | null }[];
}
interface Data { phone: string | null; categories: { id: string; label: string }[]; cities: { id: string; label: string }[]; organiser: null | { id: string; name: string; status: string; details: Details | null }; events?: Ev[]; money?: Money }
const API = "/api/market/organiser";
const blank = { id: "", title: "", category: "club", city: "bengaluru", starts: "", ends: "", venueName: "", venueAddress: "", about: "", price: "", tickets: "", photoId: "" };

function Photo({ kind, value, onDone }: { kind: "ID" | "EVENT"; value: string; onDone: (id: string) => void }) {
  const [state, setState] = useState("");
  return (
    <div className="mt-1">
      {value && kind === "EVENT" ? <img src={`/api/media/${value}`} alt="Your event photo" className="mb-2 aspect-[16/10] w-full rounded-2xl object-cover" /> : null}
      <label className="flex min-h-12 cursor-pointer items-center justify-center rounded-xl border border-dashed border-[#9aa0b5] bg-[#f6f7fb] px-3 text-center text-sm font-bold">
        {state || (value ? "✓ Photo added. Tap to change" : "Choose a photo")}
        <input type="file" accept="image/*" className="sr-only" onChange={async (e) => {
          const f = e.target.files?.[0]; if (!f) return; setState("Uploading…");
          try { const d = new FormData(); d.set("kind", kind); d.set("file", new File([await smallPhoto(f)], "photo.jpg", { type: "image/jpeg" })); onDone((await call<{ id: string }>(API, d)).id); setState(""); }
          catch (x) { setState(x instanceof Error ? x.message : "Please try again"); }
        }} />
      </label>
    </div>
  );
}

function Verify({ d, onDone }: { d: Details | null; onDone: () => Promise<void> }) {
  const [f, setF] = useState({ contactName: d?.contact_name ?? "", contactPhone: d?.contact_phone ?? "", address: d?.address ?? "", socialLink: d?.social_link ?? "", gstin: d?.gstin ?? "", pan: "", bankHolder: "", bankAccount: "", bankAccountAgain: "", ifsc: "", idDocumentId: "" });
  const [agree, setAgree] = useState(false);
  const t = (k: keyof typeof f, p: Record<string, unknown> = {}) => <input className={inputCls} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...p} />;
  return (
    <Box title="Your details" note="We check every organiser before the first sale. Your PAN, bank account and ID photo are stored encrypted.">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Your full name">{t("contactName", { autoComplete: "name" })}</Field>
        <Field label="Mobile number">{t("contactPhone", { inputMode: "tel", autoComplete: "tel" })}</Field>
        <div className="sm:col-span-2"><Field label="Full address with pincode">{t("address", { autoComplete: "street-address" })}</Field></div>
        <Field label="Instagram or website" hint="Optional. It helps us approve you faster.">{t("socialLink")}</Field>
        <Field label="GST number" hint="Optional">{t("gstin", { autoCapitalize: "characters" })}</Field>
        <Field label="PAN">{t("pan", { autoCapitalize: "characters", maxLength: 10 })}</Field>
        <Field label="Photo of your ID" hint="PAN card, driving licence, passport or voter ID. Please don't send Aadhaar."><Photo kind="ID" value={f.idDocumentId} onDone={(id) => setF((x) => ({ ...x, idDocumentId: id }))} /></Field>
        <Field label="Bank account holder">{t("bankHolder")}</Field>
        <Field label="IFSC">{t("ifsc", { autoCapitalize: "characters", maxLength: 11 })}</Field>
        <Field label="Bank account number">{t("bankAccount", { inputMode: "numeric", autoComplete: "off" })}</Field>
        <Field label="Account number again">{t("bankAccountAgain", { inputMode: "numeric", autoComplete: "off" })}</Field>
      </div>
      <label className="mt-4 flex gap-3 text-sm text-[#3b4050]">
        <input type="checkbox" className="mt-1 size-5 shrink-0 accent-[#5b3df5]" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
        <span>I agree: my events are real and I may sell them. NIGHTLIFEZ collects the ticket money, adds its own booking fee for the buyer, and settles my ticket price the day after the sale. If I cancel an event, I give back the ticket money, and NIGHTLIFEZ can take it from my next settlement.</span>
      </label>
      <div className="mt-4"><Go run={async () => { await call(API, { action: "verify", details: { ...f, agree } }); await onDone(); }}>Send for approval</Go></div>
    </Box>
  );
}

export default function SellPage() {
  const [d, setD] = useState<Data | null>(null), [state, setState] = useState<"load" | "login" | "ok" | "error">("load");
  const [tab, setTab] = useState<"events" | "money" | "details">("events"), [name, setName] = useState(""), [e, setE] = useState<typeof blank | null>(null), [change, setChange] = useState(false);
  const load = useCallback(async () => {
    const r = await fetch(API, { cache: "no-store" });
    if (r.status === 401) return setState("login");
    if (!r.ok) return setState("error");
    setD((await r.json()) as Data); setState("ok"); setChange(false);
  }, []);
  useEffect(() => { void load().catch(() => setState("error")); }, [load]);
  const o = d?.organiser, ok = o?.status === "APPROVED", price = Number(e?.price) || 0;
  const save = (publish: boolean) => async () => {
    await call(API, { action: "event", event: { ...e, id: e!.id || undefined, price: Number(e!.price), tickets: Number(e!.tickets), publish } });
    setE(null); await load();
  };
  const set = (k: keyof typeof blank, p: Record<string, unknown> = {}) => <input className={inputCls} value={e![k]} onChange={(x) => setE({ ...e!, [k]: x.target.value })} {...p} />;

  return (
    <main className="mx-auto min-h-screen max-w-3xl space-y-4 bg-[#f6f7fb] px-4 pb-24 pt-6 text-[#111319]">
      <header className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5"><img src="/brand/nightlifez-globe.png" alt="" className="size-9 rounded-xl" /><div><div className="font-extrabold leading-tight tracking-tight">NIGHTLIFEZ</div><div className="text-sm text-[#5e6473]">Organisers</div></div></div>
        {o ? <span className={`rounded-full px-3 py-1 text-xs font-bold ${ok ? "bg-[#e3f7ec] text-[#0a7a43]" : o.status === "PENDING" ? "bg-[#fff3d9] text-[#8a5a00]" : "bg-[#ffe6e8] text-[#c02636]"}`}>{ok ? "Approved" : o.status === "PENDING" ? (o.details ? "Being checked" : "New") : o.status === "REJECTED" ? "Please correct" : "On hold"}</span> : null}
      </header>
      {state === "load" ? <p className="p-6 text-center text-[#5e6473]">Loading…</p> : null}
      {state === "error" ? <Box title="Something went wrong"><Go run={load}>Try again</Go></Box> : null}
      {state === "login" || (state === "ok" && !o) ? (
        <Box>
          <h1 className="text-3xl font-extrabold leading-tight tracking-tight">Sell your event tickets free</h1>
          <ul className="mt-3 space-y-1.5 text-[#3b4050]"><li>✓ You get your full ticket price</li><li>✓ Money in your bank the day after the sale</li><li>✓ Buyers book and pay on WhatsApp</li></ul>
        </Box>
      ) : null}
      {state === "login" ? <LoginBox who="Use the number you want for your organiser account." /> : null}
      {state === "ok" && !o ? <Box title="Your brand"><Field label="Brand or company name">{<input className={inputCls} value={name} onChange={(x) => setName(x.target.value)} />}</Field><div className="mt-4"><Go run={async () => { await call(API, { action: "start", name }); await load(); }}>Continue</Go></div></Box> : null}

      {o && (!o.details || change || o.status === "REJECTED") ? (<>
        {o.status === "REJECTED" && o.details?.review_note ? <Box title="Please correct this">{o.details.review_note}</Box> : null}
        <Verify d={o.details} onDone={load} />
      </>) : null}
      {o?.details && !change && o.status === "PENDING" ? <Box title="We are checking your details">You get approval here, usually the same day. You can prepare your event now and publish it after approval.</Box> : null}
      {o?.status === "SUSPENDED" ? <Box title="Your account is on hold">{o.details?.review_note ?? "Please contact NIGHTLIFEZ on WhatsApp."}</Box> : null}

      {o?.details && !change && o.status !== "REJECTED" ? (<>
        <nav className="grid grid-cols-3 gap-2">{(["events", "money", "details"] as const).map((x) => <button key={x} type="button" aria-pressed={tab === x} onClick={() => { setTab(x); setE(null); }} className={`min-h-11 rounded-full font-bold capitalize ${tab === x ? "bg-[#111319] text-white" : "border border-[#e4e6f0] bg-white text-[#5e6473]"}`}>{x}</button>)}</nav>

        {tab === "events" && !e ? (<>
          <button type="button" onClick={() => setE({ ...blank })} className="min-h-12 w-full rounded-full bg-[#5b3df5] font-bold text-white">+ Add an event</button>
          {d!.events!.length === 0 ? <Box>No events yet.</Box> : d!.events!.map((x) => (
            <Box key={x.id}>
              <div className="flex gap-4">
                <img src={x.photo} alt="" className="size-24 shrink-0 rounded-2xl object-cover" />
                <div className="min-w-0"><div className="text-xs font-bold text-[#5b3df5]">{x.when}</div><h3 className="font-extrabold leading-snug">{x.title}</h3><p className="text-sm text-[#5e6473]">{x.venueName}</p>
                  <p className="mt-1 text-sm">You get <b>{rs(x.price)}</b> · buyer pays <b>{rs(x.buyerPays)}</b></p><p className="text-sm">{x.sold} of {x.tickets} sold · <b>{x.status === "PUBLISHED" ? "On sale" : x.status === "CANCELLED" ? "Cancelled" : "Draft"}</b></p></div>
              </div>
              {x.status !== "DRAFT" && x.views ? <dl className="mt-3 grid grid-cols-4 gap-1 rounded-2xl bg-[#f6f7fb] p-3 text-center">{([["Views", x.views.views], ["Visitors", x.views.visitors], ["Tapped Book", x.views.form], ["Sold", x.sold]] as const).map(([k, v]) => <div key={k}><dd className="text-lg font-extrabold tabular-nums">{v.toLocaleString("en-IN")}</dd><dt className="text-xs text-[#5e6473]">{k}</dt></div>)}</dl> : null}
              {x.status !== "CANCELLED" ? <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" className="min-h-11 rounded-full border border-[#d5d8e6] font-bold" onClick={() => setE({ id: x.id, title: x.title, category: x.category, city: x.city, starts: x.starts, ends: x.ends, venueName: x.venueName, venueAddress: x.venueAddress, about: x.about, price: String(x.price), tickets: String(x.tickets), photoId: x.photoId })}>Change</button>
                <Go quiet run={async () => { const reason = window.prompt(x.sold ? `${x.sold} tickets are sold. If you cancel, all buyers get a refund and you give back the ticket money. Why are you cancelling?` : "Why are you cancelling?"); if (!reason) return; await call(API, { action: "cancel", id: x.id, reason }); await load(); }}>Cancel event</Go>
              </div> : null}
            </Box>
          ))}
        </>) : null}

        {tab === "events" && e ? (
          <Box title={e.id ? "Change event" : "New event"}>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2"><Field label="Event photo"><Photo kind="EVENT" value={e.photoId} onDone={(id) => setE((x) => (x ? { ...x, photoId: id } : x))} /></Field></div>
              <div className="sm:col-span-2"><Field label="Event name">{set("title", { maxLength: 90 })}</Field></div>
              <Field label="Type"><select className={inputCls} value={e.category} onChange={(x) => setE({ ...e, category: x.target.value })}>{d!.categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
              <Field label="City"><select className={inputCls} value={e.city} onChange={(x) => setE({ ...e, city: x.target.value })}>{d!.cities.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
              <div className="sm:col-span-2"><Field label="Place name">{set("venueName")}</Field></div>
              <div className="sm:col-span-2"><Field label="Full address of the place">{set("venueAddress")}</Field></div>
              <Field label="Starts">{set("starts", { type: "datetime-local" })}</Field><Field label="Ends">{set("ends", { type: "datetime-local" })}</Field>
              <div className="sm:col-span-2"><Field label="About the event"><textarea className={`${inputCls} py-3`} rows={3} maxLength={600} value={e.about} onChange={(x) => setE({ ...e, about: x.target.value })} /></Field></div>
              <Field label="Your ticket price (₹)" hint={price >= 50 ? `You get ${rs(price)}. The buyer pays ${rs(price + Math.round(price / 10))} including our booking fee.` : "You get this full amount. Our booking fee is added on top."}>{set("price", { inputMode: "numeric" })}</Field>
              <Field label="How many tickets?">{set("tickets", { inputMode: "numeric" })}</Field>
            </div>
            <div className="mt-5 grid gap-2 sm:grid-cols-3"><Go disabled={!ok} run={save(true)}>{ok ? "Publish" : "Publish after approval"}</Go><Go quiet run={save(false)}>Save as draft</Go><button type="button" className="min-h-12 font-bold text-[#5e6473]" onClick={() => setE(null)}>Back</button></div>
          </Box>
        ) : null}

        {tab === "money" && d!.money ? (<>
          <div className="grid grid-cols-2 gap-2"><Num big label="Coming to you" value={rs(d!.money.totals.toCome)} /><Num big label="Already settled" value={rs(d!.money.totals.paidOut)} /><Num label="Tickets sold" value={String(d!.money.totals.passes)} /><Num label="Your total sales" value={rs(d!.money.totals.sold)} /></div>
          {d!.money.totals.owes > 0 ? <Box title={`${rs(d!.money.totals.owes)} to give back`}>For refunds of cancelled events. We take it from your next settlement.</Box> : null}
          {o.details.payouts_paused ? <Box title="Settlements are on hold">Please contact NIGHTLIFEZ on WhatsApp.</Box> : null}
          <Box title="Settlements" note={`Sent to your account ending ${o.details.account_last4}, the day after the sale.`}>
            {d!.money.payouts.length === 0 ? <p className="text-sm text-[#5e6473]">Your first settlement shows here the day after your first sale.</p> : <ul className="divide-y divide-[#eef0f5]">{d!.money.payouts.map((p) => <li key={p.id} className="flex items-center justify-between gap-3 py-3"><div><b className="tabular-nums">{rs(p.amount)}</b><div className="text-sm text-[#5e6473]">{p.orders} {p.orders === 1 ? "order" : "orders"}{p.deductions ? `, ${rs(p.deductions)} refunds taken` : ""}<br />{p.reference ? `Bank ref ${p.reference}, ${day(p.paidAt)}` : day(p.createdAt)}</div></div><Stage s={p.status} /></li>)}</ul>}
          </Box>
          <Box title="Orders">{d!.money.orders.length === 0 ? <p className="text-sm text-[#5e6473]">No orders yet.</p> : <ul className="divide-y divide-[#eef0f5]">{d!.money.orders.map((x) => <li key={x.code} className="flex items-center justify-between gap-3 py-3"><div className="min-w-0"><b>{x.buyer}</b> · {x.qty} {x.qty > 1 ? "tickets" : "ticket"}<div className="truncate text-sm text-[#5e6473]">{x.event}</div><div className="text-xs text-[#5e6473]">{x.code} · {day(x.paidAt)}</div></div><div className="text-right"><b className="tabular-nums">{rs(x.tickets)}</b><div className="mt-1"><Stage s={x.stage} /></div></div></li>)}</ul>}</Box>
        </>) : null}

        {tab === "details" ? <Box title={o.name}><dl className="space-y-2 text-sm">{[["Name", o.details.contact_name], ["Mobile", o.details.contact_phone], ["Address", o.details.address], ["PAN", `ends with ${o.details.pan_last4}`], ["Bank account", `ends with ${o.details.account_last4}`]].map(([a, b]) => <div key={a} className="flex justify-between gap-4"><dt className="text-[#5e6473]">{a}</dt><dd className="text-right font-bold">{b}</dd></div>)}</dl><div className="mt-4"><button type="button" className="min-h-12 w-full rounded-full border border-[#d5d8e6] font-bold" onClick={() => setChange(true)}>Change my details</button><p className="mt-2 text-xs text-[#5e6473]">New details need a new approval. Your events stop selling until then.</p></div></Box> : null}
      </>) : null}
    </main>
  );
}
