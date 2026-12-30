"use client";

import { openReport, setReportOrg } from "@/lib/trouble";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { Box, call, Field, Go, inputCls } from "@/components/market/ui";
import { Chip, Panel, useData, Wait } from "@/components/admin/parts";
import { resetClientSession } from "@/lib/clientSession";
import { rememberRole, switchRole } from "@/lib/roleSwitch";
import { ORG_KINDS } from "@/lib/marketplace/bellTypes";
import type { Power } from "@/lib/marketplace/team";
import { LookPick, useLook } from "@/components/Theme";
import { Bell } from "@/components/bell/Bell";
import { Events } from "./Events";
import { HomeTab } from "./HomeTab";
import { Login } from "./Login";
import { MoneyTab } from "./MoneyTab";
import { API, api, ROLE, type Home } from "./types";

const Door = dynamic(() => import("./Door").then((m) => m.Door), { loading: () => <Wait state="load" reload={async () => {}} /> });
const Numbers = dynamic(() => import("./Numbers").then((m) => m.NumbersTab), { loading: () => <Wait state="load" reload={async () => {}} /> });
const Intel = dynamic(() => import("@/components/intel/Intel").then((m) => m.Intel), { loading: () => <Wait state="load" reload={async () => {}} /> });
const Ads = dynamic(() => import("./Ads").then((m) => m.Ads), { loading: () => <Wait state="load" reload={async () => {}} /> });
const Help = dynamic(() => import("./Help").then((m) => m.Help), { loading: () => <Wait state="load" reload={async () => {}} /> }), SettingsTab = dynamic(() => import("./Settings").then((m) => m.SettingsTab), { loading: () => <Wait state="load" reload={async () => {}} /> });
const BellSettings = dynamic(() => import("@/components/bell/BellSettings").then((m) => m.BellSettings), { loading: () => <Wait state="load" reload={async () => {}} /> });
const Team = dynamic(() => import("./Team").then((m) => m.Team), { loading: () => <Wait state="load" reload={async () => {}} /> });

export type Tab = "home" | "intel" | "events" | "door" | "numbers" | "ads" | "money" | "team" | "account" | "help";
const TABS: { id: Tab; name: string; power: Power | null; d: string }[] = [
  { id: "home", name: "Home", power: null, d: "M3 11l9-8 9 8v10h-6v-6H9v6H3z" },
  { id: "intel", name: "Intelligence", power: "insights", d: "M12 3a6 6 0 00-4 10.500V17h8v-3.500A6 6 0 0012 3zM9 21h6" },
  { id: "events", name: "Events", power: "events", d: "M4 6h16v14H4zM4 10h16M8 3v4m8-4v4" },
  { id: "door", name: "Door", power: "door", d: "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 12h8" },
  { id: "money", name: "Money", power: "money", d: "M6 4h12M6 9h12M9 4c6 0 6 8 0 8H6l8 8" },
  { id: "numbers", name: "Analytics", power: "insights", d: "M4 20V10m6 10V4m6 16v-7m4 7H2" },
  { id: "ads", name: "Ads and links", power: "ads", d: "M3 11v3l12 5V6L3 11zm12-2a4 4 0 010 7M6 15v4h3" },
  { id: "team", name: "Team", power: "owner", d: "M9 11a4 4 0 100-8 4 4 0 000 8zm-7 9c0-4 3-6 7-6s7 2 7 6m1-9a3 3 0 100-6m5 15c0-3-2-5-4-5.500" },
  { id: "account", name: "Settings", power: "owner", d: "M4 7h10m4 0h2M4 17h2m4 0h10M16 4.500v5M8 14.500v5" },
  { id: "help", name: "Help", power: null, d: "M12 21a9 9 0 100-18 9 9 0 000 18zM9.500 9.500a2.500 2.500 0 114 2c-1 .700-1.500 1.200-1.500 2.300M12 17h.010" }
];
const Icon = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
const Logo = () => <div className="flex min-w-0 items-center gap-2.5"><img src="/brand/nightlifez-globe.png" alt="" className="size-9 rounded-xl" /><div><div className="font-extrabold leading-tight tracking-tight">NIGHTLIFEZ</div><div className="text-sm text-[#5e6473]">Organisers</div></div></div>;

