"use client";

import { useEffect, useMemo, useState } from "react";
import { DIM_NAME, DIMS, type Dim, type Filter, MAX_DAYS, type Period } from "@/lib/insights/dims";
import { inputCls } from "@/components/market/ui";
import { Panel } from "./parts";

const DAY = 864e5, ist = (n = 0) => new Date(Date.now() + 330 * 6e4 + n * DAY).toISOString().slice(0, 10);
const nice = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const pill = (on: boolean) => `min-h-10 rounded-full px-3.5 text-sm font-bold ${on ? "bg-[#111319] text-white" : "border border-[#d9dce8] bg-white text-[#4a5060] hover:border-[#111319]"}`;
const Funnel = () => <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4" /></svg>;
export const FilterButton = ({ n, open }: { n: number; open: () => void }) => <button type="button" onClick={open} className={`inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-sm font-bold ${n ? "bg-[#f9e6fa] text-[#7f1285]" : "border border-[#d9dce8] bg-white"}`}><Funnel />Filters{n ? ` (${n})` : ""}</button>;
export const Active = ({ items, clear }: { items: { key: string; text: string; off: () => void }[]; clear: () => void }) => (items.length ? <div className="flex flex-wrap items-center gap-1.5">{items.map((i) => <button key={i.key} type="button" onClick={i.off} aria-label={`Remove ${i.text}`} className="inline-flex min-h-9 items-center gap-1.5 rounded-xl bg-[#f9e6fa] px-3 text-left text-sm font-semibold text-[#7f1285]">{i.text}<span aria-hidden className="text-base leading-none">×</span></button>)}<button type="button" onClick={clear} className="min-h-9 px-2 text-sm font-bold text-[#5e6473] underline">Clear all</button></div> : null);

// ---------- time ----------
const FIXED: [Period, string][] = [["today", "Today"], ["yesterday", "Yesterday"], ["week", "7 days"], ["month", "30 days"]];
export const periodName = (p: Period) => { const m = p.split(".."); return m.length === 2 ? (m[0] === m[1] ? nice(m[0]!) : `${nice(m[0]!)} to ${nice(m[1]!)}`) : FIXED.find(([k]) => k === p)?.[1] ?? p; };
/** Ready times and own dates, for every report. */
export function TimePick({ value, set, dark }: { value: Period; set: (p: Period) => void; dark?: boolean }) {
  const own = value.includes(".."), [open, setOpen] = useState(false), [a, setA] = useState(ist(-13)), [b, setB] = useState(ist());
  const quick: [string, string, string][] = [["Last 14 days", ist(-13), ist()], ["Last 60 days", ist(-59), ist()], ["This month", `${ist().slice(0, 8)}01`, ist()], ["Last weekend", ...weekend()]];
  void dark;
  return <><div role="group" aria-label="Time" className="flex flex-wrap gap-1.5">{FIXED.map(([k, n]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => set(k)} className={pill(value === k)}>{n}</button>)}<button type="button" aria-pressed={own} onClick={() => { if (own) { const [x = "", y = ""] = value.split(".."); setA(x); setB(y); } setOpen(true); }} className={pill(own)}>{own ? periodName(value) : "Own dates"}</button></div>
    {open ? <Panel title="Own dates" close={() => setOpen(false)}><div className="space-y-5"><div className="flex flex-wrap gap-2">{quick.map(([n, x, y]) => <button key={n} type="button" className={pill(a === x && b === y)} onClick={() => { setA(x); setB(y); }}>{n}</button>)}</div>
      <div className="grid grid-cols-2 gap-3"><label className="text-sm font-bold">From<input type="date" className={inputCls} value={a} min={ist(1 - MAX_DAYS)} max={ist()} onChange={(e) => setA(e.target.value)} /></label><label className="text-sm font-bold">To<input type="date" className={inputCls} value={b} min={a} max={ist()} onChange={(e) => setB(e.target.value)} /></label></div>
      <p className="text-sm text-[#5e6473]">Visitors are kept for {MAX_DAYS} days. For one day, choose the same date twice.</p>
      <button type="button" disabled={!a || !b} onClick={() => { set(`${a}..${b}`); setOpen(false); }} className="min-h-12 w-full rounded-full bg-[#a01aa6] font-bold text-white disabled:opacity-50">Show these dates</button></div></Panel> : null}</>;
}
function weekend(): [string, string] { const d = new Date(Date.now() + 330 * 6e4).getUTCDay(), back = d === 0 ? 7 : d; return [ist(-back - 1), ist(-back)]; }

