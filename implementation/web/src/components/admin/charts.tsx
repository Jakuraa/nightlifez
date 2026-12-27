"use client";

import React, { useEffect, useId, useRef, useState, type ReactNode } from "react";

/** Chart colours, checked for colour-blind readers: violet, teal, orange, blue, rose, olive. Always in this order. */
export const C = ["#5b3df5", "#0f9d8a", "#e0662f", "#2f7fd6", "#c23a7a", "#8a7a12"] as const;
const REST = "#a3a8b8";
export const num = (n: number) => n.toLocaleString("en-IN");
export const pct = (a: number, b: number) => (b ? (a && a / b < 0.01 ? "<1%" : `${Math.round((a / b) * 100)}%`) : "–");
const nice = (m: number) => { if (m <= 4) return 4; const p = 10 ** Math.floor(Math.log10(m)), x = m / p; return (x <= 1 ? 1 : x <= 2 ? 2 : x <= 4 ? 4 : x <= 6 ? 6 : x <= 8 ? 8 : 10) * p; };

export function Key({ items }: { items: { name: string; color: string }[] }) {
  return <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#5e6473]">{items.map((i) => <span key={i.name} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: i.color }} />{i.name}</span>)}</div>;
}

export interface Series { name: string; values: number[]; format?: (n: number) => string; /** the time before: a thin grey dashed line */ faint?: boolean }
/** Lines over time. Touch or move over it to read a moment. */
export function Lines({ labels, series, height = 190 }: { labels: string[]; series: Series[]; height?: number }) {
  const [at, setAt] = useState<number | null>(null), box = useRef<HTMLDivElement>(null), id = useId();
  const [W, setW] = useState(340);
  useEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(() => setW(Math.max(240, Math.round(el.clientWidth)))); o.observe(el); return () => o.disconnect(); }, []);
  const H = height, L = series[0]?.format ? 48 : 34, R = 10, T = 10, B = 24, max = nice(Math.max(1, ...series.flatMap((s) => s.values))), n = labels.length;
  const x = (i: number) => (n < 2 ? (L + W - R) / 2 : L + (i / (n - 1)) * (W - L - R)), y = (v: number) => T + (1 - v / max) * (H - T - B);
  const move = (e: React.PointerEvent) => { const r = box.current!.getBoundingClientRect(), p = ((e.clientX - r.left) / r.width) * W; setAt(Math.max(0, Math.min(n - 1, Math.round(((p - L) / (W - L - R)) * (n - 1) || 0)))); };
  const every = Math.max(1, Math.ceil(n / Math.max(3, Math.floor(W / 95))));
  return (
    <div>
      {series.length > 1 ? <Key items={series.map((s, i) => ({ name: s.name, color: s.faint ? "#8d93a5" : C[i]! }))} /> : null}
      <div ref={box} className="relative touch-pan-y select-none" onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
        <svg viewBox={`0 0 ${W} ${H}`} className="block w-full" role="img" aria-labelledby={id}>
          <title id={id}>{series.map((s) => `${s.name}: ${labels.map((l, i) => `${l} ${s.values[i]}`).join(", ")}`).join(". ")}</title>
          {[0, 0.5, 1].map((g) => <g key={g}><line x1={L} x2={W - R} y1={y(max * g)} y2={y(max * g)} stroke="#eceef5" /><text x={L - 6} y={y(max * g) + 4} textAnchor="end" fontSize="12" fill="#5e6473">{(series[0]?.format ?? num)(max * g)}</text></g>)}
          {labels.map((l, i) => (i % every === 0 && (n - 1 - i >= every / 2 || i === n - 1)) || i === n - 1 ? <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? "start" : i === n - 1 ? "end" : "middle"} fontSize="12" fill="#5e6473">{l}</text> : null)}
          {series.map((s, k) => { const pts = s.values.map((v, i) => `${x(i)},${y(v)}`).join(" "); return <g key={s.name}>{k === 0 && n > 1 ? <polygon points={`${x(0)},${y(0)} ${pts} ${x(n - 1)},${y(0)}`} fill={C[0]} opacity=".1" /> : null}{n > 1 ? <polyline points={pts} fill="none" stroke={s.faint ? "#8d93a5" : C[k]} strokeWidth={s.faint ? 1.5 : 2.5} strokeDasharray={s.faint ? "4 4" : undefined} strokeLinejoin="round" strokeLinecap="round" /> : null}{n < 2 || at !== null ? <circle cx={x(at ?? 0)} cy={y(s.values[at ?? 0] ?? 0)} r="5" fill={s.faint ? "#8d93a5" : C[k]} stroke="#fff" strokeWidth="2" /> : null}</g>; })}
          {at !== null ? <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} stroke="#9aa0b0" strokeWidth="1" /> : null}
        </svg>
        {at !== null ? <div className="pointer-events-none absolute top-0 z-10 min-w-32 rounded-xl bg-[#111319] px-3 py-2 text-xs text-white shadow-lg" style={{ left: `${Math.min(68, Math.max(2, (x(at) / W) * 100 - 14))}%` }}><b>{labels[at]}</b>{series.map((s, k) => <div key={s.name} className="mt-0.5 flex items-center justify-between gap-3"><span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-sm" style={{ background: s.faint ? "#b9bdcb" : C[k] }} />{s.name}</span><b className="tabular-nums">{(s.format ?? num)(s.values[at] ?? 0)}</b></div>)}</div> : null}
      </div>
    </div>
  );
}

export interface Bar { name: string; value: number; note?: string; more?: string }
/** Ranked bars. One number at the end; the small note explains it. */
export function Bars({ rows, format = num, color = C[0], max, empty = "Nothing yet." }: { rows: Bar[]; format?: (n: number) => string; color?: string; max?: number; empty?: string }) {
  const top = max ?? Math.max(1, ...rows.map((r) => r.value));
  if (!rows.some((r) => r.value)) return <p className="text-sm text-[#5e6473]">{empty}</p>;
  return <ul className="space-y-3">{rows.map((r) => <li key={r.name} title={r.more ?? `${r.name}: ${format(r.value)}`}><div className="mb-1 flex items-baseline justify-between gap-3 text-sm"><span className="min-w-0 break-words font-semibold leading-tight">{r.name}</span><span className="shrink-0 tabular-nums"><b>{format(r.value)}</b>{r.note ? <span className="ml-1.5 text-xs text-[#5e6473]">{r.note}</span> : null}</span></div><div className="h-2 rounded-r-full bg-[#f1f2f8]"><div className="h-2 rounded-r-full" style={{ width: `${Math.max(r.value ? 1.5 : 0, (r.value / top) * 100)}%`, background: color }} /></div></li>)}</ul>;
}

/** The way to the ticket: each step with the people who are left, and how many went away before it. */
export function Funnel({ steps, worst }: { steps: { key: string; name: string; people: number }[]; worst?: string }) {
  const all = steps[0]?.people ?? 0;
  return (
    <ol>{steps.map((s, i) => {
      const before = steps[i - 1]?.people ?? 0, lost = i ? before - s.people : 0;
      return (
        <li key={s.key}>
          {i ? <div className={`flex items-center gap-2 py-1 pl-3 text-xs ${s.key === worst ? "font-bold text-[#b42335]" : "text-[#5e6473]"}`}><span aria-hidden="true">↓</span>{lost > 0 ? `${num(lost)} left here (${pct(lost, before)})` : before ? "nobody left here" : "–"}{s.key === worst ? " · biggest loss" : ""}</div> : null}
          <div className="relative overflow-hidden rounded-xl bg-[#f3f3fa]"><div aria-hidden="true" className="absolute inset-y-0 left-0 rounded-r" style={{ width: `${all ? Math.max(s.people ? 1.5 : 0, (s.people / all) * 100) : 0}%`, background: i === steps.length - 1 ? "#a5e3c0" : "#cfc6ff" }} /><div className="relative flex items-center justify-between gap-3 px-3 py-2.5 text-sm"><span className="font-semibold">{s.name}</span><span className="tabular-nums"><b className="text-base">{num(s.people)}</b>{i ? <span className="ml-2 inline-block w-9 text-right text-xs text-[#5e6473]">{pct(s.people, all)}</span> : null}</span></div></div>
        </li>
      );
    })}</ol>
  );
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], hour = (h: number) => `${h % 12 || 12} ${h < 12 ? "AM" : "PM"}`;
/** Busy hours of the week. Tap a square to read it. */
export function Heat({ grid }: { grid: number[][] }) {
  const max = Math.max(1, ...grid.flat()), [at, setAt] = useState<[number, number] | null>(null);
  let best: [number, number] = [0, 0]; grid.forEach((r, d) => r.forEach((v, h) => { if (v > grid[best[0]]![best[1]]!) best = [d, h]; }));
  const [d, h] = at ?? best, v = grid[d]![h]!;
  return (
    <div>
      <p className="mb-3 text-sm" role="status">{grid.flat().some(Boolean) ? <>{at ? "" : "Busiest: "}<b>{DAYS[d]}, {hour(h)} to {hour((h + 1) % 24)}</b> · {num(v)} {v === 1 ? "visitor" : "visitors"}</> : "No visitors in this time."}</p>
      <div className="grid gap-[2px]" style={{ gridTemplateColumns: "2rem repeat(24, minmax(0, 1fr))" }} onPointerLeave={() => setAt(null)}>
        {grid.map((r, i) => [<span key={`n${i}`} className="self-center text-[11px] text-[#5e6473]">{DAYS[i]}</span>, ...r.map((n, k) => <button key={`${i}-${k}`} type="button" aria-label={`${DAYS[i]} ${hour(k)}: ${n} visitors`} onPointerEnter={() => setAt([i, k])} onClick={() => setAt([i, k])} className="aspect-square rounded-[3px] outline-offset-1 sm:aspect-[5/4]" style={{ background: n ? `color-mix(in srgb, #4326d6 ${Math.round(12 + (n / max) * 88)}%, #fff)` : "#f1f2f8", outline: at?.[0] === i && at[1] === k ? "2px solid #111319" : undefined }} />)])}
        <span />{[0, 6, 12, 18].map((k) => <span key={k} className="col-span-6 pt-1 text-[11px] text-[#5e6473]">{hour(k)}</span>)}
      </div>
    </div>
  );
}

/** Parts of a whole in one bar. At most four parts; the list below has every number. */
export function Split({ parts }: { parts: { name: string; value: number }[] }) {
  const all = parts.reduce((a, p) => a + p.value, 0), show = parts.filter((p) => p.value).slice(0, 4), rest = all - show.reduce((a, p) => a + p.value, 0);
  if (!all) return <p className="text-sm text-[#5e6473]">Nothing yet.</p>;
  const list = [...show.map((p, i) => ({ ...p, color: C[i] as string })), ...(rest ? [{ name: "Others", value: rest, color: "#a3a8b8" }] : [])];
  return <div><div className="flex h-4 gap-[2px]" aria-hidden="true">{list.map((p, i) => <div key={p.name} title={`${p.name}: ${num(p.value)}`} className={`${i ? "" : "rounded-l"} ${i === list.length - 1 ? "rounded-r" : ""}`} style={{ width: `${(p.value / all) * 100}%`, background: p.color, minWidth: 3 }} />)}</div><ul className="mt-3 space-y-1.5 text-sm">{list.map((p) => <li key={p.name} className="flex items-center justify-between gap-3"><span className="inline-flex items-center gap-2"><span className="size-2.5 shrink-0 rounded-sm" style={{ background: p.color }} />{p.name}</span><span className="tabular-nums"><b>{num(p.value)}</b><span className="ml-2 inline-block w-9 text-right text-xs text-[#5e6473]">{pct(p.value, all)}</span></span></li>)}</ul></div>;
}

export function Tile({ label, value, now, then, vs, sub, onClick }: { label: string; value: string; now?: number; then?: number; vs?: string; sub?: ReactNode; onClick?: () => void }) {
  const d = now !== undefined && then !== undefined ? now - then : null, T = onClick ? "button" : "div";
  return <T {...(onClick ? { type: "button" as const, onClick } : {})} className={`rounded-2xl border border-[#e4e6f0] bg-white p-4 text-left ${onClick ? "hover:border-[#5b3df5]" : ""}`}><div className="text-sm text-[#5e6473]">{label}</div><div className="mt-0.5 text-2xl font-extrabold tabular-nums tracking-tight sm:text-[28px] sm:leading-9">{value}</div>{d !== null ? <div className="mt-0.5 text-xs text-[#5e6473]"><b className={d > 0 ? "text-[#0a7a43]" : d < 0 ? "text-[#b42335]" : ""}>{d > 0 ? `▲ ${num(d)}` : d < 0 ? `▼ ${num(-d)}` : "same"}</b> vs {vs}</div> : null}{sub ? <div className="mt-0.5 text-xs text-[#5e6473]">{sub}</div> : null}</T>;
}

/** Parts of a whole as a ring. Five parts and "Others"; the list next to it has every number. Tap a part or its line. */
export function Donut({ parts, label, format = num, pick }: { parts: { name: string; value: number }[]; label: string; format?: (n: number) => string; pick?: (name: string) => void }) {
  const [at, setAt] = useState<number | null>(null), all = parts.reduce((a, p) => a + p.value, 0), top = parts.filter((p) => p.value).slice(0, 5), rest = all - top.reduce((a, p) => a + p.value, 0);
  if (!all) return <p className="text-sm text-[#5e6473]">Nothing yet.</p>;
  const list = [...top.map((p, i) => ({ ...p, color: C[i] as string })), ...(rest > 0 ? [{ name: "Others", value: rest, color: REST }] : [])], R = 54, L = 2 * Math.PI * R, gap = list.length > 1 ? 3 : 0;
  let from = 0; const now = at === null ? null : list[at];
  return (
    <div className="flex flex-col items-center gap-5 @md:flex-row" onPointerLeave={() => setAt(null)}>
      <svg viewBox="0 0 140 140" className="size-40 shrink-0" role="img" aria-label={`${label}: ${list.map((p) => `${p.name} ${pct(p.value, all)}`).join(", ")}`}>
        <g transform="rotate(-90 70 70)">{list.map((p, i) => { const len = (p.value / all) * L, seg = <circle key={p.name} cx="70" cy="70" r={R} fill="none" stroke={p.color} strokeWidth={at === i ? 24 : 19} strokeDasharray={`${Math.max(1.5, len - gap)} ${L}`} strokeDashoffset={-from} opacity={at === null || at === i ? 1 : 0.35} onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)} />; from += len; return seg; })}</g>
        <text x="70" y="68" textAnchor="middle" fontSize="20" fontWeight="800" fill="#111319">{now ? pct(now.value, all) : format(all)}</text>
        <text x="70" y="84" textAnchor="middle" fontSize="10" fill="#5e6473">{(now ? now.name : label).slice(0, 16)}</text>
      </svg>
      <ul className="w-full min-w-0 space-y-0.5 text-sm">{list.map((p, i) => <li key={p.name}><button type="button" disabled={!pick || p.name === "Others"} onPointerEnter={() => setAt(i)} onClick={() => pick?.(p.name)} className="flex min-h-8 w-full items-center justify-between gap-3 rounded-lg px-1.5 text-left enabled:hover:bg-[#f6f7fb]"><span className="inline-flex min-w-0 items-center gap-2"><span className="size-2.5 shrink-0 rounded-sm" style={{ background: p.color }} /><span className="break-words">{p.name}</span></span><span className="shrink-0 tabular-nums"><b>{format(p.value)}</b><span className="ml-2 inline-block w-9 text-right text-xs text-[#5e6473]">{pct(p.value, all)}</span></span></button></li>)}</ul>
    </div>
  );
}

