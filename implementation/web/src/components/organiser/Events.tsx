"use client";

import { useEffect, useState } from "react";
import { call, Field, Go, inputCls, rs } from "@/components/market/ui";
import { Card, Chip, Pick } from "@/components/admin/parts";
import type { TabProps } from "./OrganiserApp";
import { Photo } from "./Photo";
import { Share } from "./Share";
import { api, eventUrl, stateOf, type Ev } from "./types";

interface FormType { id: string; name: string; price: string; tickets: string; admits: number; sold: number }
interface Form { id: string; title: string; category: string; city: string; starts: string; ends: string; venueName: string; venueAddress: string; about: string; photoId: string; types: FormType[]; sold: number }
const newType = (name = ""): FormType => ({ id: "", name, price: "", tickets: "", admits: 1, sold: 0 });
const blank = (): Form => ({ id: "", title: "", category: "club", city: "bengaluru", starts: "", ends: "", venueName: "", venueAddress: "", about: "", photoId: "", types: [newType("Entry pass")], sold: 0 });
const week = (s: string) => new Date(Date.parse(`${s}:00Z`) + 7 * 864e5).toISOString().slice(0, 16);
const toForm = (e: Ev, copy: boolean): Form => ({ id: copy ? "" : e.id, title: e.title, category: e.category, city: e.city, starts: copy ? week(e.starts) : e.starts, ends: copy ? week(e.ends) : e.ends, venueName: e.venueName, venueAddress: e.venueAddress, about: e.about, photoId: e.photoId, sold: copy ? 0 : e.sold, types: e.types.map((t) => ({ id: copy ? "" : t.id, name: t.name, price: String(t.price), tickets: String(t.tickets), admits: t.admits, sold: copy ? 0 : t.sold })) });
const IDEAS: [string, number][] = [["Early bird", 1], ["Couple", 2], ["Stag", 1], ["Women", 1], ["VIP", 1], ["Group of 5", 5]];
const quiet = "min-h-11 rounded-full border border-[#d5d8e6] bg-white px-4 text-sm font-bold";

