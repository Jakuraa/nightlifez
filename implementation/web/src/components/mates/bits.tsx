"use client";

import { useEffect, useState, type ReactNode } from "react";
import { call, Go, inputCls } from "@/components/market/ui";
import { Panel } from "@/components/ui/Panel";
import { track } from "@/lib/insights/track";
import { type HostId, HOSTS, noTaste, type Taste } from "@/lib/mates/host";
import type { PersonCard } from "@/lib/mates/mates";
import { OPENERS, type Pick, VIBES } from "@/lib/mates/words";

export const API = "/api/market/mates", box = "rounded-3xl border border-[#e4e6f0] bg-white p-4 sm:p-5", soft = "inline-flex min-h-11 items-center justify-center rounded-full border border-[#d5d8e6] bg-white px-4 text-sm font-bold", dark = "inline-flex min-h-11 items-center justify-center rounded-full bg-[#111319] px-4 text-sm font-bold text-white disabled:opacity-50", main = "inline-flex min-h-12 items-center justify-center rounded-full nlz-rgb px-6 font-bold text-white disabled:opacity-60";
export type Todo = { do: "going"; e: string } | { do: "people"; e: string } | { do: "lounge" } | null;
export interface Kept { host: HostId | ""; taste: Taste; step: number; todo: Todo }
const KEY = "nlz_mates";
export const kept = (): Kept => { const d: Kept = { host: "", taste: noTaste(), step: 0, todo: null }; try { const k = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Kept>, t = k.taste ?? {}; return { ...d, ...k, host: k.host === "maya" || k.host === "kabir" ? k.host : "", taste: { ...d.taste, ...t } }; } catch { return d; } };
export const keep = (x: Partial<Kept>) => { try { localStorage.setItem(KEY, JSON.stringify({ ...kept(), ...x })); } catch { /* private window */ } };
export async function read<T>(q: string): Promise<{ status: number; data: T | null; error: string }> { try { const r = await fetch(`${API}?${q}`, { cache: "no-store" }), j = (await r.json().catch(() => null)) as (T & { error?: string }) | null; return { status: r.status, data: r.ok ? j : null, error: j?.error ?? "" }; } catch { return { status: 0, data: null, error: "No internet right now." }; } }
export const rupee = (n: number) => (n ? `₹${n.toLocaleString("en-IN")}` : "Free");

/** The two bots are drawn, on purpose: nobody should take them for a guest. */
export function HostFace({ id, size = "size-10" }: { id: HostId; size?: string }) {
  const h = HOSTS[id], girl = id === "maya"; return <svg viewBox="0 0 80 80" aria-hidden className={`${size} shrink-0 rounded-full`}><defs><linearGradient id={`nlz-${id}`} x1="0" y1="0" x2="1" y2="1"><stop stopColor={h.from} /><stop offset="1" stopColor={h.to} /></linearGradient></defs><rect width="80" height="80" fill={`url(#nlz-${id})`} />
    {girl ? <path d="M18 80V40a22 22 0 0144 0v40z" fill="#1c1430" /> : null}<path d="M22 80c0-13 8-18 18-18s18 5 18 18z" fill={girl ? "#fff" : "#111319"} /><circle cx="40" cy="42" r="16" fill={girl ? "#d99a6c" : "#c68453"} />{girl ? <path d="M23 42c0-14 8-20 17-20s17 6 17 20c-6-3-9-8-11-12-4 7-14 11-23 12z" fill="#1c1430" /> : <path d="M23 40c-1-13 7-19 17-19s19 5 17 19c-2-5-4-8-7-10-7 3-16 2-21 0-3 2-5 5-6 10z" fill="#16181f" />}
    <circle cx="34" cy="43" r="2" fill="#111319" /><circle cx="46" cy="43" r="2" fill="#111319" /><path d="M34 50q6 5 12 0" fill="none" stroke="#111319" strokeWidth="2" strokeLinecap="round" />{girl ? null : <path d="M25 41a15 15 0 0130 0" fill="none" stroke="#fff" strokeWidth="0" />}</svg>;
}
const TONES = ["#1f4fe0,#28c7c0", "#e5203a,#ff9d3a", "#8b2be2,#e85fb0", "#0a7a43,#8fd14f", "#c2410c,#ffc93a", "#0f4c81,#7ab8ff"];
/** A real person: the photo, or the first letter. */
export function Face({ name, pid, photo, size = "size-12", here }: { name: string; pid: string; photo: boolean; size?: string; here?: boolean }) { const n = [...(pid || name)].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7); return <span className="relative shrink-0"><span aria-hidden className={`${size} grid place-items-center overflow-hidden rounded-full text-lg font-extrabold text-white`} style={{ background: `linear-gradient(140deg, ${TONES[n % TONES.length]})` }}>{photo ? <img src={`${API}?photo=${pid}`} alt="" className="size-full object-cover" /> : [...name][0]?.toUpperCase()}</span>{here ? <span title="Here now" className="absolute bottom-0 right-0 size-3.5 rounded-full border-2 border-white bg-[#00a84a]" /> : null}</span>; }
export const Tag = ({ children, tone = "bg-[#f1f5ff] text-[#173bb0]" }: { children: ReactNode; tone?: string }) => <span className={`inline-block rounded-lg px-2 py-0.5 text-xs font-bold ${tone}`}>{children}</span>;

