"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { call, day, Field, Go, inputCls, rs } from "@/components/market/ui";
import { type Def, useFilters } from "@/components/admin/filters";
import { Card, Chip, Pick, useData } from "@/components/admin/parts";
import { categoryOf, kindOf } from "@/lib/marketplace/kinds";
import type { Reservation } from "@/lib/marketplace/reserve";
import { evScore } from "@/lib/marketplace/score";
import type { AskRow } from "@/lib/marketplace/requests";
import type { TabProps } from "./OrganiserApp";
import { Codes } from "./Codes";
import { blank, EventForm, quiet, toForm, type Form } from "./EventForm";
import { CopyButton, Share } from "./Share";
import { api, eventUrl, stateOf, tierState, type Ev } from "./types";

const ist = (n = 0) => new Date(Date.now() + 330 * 6e4 + n * 864e5).toISOString().slice(0, 10), main = "min-h-11 rounded-full nlz-rgb px-5 text-sm font-bold text-white";
/** What needs the organiser on this event, in a few words. */
export function alerts(e: Ev): string[] {
  if (e.over || e.status === "CANCELLED") return [];
  const min = e.extras.minGuests, left = min - e.who.people, near = Date.parse(`${e.starts}:00Z`) - Date.now() - 330 * 6e4 < (e.extras.decideHours + 48) * 36e5;
  return [e.reserved?.waiting ? `${e.reserved.waiting} ${e.reserved.waiting === 1 ? "reservation waits" : "reservations wait"}` : "", e.asks ? `${e.asks} ${e.asks === 1 ? "request waits" : "requests wait"}` : "", e.status !== "DRAFT" && !e.extras.phone ? "no phone number on the page" : "", e.status === "PUBLISHED" && min && left > 0 && near ? `${left} more guests needed` : ""].filter(Boolean);
}
const DEFS: Def<Ev>[] = [
  { key: "date", name: "Event date", kind: "date", ahead: true, get: (e) => e.starts }, { key: "clock", name: "Starting time", kind: "clock", get: (e) => e.starts }, { key: "city", name: "City", kind: "pick", get: (e) => e.city.replace(/-/g, " ").replace(/\b[a-z]/g, (x) => x.toUpperCase()) }, { key: "place", name: "Place", kind: "pick", get: (e) => e.venueName },
  { key: "state", name: "State", kind: "pick", get: (e) => stateOf(e)[0] }, { key: "kind", name: "Listing", kind: "pick", get: (e) => kindOf(e.extras.kind).name }, { key: "cat", name: "Category", kind: "pick", get: (e) => categoryOf(e.category)?.label ?? e.category }, { key: "price", name: "Lowest price", kind: "money", get: (e) => e.price }, { key: "money", name: "Ticket money", kind: "money", get: (e) => e.money ?? 0 }];
