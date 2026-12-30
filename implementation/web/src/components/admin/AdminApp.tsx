"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import type { AdsView } from "@/lib/admin/ads";
import type { InstagramView } from "@/lib/admin/instagram";
import type { Results as ResultsData } from "@/lib/admin/results";
import type { Viewer } from "@/lib/admin/access";
import type { Insights } from "@/lib/insights/service";
import { type Filter, filterQuery, type Period } from "@/lib/insights/dims";
import { Row } from "./analytics";
import { FilterLine, TimePick, VisitorFilter } from "./filters";
import { resetClientSession } from "@/lib/clientSession";
import { CanChange, day, LoginBox, rs } from "@/components/market/ui";
import { num, pct, Tile } from "./charts";
import { Bell } from "@/components/bell/Bell";
import { Card, Grid, ink, Panel, Pick, useData, Wait } from "./parts";
import { Ads, Behaviour, Findings, findings, FunnelCard, rupee, TimeCard, Visitors } from "./views";
import { OrganiserDesk } from "./leads";
import { ContactBook, OwnerBooks } from "./accounts";
import { Customers, Events, Money, Orders, OrgAds, Requests, WhatsApp, type Control, type Market, type People } from "./tools";
import type { Overview } from "./system";
import { type ReportsData } from "./reports";
import { LookPick, useLook } from "@/components/Theme";

const BellSettings = dynamic(() => import("@/components/bell/BellSettings").then((m) => m.BellSettings), { loading: () => <Wait state="load" reload={async () => {}} /> });
const Team = dynamic(() => import("./system").then((m) => m.Team), { loading: () => <Wait state="load" reload={async () => {}} /> });
const Intel = dynamic(() => import("@/components/intel/Intel").then((m) => m.Intel), { loading: () => <Wait state="load" reload={async () => {}} /> });
const God = dynamic(() => import("./god").then((m) => m.God), { loading: () => <Wait state="load" reload={async () => {}} /> });
const Reports = dynamic(() => import("./reports").then((m) => m.Reports), { loading: () => <Wait state="load" reload={async () => {}} /> });
const Technical = dynamic(() => import("./tech").then((m) => m.Technical), { loading: () => <Wait state="load" reload={async () => {}} /> });
const People = dynamic(() => import("./people").then((m) => m.People), { loading: () => <Wait state="load" reload={async () => {}} /> });
const Results = dynamic(() => import("./growth").then((m) => m.Results), { loading: () => <Wait state="load" reload={async () => {}} /> });
const Instagram = dynamic(() => import("./growth").then((m) => m.Instagram), { loading: () => <Wait state="load" reload={async () => {}} /> });
const Share = dynamic(() => import("./growth").then((m) => m.Share), { loading: () => <Wait state="load" reload={async () => {}} /> });
const Reach = dynamic(() => import("./reach").then((m) => m.Reach), { loading: () => <Wait state="load" reload={async () => {}} /> });
const Settings = dynamic(() => import("./system").then((m) => m.Settings), { loading: () => <Wait state="load" reload={async () => {}} /> });