/** Upright bars, for hours, days and minutes. Touch one to read it. */
export function Columns({ rows, format = num, color = C[0], height = 150, unit = "", still }: { rows: { name: string; value: number }[]; format?: (n: number) => string; color?: string; height?: number; unit?: string; /** no sentence above */ still?: boolean }) {
  const [at, setAt] = useState<number | null>(null), max = Math.max(1, ...rows.map((r) => r.value)), best = rows.reduce((b, r, i) => (r.value > rows[b]!.value ? i : b), 0), i = at ?? best, every = Math.max(1, Math.ceil(rows.length / 8));
  if (!rows.some((r) => r.value)) return <p className="text-sm text-[#5e6473]">Nothing yet.</p>;
  return (
    <div onPointerLeave={() => setAt(null)}>
      {still && at === null ? <p className="mb-3 text-sm text-[#5e6473]">Touch a bar to read it.</p> : <p className="mb-3 text-sm" role="status">{at === null ? "Most: " : ""}<b>{rows[i]!.name}</b> · {format(rows[i]!.value)}{unit ? ` ${unit}` : ""}</p>}
      <div className="flex items-end gap-[2px] border-b border-[#d9dce8]" style={{ height }}>{rows.map((r, k) => <button key={r.name + k} type="button" aria-label={`${r.name}: ${format(r.value)} ${unit}`} onPointerEnter={() => setAt(k)} onClick={() => setAt(k)} onFocus={() => setAt(k)} className="flex h-full min-w-0 flex-1 items-end justify-center"><span className="block w-full max-w-9 rounded-t" style={{ height: `${r.value ? Math.max(1.5, (r.value / max) * 100) : 0}%`, background: color, opacity: at === null || at === k ? 1 : 0.45 }} /></button>)}</div>
      <div className="mt-1 flex gap-[2px] text-[11px] text-[#5e6473]" aria-hidden>{rows.map((r, k) => <span key={r.name + k} className="min-w-0 flex-1 overflow-visible whitespace-nowrap text-center">{k % every === 0 ? r.name : ""}</span>)}</div>
    </div>
  );
}

