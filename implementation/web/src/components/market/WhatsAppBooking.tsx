"use client";

import { useEffect, useMemo, useState } from "react";
import type { ShopItem } from "@/lib/marketplace/bridge";
import { inputCls, rs } from "./ui";

/** Same steps as nightlifez.com: night, passes, name / age / gender, then WhatsApp with the payment. */
export function WhatsAppBooking({ item }: { item: ShopItem }) {
  const [night, setNight] = useState(item.nights?.find((n) => n.left > 0)?.id ?? item.nights?.[0]?.id ?? ""), [qty, setQty] = useState(item.fix || 1), [form, setForm] = useState(false);
  const [name, setName] = useState(""), [age, setAge] = useState(""), [gender, setGender] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  useEffect(() => { try { const m = JSON.parse(localStorage.getItem("nlz") || "{}") as { name?: string; age?: number; g?: string }; if (m.name) setName(m.name); if (m.age) setAge(String(m.age)); if (m.g) setGender(m.g); } catch { /* no saved details */ } }, []);
  const n = useMemo(() => item.nights?.find((x) => x.id === night), [item, night]);
  const left = n?.left ?? item.left ?? 0, max = Math.min(4, left), passes = item.fix || Math.min(qty, Math.max(1, max)), total = item.fix ? item.price : (n?.p ?? item.price) * passes, ask = n ? n.ask : item.ask;
  async function book(e: React.FormEvent) {
    e.preventDefault();
    if (name.replace(/[^\p{L}]/gu, "").length < 2) return setErr("Please type your name.");
    if (!Number(age)) return setErr("Please type your age.");
    if (Number(age) < 21) return setErr("Sorry, NIGHTLIFEZ is only for people 21 and above.");
    if (!gender) return setErr("Please choose your gender.");
    try { localStorage.setItem("nlz", JSON.stringify({ name, age: Number(age), g: gender })); } catch { /* private window */ }
    setBusy(true); setErr("");
    try {
      const r = await fetch("/api/market/order", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug: item.slug, night: night || null, qty: passes, total, buyer: name.trim(), age: Number(age), gender }) });
      const o = (await r.json()) as { url?: string; error?: string; reload?: boolean };
      if (!o.url) { setErr(o.error ?? "Please try again."); if (o.reload) setTimeout(() => location.reload(), 1800); return; }
      window.location.href = o.url;
    } catch { setErr("No internet. Please try again."); } finally { setBusy(false); }
  }
  const pill = (on: boolean) => `min-h-12 rounded-xl border px-2 text-sm font-bold disabled:opacity-40 ${on ? "border-[#5b3df5] bg-[#ece8ff] text-[#4a2fe0]" : "border-[#d5d8e6] bg-white"}`;
  return (
    <section className="space-y-4 rounded-3xl border border-[#e4e6f0] bg-white p-5 text-[#111319]">
      <div><h1 className="text-xl font-extrabold leading-tight">{item.name}</h1><p className="text-sm font-bold text-[#5b3df5]">{item.date}</p><p className="text-sm text-[#5e6473]">{item.place}</p></div>
      {item.nights ? <fieldset><legend className="mb-2 text-sm font-bold">Which night?</legend><div className="grid grid-cols-3 gap-2">{item.nights.map((x) => <button key={x.id} type="button" disabled={x.left < 1} aria-pressed={night === x.id} onClick={() => setNight(x.id)} className={pill(night === x.id)}>{x.d}</button>)}</div>{n?.v ? <p className="mt-3 rounded-xl bg-[#f6f7fb] p-3 text-sm"><b>{n.v}</b><br />{n.a}</p> : null}</fieldset> : null}
      {!item.fix ? <div className="flex items-center justify-between font-bold"><span>Passes</span><div className="flex items-center gap-4"><button type="button" aria-label="Fewer" disabled={passes < 2} onClick={() => setQty(passes - 1)} className={`${pill(false)} w-12 text-xl`}>−</button><span className="tabular-nums">{passes}</span><button type="button" aria-label="More" disabled={passes >= max} onClick={() => setQty(passes + 1)} className={`${pill(false)} w-12 text-xl`}>+</button></div></div> : null}
      <div className="flex items-baseline justify-between border-t border-[#eef0f5] pt-4"><span className="text-[#5e6473]">Total{item.tp ? ", booking fee included" : ""}</span><b className="text-2xl tabular-nums">{rs(total)}</b></div>
      {left < 1 ? <p className="text-center font-bold">Sold out</p> : !form ? <button type="button" onClick={() => setForm(true)} className="min-h-13 w-full rounded-full bg-[#5b3df5] px-5 py-3.5 font-bold text-white">Book now</button> : (
        <form onSubmit={book} noValidate className="space-y-3">
          <label className="block text-sm font-bold">Name<input className={inputCls} value={name} maxLength={28} autoComplete="name" onChange={(e) => setName(e.target.value)} placeholder="Name on the pass" /></label>
          <label className="block text-sm font-bold">Age<input className={inputCls} value={age} maxLength={2} inputMode="numeric" onChange={(e) => { setAge(e.target.value); setErr(""); }} placeholder="21 or above" /></label>
          <fieldset><legend className="mb-1 text-sm font-bold">Gender</legend><div className="grid grid-cols-3 gap-2">{["Man", "Woman", "Other"].map((g) => <button key={g} type="button" aria-pressed={gender === g} onClick={() => setGender(g)} className={pill(gender === g)}>{g}</button>)}</div></fieldset>
          {err ? <p role="alert" className="text-sm font-semibold text-[#c02636]">{err}</p> : null}
          <button disabled={busy} className="w-full rounded-full bg-[#1a9e55] px-5 py-3.5 font-bold text-white disabled:opacity-60">{busy ? "Please wait…" : `Book on WhatsApp · ${rs(total)}`}</button>
          <p className="text-center text-xs text-[#5e6473]">WhatsApp opens with your booking. Press Send, then {ask ? "we confirm your place and send the payment" : "pay there by UPI"}.</p>
        </form>)}
    </section>
  );
}
