"use client";

import { RulesList } from "@/components/SiteFooter";
import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AppHeader } from "@/components/AppHeader";
import { InstallCard } from "@/components/InstallApp";
import { Login } from "@/components/organiser/Login";
import { Panel } from "@/components/ui/Panel";
import { EVENT_CITY_NAMES } from "@/lib/cityNames";
import { resetClientSession } from "@/lib/clientSession";
import type { Me, MyTicket, Slot } from "@/lib/marketplace/me";
import { rememberRole, switchRole } from "@/lib/roleSwitch";
import { call, Field, Go, inputCls, rs } from "./ui";

const API = "/api/market/me", KEEP = "nlz_wallet", CHAT = "https://wa.me/919360403302?text=", chat = (t: string) => CHAT + encodeURIComponent(t);
const card = "rounded-3xl border border-[#e4e6f0] bg-white p-5", soft = "inline-flex min-h-11 items-center justify-center rounded-full border border-[#d5d8e6] bg-white px-4 text-sm font-bold";
const day = (s: string, o: Intl.DateTimeFormatOptions) => (s ? new Date(`${s.slice(0, 10)}T00:00:00Z`).toLocaleDateString("en-IN", { ...o, timeZone: "UTC" }) : "");
const NOTE: Record<Slot, [string, string]> = { today: ["Today", "bg-[#0a6b3b] text-white"], coming: ["Coming", "bg-[#111319] text-white"], past: ["Past", "bg-[#eef0f5] text-[#4a5060]"], off: ["Cancelled", "bg-[#ffe6e8] text-[#8f1a2a]"] };

/** The buyer's side of the account: tickets on one page, the person on the other. */
export function MyPlace({ part }: { part: "tickets" | "profile" }) {
  const [me, setMe] = useState<Me | null>(null), [state, setState] = useState<"load" | "login" | "ok" | "error" | "offline">("load");
  const load = useCallback(async () => {
    let kept: Me | null = null; try { kept = JSON.parse(localStorage.getItem(KEEP) ?? "null") as Me | null; } catch { /* private window */ }
    if (kept?.tickets) { setMe(kept); setState("ok"); } // the pass opens at the door even without internet
    try {
      const r = await fetch(API, { cache: "no-store" });
      if (r.status === 401) { try { localStorage.removeItem(KEEP); } catch { /* private window */ } setMe(null); setState("login"); return; }
      const j = (await r.json()) as Me & { error?: string }; if (!r.ok) { if (!kept) setState(j.error?.includes("WhatsApp number") ? "login" : "error"); return; }
      setMe(j); setState("ok"); rememberRole("guest");
      try { localStorage.setItem(KEEP, JSON.stringify(j)); const p = j.profile; if (p.name && p.age) localStorage.setItem("nlz", JSON.stringify({ ...(JSON.parse(localStorage.getItem("nlz") || "{}") as object), name: p.name.slice(0, 28), age: p.age, g: p.gender || undefined, tel: p.phone.replace(/^\+91/, "") })); } catch { /* private window */ }
    } catch { setState(kept ? "offline" : "error"); }
  }, []);
  useEffect(() => { void load(); const back = () => { if (document.visibilityState === "visible") void load(); }; document.addEventListener("visibilitychange", back); return () => document.removeEventListener("visibilitychange", back); }, [load]);
  const tab = (href: string, name: string, on: boolean) => <Link prefetch={false} href={href} aria-current={on ? "page" : undefined} className={`grid min-h-11 place-items-center rounded-xl text-sm font-bold ${on ? "bg-white text-[#111319] shadow-sm" : "text-[#5e6473]"}`}>{name}</Link>;
  return (
    <div className="min-h-screen pb-24"><AppHeader cities={[]} />
      <main className="mx-auto max-w-2xl space-y-4 px-3 py-5 sm:px-6">
        {state === "load" ? <div className="space-y-4" aria-label="Loading">{[1, 2].map((i) => <div key={i} className="h-40 animate-pulse rounded-3xl bg-[#eceef3]" />)}</div>
          : state === "error" ? <section className={card}><h1 className="text-lg font-extrabold">This could not be read</h1><button type="button" onClick={() => void load()} className="mt-3 min-h-11 rounded-full nlz-rgb px-5 font-bold text-white">Try again</button></section>
          : state === "login" || !me ? <Out part={part} />
          : <>
            <div><p className="text-sm text-[#5e6473]">+91 {me.profile.phone.replace(/^\+91/, "").replace(/(\d{5})(\d{5})/, "$1 $2")}</p><h1 className="break-words text-2xl font-extrabold tracking-tight">{me.profile.name ? `Hi ${me.profile.name.split(" ")[0]}` : "Your account"}</h1></div>
            <nav aria-label="Your account" className="grid grid-cols-2 gap-1 rounded-2xl bg-[#eceef3] p-1">{tab("/bookings", "My tickets", part === "tickets")}{tab("/account", "Profile", part === "profile")}</nav>
            {state === "offline" ? <p role="status" className="rounded-2xl bg-[#fff1d6] p-3 text-sm font-semibold text-[#7a4f00]">No internet. These are the tickets this phone saved last.</p> : null}
            {part === "tickets" ? <Tickets me={me} /> : <Profile me={me} reload={load} />}
          </>}
      </main>
    </div>
  );
}
function Out({ part }: { part: "tickets" | "profile" }) {
  return <><div className="px-1"><h1 className="text-2xl font-extrabold tracking-tight">{part === "tickets" ? "My tickets" : "My account"}</h1><p className="mt-1 text-[#5e6473]">All your tickets in one place: coming, past and refunds. Use the WhatsApp number you booked with.</p></div>
    <Login next={part === "tickets" ? "/bookings" : "/account"} guest />{part === "profile" ? <RulesList /> : null}
    <section className={card}><h2 className="font-extrabold">Only need your pass?</h2><p className="mt-1 text-sm text-[#5e6473]">It is also in our WhatsApp chat, without a login.</p><a className={`${soft} mt-3`} href={chat("Hi NIGHTLIFEZ, please send my pass again.")}>Open my WhatsApp chat</a></section></>;
}