export function OrganiserApp() {
  const [look, setLook] = useLook("organiser", "system"), [org, setOrg] = useState(""), [tab, setTab] = useState<Tab>("home"), [eventId, setEventId] = useState(""), [more, setMore] = useState(false), [tones, setTones] = useState(false), [name, setName] = useState("");
  const home = useData<Home>(org ? api(org) : API, undefined, 90_000), d = home.data, o = d?.organiser, reload = home.reload;
  const may = useCallback((p: Power | null) => !p || Boolean(o?.powers.includes(p)), [o]);
  const tabs = TABS.filter((t) => may(t.power) && (t.id !== "home" || o?.role !== "DOOR") && (t.id !== "intel" || may("money")));
  const go = useCallback((t: Tab, id = "") => { setEventId(id); setMore(false); if (location.hash.slice(1) !== t) location.hash = t; else setTab(t); window.scrollTo(0, 0); }, []);
  useEffect(() => { try { setOrg(localStorage.getItem("nlz_org") ?? ""); } catch { /* private window */ } const read = () => { const h = location.hash.slice(1) as Tab; if (TABS.some((t) => t.id === h)) setTab(h); }; read(); addEventListener("hashchange", read); return () => removeEventListener("hashchange", read); }, []);
  useEffect(() => setReportOrg(o?.id ?? ""), [o?.id]);
  // somebody who was taken out of a team must not stay stuck on that organiser
  useEffect(() => { if (org && d && !o) { setOrg(""); try { localStorage.removeItem("nlz_org"); } catch { /* private window */ } } }, [org, d, o]);
  const now = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id ?? "home";
  const oid = o?.id;
  useEffect(() => { if (oid) { rememberRole("organiser"); void call(api(oid), { action: "seen", tab: now }).catch(() => {}); } }, [oid, now]); // which pages organisers use
  const out = async () => { resetClientSession(); await fetch("/api/auth/signout", { method: "POST" }).catch(() => {}); location.href = "/organiser/sell"; };

  if (home.state === "login") return <main className="mx-auto min-h-screen max-w-md bg-[#f6f7fb] px-4 pt-6 text-[#111319]"><Logo /><div className="mt-6"><Login /></div></main>;
  if (!d) return <main className="mx-auto min-h-screen max-w-3xl bg-[#f6f7fb] px-4 pt-6 text-[#111319]"><Logo /><div className="mt-6"><Wait state={home.state} reload={reload} /></div></main>;
  if (!o) return (
    <main className="mx-auto min-h-screen max-w-md bg-[#f6f7fb] px-4 pt-6 text-[#111319]"><Logo />
      <div className="mt-6 space-y-3"><Box title="What is your brand called?" note="Your buyers see this name on every event."><Field label="Brand or company name"><input className={inputCls} value={name} maxLength={60} autoComplete="organization" onChange={(x) => setName(x.target.value)} /></Field><div className="mt-4"><Go disabled={name.trim().length < 3} run={async () => { await call(API, { action: "start", name }); await reload(); }}>Continue</Go></div></Box>
        <p className="px-2 text-sm text-[#5e6473]">You work for an organiser? Ask them to add your number {d.phone ? <b className="text-[#111319]">{d.phone}</b> : null} to their team, then open this page again. <button type="button" onClick={() => void switchRole("guest")} className="font-bold text-[#1f4fe0]">Back to my tickets</button> or <button type="button" onClick={() => void out()} className="font-bold text-[#1f4fe0]">log out</button></p></div>
    </main>);

  const props = { d, o, org: o.id, reload, go };
  const chip = o.status === "APPROVED" ? <Chip tone="good">Approved</Chip> : o.status === "PENDING" ? <Chip tone="wait">{o.details ? "Being checked" : "New"}</Chip> : <Chip tone="bad">{o.status === "REJECTED" ? "Please correct" : "On hold"}</Chip>;
  const main4 = tabs.slice(0, tabs.length > 5 ? 4 : 5), rest = tabs.filter((t) => !main4.includes(t));
  const who = <div className="min-w-0">{d.seats.length > 1 ? <select aria-label="Organiser" value={o.id} onChange={(e) => { setOrg(e.target.value); try { localStorage.setItem("nlz_org", e.target.value); } catch { /* private window */ } go("home"); }} className="min-h-11 w-full rounded-xl border border-[#d5d8e6] bg-white px-3 text-base font-bold">{d.seats.map((s) => <option key={s.orgId} value={s.orgId}>{s.name}</option>)}</select> : <p className="truncate font-extrabold">{o.name}</p>}<p className="mt-1 flex items-center gap-2 text-sm text-[#5e6473]">{o.role === "OWNER" ? chip : ROLE[o.role][0]}</p></div>;
  return (
    <div className="min-h-screen bg-[#f6f7fb] text-[#111319] lg:grid lg:grid-cols-[232px_1fr]">
      <aside className="sticky top-0 hidden h-screen flex-col border-r border-[#e4e6f0] bg-white p-4 lg:flex">
        <Logo /><div className="mt-6 border-y border-[#eef0f5] py-4">{who}</div>
        <nav aria-label="Pages" className="mt-3 space-y-1">{tabs.map((t) => <button key={t.id} type="button" aria-current={now === t.id ? "page" : undefined} onClick={() => go(t.id)} className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left font-bold ${now === t.id ? "bg-[#e3ebff] text-[#173bb0]" : "text-[#4a5060] hover:bg-[#f6f7fb]"}`}><Icon d={t.d} />{t.name}</button>)}</nav>
        <div className="mt-auto pt-3"><LookPick look={look} set={setLook} /></div><button type="button" onClick={() => openReport()} className="mt-1 min-h-11 rounded-xl px-3 text-left font-bold text-[#4a5060] hover:bg-[#f6f7fb]">Report a problem</button><button type="button" onClick={() => void switchRole("guest")} className=" min-h-11 rounded-xl px-3 text-left font-bold text-[#4a5060] hover:bg-[#f6f7fb]">⇄ Switch to guest</button><button type="button" onClick={() => void out()} className="min-h-11 rounded-xl px-3 text-left font-bold text-[#5e6473] hover:bg-[#f6f7fb]">Log out</button>
      </aside>
      <main className="mx-auto w-full max-w-5xl px-4 pb-28 pt-4 lg:px-8 lg:pb-16 lg:pt-8">
        <header className="mb-4 flex items-start justify-between gap-3 lg:hidden"><Logo /><div className="max-w-[50%] text-right [&_p]:justify-end">{who}</div></header>
        <div className="mb-4 flex items-center justify-between gap-3"><h1 className="min-w-0 text-2xl font-extrabold tracking-tight sm:text-3xl">{TABS.find((t) => t.id === now)!.name}</h1><Bell q={`org=${encodeURIComponent(o.id)}`} orgApi={may("events") ? api(o.id) : undefined} go={(t) => go(t as Tab)} news={() => void reload()} settings={() => setTones(true)} /></div>
        {tones ? <Panel title="Sound and notifications" close={() => setTones(false)}><BellSettings side="ORG" q={`org=${encodeURIComponent(o.id)}`} kinds={ORG_KINDS.filter((k) => may(k.power as Power)).map((k) => k.id)} /></Panel> : null}
        {d.answers ? <a href="/report" className="mb-4 flex min-h-12 items-center justify-between gap-3 rounded-2xl bg-[#e3ebff] px-4 font-bold text-[#173bb0]"><span>NIGHTLIFEZ answered your report</span><span aria-hidden>→</span></a> : null}
        {now === "home" ? <HomeTab {...props} /> : now === "intel" ? <Intel url={api(o.id, "view=intel")} advisor={api(o.id, "view=advisor")} post={api(o.id)} may={o.role === "OWNER"} go={(t) => go(t as Tab)} /> : now === "events" ? <Events {...props} openId={eventId} /> : now === "door" ? <Door {...props} openId={eventId} /> : now === "numbers" ? <Numbers {...props} openId={eventId} /> : now === "ads" ? <Ads {...props} openId={eventId} /> : now === "money" ? <MoneyTab {...props} /> : now === "team" ? <Team {...props} /> : now === "help" ? <Help {...props} /> : <SettingsTab key={o.id} {...props} />}
      </main>
      <nav aria-label="Pages" className="fixed inset-x-0 bottom-0 z-40 border-t border-[#e4e6f0] bg-white nlz-safe-bottom lg:hidden">
        {more ? <div className="grid grid-cols-2 gap-2 border-b border-[#eef0f5] p-3"><div className="col-span-2"><LookPick look={look} set={setLook} /></div>{rest.map((t) => <button key={t.id} type="button" onClick={() => go(t.id)} className={`flex min-h-12 items-center gap-3 rounded-2xl border px-4 text-left font-bold ${now === t.id ? "border-[#1f4fe0] bg-[#f5f8ff]" : "border-[#e4e6f0]"}`}><Icon d={t.d} />{t.name}</button>)}<button type="button" onClick={() => { setMore(false); openReport(); }} className="min-h-12 rounded-2xl border border-[#e4e6f0] px-4 text-left font-bold">Report a problem</button><button type="button" onClick={() => void switchRole("guest")} className="min-h-12 rounded-2xl border border-[#e4e6f0] px-4 text-left font-bold">⇄ Switch to guest</button><button type="button" onClick={() => void out()} className="min-h-12 rounded-2xl border border-[#e4e6f0] px-4 text-left font-bold text-[#5e6473]">Log out</button></div> : null}
        <div className="grid grid-flow-col auto-cols-fr">{main4.map((t) => <button key={t.id} type="button" aria-current={now === t.id ? "page" : undefined} onClick={() => go(t.id)} className={`flex min-h-14 min-w-0 flex-col items-center justify-center gap-0.5 text-xs font-bold ${now === t.id ? "text-[#173bb0]" : "text-[#5e6473]"}`}><Icon d={t.d} />{t.name}</button>)}
          <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-xs font-bold ${more || rest.some((t) => t.id === now) ? "text-[#173bb0]" : "text-[#5e6473]"}`}><svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2.2" /><circle cx="12" cy="12" r="2.2" /><circle cx="19" cy="12" r="2.2" /></svg>More</button></div>
      </nav>
    </div>
  );
}
export interface TabProps { d: Home; o: NonNullable<Home["organiser"]>; org: string; reload: () => Promise<void>; go: (t: Tab, eventId?: string) => void }