export function NightCard({ e, children }: { e: Pick; children?: ReactNode }) { return <div className="overflow-hidden rounded-3xl border border-[#e4e6f0] bg-white"><a href={`/events/${e.slug}`} className="flex gap-3 p-3">{e.photo ? <img src={e.photo} alt="" loading="lazy" className="size-20 shrink-0 rounded-2xl object-cover" /> : null}<span className="min-w-0 flex-1"><b className="line-clamp-2 leading-tight">{e.title}</b><span className="mt-0.5 block truncate text-sm text-[#5e6473]">{e.when}, {e.place}</span><span className="mt-1 flex items-center gap-2 text-sm font-bold">{rupee(e.price)}<Tag>{e.own ? "👋 Made for coming alone" : `${VIBES[e.vibe].e} ${VIBES[e.vibe].name}`}</Tag></span></span></a>{children ? <div className="flex flex-wrap gap-2 px-3 pb-3">{children}</div> : null}</div>; }

/** One person: say hi, follow, or block. The same row everywhere. */
export function PersonRow({ p, slug, done }: { p: PersonCard; slug?: string; done: (chat?: string) => void }) {
  const [open, setOpen] = useState(false), [f, setF] = useState(p.follow); useEffect(() => setF(p.follow), [p.follow]);
  return <li className="flex items-center gap-3 py-3"><button type="button" onClick={() => setOpen(true)} className="flex min-w-0 flex-1 items-center gap-3 text-left"><Face name={p.name} pid={p.pid} photo={p.photo} here={p.here} /><span className="min-w-0"><b className="block truncate">{p.name}{p.ticket ? " 🎟️" : ""}</b><span className="block truncate text-sm text-[#5e6473]">{p.note ? `“${p.note}”` : p.next ? `Goes to ${p.next}` : p.age}</span></span></button><button type="button" onClick={() => setOpen(true)} className={p.mate || p.asked ? soft : dark}>{p.mate ? "Chat" : p.asked ? "Waiting" : "Say hi"}</button>
    {open ? <Panel title={p.name} close={() => setOpen(false)}><div className="space-y-4"><div className="flex items-center gap-4"><Face name={p.name} pid={p.pid} photo={p.photo} here={p.here} size="size-20" /><div className="min-w-0"><p className="font-bold">{p.gender}, {p.age}</p><div className="mt-1 flex flex-wrap gap-1.5">{p.here ? <Tag tone="bg-[#e3f7ec] text-[#0a6b3b]">Here now</Tag> : null}{p.ticket ? <Tag tone="bg-[#e3f7ec] text-[#0a6b3b]">🎟️ Has the ticket</Tag> : null}{p.mate ? <Tag>Mates 🤝</Tag> : null}</div></div></div>{p.note ? <p className="rounded-2xl bg-[#f6f7fb] p-4 text-lg">“{p.note}”</p> : null}
      {p.asked ? <p className="rounded-2xl bg-[#f6f7fb] p-4">You said hi. Now it is {p.name}&apos;s turn.</p> : <SayHi p={p} slug={slug} done={(c) => { setOpen(false); done(c); }} />}
      <button type="button" className={`${soft} w-full`} onClick={async () => { await call(API, { action: "follow", pid: p.pid, on: !f }).then(() => setF(!f)).catch(() => {}); }}>{f ? "Following ✓" : `Follow: hear where ${p.name} goes`}</button><BlockBox pid={p.pid} chat="" done={() => { setOpen(false); done(); }} /></div></Panel> : null}</li>;
}
function SayHi({ p, slug, done }: { p: PersonCard; slug?: string; done: (chat: string) => void }) {
  const [t, setT] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState(""), go = async (text: string) => { if (busy) return; setBusy(true); setErr(""); try { const r = await call<{ id: string }>(API, { action: "hi", pid: p.pid, text, e: slug ?? "" }); track("tap", "/mates", "Hello sent"); done(r.id); } catch (e) { setErr(e instanceof Error ? e.message : "Please try again."); } finally { setBusy(false); } };
  return <div><div className="flex flex-wrap gap-2">{OPENERS.map((o) => <button key={o} type="button" disabled={busy} className={soft} onClick={() => void go(o)}>{o}</button>)}</div><form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (t.trim()) void go(t); }}><input aria-label="Your hello" className={`${inputCls} !mt-0`} maxLength={200} value={t} placeholder={`Write to ${p.name}`} onChange={(e) => { setT(e.target.value); setErr(""); }} /><button type="submit" disabled={busy || !t.trim()} className={dark}>Send</button></form>{err ? <p role="alert" className="mt-2 text-sm font-semibold text-[#c02636]">{err}</p> : null}</div>;
}
export function BlockBox({ pid, chat, done }: { pid: string; chat: string; done: () => void }) {
  const [open, setOpen] = useState(false), [text, setText] = useState(""), go = (report: string) => async () => { await call(API, { action: "block", pid, c: chat, report }); done(); };
  if (!open) return <button type="button" className="min-h-11 text-sm font-bold text-[#a81f30]" onClick={() => setOpen(true)}>Block or report</button>;
  return <div className="space-y-3 rounded-2xl bg-[#fff5f5] p-4"><label className="block text-sm font-bold">What happened?<textarea className={`${inputCls} py-2`} rows={3} maxLength={600} value={text} onChange={(e) => setText(e.target.value)} /></label><div className="grid gap-2 sm:grid-cols-2"><Go quiet run={go("")}>Only block</Go><Go run={async () => { if (text.trim().length < 4) throw new Error("Please write what happened, in a few words."); await go(text)(); }}>Report and block</Go></div><p className="text-xs text-[#5e6473]">You never see each other again here. The person does not hear that it was you. In danger? Call 112.</p></div>;
}