function Tickets({ me }: { me: Me }) {
  const [show, setShow] = useState<"next" | "past" | "off">("next"), [at, setAt] = useState<string | null>(null), l = me.tickets, next = l.filter((t) => t.slot === "today" || t.slot === "coming").sort((a, b) => Number(b.slot === "today") - Number(a.slot === "today") || a.starts.localeCompare(b.starts)), past = l.filter((t) => t.slot === "past").sort((a, b) => b.starts.localeCompare(a.starts)), off = l.filter((t) => t.slot === "off"), list = { next, past, off }[show], one = l.find((t) => t.code === at);
  const years = show === "past" ? [...new Set(past.map((t) => t.starts.slice(0, 4)))] : [""];
  return (
    <div className="space-y-4">
      {me.open.map((o) => <section key={o.code} className="flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-[#fff1d6] p-4 text-[#5c3b00]"><div className="min-w-0"><b className="block break-words">{o.event}</b><span className="text-sm">{o.total ? `${rs(o.total)}, not paid yet` : "Not finished yet"}</span></div><a className="inline-flex min-h-11 items-center rounded-full bg-[#147a41] px-5 text-sm font-bold text-white" href={chat(`Hi NIGHTLIFEZ, I want to finish my booking.\nOrder: ${o.code}`)}>{o.total ? "Pay on WhatsApp" : "Open WhatsApp"}</a></section>)}
      {(me.reservations ?? []).map((a) => <section key={a.slug + a.code} className={`flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4 ${a.status === "YES" ? "bg-[#e3f7ec] text-[#0a4a2a]" : "border border-[#e4e6f0] bg-white"}`}><div className="min-w-0"><b className="block break-words">{a.event}</b><span className="text-sm">{a.when}, {a.people} {a.people === 1 ? "person" : "people"}. {a.status === "YES" ? "Reservation confirmed. You pay at the venue." : a.status === "NO" ? `Not confirmed.${a.reason ? ` “${a.reason}”` : ""}` : "Waits for the organiser. Please don't go before it is confirmed."}</span></div>{a.code ? <b className="rounded-xl bg-white px-4 py-2 text-xl tracking-widest">{a.code}</b> : null}</section>)}
      {me.asks.map((a) => <section key={a.slug} className={`flex flex-wrap items-center justify-between gap-3 rounded-3xl p-4 ${a.status === "YES" ? "bg-[#e3f7ec] text-[#0a4a2a]" : "border border-[#e4e6f0] bg-white"}`}><div className="min-w-0"><b className="block break-words">{a.event}</b><span className="text-sm">{a.when}. {a.status === "YES" ? "The organiser said yes 🎉" : a.status === "NO" ? "The organiser could not say yes." : "Your request waits for an answer."}</span></div>{a.status === "YES" ? <a className="inline-flex min-h-11 items-center rounded-full nlz-rgb px-5 text-sm font-bold text-white" href={`/events/${a.slug}?yes=${a.code}`}>Book now</a> : null}</section>)}
      <div role="group" aria-label="Which tickets" className="flex flex-wrap gap-2">{([["next", `Coming (${next.length})`], ["past", `Past (${past.length})`], ...(off.length ? [["off", `Cancelled (${off.length})`] as const] : [])] as const).map(([k, n]) => <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)} className={`min-h-11 rounded-xl px-4 text-sm font-bold ${show === k ? "bg-[#111319] text-white" : "border border-[#d9dce8] bg-white"}`}>{n}</button>)}</div>
      {!list.length ? <section className={`${card} text-center`}><p className="font-extrabold">{show === "next" ? "No coming tickets" : "Nothing here yet"}</p><p className="mt-1 text-sm text-[#5e6473]">{show === "next" ? "A ticket shows here right after you pay." : "Your nights move here when they are over."}</p><Link href="/events" className="mt-4 inline-flex min-h-12 items-center rounded-full nlz-rgb px-6 font-bold text-white">Find an event</Link></section> : null}
      {years.map((y) => <div key={y} className="space-y-4">{y ? <h2 className="px-1 text-sm font-bold text-[#5e6473]">{y}</h2> : null}{list.filter((t) => !y || t.starts.startsWith(y)).map((t) => <Ticket key={t.code} t={t} open={() => setAt(t.code)} />)}</div>)}
      {one ? <Panel title={one.event} close={() => setAt(null)}><Pass t={one} /></Panel> : null}
    </div>
  );
}
const count = (t: MyTicket) => `${t.people} ${t.people === 1 ? "person" : "people"}`;
/** A paper ticket: the day on the stub, the night on the other side of the tear line. */
function Ticket({ t, open }: { t: MyTicket; open: () => void }) {
  const [n, tone] = NOTE[t.slot], live = t.slot === "today" || t.slot === "coming";
  return <button type="button" onClick={open} className={`nlz-ticket flex w-full items-stretch text-left ${live ? "" : "opacity-85"}`}>
    <span className={`flex w-[5.2rem] shrink-0 flex-col items-center justify-center py-4 ${t.slot === "today" ? "nlz-rgb text-white" : live ? "bg-[#f1f5ff] text-[#173bb0]" : "bg-[#f1f2f6] text-[#5e6473]"}`}>{t.until ? <><span className="text-xs font-bold uppercase">until</span><b className="text-2xl leading-tight">{day(t.until, { day: "numeric" })}</b><span className="text-sm font-bold">{day(t.until, { month: "short" })}</span></> : <><span className="text-xs font-bold uppercase">{day(t.starts, { weekday: "short" })}</span><b className="text-3xl leading-tight">{day(t.starts, { day: "numeric" }) || "–"}</b><span className="text-sm font-bold">{day(t.starts, { month: "short" })}</span></>}</span>
    <span className="nlz-tear flex min-w-0 flex-1 items-center gap-3 p-4"><span className="min-w-0 flex-1"><span className={`inline-block rounded-md px-2 py-0.5 text-xs font-bold ${tone}`}>{t.slot === "off" ? (t.refund === "DONE" ? "Refunded" : t.refund ? "Refund on the way" : n) : t.until && live ? "Active" : n}</span><b className="mt-1.5 block break-words text-lg leading-snug">{t.event}</b><span className="mt-0.5 block text-sm text-[#5e6473]">{t.place}</span><span className="block text-sm text-[#5e6473]">{[t.type, count(t)].filter(Boolean).join(", ")}</span></span>{t.photo ? <img src={t.photo} alt="" className="size-16 shrink-0 rounded-2xl object-cover sm:size-20" /> : null}</span></button>;
}
function calendar(t: MyTicket): string {
  const z = (s: string) => s.replace(/[-:]/g, ""), one = t.starts.length > 10, end = t.ends || t.starts, next = new Date(Date.parse(`${t.starts.slice(0, 10)}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
  return `https://calendar.google.com/calendar/render?${new URLSearchParams({ action: "TEMPLATE", text: t.event, dates: one ? `${z(t.starts)}00/${z(end)}00` : `${z(t.starts)}/${z(next)}`, ctz: "Asia/Kolkata", location: [t.place, t.address].filter(Boolean).join(", "), details: `Order ${t.code}. Your pass: https://nightlifez.com/bookings` })}`;
}
function Pass({ t }: { t: MyTicket }) {
  const live = t.slot === "today" || t.slot === "coming", [qr, setQr] = useState("");
  useEffect(() => { if (!live) return; let on = true; void import("qrcode").then((q) => q.toDataURL(t.code, { width: 720, margin: 1, errorCorrectionLevel: "M" })).then((s) => { if (on) setQr(s); }).catch(() => {}); return () => { on = false; }; }, [t.code, live]);
  const rows: [string, ReactNode][] = [["When", t.when], ["Place", <>{t.place}{t.address && t.address !== t.place ? <span className="block font-medium text-[#5e6473]">{t.address}</span> : null}</>], ["Ticket", [t.type || "Entry pass", `${t.qty}×`, count(t)].join(", ")], ...(t.name ? [["Name", t.name] as [string, ReactNode]] : []), ...(t.gift ? [["Paid by", t.gift] as [string, ReactNode]] : []), ...(t.given ? [["Also for", t.given] as [string, ReactNode]] : []), ...(t.pickup ? [["Pickup", t.pickup] as [string, ReactNode]] : []), ...(t.until ? [["Works until", day(t.until, { day: "numeric", month: "long", year: "numeric" })] as [string, ReactNode]] : []), ...(t.gift ? [] : [["Paid", t.total ? `${rs(t.total)} on ${day(t.paidAt, { day: "numeric", month: "short", year: "numeric" })}` : "Free"] as [string, ReactNode]]), ["By", t.bySlug ? <Link className="underline" href={`/o/${t.bySlug}`}>{t.by}</Link> : t.by], ["Order", t.code]];
  return <div className="space-y-5">
    {live ? <div className="rounded-3xl bg-[#f6f7fb] p-5 text-center">{qr ? <img src={qr} alt="Your entry code" className="mx-auto w-56 rounded-2xl bg-white p-2" /> : <div className="mx-auto size-56 animate-pulse rounded-2xl bg-white" />}<p className="mt-3 text-2xl font-extrabold tracking-[.12em]">{t.code}</p><p className="mt-1 text-sm text-[#5e6473]">{!t.gift && t.inside >= t.people && !t.until ? "This pass was used at the door." : "Show this at the door. Bring your ID."}</p></div> : t.slot === "off" ? <p className="rounded-2xl bg-[#ffe6e8] p-4 font-semibold text-[#8f1a2a]">{t.refund === "DONE" ? `${rs(t.total)} went back to you.` : t.refund ? `Your ${rs(t.total)} is on the way back.` : "This event was cancelled."}</p> : <p className="rounded-2xl bg-[#f6f7fb] p-4 font-semibold">{t.inside ? "You were there 🎉" : "This event is over."}</p>}
    {t.due ? <p className="rounded-2xl bg-[#fff1d6] p-4 font-bold text-[#7a4f00]">Still to pay at the venue: {rs(t.due)}</p> : null}
    {t.message ? <div className="rounded-2xl bg-[#f1f5ff] p-4"><b className="text-sm">From {t.by}</b><p className="mt-1 whitespace-pre-line break-words">{t.message.split(/(https?:\/\/\S+)/).map((x, i) => (/^https?:/.test(x) ? <a key={i} href={x} target="_blank" rel="noopener noreferrer nofollow" className="font-bold text-[#173bb0] underline">{x}</a> : x))}</p></div> : null}
    <div className="flex flex-wrap gap-2">{live && t.starts && !t.until ? <a className={soft} href={calendar(t)} target="_blank" rel="noopener">Add to calendar</a> : null}{live && (t.map || t.address) ? <a className={soft} target="_blank" rel="noopener" href={t.map || `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${t.place}, ${t.address}`)}`}>Open map</a> : null}{t.phone ? <a className={soft} href={`tel:+91${t.phone}`}>Call the organiser</a> : null}{t.photos ? <a className={soft} href={t.photos} target="_blank" rel="noopener nofollow">See the photos</a> : null}{t.slug ? <Link className={soft} href={`/events/${t.slug}`}>{live ? "Event page" : "See the event"}</Link> : null}</div>
    <dl className="divide-y divide-[#eef0f5] text-sm">{rows.map(([k, v]) => <div key={k} className="grid grid-cols-[6rem_1fr] gap-3 py-2.5"><dt className="text-[#5e6473]">{k}</dt><dd className="min-w-0 break-words font-semibold">{v}</dd></div>)}</dl>
    {live && t.starts && !t.until && t.kind === "event" && t.slug && !/^(speed|meet-and|secret-r|flirt)/.test(t.slug) ? <Link prefetch={false} href={`/mates?e=${t.slug}`} className="flex min-h-14 items-center justify-between gap-3 rounded-2xl bg-[#0b0d14] px-4 py-2 font-bold text-white"><span>See who else goes, and say hi</span><span aria-hidden>›</span></Link> : null}
    {live && !t.gift && !t.total && !t.inside && !t.house && t.slot === "coming" ? <Go quiet run={async () => { if (!window.confirm("Give your free place back? Somebody else can come then.")) return; await call("/api/market/mates", { action: "cantCome", code: t.code }); try { localStorage.removeItem(KEEP); } catch { /* private window */ } location.reload(); }}>I can&apos;t come, give my place back</Go> : null}
    <a className={`${soft} w-full`} href={chat(`Hi NIGHTLIFEZ, I need help with my order ${t.code}.`)}>Get help on WhatsApp</a>
  </div>;
}

function Profile({ me, reload }: { me: Me; reload: () => Promise<void> }) {
  const p = me.profile, [f, setF] = useState({ name: p.name, age: p.age ? String(p.age) : "", gender: p.gender as string, city: p.city in EVENT_CITY_NAMES ? p.city : "bengaluru" }), [busy, setBusy] = useState(false), seen = me.tickets.filter((t) => t.slot === "past").length, next = me.tickets.filter((t) => t.slot === "today" || t.slot === "coming").length, seat = me.seats[0];
  const out = async (all: boolean) => { try { localStorage.removeItem(KEEP); localStorage.removeItem("nlz"); } catch { /* private window */ } resetClientSession(); await fetch("/api/auth/signout", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ allSessions: all }) }).catch(() => {}); location.href = "/account"; };
  const go = async () => { setBusy(true); await switchRole("organiser"); };
  return (
    <div className="space-y-4">
      {me.answers ? <Link href="/report" prefetch={false} className="flex min-h-12 items-center justify-between gap-3 rounded-2xl bg-[#e3ebff] px-4 font-bold text-[#173bb0]"><span>NIGHTLIFEZ answered your report</span><span aria-hidden>→</span></Link> : null}
      {seat ? <section className={card}><h2 className="text-sm font-bold text-[#5e6473]">Use NIGHTLIFEZ as</h2><div role="group" aria-label="Use NIGHTLIFEZ as" className="mt-2 grid grid-cols-2 gap-1 rounded-2xl bg-[#eceef3] p-1"><button type="button" aria-pressed="true" className="min-h-12 rounded-xl bg-white font-bold shadow-sm">Guest</button><button type="button" aria-pressed="false" disabled={busy} onClick={() => void go()} className="min-h-12 rounded-xl font-bold text-[#4a5060]">{busy ? "Opening…" : "Organiser"}</button></div><p className="mt-2 text-sm text-[#5e6473]">{seat.role === "OWNER" ? `${seat.name} is yours.` : `You work for ${seat.name}.`} Same number, no second login.</p></section> : null}
      <dl className="grid grid-cols-3 gap-3 text-center">{([["Coming", next], ["Been to", seen], ["Since", new Date(p.since).getFullYear()]] as const).map(([k, v]) => <div key={k} className="flex flex-col-reverse rounded-2xl border border-[#e4e6f0] bg-white p-3"><dt className="text-xs text-[#5e6473]">{k}</dt><dd className="text-xl font-extrabold tabular-nums">{v}</dd></div>)}</dl>
      <section className={card}><h2 className="text-lg font-extrabold">About you</h2><p className="mt-1 text-sm text-[#5e6473]">We fill it in for you when you book.</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2"><Field label="Name"><input className={inputCls} maxLength={40} autoComplete="name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="Age"><input className={inputCls} inputMode="numeric" maxLength={2} value={f.age} onChange={(e) => setF({ ...f, age: e.target.value.replace(/\D/g, "") })} /></Field>
          <fieldset className="sm:col-span-2"><legend className="text-sm font-bold">I am a</legend><div className="mt-1 grid grid-cols-3 gap-2">{["Man", "Woman", "Other"].map((g) => <button key={g} type="button" aria-pressed={f.gender === g} onClick={() => setF({ ...f, gender: g })} className={`min-h-12 rounded-xl border text-sm font-bold ${f.gender === g ? "border-[#1f4fe0] bg-[#e3ebff] text-[#173bb0]" : "border-[#d5d8e6]"}`}>{g}</button>)}</div></fieldset>
          <div className="sm:col-span-2"><Field label="My city"><select className={inputCls} value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })}>{Object.entries(EVENT_CITY_NAMES).map(([k, n]) => <option key={k} value={k}>{n}</option>)}</select></Field></div></div>
        <div className="mt-5 sm:max-w-xs"><Go run={async () => { await call(API, { ...f, age: Number(f.age) }); await reload(); return "Saved."; }}>Save</Go></div></section>
      <InstallCard always />
      <section className={`${card} !p-2`}><ul className="divide-y divide-[#eef0f5] font-semibold">{!seat ? <li><button type="button" disabled={busy} onClick={() => void go()} className="flex min-h-14 w-full items-center justify-between gap-3 px-3 text-left"><span>Host your own event<span className="block text-sm font-medium text-[#5e6473]">List it free with this same number</span></span><span aria-hidden>›</span></button></li> : null}{me.admin ? <li><a href="/admin" className="flex min-h-14 items-center justify-between px-3">Super admin<span aria-hidden>›</span></a></li> : null}<li><a href={chat("Hi NIGHTLIFEZ, I need help.")} className="flex min-h-14 items-center justify-between px-3">Help on WhatsApp<span aria-hidden>›</span></a></li><li><Link href="/report" prefetch={false} className="flex min-h-14 items-center justify-between px-3"><span>Report a problem<span className="block text-sm font-medium text-[#5e6473]">And see our answers</span></span><span aria-hidden>›</span></Link></li><li className="hidden md:block"><Link href="/policies/refunds" className="flex min-h-14 items-center justify-between px-3">Refunds<span aria-hidden>›</span></Link></li><li><Link href="/data-deletion" className="flex min-h-14 items-center justify-between px-3">Delete my data<span aria-hidden>›</span></Link></li><li><button type="button" onClick={() => void out(false)} className="flex min-h-14 w-full items-center px-3 text-left">Log out</button></li><li><button type="button" onClick={() => void out(true)} className="flex min-h-14 w-full items-center px-3 text-left text-[#a81f30]">Log out on all phones</button></li></ul></section>
      <RulesList />
    </div>
  );
}