const TABS = [["home", "Home", "M3 11l9-8 9 8v10h-6v-6H9v6H3z"], ["intel", "Intelligence", "M12 3a6 6 0 00-4 10.500V17h8v-3.500A6 6 0 0012 3zM9 21h6"], ["god", "God mode", "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z"], ["results", "Results", "M4 19h16M6 16v-5m4 5V7m4 9v-7m4 7V4"], ["behaviour", "Analytics", "M4 20V10m6 10V4m6 16v-7m4 7H2"], ["ads", "Ads", "M3 11v3l12 5V6L3 11zm12-2a4 4 0 010 7M6 15v4h3"], ["instagram", "Instagram", "M4 8a4 4 0 014-4h8a4 4 0 014 4v8a4 4 0 01-4 4H8a4 4 0 01-4-4zM12 9a3 3 0 100 6 3 3 0 000-6zM16.500 7.500h.01"], ["customers", "Customers", "M9 11a4 4 0 100-8 4 4 0 000 8zm-7 9c0-4 3-6 7-6s7 2 7 6m1-9a3 3 0 100-6m5 15c0-3-2-5-4-5.500"], ["events", "Events", "M4 6h16v14H4zM4 10h16M8 3v4m8-4v4"], ["orders", "Orders", "M4 7h16v4a2 2 0 000 4v3H4v-3a2 2 0 000-4zM14 7v11"], ["money", "Money", "M6 4h12M6 9h12M9 4c6 0 6 8 0 8H6l8 8"], ["accounts", "Accounts", "M5 3h14v18H5zM9 8h6M9 12h6M9 16h3"], ["organisers", "Organisers", "M4 21V8l8-5 8 5v13M9 21v-6h6v6"], ["reports", "Reports", "M4 4h16v12H9l-5 5zM12 7v4M12 13.500h.01"], ["whatsapp", "WhatsApp", "M4 20l1.500-4A8 8 0 1112 20a8 8 0 01-4-1z"], ["reach", "Messages", "M6 9a6 6 0 0112 0c0 6 2.500 7 2.500 7h-17S6 15 6 9zm4 11a2.200 2.200 0 004 0"], ["tech", "Technical", "M4 5h16v6H4zM4 13h16v6H4zM8 8h.01M8 16h.01M12 8h5M12 16h5"], ["team", "Team", "M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z"], ["settings", "Settings", "M4 7h10m4 0h2M4 17h2m4 0h10M16 5v4M8 15v4"]] as const;
type Tab = (typeof TABS)[number][0];
const LOOK: Tab[] = ["home", "god", "behaviour", "instagram", "orders"];
const MAIN: Tab[] = ["home", "behaviour", "ads", "customers"], TIMED: Tab[] = ["home", "god", "results", "behaviour", "ads", "instagram", "events"];
/** The side menu: pages in groups, and the parts of a page below it. */
const GROUPS: [string, Tab[]][] = [["", ["home", "intel", "god"]], ["Growth", ["behaviour", "ads", "instagram", "results", "reach"]], ["Sales", ["events", "orders", "customers", "whatsapp"]], ["Money", ["money", "accounts"]], ["People", ["organisers", "reports", "team"]], ["System", ["tech", "settings"]]];
const PARTS: Partial<Record<Tab, [string, string][]>> = {
  intel: [["plan", "Plan"], ["advisor", "Advisor"], ["numbers", "Numbers"], ["settings", "Settings"]], god: [["paths", "Exact paths"], ["people", "Each visitor"], ["orgs", "Organisers"], ["week", "Weekly review"]],
  behaviour: [["all", "Overview"], ["live", "Right now"], ["from", "Sources"], ["who", "Audience"], ["how", "Behaviour"], ["paths", "Paths"], ["money", "Buying"], ["speed", "Speed"], ["google", "Google"]],
  money: [["all", "Everything"], ["bank", "Match with bank"], ["pay", "Pay organisers"], ["refunds", "Refunds"], ["orders", "Paid orders"]], accounts: [["all", "Everything"], ["now", "Whose money"], ["orgs", "By organiser"], ["months", "By month"]]
};
const Icon = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;

