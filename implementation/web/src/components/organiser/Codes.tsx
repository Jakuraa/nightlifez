"use client";

import { useState } from "react";
import { call, Field, Go, inputCls, rs } from "@/components/market/ui";
import { Panel, Pick, useData, Wait } from "@/components/admin/parts";
import type { CodeRow } from "@/lib/marketplace/events";
import { CopyButton } from "./Share";
import { api, eventUrl, type Ev } from "./types";

/** Discount codes of one event: percent or rupees, how often, until when, and what they brought. */
export function Codes({ e, org, close }: { e: Ev; org: string; close: () => void }) {
  const { data, state, reload } = useData<{ codes: CodeRow[] }>(api(org, `view=codes&event=${e.id}`)), hidden = e.types.filter((t) => t.hidden), none = { code: "", kind: "P" as "P" | "R", value: "", max: "", until: "", types: [] as string[] };
  const [f, setF] = useState(none), low = Math.min(...e.types.filter((t) => t.price).map((t) => t.price)), v = Number(f.value) || 0, left = f.kind === "P" ? low - Math.round((low * v) / 100) : Math.max(0, low - v);
  return (
    <Panel title={<>Discount codes<span className="block text-sm font-medium text-[#5e6473]">{e.title}</span></>} close={close}>
      <div className="space-y-4">
        <div className="space-y-3 rounded-2xl bg-[#f6f7fb] p-4">
          <Field label="New code"><input className={`${inputCls} uppercase`} maxLength={20} value={f.code} placeholder="FRIENDS20" onChange={(x) => setF({ ...f, code: x.target.value.toUpperCase().replace(/[^A-Z0-9_-]/g, "") })} /></Field>
          <div className="flex items-end gap-3"><div className="flex-1"><Field label="Discount on one ticket"><input className={inputCls} inputMode="numeric" value={f.value} onChange={(x) => setF({ ...f, value: x.target.value.replace(/\D/g, "") })} /></Field></div><Pick label="Kind of discount" value={f.kind} set={(kind) => setF({ ...f, kind })} items={[["P", "%"], ["R", "₹"]]} /></div>
          <div className="grid grid-cols-2 gap-3"><Field label="How many bookings" hint="Empty: no limit"><input className={inputCls} inputMode="numeric" value={f.max} onChange={(x) => setF({ ...f, max: x.target.value.replace(/\D/g, "") })} /></Field><Field label="Works until" hint="Empty: always"><input type="datetime-local" className={inputCls} value={f.until} onChange={(x) => setF({ ...f, until: x.target.value })} /></Field></div>
          {e.types.length > 1 ? <div><p className="text-sm font-bold">For which tickets?</p><div className="mt-2 flex flex-wrap gap-2">{e.types.map((t) => { const on = f.types.includes(t.id); return <button key={t.id} type="button" aria-pressed={on} onClick={() => setF({ ...f, types: on ? f.types.filter((x) => x !== t.id) : [...f.types, t.id] })} className={`min-h-10 rounded-full px-3.5 text-sm font-bold ${on ? "bg-[#111319] text-white" : "border border-[#d9dce8] bg-white"}`}>{t.name}{t.hidden ? " (hidden)" : ""}</button>; })}</div><p className="mt-1 text-xs text-[#5e6473]">None chosen: all tickets{hidden.length ? ", also the hidden ones" : ""}.</p></div> : null}
          {v > 0 && Number.isFinite(low) ? <p className="text-sm">A {rs(low)} ticket brings you <b>{rs(left)}</b> with this code.</p> : null}
          <Go run={async () => { await call(api(org), { action: "code", eventId: e.id, ...f, value: v }); setF(none); await reload(); return "The code works within a minute."; }}>Make code</Go>
        </div>
        {!data ? <Wait state={state} reload={reload} /> : !data.codes.length ? <p className="text-sm text-[#5e6473]">No codes yet.</p> : <ul className="space-y-3">{data.codes.map((c) => <li key={c.id} className="rounded-2xl border border-[#e4e6f0] p-4"><div className="flex items-baseline justify-between gap-3"><b className="text-lg">{c.code}</b><span className="font-bold">{c.value ? `${c.kind === "P" ? `${c.value}%` : rs(c.value)} off` : "Opens hidden ticket"}</span></div><p className="mt-1 text-sm text-[#5e6473]">{c.used}{c.max ? ` of ${c.max}` : ""} bookings, {c.tickets} tickets, {rs(c.sales)} for you{c.off ? `, ${rs(c.off)} discount given` : ""}{c.until ? `. Until ${c.until.replace("T", ", ")}` : ""}</p><div className="mt-3 flex flex-wrap gap-2"><CopyButton text={`${eventUrl(e.slug)}?code=${c.code}`}>Copy link with code</CopyButton><button type="button" className="min-h-11 px-2 text-sm font-bold text-[#a81f30]" onClick={async () => { if (!window.confirm(`Delete ${c.code}? Tickets already booked stay valid.`)) return; await call(api(org), { action: "codeOff", id: c.id }); await reload(); }}>Delete</button></div></li>)}</ul>}
      </div>
    </Panel>
  );
}
