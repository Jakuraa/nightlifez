"use client";

import { Waitlist } from "./Waitlist";
import { openReport, trouble } from "@/lib/trouble";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ShopItem, TicketType } from "@/lib/marketplace/bridge";
import { chatKey, flush, source, track, visitor } from "@/lib/insights/track";
import { inputCls, rs } from "./ui";

const when = (s: string) => new Date(`${s}:00Z`).toLocaleString("en-IN", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "UTC" });
const cost = (n: number) => (n ? rs(n) : "Free");

const PHONE = (raw: string) => { const d = raw.replace(/\D/g, ""); return /^(0|91|0091)?[6-9]\d{9}$/.test(d) || (/^(\+|00)/.test(raw.trim()) && !/^(00)?91/.test(d) && d.length > 7 && d.length < 16); };

/** Night, passes, then name / age / number / gender, then WhatsApp with the payment. `plain` leaves out the title (event page). */
export function WhatsAppBooking({ item: first, plain, unlock, which = "Which ticket?" }: { item: ShopItem; plain?: boolean; /** the private code of a guest the organiser said yes to */ unlock?: string; which?: string }) {
  // The page can be some minutes old. The newest nights and prices are read when the form opens, so nobody meets a surprise at the end.
  const [item, setItem] = useState(first);
  const [night, setNight] = useState(item.nights?.find((n) => n.left > 0)?.id ?? item.nights?.[0]?.id ?? ""), [qty, setQty] = useState(item.fix || 1), [type, setType] = useState(item.types?.find((t) => t.left > 0)?.id ?? item.types?.[0]?.id ?? ""), [form, setForm] = useState(false);
  const [promo, setPromo] = useState<{ code: string; types: TicketType[] } | null>(null), [codeBox, setCodeBox] = useState(false), [code, setCode] = useState(""), [codeErr, setCodeErr] = useState(""), [ans, setAns] = useState<Record<string, string>>({});
  const [tel, setTel] = useState(""), [known, setKnown] = useState(false), [done, setDone] = useState<{ end: string; url: string } | null>(null);
  const [name, setName] = useState(""), [age, setAge] = useState(""), [gender, setGender] = useState(""), [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  // a link from a chat says which ticket and how many: a couple ticket, or two passes
  useEffect(() => { const q = new URLSearchParams(location.search), t = first.types?.find((x) => x.id === q.get("t") && x.left > 0), n = Number(q.get("q")); if (t) setType(t.id); if (!first.fix && Number.isInteger(n) && n > 1 && n <= 10) setQty(n); }, [first]);
  useEffect(() => { try { const m = JSON.parse(localStorage.getItem("nlz") || "{}") as { name?: string; age?: number; g?: string; tel?: string }; if (m.tel) setTel(m.tel); if (m.name) setName(m.name); if (m.age) setAge(String(m.age)); if (m.g) setGender(m.g); } catch { /* no saved details */ } setKnown(Boolean(chatKey())); }, []);
  const page = `/events/${item.slug}`, typed = useRef(new Set<string>());
  const ask4 = (er: string, text: string) => { setErr(text); trouble(`Booking form: ${text}`); track("err", page, er); };
  const nameBox = useRef<HTMLInputElement>(null);
  const reach = (f?: string) => { if (f && !typed.current.has(f)) { typed.current.add(f); track("field", page, f); } };
  const touch = (e: React.FocusEvent<HTMLFormElement>) => { reach((e.target as HTMLElement).dataset.f); };
  const renew = async (): Promise<boolean> => {
    try {
      const r = await fetch(`/api/market/order?slug=${encodeURIComponent(first.slug)}`, { cache: "no-store" }); if (!r.ok) return false; const x = (await r.json()) as ShopItem | null; if (!x?.slug) return false;
      setItem(x); if (x.types) setType((t) => (x.types!.some((y) => y.id === t && y.left > 0) ? t : x.types!.find((y) => y.left > 0)?.id ?? t)); if (x.nights) setNight((n) => (x.nights!.some((y) => y.id === n && y.left > 0) ? n : x.nights!.find((y) => y.left > 0)?.id ?? "")); return true;
    } catch { return false; }
  };
  const useCode = async (raw: string) => {
    setCodeErr(""); const c = raw.trim(); if (!c) return;
    try { const r = await fetch(`/api/market/order?slug=${encodeURIComponent(first.slug)}&code=${encodeURIComponent(c)}`, { cache: "no-store" }), j = (await r.json()) as { code?: string; types?: TicketType[]; error?: string };
      if (!j.code || !j.types) { setCodeErr(j.error ?? "This code does not work for this event."); setCodeBox(true); return; }
      setPromo({ code: j.code, types: j.types }); const t = j.types.find((x) => x.left > 0); if (t) { setType(t.id); setQty(Math.max(1, t.min ?? 1)); } track("tap", page, "Code used");
    } catch { setCodeErr("The internet took a small break. Tap once more 🙂"); }
  };
  useEffect(() => { if (unlock) { void useCode(unlock); return; } if (!first.codes) return; const c = new URLSearchParams(location.search).get("code"); if (c) { setCode(c.toUpperCase()); void useCode(c); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const openForm = () => { setForm(true); track("form", `/events/${item.slug}`); void renew(); };
  const n = useMemo(() => item.nights?.find((x) => x.id === night), [item, night]);
  // a code can lower a price or open a hidden ticket; the shop works out both again when the order comes
  const list = promo ? [...promo.types.filter((t) => !item.types?.some((x) => x.id === t.id)), ...(item.types ?? []).map((t) => promo.types.find((x) => x.id === t.id) ?? t)] : item.types;
  const kind = list?.find((t) => t.id === type) ?? list?.[0], many = (list?.length ?? 0) > 1, cut = Boolean(promo && kind && promo.types.some((t) => t.id === kind.id)), least = kind?.min ?? 1;
  const left = kind?.left ?? n?.left ?? item.left ?? 0, max = Math.min(kind?.max ?? 4, left), passes = item.fix || Math.max(least, Math.min(qty, Math.max(1, max))), total = item.fix ? item.price : (kind?.p ?? n?.p ?? item.price) * passes, ask = n ? n.ask : item.ask;
  async function book(e: React.FormEvent) {
    e.preventDefault();
    if (!gender) return ask4("gender", "Tap Man, Woman or Other, so we keep the places balanced 😊");
    if (name.replace(/[^\p{L}]/gu, "").length < 2) return ask4("name", "Your name, so we can put it on your pass 😊");
    if (!Number(age)) return ask4("age", "Add your age to continue 😊");
    if (Number(age) < 21) return ask4("under21", "This is a 21+ night. See you when you are 21 🎉");
    const q = item.qs?.find((x) => x.must && !ans[x.id]?.trim()); if (q) return ask4("ans", `Please answer: ${q.q}`);
    if (!known && !PHONE(tel)) return ask4("number", "Add your 10-digit WhatsApp number, your pass comes there 🎟️");
    try { localStorage.setItem("nlz", JSON.stringify({ name, age: Number(age), g: gender, tel: tel || undefined })); } catch { /* private window */ }
    setBusy(true); setErr(""); flush();
    try {
      const r = await fetch("/api/market/order", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ slug: item.slug, night: night || null, ...(kind ? { type: kind.id } : {}), qty: passes, total, buyer: name.trim(), age: Number(age), gender, tel: known ? "" : tel, chat: chatKey(), ...(cut ? { promo: promo!.code } : {}), ...(item.qs?.length ? { ans } : {}), src: source(), v: visitor().me ? "" : visitor().v }) });
      const o = (await r.json()) as { url?: string; error?: string; reload?: boolean; sent?: boolean; end?: string };
      if (!o.url) { ask4("shop", o.error ?? "Almost there. Tap once more 🙂"); if (o.reload && !(await renew())) setTimeout(() => location.reload(), 1800); return; }
      try { dispatchEvent(new CustomEvent("nlz", { detail: "sent", })); } catch { /* no listener */ }
      if (o.sent) return setDone({ end: o.end ?? "", url: o.url }); // the payment is already in their WhatsApp chat
      track("wa"); window.location.href = o.url;
    } catch { setErr("The internet took a small break. Tap once more 🙂"); } finally { setBusy(false); }
  }
  const pill = (on: boolean) => `min-h-12 rounded-xl border px-2 text-sm font-bold disabled:opacity-40 ${on ? "border-[#1f4fe0] bg-[#e3ebff] text-[#173bb0]" : "border-[#d5d8e6] bg-white"}`;
  return (
    <section className="space-y-4 rounded-3xl border border-[#e4e6f0] bg-white p-5 text-[#111319]">
      {plain ? null : <div><h1 className="text-xl font-extrabold leading-tight">{item.name}</h1><p className="text-sm font-bold text-[#1f4fe0]">{item.date}</p><p className="text-sm text-[#5e6473]">{item.place}</p></div>}
      {item.nights ? <fieldset><legend className="mb-2 text-sm font-bold">Which night?</legend><div className="grid grid-cols-3 gap-2">{item.nights.map((x) => <button key={x.id} type="button" disabled={x.left < 1} data-nt aria-pressed={night === x.id} onClick={() => { setNight(x.id); track("night", page, x.id); }} className={pill(night === x.id)}>{x.d}</button>)}</div>{n?.v ? <p className="mt-3 rounded-xl bg-[#f6f7fb] p-3 text-sm"><b>{n.v}</b><br />{n.a}{n.m ? <><br /><a href={n.m} target="_blank" rel="noopener" className="font-bold text-[#1f4fe0]">Open map</a></> : null}</p> : null}</fieldset> : null}
      {many ? <fieldset><legend className="mb-2 text-sm font-bold">{which}</legend><div className="space-y-2">{list!.map((t) => <button key={t.id} type="button" disabled={t.left < 1} data-nt aria-pressed={type === t.id} onClick={() => { setType(t.id); setQty(t.min ?? 1); track("qty", page, t.n); }} className={`flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border px-4 py-2 text-left disabled:opacity-50 ${type === t.id ? "border-[#1f4fe0] bg-[#e3ebff]" : "border-[#d5d8e6] bg-white"}`}><span className="min-w-0"><b className="block break-words">{t.n}</b><span className="block text-xs text-[#5e6473]">{t.st === "soon" && t.f ? `Opens ${when(t.f)}` : t.st === "over" ? "This price is over" : t.st === "after" ? `Opens when ${list!.find((y) => y.id === t.af)?.n ?? "the earlier ticket"} is sold out` : t.left < 1 ? "Sold out" : `${t.ad > 1 ? `For ${t.ad} people` : "For 1 person"}${(t.min ?? 1) > 1 ? ` · from ${t.min} passes` : ""}${t.left <= 10 ? ` · ${t.left} left` : ""}${t.u ? ` · until ${when(t.u)}` : ""}`}</span>{t.x ? <span className="mt-0.5 block text-xs text-[#3b4050]">{t.x}</span> : null}</span><b className="shrink-0 text-right tabular-nums">{t.full && t.full > t.p ? <s className="block text-xs font-medium text-[#5e6473]"><span className="sr-only">Before </span>{rs(t.full)}</s> : null}{cost(t.p)}</b></button>)}</div></fieldset> : null}
      {!item.fix && (max > 1 || least > 1) ? <div className="flex items-center justify-between font-bold"><span>Passes</span><div className="flex items-center gap-4"><button type="button" aria-label="Fewer" disabled={passes <= least} data-nt onClick={() => { setQty(passes - 1); track("qty", page, String(passes - 1)); }} className={`${pill(false)} w-12 text-xl`}>−</button><span className="tabular-nums">{passes}</span><button type="button" aria-label="More" disabled={passes >= max} data-nt onClick={() => { setQty(passes + 1); track("qty", page, String(passes + 1)); }} className={`${pill(false)} w-12 text-xl`}>+</button></div></div> : null}
      <div className="flex items-baseline justify-between border-t border-[#eef0f5] pt-4"><span className="text-[#5e6473]">Total{item.tp && total ? ", booking fee included" : ""}</span><span>{item.was && item.was > (n?.p ?? item.price) ? <s className="mr-2 text-[#5e6473]"><span className="sr-only">Later price </span>{rs(item.was * passes)}</s> : null}<b className="text-2xl tabular-nums">{cost(total)}</b></span></div>
      {item.codes && !done && !unlock ? promo ? <p className="!mt-2 flex items-center justify-between gap-3 rounded-xl bg-[#e3f7ec] px-3 py-2 text-sm font-bold text-[#0a6b3b]"><span>Code {promo.code} {cut ? "is on" : "works for another ticket"}</span><button type="button" className="min-h-9 px-2 font-bold text-[#3b4050]" onClick={() => { setPromo(null); setCode(""); setCodeBox(false); setType(item.types?.find((t) => t.left > 0)?.id ?? ""); }}>Remove</button></p>
        : codeBox ? <div className="!mt-2"><div className="flex gap-2"><input aria-label="Code" className={`${inputCls} !mt-0 uppercase`} value={code} maxLength={20} placeholder="Your code" onChange={(e) => { setCode(e.target.value.toUpperCase()); setCodeErr(""); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void useCode(code); } }} /><button type="button" onClick={() => void useCode(code)} className="min-h-12 shrink-0 rounded-xl border border-[#d5d8e6] px-4 font-bold">Use</button></div>{codeErr ? <p role="alert" className="mt-1 text-sm font-semibold text-[#c02636]">{codeErr}</p> : null}</div>
        : <button type="button" className="!mt-1 min-h-11 text-sm font-bold text-[#1f4fe0]" onClick={() => setCodeBox(true)}>I have a code</button> : null}
      {item.was && item.nights && item.was > (n?.p ?? item.price) ? <p className="!mt-1 text-right text-xs text-[#5e6473]">Book before 5 PM on the day and save {rs((item.was - (n?.p ?? item.price)) * passes)}.</p> : null}
      {done ? <div role="status" className="rounded-2xl bg-[#e3f7ec] p-4 text-center"><b className="text-lg">Done! Check your WhatsApp ✅</b><p className="mt-1 text-sm">{!total ? "Your free pass" : ask ? "Your booking" : `The payment of ${rs(total)}`} is in our chat{done.end ? ` (your number ending ${done.end})` : ""}. Open the chat{ask || !total ? "." : " and tap the picture to pay."}</p><a href="https://wa.me/919360403302" onClick={() => track("wa")} className="mt-3 block rounded-full bg-[#157f45] px-5 py-3.5 font-bold text-white">Open WhatsApp</a></div> : left < 1 && kind?.st && kind.st !== "on" ? <p className="text-center font-bold">{kind.st === "soon" && kind.f ? `Booking opens ${when(kind.f)}` : "Please pick another ticket"}</p> : left < 1 ? <Waitlist slug={item.slug} /> : !form ? <button type="button" data-book data-nt onClick={openForm} className="min-h-13 w-full rounded-full nlz-rgb px-5 py-3.5 font-bold text-white">{total ? "Book my place" : "Get my free pass"}</button> : (
        <form onSubmit={book} onFocus={touch} noValidate className="scroll-mt-4 space-y-3">
          <p className="rounded-xl bg-[#f1f5ff] p-3 text-sm"><b>🎟️ {n ? n.d.split(",")[0] : item.d ?? item.date}{many && kind ? `, ${kind.n}` : ""}, {passes} pass{passes > 1 ? "es" : ""}, {cost(total)}</b>{n?.v ? <><br />{n.v}</> : null}</p>
          <p className="text-lg font-extrabold">Who is coming? 🎉</p>
          <fieldset><legend className="sr-only">Gender</legend><div className="grid grid-cols-3 gap-2">{["Man", "Woman", "Other"].map((g) => <button key={g} type="button" data-f="gender" data-nt aria-pressed={gender === g} onClick={() => { setGender(g); setErr(""); reach("gender"); if (!name) nameBox.current?.focus(); }} className={pill(gender === g)}>{g}</button>)}</div></fieldset>
          <label className="block text-sm font-bold">Name<input ref={nameBox} data-f="name" className={inputCls} value={name} maxLength={28} autoComplete="name" onChange={(e) => setName(e.target.value)} placeholder="Name on the pass" /></label>
          <label className="block text-sm font-bold">Age<input data-f="age" className={inputCls} value={age} maxLength={2} inputMode="numeric" onChange={(e) => { setAge(e.target.value); setErr(""); }} placeholder="21 or above" /></label>
          {known ? null : <label className="block text-sm font-bold">WhatsApp number<input data-f="number" className={inputCls} type="tel" inputMode="tel" autoComplete="tel-national" maxLength={18} value={tel} onChange={(e) => { setTel(e.target.value); setErr(""); }} placeholder="10-digit number" /><span className="mt-1 block text-xs font-medium text-[#5e6473]">{total ? "Your payment and pass come here." : "Your pass comes here."}</span></label>}
          {item.qs?.map((q) => q.o?.length ? <label key={q.id} className="block text-sm font-bold">{q.q}{q.must ? "" : " (optional)"}<select data-f="ans" className={inputCls} value={ans[q.id] ?? ""} onChange={(e) => { setAns({ ...ans, [q.id]: e.target.value }); setErr(""); }}><option value="">Choose</option>{q.o.map((o) => <option key={o}>{o}</option>)}</select></label> : <label key={q.id} className="block text-sm font-bold">{q.q}{q.must ? "" : " (optional)"}<input data-f="ans" className={inputCls} maxLength={120} value={ans[q.id] ?? ""} onChange={(e) => { setAns({ ...ans, [q.id]: e.target.value }); setErr(""); }} /></label>)}
          {err ? <div><p role="alert" className="text-sm font-semibold text-[#c02636]">{err}</p><button type="button" data-nt onClick={() => openReport({ kind: "confused", stage: `Booking form: ${err}`.slice(0, 150), event: first.slug })} className="min-h-11 text-sm font-bold text-[#1f4fe0] underline underline-offset-4">Stuck? Tell us</button></div> : null}
          <button disabled={busy} className="w-full rounded-full bg-[#157f45] px-5 py-3.5 font-bold text-white disabled:opacity-60">{busy ? "Please wait…" : total ? `Continue on WhatsApp · ${rs(total)}` : "Get my free pass on WhatsApp"}</button>
          <p className="text-center text-sm text-[#5e6473]">{ask || !total ? null : <b className="block text-[#0a7a43]">Full refund if the {item.nights ? "night doesn't run" : "event is cancelled"}</b>}{!total ? (known ? "Your pass comes straight into your WhatsApp chat." : "WhatsApp opens with your booking. Press Send, and your pass comes at once.") : known ? (ask ? "We confirm your place first, then the payment comes in your WhatsApp chat." : "The payment comes straight into your WhatsApp chat.") : <>WhatsApp opens with your booking. Press Send, then {ask ? "we confirm your place and send the payment" : "pay there by UPI"}.</>}{item.oid ? <span className="mt-1 block text-xs">By booking you accept our <a className="underline" href="/terms" target="_blank">terms</a> and the <a className="underline" href="/policies/refunds" target="_blank">refund policy</a>.</span> : null}</p>
        </form>)}
    </section>
  );
}