/** One place for the owner. With a private numbers link (statsKey) only the numbers open, never customers or money. */
/** One line on top of every page: what it is for. */
const HELP: Record<Tab, string> = {
  intel: "What to do now, what was done for you, and if the business is on its way.", home: "Today at a glance. The red line in the funnel is where most people leave.", results: "Money in, money out, and what each visitor costs.", instagram: "How many people see your page, and how many come to the website.", behaviour: "Who visits, from where, with which phone, and where they stop. Tap a part of a chart to filter by it.", ads: "What each ad costs and what it brings. Judge an ad by Book taps and sales, not by views.",
  customers: "Everybody who wrote to us or filled the form. Tap a name to read and answer.", events: "How many people see each event. Tap an event to open it or stop its sale.", orders: "Every booking. Green means the money is paid.", money: "Match the bank, pay organisers, refund buyers.", accounts: "Your commission, whose money is in the bank, and the book of every organiser.",
  reach: "Send a message to the phones of your guests, now or at a set time.", organisers: "Check papers, follow every lead after your call, and see where organisers stop.", whatsapp: "The AI, the messages and the bookings waiting for you.", god: "Every step of every visitor and organiser: where from, where to, how long, and where they left.", reports: "What guests and organisers tell you, refused listings and page errors.", tech: "Are the servers healthy, how hard do they work, and what do they cost.", team: "Give somebody the admin page or a part of it, or share the numbers with a link.", settings: "Your own login, activity log, support, website and cities.",
};
export function AdminApp({ statsKey }: { statsKey?: string }) {
  const [look, setLook] = useLook("admin", "dark"), [sub, setSub] = useState(""), [tab, setTab] = useState<Tab>("home"), [period, setPeriod] = useState<Period>("today"), [more, setMore] = useState(false), [tones, setTones] = useState(false), [filter, setFilter] = useState<Filter>({}), cuts = tab === "behaviour" || tab === "events" || tab === "god", cut = cuts ? filterQuery(filter) : "";
  const ins = useData<Insights & { viewer: Viewer }>(`/api/admin/insights?period=${period}${cut}`, statsKey, 60_000), who = ins.data?.viewer, tabs = who ? TABS.filter((t) => who.tabs.includes(t[0])) : statsKey ? TABS.slice(0, 1) : TABS;
  const go = useCallback((t: string) => { if (location.hash.slice(1) !== t) location.hash = t; setMore(false); window.scrollTo(0, 0); }, []);
  useEffect(() => { const read = () => { const [h = "", part = ""] = location.hash.slice(1).split("/"); setTab(tabs.some((t) => t[0] === h) ? (h as Tab) : "home"); setSub(part); }; read(); addEventListener("hashchange", read); return () => removeEventListener("hashchange", read); }, [tabs.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const change = !statsKey && Boolean(who?.write.includes(tab)), can = (t: Tab) => Boolean(who?.tabs.includes(t)), need = (...t: Tab[]) => t.includes(tab) && can(tab), full = !statsKey, ready = ins.state === "ok", boss = who?.kind === "admin";
  const ads = useData<AdsView>(ready && need("home", "ads") && can("ads") ? `/api/admin/ads?period=${period}` : null, statsKey, 600_000);
  const money = useData<ResultsData>(ready && need("results") ? `/api/admin/results?period=${period}` : null, statsKey, 600_000), insta = useData<InstagramView>(ready && need("instagram") ? `/api/admin/instagram?period=${period}` : null, statsKey, 600_000);
  const people = useData<People>(ready && full && need("customers", "orders", "whatsapp") ? "/api/admin/customers" : null, undefined, 60_000);
  const ctl = useData<Control>(ready && full && can("whatsapp") && need("home", "events", "whatsapp") ? "/api/admin/control" : null, undefined, 60_000);
  const market = useData<Market>(ready && full && (can("money") || can("organisers") || can("ads") || can("events")) && need("home", "events", "money", "organisers", "ads") ? "/api/market/admin" : null);
  const rep = useData<ReportsData>(ready && full && need("reports") ? "/api/admin/reports" : null, undefined, 60_000), count = useData<{ open: number; high: number }>(ready && full && can("reports") ? "/api/admin/reports?count=1" : null, undefined, 60_000);
  const old = useData<Overview>(ready && full && need("team", "settings") ? "/api/admin/overview" : null);
  const d = ins.data, m = market.data, c = ctl.data, waitOrg = m?.organisers.filter((o) => o.details_status === "SUBMITTED" && o.status !== "SUSPENDED").length ?? 0, ask = (c?.bookings.length ?? 0) + (c?.areas.length ?? 0);
  const badge: Partial<Record<Tab, number>> = { organisers: waitOrg, ads: m?.ads.filter((a) => a.status === "HELD").length ?? 0, money: m ? m.money.asks.length + m.money.payouts.filter((p) => p.status === "READY").length : 0, whatsapp: ask, reports: count.data?.open ?? 0 }, title = TABS.find((t) => t[0] === tab)![1];
  const out = async () => { resetClientSession(); await fetch("/api/auth/signout", { method: "POST" }).catch(() => {}); location.href = "/"; };
  if (ins.state === "login" || ins.state === "closed") return <main className="mx-auto min-h-screen max-w-md px-4 pt-16"><LoginBox who={statsKey ? "This private link is closed or not complete. Ask NIGHTLIFEZ for a new one." : ins.state === "closed" ? "This account has no access yet. Ask the super admin, or log in from the owner's phone." : "Send LOGIN from the owner's phone."} /></main>;
  const link = (t: (typeof TABS)[number], phone = false) => <button key={t[0]} type="button" aria-current={tab === t[0] ? "page" : undefined} onClick={() => go(t[0])} className={phone ? `flex min-h-12 items-center gap-3 rounded-2xl border px-4 text-left font-bold ${tab === t[0] ? "border-[#1f4fe0] bg-[#f5f8ff]" : "border-[#e4e6f0]"}` : `flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left text-sm font-bold ${tab === t[0] ? "nlz-rgb text-white" : "text-white/75 hover:bg-white/10 hover:text-white"}`}><Icon d={t[2]} />{t[1]}{badge[t[0]] ? <span className="ml-auto rounded-full bg-[#e0662f] px-2 text-xs leading-5 text-white">{badge[t[0]]}</span> : null}</button>;

  return (
    <div className="min-h-screen bg-[#f6f7fb] text-[#111319] lg:pl-56">
      <style dangerouslySetInnerHTML={{ __html: "[data-testid=site-footer]{display:none!important}body>div.flex-1{padding-bottom:0!important}" }} />
      <aside className="fixed inset-y-0 left-0 z-50 hidden w-56 flex-col gap-1 overflow-y-auto bg-[#0b0d14] p-3 lg:flex"><a href="/" className="mb-3 flex items-center gap-2.5 px-2 pt-2 text-white"><img src="/brand/nightlifez-globe.png" alt="" className="size-8 rounded-lg" /><span><b className="block leading-tight">NIGHTLIFEZ</b><span className="text-xs text-white/60">{who?.kind === "investor" ? "Investor view" : who?.kind === "team" ? "Team view" : statsKey ? "Numbers" : who?.kind === "staff" ? (who.write.length ? "Team" : "Read only") : "Super admin"}</span></span></a><nav aria-label="Admin" className="space-y-3">{GROUPS.map(([g, l]) => { const mine = l.flatMap((k) => tabs.filter((t) => t[0] === k)); return mine.length ? <div key={g} className="space-y-0.5">{g ? <p className="px-3 pb-0.5 pt-1 text-[11px] font-bold uppercase tracking-wider text-white/45">{g}</p> : null}{mine.map((t) => <div key={t[0]}>{link(t)}{tab === t[0] && PARTS[t[0]] && full ? <div className="my-1 ml-5 space-y-0.5 border-l border-white/15 pl-2">{PARTS[t[0]]!.map(([k, n], i) => { const on = sub ? sub === k : !i; return <button key={k} type="button" aria-current={on ? "true" : undefined} onClick={() => go(`${t[0]}/${k}`)} className={`block min-h-9 w-full rounded-lg px-2.5 text-left text-[13px] font-semibold ${on ? "bg-white/15 text-white" : "text-white/65 hover:text-white"}`}>{n}</button>; })}</div> : null}</div>)}</div> : null; })}</nav><div className="mt-3"><LookPick look={look} set={setLook} onDark /></div>{full ? <button type="button" onClick={() => void out()} className="mt-auto min-h-11 shrink-0 rounded-xl px-3 text-left text-sm font-bold text-white/60 hover:text-white">Log out</button> : null}</aside>
      <header className="sticky top-0 z-40 border-b border-[#e4e6f0] bg-white/95 backdrop-blur"><div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5 lg:px-6"><h1 className="text-lg font-extrabold tracking-tight">{title}</h1><span className={`text-xs ${ink}`} role="status">{d ? <><b className={d.online ? "text-[#0a7a43]" : ""}>● {num(d.online)} online</b><span className="hidden sm:inline"> · {day(d.updated)}</span></> : ""}</span>{ready && full && who?.kind !== "investor" ? <span className="ml-auto sm:order-last sm:ml-0"><Bell q="side=team" go={go} news={() => void ins.reload()} settings={() => setTones(true)} /></span> : null}{TIMED.includes(tab) ? <div className="flex w-full flex-wrap gap-1.5 sm:ml-auto sm:w-auto"><Row><TimePick value={period} set={setPeriod} /></Row>{cuts ? <VisitorFilter filter={filter} set={setFilter} options={d?.options} /> : null}</div> : null}</div></header>

      {tones ? <Panel title="Sound and notifications" close={() => setTones(false)}><CanChange.Provider value={true}><BellSettings side="TEAM" q="side=team" /></CanChange.Provider></Panel> : null}
      {PARTS[tab] && full && tab !== "intel" && tab !== "behaviour" ? <div className="mx-auto max-w-6xl px-3 pt-3 sm:px-4 lg:hidden"><Row><Pick label="Part" value={sub || PARTS[tab]![0]![0]} set={(k) => go(`${tab}/${k}`)} items={PARTS[tab]!} /></Row></div> : null}
      <main className="mx-auto max-w-6xl px-3 pb-28 pt-4 sm:px-4 lg:px-6 lg:pb-12">
        {!d ? <Wait state={ins.state} reload={ins.reload} /> : (<CanChange.Provider value={change}><div className={ins.data?.period === period ? "" : "opacity-50"}><p className={`mb-3 px-1 text-sm ${ink}`}>{HELP[tab]}{full && !change && !LOOK.includes(tab) ? <b className="text-[#7a4f00]"> You can only look here.</b> : null}</p>{cuts ? <div className="mb-3"><FilterLine filter={filter} set={setFilter} /></div> : null}
          {tab === "home" ? <Home d={d} ads={ads.data} c={c} m={m} open={count.data?.open ?? 0} go={(t) => { if (tabs.some((x) => x[0] === t)) go(t); }} statsKey={statsKey} people={who?.kind !== "investor"} reload={async () => { await ctl.reload(); }} /> : null}
          {tab === "intel" && full ? <Intel url="/api/admin/intel" advisor="/api/admin/advisor" part={sub} may={change && Boolean(boss)} go={go} /> : null}
          {tab === "god" && full ? <God d={d} sub={sub} go={go} /> : null}
          {tab === "behaviour" ? <Behaviour key={sub} first={sub} main={Boolean(who?.main) && full} google={full} d={d} statsKey={statsKey} people={who?.kind !== "investor"} filter={filter} set={setFilter} load={(q) => [`/api/admin/insights?period=${period}${q}`, statsKey]} /> : null}
          {tab === "ads" && m && !statsKey ? <div className="mb-4"><OrgAds d={m} reload={market.reload} /></div> : null}
          {tab === "ads" ? (ads.data ? <Ads a={ads.data} d={d} /> : <Wait state={ads.state} reload={ads.reload} />) : null}
          {tab === "results" ? (money.data ? <Results r={money.data} d={d} edit={change} reload={money.reload} /> : <Wait state={money.state} reload={money.reload} />) : null}
          {tab === "instagram" ? (insta.data ? <Instagram g={insta.data} /> : <Wait state={insta.state} reload={insta.reload} />) : null}
          {tab === "customers" ? (people.data ? <div className="space-y-4"><Customers p={people.data} reload={people.reload} chats={Boolean(who?.phones)} /><ContactBook /></div> : <Wait state={people.state} reload={people.reload} />) : null}
          {tab === "orders" ? (people.data ? <Orders p={people.data} /> : <Wait state={people.state} reload={people.reload} />) : null}
          {tab === "events" ? <Events d={d} c={c} m={m} reload={ctl.reload} reloadMarket={market.reload} /> : null}
          {tab === "money" ? (m ? <Money d={m} part={sub} reload={market.reload} /> : <Wait state={market.state} reload={market.reload} />) : null}
          {tab === "accounts" ? <OwnerBooks part={sub} /> : null}
          {tab === "reports" ? <Reports d={rep.data} state={rep.state} reload={async () => { await Promise.all([rep.reload(), count.reload()]); }} boss={Boolean(boss)} /> : null}
          {tab === "tech" ? <Technical main={Boolean(who?.main)} write={change} /> : null}
          {tab === "organisers" ? <OrganiserDesk m={m} state={market.state} reload={market.reload} /> : null}
          {tab === "whatsapp" ? (c ? <WhatsApp c={c} p={people.data} reload={ctl.reload} /> : <Wait state={ctl.state} reload={ctl.reload} />) : null}
          {tab === "reach" ? <Reach /> : null}
          {tab === "team" ? (old.data ? <div className="space-y-4"><People /><Share /><Team o={old.data} reload={old.reload} /></div> : <Wait state={old.state} reload={old.reload} />) : null}
          {tab === "settings" ? (old.data ? <Settings o={old.data} reload={old.reload} boss={Boolean(boss)} /> : <Wait state={old.state} reload={old.reload} />) : null}
        </div></CanChange.Provider>)}
      </main>

      <nav aria-label="Admin" className="fixed inset-x-0 bottom-0 z-[60] flex border-t border-[#e4e6f0] bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">{(tabs.length > 5 ? tabs.filter((t) => MAIN.includes(t[0])) : tabs).map((t) => <button key={t[0]} type="button" aria-current={tab === t[0] ? "page" : undefined} onClick={() => go(t[0])} className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${tab === t[0] ? "text-[#1f4fe0]" : ink}`}><Icon d={t[2]} />{t[1]}</button>)}{tabs.length > 5 ? <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className={`relative flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-bold ${more || !MAIN.includes(tab) ? "text-[#1f4fe0]" : ink}`}><Icon d="M4 7h16M4 12h16M4 17h16" />More{waitOrg + ask + (count.data?.open ?? 0) ? <span className="absolute right-[22%] top-2 size-2 rounded-full bg-[#e0662f]" /> : null}</button> : null}</nav>
      {more ? <div className="fixed inset-0 z-[55] flex items-end bg-black/45 lg:hidden" onClick={() => setMore(false)}><div className="grid max-h-[85vh] w-full grid-cols-2 gap-2 overflow-y-auto rounded-t-3xl bg-white p-4 pb-24" onClick={(e) => e.stopPropagation()}><div className="col-span-2"><LookPick look={look} set={setLook} /></div>{tabs.filter((t) => !MAIN.includes(t[0])).map((t) => link(t, true))}<button type="button" onClick={() => void out()} className={`min-h-12 rounded-2xl border border-[#e4e6f0] px-4 text-left font-bold ${ink}`}>Log out</button></div></div> : null}
    </div>
  );
}

function Home({ d, ads, c, m, open, go, statsKey, people, reload }: { people: boolean; open: number; d: Insights; ads: AdsView | null; c: Control | null; m: Market | null; go: (t: string) => void; statsKey?: string; reload: () => Promise<void> }) {
  const s = d.steps, b = d.before, sales = d.events.reduce((a, e) => a + e.sales, 0), sold = d.events.reduce((a, e) => a + e.paid, 0), wait = m?.organisers.filter((o) => o.details_status === "SUBMITTED" && o.status !== "SUSPENDED").length ?? 0, check = m?.money.orders.filter((o) => o.stage === "CHECKING").length ?? 0, refund = m?.money.orders.filter((o) => o.stage === "REFUND DUE").length ?? 0, failed = c?.days.at(-1)?.failed ?? 0, asks = (c?.bookings.length ?? 0) + (c?.areas.length ?? 0);
  const todo = ([[open, open === 1 ? "new report from a guest, an organiser or the system" : "new reports from guests, organisers and the system", "reports"], [wait, wait === 1 ? "organiser waits for approval" : "organisers wait for approval", "organisers"], [m?.ads.filter((x) => x.status === "HELD").length ?? 0, m?.ads.filter((x) => x.status === "HELD").length === 1 ? "paid ad of an organiser to approve" : "paid ads of organisers to approve", "ads"], [check, `paid ${check === 1 ? "order" : "orders"} to check with your bank`, "money"], [refund, refund === 1 ? "buyer waits for a refund" : "buyers wait for a refund", "money"], [failed, `WhatsApp ${failed === 1 ? "message" : "messages"} failed today`, "whatsapp"]] as const).filter(([n]) => n);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Sales" value={rs(sales)} sub={`${num(sold)} ${sold === 1 ? "pass" : "passes"} sold`} onClick={statsKey ? undefined : () => go("orders")} />
        <Tile label="Visitors" value={num(s.visitors)} now={b ? s.visitors : undefined} then={b?.steps.visitors} vs={b?.label} onClick={() => go("behaviour")} />
        <Tile label="Tapped Book" value={num(s.form)} now={b ? s.form : undefined} then={b?.steps.form} vs={b?.label} onClick={() => go("behaviour")} />
        <Tile label="Ad spend" value={ads?.connected ? rupee(ads.total.spend) : "–"} sub={ads?.connected ? `${num(ads.total.visitors)} ${ads.total.visitors === 1 ? "visitor" : "visitors"} from ads` : ads ? `Meta not connected · ${pct(ads.total.visitors, s.visitors)} of visitors from ads` : " "} onClick={() => go("ads")} />
      </div>
      {!statsKey && (asks || todo.length) ? <Card title="Needs you now">{c && asks ? <Requests c={c} reload={reload} /> : null}{todo.length ? <ul className={`space-y-2 ${asks ? "mt-3" : ""}`}>{todo.map(([n, t, to]) => <li key={t}><button type="button" onClick={() => go(to)} className="flex min-h-12 w-full items-center justify-between gap-3 rounded-2xl bg-[#fff1e6] px-4 text-left text-sm font-bold text-[#7a3a00]"><span>{num(n)} {t}</span><span aria-hidden="true">→</span></button></li>)}</ul> : null}</Card> : null}
      <Grid>
        <Card title="What the numbers say"><Findings list={findings(d, ads)} go={go} /></Card>
        <TimeCard d={d} />
        <FunnelCard d={d} />
        {people ? <Card title="Latest visitors"><Visitors d={d} statsKey={statsKey} step={5} plain /></Card> : null}
      </Grid>
      {d.notes.length && !statsKey ? <Card title="Messages for you" note="Paid bookings, requests and refunds of the last 7 days."><Notes d={d} /></Card> : null}
    </div>
  );
}
function Notes({ d }: { d: Insights }) {
  const [n, setN] = useState(4);
  return <><ul className="space-y-2">{d.notes.slice(0, n).map((x, i) => <li key={i} className="whitespace-pre-line break-words rounded-2xl bg-[#f6f7fb] p-3 text-sm"><span className={`text-xs ${ink}`}>{day(x.at)}</span>{"\n"}{x.text}</li>)}</ul>{d.notes.length > n ? <button type="button" onClick={() => setN(n + 8)} className="mt-3 min-h-10 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">Show more</button> : null}</>;
}
