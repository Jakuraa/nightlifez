"use client";

import { useCallback, useEffect, useState } from "react";
import type { ShopItem } from "@/lib/marketplace/bridge";
import { track } from "@/lib/insights/track";
import { inputCls } from "./ui";
import { WhatsAppBooking } from "./WhatsAppBooking";

/** The organiser approves every guest: ask first, pay after a yes. The answer is kept for this phone only. */
export function AskToJoin({ item, by, which }: { item: ShopItem; by: string; which?: string }) {
  const KEY = `nlz_ask_${item.slug}`, page = `/events/${item.slug}`, [state, setState] = useState<{ status: "WAITING" | "YES" | "NO"; code?: string } | null>(null), [open, setOpen] = useState(false), [err, setErr] = useState(""), [busy, setBusy] = useState(false), [f, setF] = useState({ name: "", phone: "", age: "", gender: "", instagram: "", note: "" });
  const look = useCallback(async () => {
    const yes = new URLSearchParams(location.search).get("yes") ?? ""; if (/^Y[0-9A-F]{14}$/.test(yes)) { setState({ status: "YES", code: yes }); return; }
    let token = ""; try { token = localStorage.getItem(KEY) ?? ""; const m = JSON.parse(localStorage.getItem("nlz") || "{}") as { name?: string; age?: number; g?: string; tel?: string }; setF((v) => ({ ...v, name: v.name || (m.name ?? ""), age: v.age || (m.age ? String(m.age) : ""), gender: v.gender || (m.g ?? ""), phone: v.phone || (m.tel ?? "") })); } catch { /* private window */ }
    if (!token) return;
    try { const r = await fetch("/api/market/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }) }); if (r.ok) setState((await r.json()) as { status: "WAITING" }); else if (r.status === 404) { localStorage.removeItem(KEY); setState(null); } } catch { /* the next look finds it */ }
  }, [KEY]);
  useEffect(() => { void look(); const back = () => { if (document.visibilityState === "visible") void look(); }; document.addEventListener("visibilitychange", back); return () => document.removeEventListener("visibilitychange", back); }, [look]);
  const box = "space-y-4 rounded-3xl border border-[#e4e6f0] bg-white p-5 text-[#111319]", t = (k: "name" | "phone" | "age" | "instagram" | "note", label: string, p: Record<string, unknown> = {}) => <label className="block text-sm font-bold">{label}<input className={inputCls} value={f[k]} onChange={(e) => { setF({ ...f, [k]: e.target.value }); setErr(""); }} {...p} /></label>;
  if (state?.status === "YES" && state.code) return <div className="space-y-3"><p role="status" className="rounded-3xl bg-[#e3f7ec] p-4 font-bold text-[#0a6b3b]">{by} said yes 🎉 Now book your place.</p><WhatsAppBooking item={item} plain unlock={state.code} which={which} /></div>;
  if (state) return <section className={box}><p role="status" className="text-lg font-extrabold">{state.status === "WAITING" ? "Your request is with the organiser" : "Not this time"}</p><p className="text-[#3b4050]">{state.status === "WAITING" ? `${by} looks at it. Open this page again on this phone to see the answer. You pay only after a yes.` : `${by} could not say yes for this event. There are more events for you.`}</p>{state.status === "WAITING" ? <button type="button" onClick={() => void look()} className="min-h-12 w-full rounded-full border border-[#d5d8e6] font-bold">Look for the answer</button> : <a href="/events" className="block rounded-full bg-[#a01aa6] px-5 py-3.5 text-center font-bold text-white">See other events</a>}</section>;
  const send = async (e: React.FormEvent) => {
    e.preventDefault(); if (!f.gender) return setErr("Please choose Man, Woman or Other."); setBusy(true); setErr("");
    try { const r = await fetch("/api/market/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug: item.slug, ...f, age: Number(f.age) }) }), j = (await r.json()) as { token?: string; error?: string };
      if (!j.token) return setErr(j.error ?? "Please try again.");
      try { localStorage.setItem(KEY, j.token); localStorage.setItem("nlz", JSON.stringify({ name: f.name, age: Number(f.age), g: f.gender, tel: f.phone })); } catch { /* private window */ } track("tap", page, "Asked to join"); setState({ status: "WAITING" });
    } catch { setErr("No internet. Please try again."); } finally { setBusy(false); }
  };
  return <section className={box}><div><p className="text-lg font-extrabold">Ask to join</p><p className="mt-1 text-sm text-[#5e6473]">{by} says yes to every guest. Asking is free. You pay only after a yes.</p></div>
    {!open ? <button type="button" data-book onClick={() => { setOpen(true); track("form", page); }} className="min-h-13 w-full rounded-full bg-[#a01aa6] px-5 py-3.5 font-bold text-white">Ask to join</button> : <form onSubmit={send} noValidate className="space-y-3">
      <fieldset><legend className="sr-only">Gender</legend><div className="grid grid-cols-3 gap-2">{["Man", "Woman", "Other"].map((g) => <button key={g} type="button" aria-pressed={f.gender === g} onClick={() => { setF({ ...f, gender: g }); setErr(""); }} className={`min-h-12 rounded-xl border px-2 text-sm font-bold ${f.gender === g ? "border-[#a01aa6] bg-[#f9e6fa] text-[#7f1285]" : "border-[#d5d8e6] bg-white"}`}>{g}</button>)}</div></fieldset>
      {t("name", "Name", { maxLength: 40, autoComplete: "name" })}{t("age", "Age", { maxLength: 2, inputMode: "numeric", placeholder: "21 or above" })}{t("phone", "WhatsApp number", { type: "tel", autoComplete: "tel-national", maxLength: 16 })}{t("instagram", "Instagram name (optional)", { maxLength: 60, autoCapitalize: "none" })}{t("note", "A line about you (optional)", { maxLength: 200 })}
      {err ? <p role="alert" className="text-sm font-semibold text-[#c02636]">{err}</p> : null}
      <button disabled={busy} className="w-full rounded-full bg-[#a01aa6] px-5 py-3.5 font-bold text-white disabled:opacity-60">{busy ? "Please wait…" : "Send my request"}</button>
      <p className="text-center text-xs text-[#5e6473]">The organiser sees your name, age and Instagram, not your number.</p></form>}
  </section>;
}
