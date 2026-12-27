"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Box } from "@/components/market/ui";

export const ink = "text-[#5e6473]";
export function Card({ title, note, children, wide, action }: { title: string; note?: ReactNode; children: ReactNode; wide?: boolean; action?: ReactNode }) {
  return <section className={`@container min-w-0 rounded-3xl border border-[#e4e6f0] bg-white p-4 sm:p-5 ${wide ? "lg:col-span-2" : ""}`}><div className="mb-4 flex flex-wrap items-start justify-between gap-3"><div className="min-w-0 flex-[1_1_12rem]"><h2 className="text-base font-extrabold tracking-tight sm:text-lg">{title}</h2>{note ? <p className={`mt-0.5 text-sm ${ink}`}>{note}</p> : null}</div>{action}</div>{children}</section>;
}
export const Grid = ({ children }: { children: ReactNode }) => <div className="grid gap-4 lg:grid-cols-2">{children}</div>;
export function Pick<T extends string>({ items, value, set, label }: { items: readonly (readonly [T, string])[]; value: T; set: (v: T) => void; label: string }) {
  return <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">{items.map(([k, n]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => set(k)} className={`min-h-10 rounded-full px-3.5 text-sm font-bold ${value === k ? "bg-[#111319] text-white" : "border border-[#d9dce8] bg-white text-[#4a5060] hover:border-[#111319]"}`}>{n}</button>)}</div>;
}
export const Chip = ({ tone = "", children }: { tone?: "good" | "bad" | "wait" | "main" | ""; children: ReactNode }) => <span className={`inline-block rounded-xl px-2.5 py-1 text-xs font-bold leading-4 ${{ good: "bg-[#e3f7ec] text-[#0a6b3b]", bad: "bg-[#ffe6e8] text-[#a81f30]", wait: "bg-[#fff1d6] text-[#7a4f00]", main: "bg-[#ece8ff] text-[#4326d6]", "": "bg-[#eef0f5] text-[#4a5060]" }[tone]}`}>{children}</span>;

export interface Col<T> { name: string; get: (r: T) => ReactNode; sort?: (r: T) => number | string; /** the row's title */ main?: boolean; /** hidden in the small phone card */ big?: boolean; left?: boolean }
/**
 * A list that never scrolls sideways: columns on a computer, small cards on a phone. Shows a few rows first.
 */
export function List<T>({ rows, cols, id, step = 8, empty = "Nothing here yet.", open, search, first = 1 }: { rows: T[]; cols: Col<T>[]; id: (r: T) => string; step?: number; empty?: string; open?: (r: T) => void; search?: (r: T) => string; first?: number }) {
  const [n, setN] = useState(step), [by, setBy] = useState<{ i: number; up: boolean } | null>(null), [q, setQ] = useState("");
  const list = useMemo(() => {
    const w = q.trim().toLowerCase(), l = w && search ? rows.filter((r) => search(r).toLowerCase().includes(w)) : rows, f = by && cols[by.i]?.sort;
    return f ? [...l].sort((a, b) => { const x = f(a), y = f(b); return (x < y ? -1 : x > y ? 1 : 0) * (by.up ? 1 : -1); }) : l;
  }, [rows, q, by, cols, search]);
  const shown = list.slice(0, n), main = cols.find((c) => c.main) ?? cols[0]!, rest = cols.filter((c) => c !== main), can = cols.map((c, i) => [c, i] as const).filter(([c]) => c.sort && !c.main);
  const grid = { gridTemplateColumns: `minmax(0,${first + 1}fr) ${rest.map((c) => (c.left ? "minmax(0,1.4fr)" : "minmax(0,1fr)")).join(" ")}` };
  const press = (r: T) => (open ? { role: "button", tabIndex: 0, onClick: () => open(r), onKeyDown: (e: React.KeyboardEvent) => { if (e.key === "Enter") open(r); } } : {});
  return (
    <div className="@container">
      {(search && rows.length > step) || (can.length && rows.length > 3) ? <div className="mb-3 flex gap-2">{search && rows.length > step ? <input aria-label="Search" value={q} onChange={(e) => { setQ(e.target.value); setN(step); }} placeholder="Search" className="min-h-11 min-w-0 flex-1 rounded-xl border border-[#d5d8e6] bg-white px-3 text-base @2xl:max-w-xs" /> : null}{can.length ? <select aria-label="Order" value={by?.i ?? ""} onChange={(e) => setBy(e.target.value ? { i: Number(e.target.value), up: false } : null)} className="min-h-11 min-w-0 flex-1 rounded-xl border border-[#d5d8e6] bg-white px-3 text-base @2xl:hidden"><option value="">Sort by</option>{can.map(([c, i]) => <option key={c.name} value={i}>Most {c.name.toLowerCase()}</option>)}</select> : null}</div> : null}
      {!list.length ? <p className={`text-sm ${ink}`}>{q ? "No match." : empty}</p> : (<>
        <div className={`hidden gap-x-3 border-b border-[#e4e6f0] pb-2 text-xs font-bold @2xl:grid ${ink}`} style={grid}>{[main, ...rest].map((c) => { const i = cols.indexOf(c); return <button key={c.name} type="button" disabled={!c.sort} onClick={() => setBy((b) => ({ i, up: b?.i === i ? !b.up : false }))} className={`${c.main || c.left ? "text-left" : "text-right"} ${c.sort ? "hover:text-[#111319]" : "cursor-default"}`}>{c.name}{by?.i === i ? (by.up ? " ↑" : " ↓") : ""}</button>; })}</div>
        <ul className="divide-y divide-[#eef0f5]">{shown.map((r) => <li key={id(r)} {...press(r)} className={open ? "-mx-2 cursor-pointer rounded-xl px-2 hover:bg-[#f7f7fd]" : ""}>
          <div className="hidden items-center gap-x-3 py-2.5 text-sm @2xl:grid" style={grid}>{[main, ...rest].map((c) => <div key={c.name} className={`min-w-0 break-words ${c.main ? "font-bold" : c.left ? "" : "text-right tabular-nums"}`}>{c.get(r)}</div>)}</div>
          <div className="py-2.5 @2xl:hidden"><div className="break-words text-sm font-bold">{main.get(r)}</div><dl className="mt-1 flex flex-wrap items-baseline gap-x-3.5 gap-y-1 text-[13px]">{rest.filter((c) => !c.big).map((c) => <div key={c.name} className={`min-w-0 ${c.left ? "w-full" : ""}`}><dt className={c.left ? "sr-only" : `inline text-xs ${ink}`}>{c.name} </dt><dd className={`break-words tabular-nums ${c.left ? "" : "inline font-semibold"}`}>{c.get(r)}</dd></div>)}</dl></div>
        </li>)}</ul>
        {list.length > step ? <div className="mt-3 flex items-center justify-between gap-3 text-sm"><span className={ink}>{Math.min(n, list.length)} of {list.length.toLocaleString("en-IN")}</span><span className="flex gap-2">{n > step ? <button type="button" onClick={() => setN(step)} className="min-h-10 rounded-full px-3 font-bold text-[#5b3df5]">Show less</button> : null}{n < list.length ? <button type="button" onClick={() => setN(n + step * 2)} className="min-h-10 rounded-full border border-[#d5d8e6] px-4 font-bold">Show more</button> : null}</span></div> : null}
      </>)}
    </div>
  );
}

/** A panel over the page: from the right on a computer, from below on a phone. */
export function Panel({ title, close, children }: { title: ReactNode; close: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape") close(); }, was = document.activeElement as HTMLElement | null; document.addEventListener("keydown", k); document.body.style.overflow = "hidden"; box.current?.focus(); return () => { document.removeEventListener("keydown", k); document.body.style.overflow = ""; was?.focus?.(); }; }, [close]);
  return <div className="fixed inset-0 z-[80] flex items-end justify-end bg-black/45 lg:items-stretch" onClick={close}><div ref={box} tabIndex={-1} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()} className="flex max-h-[90dvh] w-full flex-col rounded-t-3xl bg-white outline-none lg:max-h-none lg:w-[440px] lg:rounded-none"><header className="flex items-start justify-between gap-3 border-b border-[#eef0f5] p-4"><div className="min-w-0 font-extrabold">{title}</div><button type="button" onClick={close} className="min-h-10 shrink-0 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">Close</button></header><div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div></div></div>;
}

export type State = "load" | "login" | "closed" | "ok" | "error";
/** When somebody last touched the page. An admin page left open must not keep the database awake. */
let touched = Date.now(); const REST = 5 * 60_000;
if (typeof window !== "undefined") for (const e of ["pointerdown", "keydown", "scroll", "pointermove"]) window.addEventListener(e, () => { const rested = Date.now() - touched > REST; touched = Date.now(); if (rested) window.dispatchEvent(new Event("nz-awake")); }, { passive: true });
/** Reads one address, keeps the last answer on screen while it reads again. Rests after 5 minutes without a touch, and reads at once when somebody is back. */
export function useData<T>(url: string | null, key?: string, every?: number): { data: T | null; state: State; reload: () => Promise<void> } {
  const [data, setData] = useState<T | null>(null), [state, setState] = useState<State>("load"), live = useRef(url);
  const reload = useCallback(async () => {
    if (!url) return;
    try {
      const r = await fetch(url, { cache: "no-store", headers: key ? { "x-stats-key": key } : {} });
      if (live.current !== url) return;
      if (r.status === 401) return setState("login"); if (r.status === 403) return setState("closed"); if (!r.ok) throw new Error();
      const j = (await r.json()) as T; if (live.current !== url) return; setData(j); setState("ok");
    } catch { if (live.current === url) setState((s) => (s === "ok" ? s : "error")); }
  }, [url, key]);
  useEffect(() => { live.current = url; void reload(); if (!every) return; const back = () => void reload(), t = setInterval(() => { if (!document.hidden && Date.now() - touched < REST) void reload(); }, every); window.addEventListener("nz-awake", back); return () => { clearInterval(t); window.removeEventListener("nz-awake", back); }; }, [url, reload, every]);
  return { data, state, reload };
}
export function Wait({ state, reload }: { state: State; reload: () => Promise<void> }) {
  if (state === "closed") return <Box title="Not open for your role"><p className="text-sm">Ask the super admin to give you this power.</p></Box>;
  if (state === "error") return <Box title="This could not be read"><button type="button" onClick={() => void reload()} className="min-h-11 rounded-full bg-[#5b3df5] px-5 font-bold text-white">Try again</button></Box>;
  return <div className="space-y-4" aria-busy="true"><div className="h-28 animate-pulse rounded-3xl bg-[#e9ebf4]" /><div className="h-64 animate-pulse rounded-3xl bg-[#e9ebf4]" /></div>;
}
