"use client";

import { useCallback, useEffect, useState } from "react";
import { track } from "@/lib/insights/track";
import type { RView } from "@/lib/marketplace/reserve";
import { inputCls, rs } from "./ui";

const API = "/api/market/reserve", clock = (t: string) => { const [h = 0, m = 0] = t.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`; }, ppl = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
const send = async (b: unknown) => { const r = await fetch(API, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }); return { status: r.status, j: (await r.json().catch(() => ({ error: "Please try again." }))) as Partial<RView> & { token?: string; error?: string } }; };
/** Reserve now, pay at the venue. The organiser says yes first, and the guest sees the answer here. */
export function Reserve({ slug, by, max, note, save }: { slug: string; by: string; max: number; note: string; /** cheaper when paid here: what they save on one ticket */ save?: { now: number; door: number } }) {
  const KEY = `nlz_rv_${slug}`, page = `/events/${slug}`, [token, setToken] = useState(""), [v, setV] = useState<RView | null>(null), [open, setOpen] = useState(false), [err, setErr] = useState(""), [busy, setBusy] = useState(false), [f, setF] = useState({ name: "", phone: "", age: "", people: 2, arrive: "", note: "" });
  const drop = useCallback(() => { try { localStorage.removeItem(KEY); } catch { /* private window */ } setToken(""); setV(null); }, [KEY]);
  const look = useCallback(async (t: string) => { if (!t) return; try { const r = await send({ token: t }); if (r.status === 200) setV(r.j as RView); else if (r.status === 404) drop(); } catch { /* the next look finds it */ } }, [drop]);
  useEffect(() => { try { const t = localStorage.getItem(KEY) ?? "", m = JSON.parse(localStorage.getItem("nlz") || "{}") as { name?: string; age?: number; tel?: string }; setF((x) => ({ ...x, name: m.name ?? "", age: m.age ? String(m.age) : "", phone: m.tel ?? "" })); if (t) { setToken(t); void look(t); } } catch { /* private window */ } }, [KEY, look]);
  const waits = v?.status === "WAITING" && !v.late;
  useEffect(() => { if (!token || !waits) return; const t = setInterval(() => { if (!document.hidden) void look(token); }, 15_000), back = () => { if (!document.hidden) void look(token); }; document.addEventListener("visibilitychange", back); return () => { clearInterval(t); document.removeEventListener("visibilitychange", back); }; }, [token, waits, look]);
  const box = "rounded-3xl border border-[#e4e6f0] bg-white p-5 text-[#111319]", off = async () => { if (!window.confirm("Cancel your reservation?")) return; setBusy(true); await send({ token, cancel: true }).catch(() => null); setBusy(false); drop(); };
  if (token && v) return <section aria-live="polite" className={`${box} ${v.status === "YES" ? "!border-[#0a9a52] !bg-[#e3f7ec]" : ""}`}>
    {v.status === "YES" ? <><p className="text-lg font-extrabold text-[#0a6b3b]">Your reservation is confirmed ✓</p><p className="mt-1">{v.name}, {ppl(v.people)}{v.arrive ? `, ${clock(v.arrive)}` : ""}</p><p className="mt-3 rounded-2xl bg-white p-3 text-center text-3xl font-black tracking-widest">{v.code}</p><p className="mt-2 text-sm">Show this code or say your name at the door. You pay at the venue. Take a screenshot to be safe.</p></>
      : v.status === "NO" ? <><p className="text-lg font-extrabold">Not possible this time</p><p className="mt-1 text-[#3b4050]">{v.reason ? `“${v.reason}”` : `${by} could not confirm it.`}</p></>
      : v.late ? <><p className="text-lg font-extrabold">Nobody answered</p><p className="mt-1 text-[#3b4050]">This reservation is not confirmed. Please call {by} before you go.</p></>
      : <><p className="flex items-center gap-2 text-lg font-extrabold"><span aria-hidden className="size-3 rounded-full bg-[#e59a00] motion-safe:animate-pulse" />Waiting for {by}</p><p className="mt-1 text-[#3b4050]">{v.name}, {ppl(v.people)}. They have your request now. <b>Please don&apos;t go before you see “confirmed” here.</b></p></>}
    <div className="mt-3 flex flex-wrap gap-2">{waits ? <button type="button" onClick={() => void look(token)} className="min-h-11 rounded-full border border-[#d5d8e6] bg-white px-5 text-sm font-bold">Look again</button> : null}{waits || v.status === "YES" ? <button type="button" disabled={busy} onClick={() => void off()} className="min-h-11 px-3 text-sm font-bold text-[#a81f30]">Cancel reservation</button> : <button type="button" onClick={drop} className="min-h-11 rounded-full border border-[#d5d8e6] bg-white px-5 text-sm font-bold">New reservation</button>}</div></section>;
  const put = (x: Partial<typeof f>) => { setF({ ...f, ...x }); setErr(""); };
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setErr("");
    try { const r = await send({ slug, ...f, age: Number(f.age) }); if (!r.j.token) { setErr(r.j.error ?? "Please try again."); return; }
      try { localStorage.setItem(KEY, r.j.token); const m = JSON.parse(localStorage.getItem("nlz") || "{}") as object; localStorage.setItem("nlz", JSON.stringify({ ...m, name: f.name, age: Number(f.age), tel: f.phone })); } catch { /* private window */ }
      track("tap", page, "Reserved"); setToken(r.j.token); setV({ status: "WAITING", people: f.people, arrive: f.arrive, name: f.name, code: "", reason: "", late: false }); void look(r.j.token);
    } catch { setErr("No internet. Please try again."); } finally { setBusy(false); }
  };
  return <section className={box}><p className="font-extrabold">Rather pay at the venue?</p><p className="mt-1 text-sm text-[#5e6473]">Reserve for free. {by} confirms it, then you pay there.{save ? <> At the door it is {rs(save.door)}, <b className="text-[#0a6b3b]">here you pay {rs(save.now)}</b>.</> : null}</p>
    {!open ? <button type="button" onClick={() => { setOpen(true); track("tap", page, "Opened reservation"); }} className="mt-3 min-h-12 w-full rounded-full border border-[#d5d8e6] bg-white px-5 font-bold">Reserve</button> : <form onSubmit={go} noValidate className="mt-3 space-y-3">
      <div className="grid grid-cols-2 gap-3"><label className="block text-sm font-bold">People<select className={inputCls} value={f.people} onChange={(e) => put({ people: Number(e.target.value) })}>{Array.from({ length: max }, (_, i) => i + 1).map((n) => <option key={n}>{n}</option>)}</select></label><label className="block text-sm font-bold">You come at<input type="time" className={inputCls} value={f.arrive} onChange={(e) => put({ arrive: e.target.value })} /></label></div>
      <label className="block text-sm font-bold">Name<input className={inputCls} maxLength={40} autoComplete="name" value={f.name} onChange={(e) => put({ name: e.target.value })} /></label>
      <div className="grid grid-cols-[1.6fr_1fr] gap-3"><label className="block text-sm font-bold">WhatsApp number<input type="tel" className={inputCls} maxLength={16} autoComplete="tel-national" value={f.phone} onChange={(e) => put({ phone: e.target.value })} /></label><label className="block text-sm font-bold">Age<input inputMode="numeric" className={inputCls} maxLength={2} placeholder="21+" value={f.age} onChange={(e) => put({ age: e.target.value.replace(/\D/g, "") })} /></label></div>
      <label className="block text-sm font-bold">Note (optional)<input className={inputCls} maxLength={160} placeholder="Birthday, near the stage" value={f.note} onChange={(e) => put({ note: e.target.value })} /></label>
      {note ? <p className="rounded-2xl bg-[#fff8e8] p-3 text-sm text-[#6b4700]">{note}</p> : null}{err ? <p role="alert" className="text-sm font-semibold text-[#c02636]">{err}</p> : null}
      <button disabled={busy} className="min-h-12 w-full rounded-full bg-[#111319] px-5 font-bold text-white disabled:opacity-60">{busy ? "Please wait…" : "Send reservation"}</button><p className="text-center text-xs text-[#5e6473]">{by} sees your name and number to confirm it.</p></form>}</section>;
}