/** Who came back: one line for each day, darker = more people. */
export function Cohort({ rows }: { rows: { day: string; size: number; back: (number | null)[] }[] }) {
  if (!rows.length) return <p className="text-sm text-[#5e6473]">Needs at least 3 days. Choose 7 days or more.</p>;
  const show = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }), total = [0, 1, 2, 3, 4, 5, 6].map((i) => { const l = rows.filter((r) => r.back[i] !== null); return { back: l.reduce((a, r) => a + (r.back[i] ?? 0), 0), size: l.reduce((a, r) => a + r.size, 0) }; });
  const cell = (n: number | null, size: number, strong = false) => { const v = n === null || !size ? null : n / size; return <td className={`h-9 rounded-md text-center text-xs tabular-nums ${strong ? "font-bold" : ""}`} style={{ background: v === null ? "transparent" : v ? `color-mix(in srgb, #4326d6 ${Math.round(10 + Math.min(1, v / 0.3) * 60)}%, #fff)` : "#f6f7fb", color: v !== null && v > 0.18 ? "#fff" : "#111319" }}>{v === null ? "" : v ? `${(v * 100).toFixed(v < 0.1 ? 1 : 0)}%` : "0"}</td>; };
  return <div className="overflow-x-auto"><table className="w-full min-w-[34rem] border-separate border-spacing-[2px] text-sm"><thead><tr className="text-xs text-[#5e6473]"><th scope="col" className="text-left font-semibold">First visit</th><th scope="col" className="px-2 text-right font-semibold">New people</th>{[1, 2, 3, 4, 5, 6, 7].map((n) => <th key={n} scope="col" className="font-semibold">{n === 1 ? "Next day" : `Day ${n}`}</th>)}</tr></thead><tbody><tr><th scope="row" className="text-left">All</th><td className="px-2 text-right font-bold tabular-nums">{num(rows.reduce((a, r) => a + r.size, 0))}</td>{total.map((t, i) => <React.Fragment key={i}>{cell(t.size ? t.back : null, t.size, true)}</React.Fragment>)}</tr>{rows.map((r) => <tr key={r.day}><th scope="row" className="whitespace-nowrap text-left font-medium">{show(r.day)}</th><td className="px-2 text-right tabular-nums">{num(r.size)}</td>{r.back.map((n, i) => <React.Fragment key={i}>{cell(n, r.size)}</React.Fragment>)}</tr>)}</tbody></table></div>;
}
