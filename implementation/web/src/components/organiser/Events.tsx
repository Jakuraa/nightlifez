"use client";

import { useEffect, useState } from "react";
import { call, rs } from "@/components/market/ui";
import { Card, Chip, Pick } from "@/components/admin/parts";
import type { TabProps } from "./OrganiserApp";
import { Codes } from "./Codes";
import { blank, EventForm, quiet, toForm, type Form } from "./EventForm";
import { Share } from "./Share";
import { api, eventUrl, stateOf, tierState, type Ev } from "./types";

export function Events({ d, o, org, reload, go, openId }: TabProps & { openId: string }) {
  const [f, put] = useState<Form | null>(null), [show, setShow] = useState<"coming" | "past">("coming"), [codes, setCodes] = useState<Ev | null>(null), all = d.events ?? [], owner = o.role === "OWNER", ok = o.status === "APPROVED";
  const list = all.filter((e) => (show === "past") === (e.over || e.status === "CANCELLED")).sort((a, b) => (show === "past" ? b.starts.localeCompare(a.starts) : a.starts.localeCompare(b.starts)));
  // the Back key of the phone closes the form, it does not leave the page
  const setF = (x: Form | null) => { if (x) { history.pushState({ nlzForm: 1 }, ""); put(x); } else if ((history.state as { nlzForm?: number } | null)?.nlzForm) history.back(); else put(null); };
  useEffect(() => { const back = () => put(null); addEventListener("popstate", back); return () => removeEventListener("popstate", back); }, []);
  useEffect(() => { const e = all.find((x) => x.id === openId); if (e) setF(toForm(e, false)); }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (f) return <EventForm key={f.id || "new"} first={f} d={d} ok={ok} org={org} close={() => { setF(null); window.scrollTo(0, 0); }} saved={async () => { await reload(); setF(null); setShow("coming"); window.scrollTo(0, 0); }} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><Pick label="Which events" value={show} set={setShow} items={[["coming", "Coming"], ["past", "Past and cancelled"]]} /><button type="button" onClick={() => setF(blank())} className="min-h-12 rounded-full bg-[#5b3df5] px-6 font-bold text-white">+ Add an event</button></div>
      {!list.length ? <Card title={show === "past" ? "No past events yet" : "Add your first event"}><p className="text-[#5e6473]">{show === "past" ? "Events move here when they are over." : "It takes about 3 minutes. You can save it as a draft and publish later."}</p></Card> : null}
      {list.map((e) => { const [t, tone] = stateOf(e), live = !e.over && e.status !== "CANCELLED"; return (
        <section key={e.id} aria-label={e.title} className="rounded-3xl border border-[#e4e6f0] bg-white p-4 sm:p-5">
          <div className="flex gap-4"><img src={e.photo} alt="" className="size-24 shrink-0 rounded-2xl object-cover sm:size-28" /><div className="min-w-0"><div className="text-sm font-bold text-[#5b3df5]">{e.when}</div><h2 className="break-words text-lg font-extrabold leading-snug">{e.title}</h2><p className="text-sm text-[#5e6473]">{e.venueName}</p><div className="mt-2 flex flex-wrap items-center gap-2"><Chip tone={tone}>{t}</Chip><span className="text-sm tabular-nums"><b>{e.sold}</b> of {e.tickets} sold{e.money ? `, ${rs(e.money)}` : ""}</span></div></div></div>
          <ul className="mt-4 space-y-2">{e.types.map((x) => <li key={x.id} className="text-sm"><div className="flex justify-between gap-3"><span className="min-w-0 break-words font-semibold">{x.name}{x.admits > 1 ? `, ${x.admits} people` : ""}{tierState(x) ? <span className="ml-2 font-medium text-[#5e6473]">{tierState(x)}</span> : null}</span><span className="shrink-0 tabular-nums text-[#5e6473]">{x.price ? <>you get {rs(x.price)} · buyer pays {rs(x.buyerPays)}</> : "Free"}</span></div><div className="mt-1 flex items-center gap-2"><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#eef0f5]"><div className="h-full rounded-full bg-[#0f9d8a]" style={{ width: `${Math.min(100, (x.sold / x.tickets) * 100)}%` }} /></div><span className="w-20 text-right text-xs tabular-nums text-[#5e6473]">{x.sold} of {x.tickets}</span></div></li>)}</ul>
          {e.status !== "DRAFT" && o.powers.includes("insights") ? <dl className="mt-4 grid grid-cols-4 gap-1 rounded-2xl bg-[#f6f7fb] p-3 text-center">{([["Views", e.views.views], ["Visitors", e.views.visitors], ["Tapped Book", e.views.form], ["Sold", e.sold]] as const).map(([k, v]) => <div key={k} className="flex flex-col-reverse justify-end"><dt className="text-xs text-[#5e6473]">{k}</dt><dd className="text-lg font-extrabold tabular-nums">{v.toLocaleString("en-IN")}</dd></div>)}</dl> : null}
          <div className="mt-4 flex flex-wrap gap-2">
            {live && e.status !== "DRAFT" ? <><Share e={e} /><a href={eventUrl(e.slug)} target="_blank" rel="noopener" className={`${quiet} inline-flex items-center`}>See page</a></> : null}
            {e.status !== "CANCELLED" && e.status !== "DRAFT" ? <button type="button" className={quiet} onClick={() => go("door", e.id)}>Guest list</button> : null}
            {live ? <button type="button" className={e.status === "DRAFT" ? "min-h-11 rounded-full bg-[#5b3df5] px-5 text-sm font-bold text-white" : quiet} onClick={() => { setF(toForm(e, false)); window.scrollTo(0, 0); }}>{e.status === "DRAFT" ? (ok ? "Finish and publish" : "Change draft") : "Change"}</button> : null}
            <button type="button" className={quiet} onClick={() => { setF(toForm(e, true)); window.scrollTo(0, 0); }}>Copy to a new date</button>
            {live && e.status !== "DRAFT" ? <button type="button" className={quiet} onClick={() => setCodes(e)}>Discount codes{e.codes ? ` (${e.codes})` : ""}</button> : null}
            {live && (e.status === "PUBLISHED" || e.status === "PAUSED") ? <Small run={async () => { await call(api(org), { action: "pause", id: e.id, on: e.status === "PUBLISHED" }); await reload(); }}>{e.status === "PUBLISHED" ? "Pause sale" : "Start sale again"}</Small> : null}
            {e.status === "DRAFT" && owner ? <Small bad run={async () => { if (!window.confirm("Remove this draft?")) return; await call(api(org), { action: "cancel", id: e.id, reason: "Draft removed" }); await reload(); }}>Remove draft</Small> : null}
            {live && owner && e.status !== "DRAFT" ? <Small bad run={async () => { const reason = window.prompt(e.sold ? `${e.sold} tickets are sold. If you cancel, all buyers get a refund and you give back the ticket money. Why are you cancelling?` : "Why are you cancelling?"); if (!reason) return; await call(api(org), { action: "cancel", id: e.id, reason }); await reload(); }}>Cancel event</Small> : null}
          </div>
        </section>); })}
      {codes ? <Codes e={codes} org={org} close={() => { setCodes(null); void reload(); }} /> : null}
    </div>
  );
}
export function Small({ children, run, bad }: { children: string; run: () => Promise<void>; bad?: boolean }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  return <span className="inline-flex flex-col"><button type="button" disabled={busy} className={`${quiet} disabled:opacity-50 ${bad ? "text-[#a81f30]" : ""}`} onClick={async () => { setBusy(true); setErr(""); try { await run(); } catch (e) { setErr(e instanceof Error ? e.message : "Please try again."); } finally { setBusy(false); } }}>{busy ? "Please wait…" : children}</button>{err ? <span role="alert" className="mt-1 max-w-64 text-xs font-semibold text-[#c02636]">{err}</span> : null}</span>;
}