export function Events({ d, o, org, reload, go, openId }: TabProps & { openId: string }) {
  const [f, setF] = useState<Form | null>(null), [show, setShow] = useState<"coming" | "past">("coming"), all = d.events ?? [], owner = o.role === "OWNER", ok = o.status === "APPROVED";
  const list = all.filter((e) => (show === "past") === (e.over || e.status === "CANCELLED")).sort((a, b) => (show === "past" ? b.starts.localeCompare(a.starts) : a.starts.localeCompare(b.starts)));
  useEffect(() => { const e = all.find((x) => x.id === openId); if (e) setF(toForm(e, false)); }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (f) return <EventForm key={f.id || "new"} first={f} d={d} ok={ok} org={org} close={() => { setF(null); window.scrollTo(0, 0); }} saved={async () => { await reload(); setF(null); setShow("coming"); window.scrollTo(0, 0); }} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><Pick label="Which events" value={show} set={setShow} items={[["coming", "Coming"], ["past", "Past and cancelled"]]} /><button type="button" onClick={() => setF(blank())} className="min-h-12 rounded-full bg-[#5b3df5] px-6 font-bold text-white">+ Add an event</button></div>
      {!list.length ? <Card title={show === "past" ? "No past events yet" : "Add your first event"}><p className="text-[#5e6473]">{show === "past" ? "Events move here when they are over." : "It takes about 3 minutes. You can save it as a draft and publish later."}</p></Card> : null}
      {list.map((e) => { const [t, tone] = stateOf(e), live = !e.over && e.status !== "CANCELLED"; return (
        <section key={e.id} aria-label={e.title} className="rounded-3xl border border-[#e4e6f0] bg-white p-4 sm:p-5">
          <div className="flex gap-4"><img src={e.photo} alt="" className="size-24 shrink-0 rounded-2xl object-cover sm:size-28" /><div className="min-w-0"><div className="text-sm font-bold text-[#5b3df5]">{e.when}</div><h2 className="break-words text-lg font-extrabold leading-snug">{e.title}</h2><p className="text-sm text-[#5e6473]">{e.venueName}</p><div className="mt-2 flex flex-wrap items-center gap-2"><Chip tone={tone}>{t}</Chip><span className="text-sm tabular-nums"><b>{e.sold}</b> of {e.tickets} sold{e.money ? `, ${rs(e.money)}` : ""}</span></div></div></div>
          <ul className="mt-4 space-y-2">{e.types.map((x) => <li key={x.id} className="text-sm"><div className="flex justify-between gap-3"><span className="min-w-0 break-words font-semibold">{x.name}{x.admits > 1 ? `, ${x.admits} people` : ""}</span><span className="shrink-0 tabular-nums text-[#5e6473]">you get {rs(x.price)} · buyer pays {rs(x.buyerPays)}</span></div><div className="mt-1 flex items-center gap-2"><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#eef0f5]"><div className="h-full rounded-full bg-[#0f9d8a]" style={{ width: `${Math.min(100, (x.sold / x.tickets) * 100)}%` }} /></div><span className="w-20 text-right text-xs tabular-nums text-[#5e6473]">{x.sold} of {x.tickets}</span></div></li>)}</ul>
          {e.status !== "DRAFT" && o.powers.includes("insights") ? <dl className="mt-4 grid grid-cols-4 gap-1 rounded-2xl bg-[#f6f7fb] p-3 text-center">{([["Views", e.views.views], ["Visitors", e.views.visitors], ["Tapped Book", e.views.form], ["Sold", e.sold]] as const).map(([k, v]) => <div key={k} className="flex flex-col-reverse justify-end"><dt className="text-xs text-[#5e6473]">{k}</dt><dd className="text-lg font-extrabold tabular-nums">{v.toLocaleString("en-IN")}</dd></div>)}</dl> : null}
          <div className="mt-4 flex flex-wrap gap-2">
            {live && e.status !== "DRAFT" ? <><Share e={e} /><a href={eventUrl(e.slug)} target="_blank" rel="noopener" className={`${quiet} inline-flex items-center`}>See page</a></> : null}
            {e.status !== "CANCELLED" && e.status !== "DRAFT" ? <button type="button" className={quiet} onClick={() => go("door", e.id)}>Guest list</button> : null}
            {live ? <button type="button" className={e.status === "DRAFT" ? "min-h-11 rounded-full bg-[#5b3df5] px-5 text-sm font-bold text-white" : quiet} onClick={() => { setF(toForm(e, false)); window.scrollTo(0, 0); }}>{e.status === "DRAFT" ? (ok ? "Finish and publish" : "Change draft") : "Change"}</button> : null}
            <button type="button" className={quiet} onClick={() => { setF(toForm(e, true)); window.scrollTo(0, 0); }}>Copy to a new date</button>
            {live && (e.status === "PUBLISHED" || e.status === "PAUSED") ? <Small run={async () => { await call(api(org), { action: "pause", id: e.id, on: e.status === "PUBLISHED" }); await reload(); }}>{e.status === "PUBLISHED" ? "Pause sale" : "Start sale again"}</Small> : null}
            {e.status === "DRAFT" && owner ? <Small bad run={async () => { if (!window.confirm("Remove this draft?")) return; await call(api(org), { action: "cancel", id: e.id, reason: "Draft removed" }); await reload(); }}>Remove draft</Small> : null}
            {live && owner && e.status !== "DRAFT" ? <Small bad run={async () => { const reason = window.prompt(e.sold ? `${e.sold} tickets are sold. If you cancel, all buyers get a refund and you give back the ticket money. Why are you cancelling?` : "Why are you cancelling?"); if (!reason) return; await call(api(org), { action: "cancel", id: e.id, reason }); await reload(); }}>Cancel event</Small> : null}
          </div>
        </section>); })}
    </div>
  );
}
export function Small({ children, run, bad }: { children: string; run: () => Promise<void>; bad?: boolean }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  return <span className="inline-flex flex-col"><button type="button" disabled={busy} className={`${quiet} disabled:opacity-50 ${bad ? "text-[#a81f30]" : ""}`} onClick={async () => { setBusy(true); setErr(""); try { await run(); } catch (e) { setErr(e instanceof Error ? e.message : "Please try again."); } finally { setBusy(false); } }}>{busy ? "Please wait…" : children}</button>{err ? <span role="alert" className="mt-1 max-w-64 text-xs font-semibold text-[#c02636]">{err}</span> : null}</span>;
}

function EventForm({ first, d, ok, org, close, saved }: { first: Form; d: TabProps["d"]; ok: boolean; org: string; close: () => void; saved: () => Promise<void> }) {
  const [e, setE] = useState(first), put = (x: Partial<Form>) => setE((v) => ({ ...v, ...x }));
  const text = (k: "title" | "venueName" | "venueAddress" | "starts" | "ends", p: Record<string, unknown> = {}) => <input className={inputCls} value={e[k]} onChange={(x) => put({ [k]: x.target.value })} {...p} />;
  const type = (i: number, x: Partial<FormType>) => put({ types: e.types.map((t, k) => (k === i ? { ...t, ...x } : t)) });
  const save = (publish: boolean) => async () => { const { sold: _s, ...rest } = e; void _s; await call(api(org), { action: "event", event: { ...rest, id: e.id || undefined, publish, types: e.types.map((t) => ({ id: t.id, name: t.name, price: Number(t.price), tickets: Number(t.tickets), admits: t.admits })) } }); await saved(); };
  const money = e.types.reduce((a, t) => a + (Number(t.price) || 0) * (Number(t.tickets) || 0), 0);
  return (
    <div className="space-y-4">
      <Card title={e.id ? "Change event" : "New event"} note={e.sold ? `${e.sold} tickets are sold, so the date and the place are fixed.` : undefined} action={<button type="button" className="min-h-11 px-3 font-bold text-[#5b3df5]" onClick={close}>Back</button>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><Field label="Event photo" hint="A wide photo works best. No phone numbers or payment codes on it."><Photo kind="EVENT" org={org} value={e.photoId} onDone={(id) => put({ photoId: id })} /></Field></div>
          <div className="sm:col-span-2"><Field label="Event name">{text("title", { maxLength: 90 })}</Field></div>
          <Field label="Type"><select className={inputCls} value={e.category} onChange={(x) => put({ category: x.target.value })}>{d.categories.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
          <Field label="City"><select className={inputCls} disabled={e.sold > 0} value={e.city} onChange={(x) => put({ city: x.target.value })}>{d.cities.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select></Field>
          <Field label="Starts">{text("starts", { type: "datetime-local", disabled: e.sold > 0, onChange: (x: React.ChangeEvent<HTMLInputElement>) => { const v = x.target.value; put({ starts: v, ...(v && (!e.ends || e.ends <= v) ? { ends: new Date(Date.parse(`${v}:00Z`) + 4 * 36e5).toISOString().slice(0, 16) } : {}) }); } })}</Field><Field label="Ends">{text("ends", { type: "datetime-local", min: e.starts || undefined })}</Field>
          <Field label="Place name">{text("venueName", { maxLength: 80, disabled: e.sold > 0 })}</Field>
          <Field label="Full address of the place">{text("venueAddress", { maxLength: 200 })}</Field>
          <div className="sm:col-span-2"><Field label="About the event" hint={`${e.about.length} of 600 letters. What happens, who plays, what is included.`}><textarea className={`${inputCls} py-3`} rows={4} maxLength={600} value={e.about} onChange={(x) => put({ about: x.target.value })} /></Field></div>
        </div>
      </Card>
      <Card title="Tickets" note="You get the full price. Our 10% booking fee is added for the buyer.">
        <div className="space-y-3">{e.types.map((t, i) => { const p = Number(t.price) || 0; return (
          <fieldset key={i} className="rounded-2xl bg-[#f6f7fb] p-4"><legend className="sr-only">Ticket {i + 1}</legend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1.6fr_1fr_1fr_1.1fr]">
              <div className="col-span-2 sm:col-span-1"><Field label="Ticket name"><input className={inputCls} maxLength={40} value={t.name} onChange={(x) => type(i, { name: x.target.value })} /></Field></div>
              <Field label="Your price (₹)"><input className={inputCls} inputMode="numeric" value={t.price} onChange={(x) => type(i, { price: x.target.value.replace(/\D/g, "") })} /></Field>
              <Field label="How many?"><input className={inputCls} inputMode="numeric" value={t.tickets} onChange={(x) => type(i, { tickets: x.target.value.replace(/\D/g, "") })} /></Field>
              <div className="col-span-2 sm:col-span-1"><Field label="Lets in"><select className={inputCls} disabled={t.sold > 0} value={t.admits} onChange={(x) => type(i, { admits: Number(x.target.value) })}>{[1, 2, 3, 4, 5, 6, 8, 10].map((n) => <option key={n} value={n}>{n} {n === 1 ? "person" : "people"}</option>)}</select></Field></div>
            </div>
            <div className="mt-2 flex items-center justify-between gap-3 text-sm"><span className="text-[#3b4050]">{p >= 50 ? <>You get <b>{rs(p)}</b>. The buyer pays <b>{rs(p + Math.round(p / 10))}</b>.</> : "The lowest price is ₹50."}</span>{e.types.length > 1 && !t.sold ? <button type="button" className="min-h-11 shrink-0 px-2 font-bold text-[#a81f30]" onClick={() => put({ types: e.types.filter((_, k) => k !== i) })}>Remove</button> : t.sold ? <span className="shrink-0 font-bold">{t.sold} sold</span> : null}</div>
          </fieldset>); })}</div>
        {e.types.length < 8 ? <div className="mt-4"><p className="text-sm font-bold">Add another ticket</p><div className="mt-2 flex flex-wrap gap-2">{IDEAS.filter(([n]) => !e.types.some((t) => t.name.toLowerCase() === n.toLowerCase())).map(([n, a]) => <button key={n} type="button" className={quiet} onClick={() => put({ types: [...e.types, { ...newType(n), admits: a }] })}>+ {n}</button>)}<button type="button" className={quiet} onClick={() => put({ types: [...e.types, newType()] })}>+ Other</button></div></div> : null}
        {money > 0 ? <p className="mt-4 rounded-2xl bg-[#e3f7ec] p-4 text-sm">If all tickets sell, you get <b className="text-base tabular-nums">{rs(money)}</b>.</p> : null}
      </Card>
      {!ok ? <p className="rounded-2xl bg-[#fff1d6] p-4 text-sm font-semibold text-[#7a4f00]">You can publish as soon as we approve your account. Save it as a draft now.</p> : null}
      <div className="grid gap-2 sm:grid-cols-2">{ok ? <Go run={save(true)}>{e.sold ? "Save changes" : "Publish"}</Go> : null}{!e.sold ? <Go quiet={ok} run={save(false)}>Save as draft</Go> : null}</div>
    </div>
  );
}