// ---------- visitors ----------
const GROUPS: [string, Dim[]][] = [["Where they come from", ["channel", "source", "landing"]], ["Who they are", ["city", "who", "device", "os", "browser", "net"]], ["What they look at", ["event", "category", "organiser"]], ["When", ["weekday", "hour"]]];
/** Filters for the visitor reports. The server cuts the numbers; the choices come from the people of this time. */
export function VisitorFilter({ filter, set, options, hide = [] }: { filter: Filter; set: (f: Filter) => void; options?: Partial<Record<Dim, string[]>>; hide?: Dim[] }) {
  const [open, setOpen] = useState(false), on = DIMS.filter((d) => filter[d] && !hide.includes(d));
  return <><FilterButton n={on.length} open={() => setOpen(true)} />
    {open ? <Panel title="Filters" close={() => setOpen(false)}><div className="space-y-6">{GROUPS.map(([g, ds]) => { const l = ds.filter((d) => !hide.includes(d)); return l.length ? <fieldset key={g}><legend className="mb-2 font-extrabold">{g}</legend><div className="space-y-3">{l.map((d) => { const o = options?.[d] ?? [], all = filter[d] && !o.includes(filter[d]!) ? [filter[d]!, ...o] : o; return <label key={d} className="block text-sm font-bold">{DIM_NAME[d]}<select className={inputCls} value={filter[d] ?? ""} onChange={(e) => set({ ...filter, [d]: e.target.value || undefined })}><option value="">All</option>{all.map((x) => <option key={x}>{x}</option>)}</select></label>; })}</div></fieldset> : null; })}
      <div className="grid grid-cols-2 gap-2"><button type="button" onClick={() => set({})} className="min-h-12 rounded-full border border-[#d5d8e6] font-bold">Clear all</button><button type="button" onClick={() => setOpen(false)} className="min-h-12 rounded-full bg-[#a01aa6] font-bold text-white">Show</button></div></div></Panel> : null}</>;
}
export const FilterLine = ({ filter, set, hide = [] }: { filter: Filter; set: (f: Filter) => void; hide?: Dim[] }) => <Active items={DIMS.filter((d) => filter[d] && !hide.includes(d)).map((d) => ({ key: d, text: `${DIM_NAME[d]}: ${filter[d]}`, off: () => set({ ...filter, [d]: undefined }) }))} clear={() => set({})} />;

// ---------- any list ----------
export type Def<T> = { key: string; name: string } & (
  | { kind: "pick"; get: (r: T) => string | string[]; /** fixed order of the choices */ order?: string[] }
  | { kind: "date"; get: (r: T) => string | null; /** also ready times that lie ahead */ ahead?: boolean }
  | { kind: "clock"; get: (r: T) => string | null }
  | { kind: "money"; get: (r: T) => number });