const heading = (e: Ev, past: boolean) => { const d = e.starts.slice(0, 10); return past ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" }) : e.status === "DRAFT" ? "Drafts" : d <= ist() ? "Today and running" : d <= ist(7) ? "Next 7 days" : "Later"; };

export function Events({ d, o, org, reload, go, openId }: TabProps & { openId: string }) {
  const [v, setV] = useState<{ at: string; f: Form | null }>({ at: "", f: null }), [show, setShow] = useState<"coming" | "past">("coming"), [q, setQ] = useState(""), all = d.events ?? [], ok = o.status === "APPROVED", opened = useRef(""), past = show === "past";
  const flt = useFilters(all.filter((e) => past === (e.over || e.status === "CANCELLED")), DEFS, `org-events-${show}`), words = q.trim().toLowerCase();
  const list = flt.list.filter((e) => !words || `${e.title} ${e.venueName}`.toLowerCase().includes(words)).sort((a, b) => (past ? b.starts.localeCompare(a.starts) : Number(a.status === "DRAFT") - Number(b.status === "DRAFT") || a.starts.localeCompare(b.starts))), groups = [...new Set(list.map((e) => heading(e, past)))];
  // the Back key of the phone closes the form or the event, it does not leave the page
  const push = (x: Partial<{ at: string; f: Form | null }>) => { history.pushState({ nlzForm: 1 }, ""); setV((y) => ({ ...y, ...x })); window.scrollTo(0, 0); }, up = () => setV((y) => (y.f ? { ...y, f: null } : { at: "", f: null })), back = () => { if ((history.state as { nlzForm?: number } | null)?.nlzForm) history.back(); else up(); };
  useEffect(() => { addEventListener("popstate", up); return () => removeEventListener("popstate", up); }, []);
  useEffect(() => { if (!openId || opened.current === openId) return; opened.current = openId; if (openId === "new") push({ f: blank(d) }); else if (all.some((x) => x.id === openId)) push({ at: openId }); }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps
  const at = all.find((e) => e.id === v.at);
  if (v.f) return <EventForm key={v.f.id || "new"} first={v.f} d={d} ok={ok} org={org} close={() => { back(); window.scrollTo(0, 0); }} saved={async () => { await reload(); back(); setShow("coming"); window.scrollTo(0, 0); }} />;
  if (at) return <One key={at.id} e={at} all={all} o={o} org={org} ok={ok} reload={reload} go={go} back={back} jump={(id) => setV({ at: id, f: null })} form={(copy) => push({ f: toForm(at, copy) })} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><Pick label="Which events" value={show} set={setShow} items={[["coming", "Coming"], ["past", "Past and cancelled"]]} /><button type="button" onClick={() => push({ f: blank(d) })} className="min-h-12 rounded-full nlz-rgb px-6 font-bold text-white">+ Add</button></div>
      {all.length > 4 ? <div className="space-y-2"><input aria-label="Search your events" className={`${inputCls} !mt-0`} placeholder="Search by name or place" value={q} onChange={(e) => setQ(e.target.value)} />{flt.bar}</div> : null}
      {!list.length ? <Card title={flt.count || words ? "Nothing matches" : past ? "No past events yet" : "Add your first event"}><p className="text-[#5e6473]">{flt.count || words ? "Remove a filter or change the search." : past ? "Events move here when they are over." : "Events, classes, calls, memberships and guides. It takes about 3 minutes, and you can save a draft first."}</p></Card> : null}
      {groups.map((g) => <section key={g} aria-label={g}><h2 className="mb-2 px-1 text-sm font-bold text-[#5e6473]">{g}</h2><ul className="overflow-hidden rounded-3xl border border-[#e4e6f0] bg-white">{list.filter((e) => heading(e, past) === g).map((e) => { const [t, tone] = stateOf(e), warn = alerts(e); return (
        <li key={e.id} className="border-t border-[#eef0f5] first:border-0"><button type="button" onClick={() => push({ at: e.id })} className="flex w-full items-center gap-3 p-3 text-left hover:bg-[#fafbff] sm:gap-4 sm:p-4"><img src={e.photo} alt="" className="size-16 shrink-0 rounded-2xl object-cover" /><span className="min-w-0 flex-1"><b className="block break-words leading-snug">{e.title}</b><span className="block text-sm text-[#5e6473]">{e.when}{e.extras.kind !== "event" ? `, ${kindOf(e.extras.kind).name.toLowerCase()}` : ""}</span><span className="mt-1 flex flex-wrap items-center gap-2 text-sm"><Chip tone={tone}>{t}</Chip>{!past ? <span className="text-xs font-bold text-[#5e6473]">Score {evScore(e).score}</span> : null}{e.status !== "DRAFT" ? <span className="tabular-nums">{e.sold} of {e.tickets} sold{e.money ? `, ${rs(e.money)}` : ""}</span> : null}</span>{warn.length ? <span className="mt-1 block text-sm font-bold text-[#a04a00]">{warn.join(", ")}</span> : null}</span><span aria-hidden className="text-2xl text-[#1f4fe0]">›</span></button></li>); })}</ul></section>)}
    </div>
  );
}

/** Everything about one event on one page. The list above it stays short, however many events there are. */
function One({ e, all, o, org, ok, reload, go, back, jump, form }: { e: Ev; all: Ev[]; o: TabProps["o"]; org: string; ok: boolean; reload: () => Promise<void>; go: TabProps["go"]; back: () => void; jump: (id: string) => void; form: (copy: boolean) => void }) {
  const [codes, setCodes] = useState(false), [t, tone] = stateOf(e), live = !e.over && e.status !== "CANCELLED", draft = e.status === "DRAFT", owner = o.role === "OWNER", can = (p: (typeof o.powers)[number]) => o.powers.includes(p), kind = kindOf(e.extras.kind), x = e.extras, others = all.filter((y) => !y.over && y.status !== "CANCELLED"), left = x.minGuests - e.who.people;
  const cut = (n: number, of: number) => `${Math.min(100, of ? (n / of) * 100 : 0)}%`;
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3"><button type="button" onClick={back} className="min-h-11 shrink-0 font-bold text-[#1f4fe0]">‹ All events</button>{others.length > 1 ? <select aria-label="Go to another event" className="min-h-11 min-w-0 max-w-64 rounded-xl border border-[#d5d8e6] bg-white px-3 text-base font-semibold" value={e.id} onChange={(y) => jump(y.target.value)}>{(others.some((y) => y.id === e.id) ? others : [e, ...others]).map((y) => <option key={y.id} value={y.id}>{y.title}, {y.when}</option>)}</select> : null}</div>
      <section className="rounded-3xl border border-[#e4e6f0] bg-white p-4 sm:p-5">
        <div className="flex gap-4"><img src={e.photo} alt="" className="size-24 shrink-0 rounded-2xl object-cover sm:size-32" /><div className="min-w-0"><p className="text-sm font-bold text-[#1f4fe0]">{e.when}</p><h2 className="break-words text-xl font-extrabold leading-snug">{e.title}</h2><p className="text-sm text-[#5e6473]">{x.online ? "Online" : e.venueName}, {kind.name.toLowerCase()}</p><div className="mt-2 flex flex-wrap items-center gap-2"><Chip tone={tone}>{t}</Chip>{x.unlisted ? <Chip>Private</Chip> : null}{x.approve ? <Chip>You approve guests</Chip> : null}</div></div></div>
        {live && !draft && !x.phone ? <p className="mt-4 rounded-2xl bg-[#fff1d6] p-3 text-sm font-semibold text-[#7a4f00]">No phone number shows on your page. Buyers who want to call first cannot reach you. <button type="button" className="font-bold underline" onClick={() => form(false)}>Add it now</button></p> : null}
        <div className="mt-4 flex flex-wrap gap-2">
          {live && !draft ? <><Share e={e} /><a href={eventUrl(e.slug)} target="_blank" rel="noopener" className={`${quiet} inline-flex items-center`}>See page</a></> : null}
          {live ? <button type="button" className={draft ? main : quiet} onClick={() => form(false)}>{draft ? (ok ? "Finish and publish" : "Change draft") : "Change"}</button> : null}
          {e.status !== "CANCELLED" && !draft ? <button type="button" className={quiet} onClick={() => go("door", e.id)}>Guest list</button> : null}
          {!draft && can("insights") ? <button type="button" className={quiet} onClick={() => go("numbers", e.id)}>Analytics</button> : null}
          {live && e.status === "PUBLISHED" && can("ads") ? <button type="button" className={quiet} onClick={() => go("ads", e.id)}>Run an ad</button> : null}
          <button type="button" className={quiet} onClick={() => form(true)}>Copy to a new date</button>
        </div>
      </section>
      {!draft ? <section aria-label="Numbers" className="grid grid-cols-2 gap-3 sm:grid-cols-4">{([["Sold", `${e.sold} of ${e.tickets}`], ["Your money", e.money === null ? "–" : rs(e.money)], ["Visitors", e.views.visitors.toLocaleString("en-IN")], ["Tapped Book", e.views.form.toLocaleString("en-IN")]] as const).map(([k, n]) => <div key={k} className="rounded-2xl border border-[#e4e6f0] bg-white p-4"><p className="text-sm text-[#5e6473]">{k}</p><p className="text-xl font-extrabold tabular-nums">{n}</p></div>)}</section> : null}
      {live ? <ScoreCard e={e} change={() => form(false)} /> : null}
      {x.reserve?.on && !draft ? <Reservations e={e} org={org} reload={reload} live={live} /> : null}
      {x.crew && !x.online && !x.approve && !draft && ["event", "class"].includes(x.kind) ? <Talk e={e} org={org} /> : null}
      {x.approve && !draft ? <Asks e={e} org={org} reload={reload} live={live} /> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title={kind.id === "event" ? "Tickets" : "Prices"}>
          <ul className="space-y-3">{e.types.map((y) => <li key={y.id} className="text-sm"><div className="flex justify-between gap-3"><span className="min-w-0 break-words font-semibold">{y.name}{y.admits > 1 ? `, ${y.admits} people` : ""}{tierState(y) ? <span className="ml-2 font-medium text-[#5e6473]">{tierState(y)}</span> : null}</span><span className="shrink-0 text-right tabular-nums text-[#5e6473]">{y.price ? <>you get {rs(y.price)}<br />buyer pays {rs(y.buyerPays)}{y.door ? <>, {rs(y.door)} at the door without booking</> : null}{y.rest ? <>, {rs(y.rest)} at the door</> : null}</> : "Free"}</span></div><div className="mt-1 flex items-center gap-2"><div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#eef0f5]"><div className="h-full rounded-full bg-[#0f9d8a]" style={{ width: cut(y.sold, y.tickets) }} /></div><span className="w-20 text-right text-xs tabular-nums text-[#5e6473]">{y.sold} of {y.tickets}</span></div></li>)}</ul>
          {live && !draft ? <button type="button" className={`${quiet} mt-4`} onClick={() => setCodes(true)}>Discount codes{e.codes ? ` (${e.codes})` : ""}</button> : null}
        </Card>
        {!draft && (e.who.people > 0 || x.minGuests || x.balance) ? <Card title="Who is coming"><p className="text-sm"><b className="text-2xl tabular-nums">{e.who.people}</b> {e.who.people === 1 ? "person" : "people"}{e.who.men + e.who.women ? `, ${e.who.men} men and ${e.who.women} women with single tickets` : ""}</p>
          {e.who.men + e.who.women ? <div className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full" aria-hidden><div className="rounded-full bg-[#2f7fd6]" style={{ width: cut(e.who.men, e.who.men + e.who.women) }} /><div className="flex-1 rounded-full bg-[#c23a7a]" /></div> : null}
          {x.balance ? <p className="mt-2 text-sm text-[#5e6473]">Balance is on: at most {x.balance} more of one side.</p> : null}
          {x.minGuests ? <div className={`mt-4 rounded-2xl p-3 text-sm ${left > 0 ? "bg-[#fff1d6] text-[#7a4f00]" : "bg-[#e3f7ec] text-[#0a6b3b]"}`}><b>{left > 0 ? `${left} more guests until your minimum of ${x.minGuests}` : `Your minimum of ${x.minGuests} is reached ✓`}</b>{left > 0 && live ? <span className="block">Decide {x.decideHours >= 48 ? `${x.decideHours / 24} days` : `${x.decideHours} hours`} before the start. If you cancel, everybody gets the money back.</span> : null}</div> : null}</Card> : null}
      </div>
      {e.over && e.status !== "CANCELLED" ? <Photos e={e} org={org} reload={reload} /> : null}
      {live && !draft ? <details className="group rounded-3xl border border-[#e4e6f0] bg-white p-4 sm:p-5"><summary className="flex min-h-11 cursor-pointer list-none items-center justify-between font-bold [&::-webkit-details-marker]:hidden">Book button for your own website<span aria-hidden className="text-2xl text-[#1f4fe0] transition-transform group-open:rotate-45">+</span></summary><p className="mt-2 text-sm text-[#5e6473]">Paste this into your website. Sales from it show as “website” in your analytics.</p><pre className="mt-3 overflow-x-auto whitespace-pre-wrap break-all rounded-2xl bg-[#f6f7fb] p-3 text-xs">{button(e)}</pre><div className="mt-3"><CopyButton text={button(e)}>Copy the code</CopyButton></div></details> : null}
      {live || draft ? <section className="flex flex-wrap items-start gap-2 px-1">
        {e.status === "PUBLISHED" || e.status === "PAUSED" ? <Small run={async () => { await call(api(org), { action: "pause", id: e.id, on: e.status === "PUBLISHED" }); await reload(); }}>{e.status === "PUBLISHED" ? "Pause sale" : "Start sale again"}</Small> : null}
        {draft && owner ? <Small bad run={async () => { if (!window.confirm("Remove this draft?")) return; await call(api(org), { action: "cancel", id: e.id, reason: "Draft removed" }); await reload(); back(); }}>Remove draft</Small> : null}
        {live && owner && !draft ? <Small bad run={async () => { const reason = window.prompt(e.sold ? `${e.sold} tickets are sold. If you cancel, all buyers get a refund and you give back the ticket money. Why are you cancelling?` : "Why are you cancelling?"); if (!reason) return; await call(api(org), { action: "cancel", id: e.id, reason }); await reload(); }}>Cancel event</Small> : null}</section> : null}
      {codes ? <Codes e={e} org={org} close={() => { setCodes(false); void reload(); }} /> : null}
    </div>
  );
}
const button = (e: Ev) => `<a href="${eventUrl(e.slug)}?utm_source=website" target="_blank" rel="noopener" style="display:inline-block;padding:14px 26px;border-radius:999px;background:#1f4fe0;color:#fff;font:700 16px sans-serif;text-decoration:none">Book now</a>`;

/** What would bring more people, in one line each. */
function ScoreCard({ e, change }: { e: Ev; change: () => void }) {
  const s = evScore(e); if (!s.missing.length) return null;
  return <Card title={`Score ${s.score} of 100`} note="A fuller page answers more questions before people ask them." action={<Small run={async () => change()}>Improve</Small>}><div className="h-2 overflow-hidden rounded-full bg-[#eef0f5]"><div className={`h-full rounded-full ${s.score >= 85 ? "bg-[#0a9a52]" : s.score >= 60 ? "bg-[#1f4fe0]" : "bg-[#e59a00]"}`} style={{ width: `${s.score}%` }} /></div><ul className="mt-3 space-y-1.5 text-sm">{s.missing.slice(0, 3).map((m) => <li key={m.key} className="flex gap-2"><b className="w-10 shrink-0 text-[#0a6b3b]">+{m.points}</b><span><b>{m.name}.</b> <span className="text-[#5e6473]">{m.why}</span></span></li>)}</ul></Card>;
}
/** Likes and comments from Mates. The organiser may hide a comment, nobody else is asked. */
function Talk({ e, org }: { e: Ev; org: string }) {
  const { data, reload } = useData<{ talk: { hearts: number; going: number; notes: { id: number; name: string; text: string; at: string }[] } | null }>(api(org, `view=talk&event=${e.id}`), undefined, 120_000), t = data?.talk; if (!t || !(t.hearts + t.going + t.notes.length)) return null;
  return <Card title="What guests say" note="From Mates, where guests meet before the event."><p className="font-semibold">❤️ {t.hearts} {t.hearts === 1 ? "like" : "likes"}, {t.going} {t.going === 1 ? "says" : "say"} “I&apos;m going”</p>{t.notes.length ? <ul className="mt-2 max-h-72 divide-y divide-[#eef0f5] overflow-y-auto">{t.notes.map((n) => <li key={n.id} className="flex items-start justify-between gap-3 py-2.5 text-sm"><p className="min-w-0 break-words"><b>{n.name}</b> {n.text}</p><Small run={async () => { if (!window.confirm("Hide this comment for everybody?")) return; await call(api(org), { action: "talkOff", id: n.id }); await reload(); }}>Hide</Small></li>)}</ul> : null}</Card>;
}
/** Guests who pay at the venue. A yes puts them on the door list. */
function Reservations({ e, org, reload, live }: { e: Ev; org: string; reload: () => Promise<void>; live: boolean }) {
  const { data, reload: again } = useData<{ reservations: Reservation[] }>(api(org, `view=reserve&event=${e.id}`), undefined, 60_000), l = data?.reservations ?? [], n = (s: string) => l.filter((a) => a.status === s).length, [show, setShow] = useState<"WAITING" | "YES" | "NO">("WAITING"), rows = l.filter((a) => (show === "NO" ? a.status === "NO" || a.status === "OFF" : a.status === show)), seats = e.extras.reserve.seats;
  useEffect(() => { void again(); }, [e.reserved.waiting, e.reserved.people]); // eslint-disable-line react-hooks/exhaustive-deps
  const say = (id: string, yes: boolean, reason = "") => async () => { await call(api(org), { action: "reserve", id, yes, reason }); await Promise.all([again(), reload()]); };
  return <Card title="Reservations" note={`${e.reserved.people}${seats ? ` of ${seats}` : ""} places confirmed. They pay you at the venue.`}><Pick label="Which reservations" value={show} set={setShow} items={[["WAITING", `Waiting (${n("WAITING")})`], ["YES", `Confirmed (${n("YES")})`], ["NO", `Off (${n("NO") + n("OFF")})`]]} />
    <ul className="mt-3 divide-y divide-[#eef0f5]">{rows.slice(0, 100).map((a) => <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0 flex-1 basis-52"><b className="break-words">{a.name}, {a.people} {a.people === 1 ? "person" : "people"}</b><span className="block text-sm text-[#5e6473]">{a.arrive ? `Comes at ${a.arrive}. ` : ""}{a.status === "YES" ? `Code ${a.code}. ` : ""}<a className="font-bold text-[#1f4fe0]" href={`tel:+91${a.phone}`}>{a.phone}</a></span>{a.note ? <span className="block break-words text-sm">“{a.note}”</span> : null}</div>{a.status === "WAITING" && live ? <div className="flex gap-2"><Small run={say(a.id, true)}>Confirm</Small><Small bad run={say(a.id, false)}>Can&apos;t</Small></div> : a.status === "YES" ? (a.came ? <Chip tone="good">Inside</Chip> : live ? <Small bad run={async () => { if (window.confirm(`Take back the yes for ${a.name}? Please call them too.`)) await say(a.id, false, "The organiser had to cancel it")(); }}>Take back</Small> : <Chip>Did not come</Chip>) : <Chip>{a.status === "OFF" ? "Guest cancelled" : "You said no"}</Chip>}</li>)}</ul>
    {!rows.length ? <p className="pt-3 text-sm text-[#5e6473]">{show === "WAITING" ? "Nobody waits for an answer." : "Nobody here."}</p> : null}</Card>;
}
/** People who want to come. Only a yes opens the payment for them. */
function Asks({ e, org, reload, live }: { e: Ev; org: string; reload: () => Promise<void>; live: boolean }) {
  const { data, reload: again } = useData<{ asks: AskRow[] }>(api(org, `view=asks&event=${e.id}`), undefined, 60_000), [show, setShow] = useState<"WAITING" | "YES" | "NO">("WAITING"), l = data?.asks ?? [], n = (s: string) => l.filter((a) => a.status === s).length, rows = l.filter((a) => a.status === show);
  const say = (ids: string[], yes: boolean) => async () => { await call(api(org), { action: "asks", ids, yes }); await Promise.all([again(), reload()]); };
  return <Card title="Requests to join" note="A yes opens the payment for this person. They see it when they open your page again." action={live && n("WAITING") > 1 ? <Small run={async () => { if (window.confirm(`Say yes to all ${n("WAITING")} people?`)) await say(l.filter((a) => a.status === "WAITING").map((a) => a.id), true)(); }}>Yes to all</Small> : undefined}>
    <Pick label="Which requests" value={show} set={setShow} items={[["WAITING", `Waiting (${n("WAITING")})`], ["YES", `Yes (${n("YES")})`], ["NO", `No (${n("NO")})`]]} />
    <ul className="mt-3 divide-y divide-[#eef0f5]">{rows.slice(0, 100).map((a) => <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3"><div className="min-w-0 flex-1 basis-52"><b className="break-words">{a.name}</b>, {a.age}, {a.gender.toLowerCase()}<span className="block text-sm text-[#5e6473]">{day(a.at)}{a.instagram ? <>, <a className="font-bold text-[#1f4fe0]" href={`https://instagram.com/${a.instagram}`} target="_blank" rel="noopener noreferrer">@{a.instagram}</a></> : null}</span>{a.note ? <span className="block break-words text-sm">“{a.note}”</span> : null}</div>{a.status === "WAITING" && live ? <div className="flex gap-2"><Small run={say([a.id], true)}>Yes</Small><Small bad run={say([a.id], false)}>No</Small></div> : a.status === "YES" ? <Chip tone={a.used ? "good" : "wait"}>{a.used ? "Booked" : "Not booked yet"}</Chip> : null}</li>)}</ul>
    {!rows.length ? <p className="pt-3 text-sm text-[#5e6473]">{show === "WAITING" ? "Nobody waits for an answer." : "Nobody here."}</p> : null}</Card>;
}
/** After the event: the photo link and a thank-you message to copy. */
function Photos({ e, org, reload }: { e: Ev; org: string; reload: () => Promise<void> }) {
  const [v, setV] = useState(e.extras.photosLink), text = `Thank you for coming to ${e.title}! 💜${e.extras.photosLink ? `\nPhotos: ${e.extras.photosLink}` : ""}\nTell us how it was. See you at the next one.`;
  return <Card title="Say thank you" note="Guests who had a good night come back. Share the photos within two days."><Field label="Link to the photos" hint="Google Drive, Google Photos or Instagram. It also shows on your event page."><input className={inputCls} value={v} placeholder="https://…" onChange={(x) => setV(x.target.value.trim())} /></Field><div className="mt-3 sm:max-w-xs"><Go disabled={v === e.extras.photosLink} run={async () => { await call(api(org), { action: "photos", eventId: e.id, link: v }); await reload(); return "Saved."; }}>Save</Go></div><p className="mt-4 whitespace-pre-line rounded-2xl bg-[#f6f7fb] p-3 text-sm">{text}</p><div className="mt-3"><CopyButton text={text}>Copy for your WhatsApp group</CopyButton></div></Card>;
}
export function Small({ children, run, bad }: { children: ReactNode; run: () => Promise<void>; bad?: boolean }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState("");
  return <span className="inline-flex flex-col"><button type="button" disabled={busy} className={`${quiet} disabled:opacity-50 ${bad ? "text-[#a81f30]" : ""}`} onClick={async () => { setBusy(true); setErr(""); try { await run(); } catch (e) { setErr(e instanceof Error ? e.message : "Please try again."); } finally { setBusy(false); } }}>{busy ? "Please wait…" : children}</button>{err ? <span role="alert" className="mt-1 max-w-64 text-xs font-semibold text-[#c02636]">{err}</span> : null}</span>;
}