type Val = { v?: string; a?: string; b?: string };
const CLOCK: [string, string, number, number][] = [["morning", "Morning, 5 AM to 12", 5, 12], ["day", "Afternoon, 12 to 5 PM", 12, 17], ["evening", "Evening, 5 to 9 PM", 17, 21], ["night", "Night, 9 PM to 5 AM", 21, 29]];
/** An ISO time or an Indian "2026-12-31T21:00" -> Indian day and hour. */
const local = (s: string) => (/Z$|[+-]\d\d:\d\d$/.test(s) ? new Date(Date.parse(s) + 330 * 6e4).toISOString() : s);
/** Filters for a list that is on the page already. Choices are found in the rows, so there is never an empty one. */
export function useFilters<T>(rows: T[], defs: Def<T>[], store?: string) {
  const [f, setF] = useState<Record<string, Val>>({}), [open, setOpen] = useState(false);
  useEffect(() => { if (!store) return; try { const s = JSON.parse(sessionStorage.getItem(`nlz_f_${store}`) ?? "{}") as Record<string, Val>; if (Object.keys(s).length) setF(s); } catch { /* private window */ } }, [store]);
  const put = (k: string, v: Val) => setF((o) => { const n = { ...o, [k]: v }; if (!v.v && !v.a && !v.b) delete n[k]; if (store) try { sessionStorage.setItem(`nlz_f_${store}`, JSON.stringify(n)); } catch { /* private window */ } return n; });
  const clear = () => { setF({}); if (store) try { sessionStorage.removeItem(`nlz_f_${store}`); } catch { /* private window */ } };
  const list = useMemo(() => rows.filter((r) => defs.every((d) => {
    const x = f[d.key]; if (!x) return true;
    if (d.kind === "pick") { const g = d.get(r); return !x.v || (Array.isArray(g) ? g.includes(x.v) : g === x.v); }
    if (d.kind === "money") { const n = d.get(r); return (!x.a || n >= Number(x.a)) && (!x.b || n <= Number(x.b)); }
    const s = d.get(r); if (!s) return false; const t = local(s);
    if (d.kind === "date") return (!x.a || t.slice(0, 10) >= x.a) && (!x.b || t.slice(0, 10) <= x.b);
    const c = CLOCK.find((y) => y[0] === x.v), h = Number(t.slice(11, 13)), k = h < 5 ? h + 24 : h; return !c || (k >= c[2] && k < c[3]);
  })), [rows, f]); // eslint-disable-line react-hooks/exhaustive-deps
  const count = Object.keys(f).filter((k) => defs.some((d) => d.key === k)).length;
  const text = (d: Def<T>, x: Val) => `${d.name}: ${d.kind === "date" ? (x.a && x.b ? (x.a === x.b ? nice(x.a) : `${nice(x.a)} to ${nice(x.b)}`) : x.a ? `from ${nice(x.a)}` : `until ${nice(x.b!)}`) : d.kind === "money" ? `₹${x.a || 0}${x.b ? ` to ₹${x.b}` : " and more"}` : d.kind === "clock" ? CLOCK.find((c) => c[0] === x.v)?.[1].split(",")[0] : x.v}`;
  const button = <FilterButton n={count} open={() => setOpen(true)} />, chips = <Active items={defs.filter((d) => f[d.key]).map((d) => ({ key: d.key, text: text(d, f[d.key]!), off: () => put(d.key, {}) }))} clear={clear} />;
  const panel = open ? <Panel title="Filters" close={() => setOpen(false)}><div className="space-y-5">{defs.map((d) => <One key={d.key} d={d} rows={rows} x={f[d.key] ?? {}} put={(v) => put(d.key, v)} />)}
    <div className="grid grid-cols-2 gap-2"><button type="button" onClick={clear} className="min-h-12 rounded-full border border-[#d5d8e6] font-bold">Clear all</button><button type="button" onClick={() => setOpen(false)} className="min-h-12 rounded-full bg-[#a01aa6] font-bold text-white">Show {list.length.toLocaleString("en-IN")}</button></div></div></Panel> : null;
  return { list, count, key: JSON.stringify(f), clear, put, value: f, bar: <div className="flex flex-wrap items-center gap-2">{button}{chips}{panel}</div> };
}
function One<T>({ d, rows, x, put }: { d: Def<T>; rows: T[]; x: Val; put: (v: Val) => void }) {
  const opts = useMemo(() => { if (d.kind !== "pick") return []; const m = new Map<string, number>(); for (const r of rows) for (const v of [d.get(r)].flat()) if (v) m.set(v, (m.get(v) ?? 0) + 1); return [...m].sort((a, b) => (d.order ? d.order.indexOf(a[0]) - d.order.indexOf(b[0]) : b[1] - a[1])); }, [d, rows]);
  if (d.kind === "pick") { if (opts.length < 2 && !x.v) return null; return opts.length <= 6 ? <fieldset><legend className="mb-1.5 text-sm font-bold">{d.name}</legend><div className="flex flex-wrap gap-1.5">{opts.map(([o, n]) => <button key={o} type="button" aria-pressed={x.v === o} onClick={() => put(x.v === o ? {} : { v: o })} className={pill(x.v === o)}>{o} <span className="font-medium opacity-70">{n}</span></button>)}</div></fieldset>
    : <label className="block text-sm font-bold">{d.name}<select className={inputCls} value={x.v ?? ""} onChange={(e) => put({ v: e.target.value })}><option value="">All</option>{opts.map(([o, n]) => <option key={o} value={o}>{o} ({n})</option>)}</select></label>; }
  if (d.kind === "clock") return <fieldset><legend className="mb-1.5 text-sm font-bold">{d.name}</legend><div className="flex flex-wrap gap-1.5">{CLOCK.map(([k, n]) => <button key={k} type="button" aria-pressed={x.v === k} onClick={() => put(x.v === k ? {} : { v: k })} className={pill(x.v === k)}>{n.split(",")[0]}</button>)}</div></fieldset>;
  if (d.kind === "money") return <fieldset><legend className="text-sm font-bold">{d.name}</legend><div className="grid grid-cols-2 gap-3"><input aria-label={`${d.name}, from`} placeholder="From ₹" inputMode="numeric" className={inputCls} value={x.a ?? ""} onChange={(e) => put({ ...x, a: e.target.value.replace(/\D/g, "") })} /><input aria-label={`${d.name}, to`} placeholder="To ₹" inputMode="numeric" className={inputCls} value={x.b ?? ""} onChange={(e) => put({ ...x, b: e.target.value.replace(/\D/g, "") })} /></div></fieldset>;
  const q: [string, string, string][] = d.ahead ? [["Today", ist(), ist()], ["Tomorrow", ist(1), ist(1)], ["Next 7 days", ist(), ist(6)], ["Next 30 days", ist(), ist(29)], ["Last 30 days", ist(-29), ist()]] : [["Today", ist(), ist()], ["Yesterday", ist(-1), ist(-1)], ["7 days", ist(-6), ist()], ["30 days", ist(-29), ist()]];
  return <fieldset><legend className="mb-1.5 text-sm font-bold">{d.name}</legend><div className="flex flex-wrap gap-1.5">{q.map(([n, a, b]) => <button key={n} type="button" aria-pressed={x.a === a && x.b === b} onClick={() => put(x.a === a && x.b === b ? {} : { a, b })} className={pill(x.a === a && x.b === b)}>{n}</button>)}</div><div className="mt-1 grid grid-cols-2 gap-3"><input type="date" aria-label={`${d.name}, from`} className={inputCls} value={x.a ?? ""} onChange={(e) => put({ ...x, a: e.target.value })} /><input type="date" aria-label={`${d.name}, to`} className={inputCls} value={x.b ?? ""} min={x.a} onChange={(e) => put({ ...x, b: e.target.value })} /></div></fieldset>;
}
