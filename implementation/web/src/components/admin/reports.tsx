"use client";

import { MatesDesk } from "./mates";
import { useContext, useState } from "react";
import type { Report, Status } from "@/lib/marketplace/reports";
import { CanChange, call, day, Go, inputCls } from "@/components/market/ui";
import { Notify } from "@/components/report/Notify";
import { Card, Chip, ink, List, Panel, Pick, type State, Wait } from "./parts";

export interface ReportsData { reports: Report[]; open: number; high: number; phones: number }
type Reload = () => Promise<void>;
const API = "/api/admin/reports", MARKET = "/api/market/admin";
const KIND: Record<Report["kind"], [string, "good" | "bad" | "wait" | "main" | ""]> = { problem: ["Problem", "bad"], confused: ["Stuck", "wait"], spam: ["Spam or bad listing", "bad"], idea: ["Idea", "main"], guard: ["Listing check", "bad"], crash: ["Page error", ""] };
const STATE: Record<Status, [string, "good" | "wait" | "bad"]> = { NEW: ["New", "bad"], WORKING: ["Working on it", "wait"], DONE: ["Solved", "good"] };
const WHO: Record<string, string> = { organiser: "Organiser", guest: "Guest", visitor: "Visitor, no login", system: "Found by the system" };
interface Try { at: string; what: string; title: string; words: string[]; topics: string }

/** Everything guests and organisers tell us, refused listings, and page errors. */
export function Reports({ d, state, reload, boss }: { d: ReportsData | null; state: State; reload: Reload; boss: boolean }) {
  const [f, setF] = useState<"open" | "people" | "guard" | "crash" | "done">("open"), [at, setAt] = useState<string | null>(null), can = useContext(CanChange), [scan, setScan] = useState<{ read: number; bad: { slug: string; title: string; org: string; level: string; words: string }[] } | null>(null);
  if (!d) return <Wait state={state} reload={reload} />;
  const all = d.reports, people = (r: Report) => r.kind !== "guard" && r.kind !== "crash", open = all.filter((r) => r.status !== "DONE" && (r.kind !== "crash" || r.level === "high")), sets = { open, people: all.filter((r) => people(r) && r.status !== "DONE"), guard: all.filter((r) => r.kind === "guard" && r.status !== "DONE"), crash: all.filter((r) => r.kind === "crash" && r.status !== "DONE"), done: all.filter((r) => r.status === "DONE") }, one = all.find((r) => r.id === at);
  const order = (l: Report[]) => [...l].sort((a, b) => Number(b.level === "high") - Number(a.level === "high") || b.lastAt.localeCompare(a.lastAt));
  return (
    <div className="space-y-4">
      <Card title="Reports" note="New reports knock on your phone when notifications are on. Tap one to read and answer.">
        <div className="mb-4"><Pick label="Which reports" value={f} set={setF} items={[["open", `Open ${sets.open.length}`], ["people", `From people ${sets.people.length}`], ["guard", `Listing check ${sets.guard.length}`], ["crash", `Page errors ${sets.crash.length}`], ["done", "Solved"]]} /></div>
        <List key={f} rows={order(sets[f])} id={(r) => r.id} step={10} open={(r) => setAt(r.id)} search={(r) => `${r.body} ${r.name} ${r.org} ${r.phone} ${r.event} ${r.stage}`} empty={f === "open" ? "Nothing is open. Good." : "Nothing here."} cols={[
          { name: "Report", main: true, get: (r) => <><span className="line-clamp-2">{r.body}</span><span className={`block text-xs font-medium ${ink}`}>{[r.org || r.name || WHO[r.who], r.stage].filter(Boolean).join(" · ").slice(0, 90)}</span></> },
          { name: "Kind", left: true, get: (r) => <Chip tone={r.kind === "guard" && r.level !== "high" ? "wait" : KIND[r.kind][1]}>{r.kind === "guard" ? (r.level === "high" ? "Refused listing" : "Please look") : KIND[r.kind][0]}</Chip> },
          { name: "State", get: (r) => <Chip tone={STATE[r.status][1]}>{STATE[r.status][0]}</Chip> }, { name: "Times", get: (r) => (r.times > 1 ? `${r.times}×` : "") }, { name: "Last", get: (r) => day(r.lastAt), sort: (r) => r.lastAt }]} />
      </Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Notifications on this phone" note={d.phones ? `${d.phones} ${d.phones === 1 ? "phone gets" : "phones get"} new reports now.` : "No phone gets new reports yet."}><Notify kind="TEAM" /></Card>
        <Card title="Listing check" note="Every event, brand name, ticket name, code and ad is read before it is saved. A direct offer of sex, hookups, drugs, betting or weapons is refused at once. Unclear words are allowed and shown here. Photos are not read.">
          <Go quiet run={async () => { const r = await call<NonNullable<typeof scan>>(API, { action: "scan" }); setScan(r); await reload(); return r.bad.length ? `${r.bad.length} of ${r.read} need a look.` : `All ${r.read} listings are clean.`; }}>Check all present listings now</Go>
          {scan?.bad.length ? <ul className="mt-4 divide-y divide-[#eef0f5] text-sm">{scan.bad.map((b, i) => <li key={i} className="py-2"><b className="break-words">{b.title}</b> <Chip tone={b.level === "block" ? "bad" : "wait"}>{b.level === "block" ? "Forbidden" : "Please look"}</Chip><span className={`block ${ink}`}>{b.org}: {b.words}{b.slug ? <> · <a className="font-bold text-[#1f4fe0]" href={`https://nightlifez.com/events/${b.slug}`} target="_blank" rel="noopener">Open</a></> : null}</span></li>)}</ul> : null}
        </Card>
      </div>
      <MatesDesk can={can} boss={boss} />
      {one ? <OneReport r={one} close={() => setAt(null)} reload={reload} can={can} boss={boss} /> : null}
    </div>
  );
}
function OneReport({ r, close, reload, can, boss }: { r: Report; close: () => void; reload: Reload; can: boolean; boss: boolean }) {
  const [text, setText] = useState(""), [inside, setInside] = useState(false), set = (status: Status) => async () => { await call(API, { id: r.id, status }); await reload(); if (status === "DONE") close(); }, tries = (r.detail.tries ?? []) as Try[], trail = (r.detail.trail ?? []) as string[], reach = r.kind !== "crash" && r.kind !== "guard";
  const facts = ([["From", [WHO[r.who], r.org, r.name].filter((x, i, a) => x && a.indexOf(x) === i).join(", ")], ["Phone", r.phone], ["Where", r.page], ["Step", r.stage], ["Event", r.event], ["Phone type", r.device], ["First", day(r.at)], ["Last", r.times > 1 ? `${day(r.lastAt)}, ${r.times} times` : ""], ["Code place", String(r.detail.where ?? "")]] as const).filter(([, v]) => v);
  return (
    <Panel title={<>{KIND[r.kind][0]}<span className={`block text-sm font-medium ${ink}`}>{r.id}</span></>} close={close}>
      <div className="space-y-4 text-sm">
        <div className="flex flex-wrap gap-2"><Chip tone={STATE[r.status][1]}>{STATE[r.status][0]}</Chip>{r.level === "high" ? <Chip tone="bad">Important</Chip> : null}</div>
        <p className="whitespace-pre-line break-words rounded-2xl bg-[#f6f7fb] p-4 text-base font-semibold">{r.body}</p>
        <dl className="space-y-1.5">{facts.map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className={`shrink-0 ${ink}`}>{k}</dt><dd className="break-all text-right font-bold">{k === "Event" ? <a className="text-[#1f4fe0]" href={`https://nightlifez.com/events/${v}`} target="_blank" rel="noopener">{v}</a> : v}</dd></div>)}</dl>
        {tries.length ? <div><h3 className="font-extrabold">Every try</h3><ul className="mt-2 space-y-2">{[...tries].reverse().map((t, i) => <li key={i} className="rounded-2xl bg-[#fff1e6] p-3"><b>{t.title || t.what}</b><span className="block">{t.words.map((w) => `“${w}”`).join(", ")}</span><span className={`block text-xs ${ink}`}>{t.what}, {day(t.at)}</span></li>)}</ul></div> : null}
        {trail.length ? <div><h3 className="font-extrabold">What went wrong before (UTC)</h3><ul className={`mt-1 list-disc break-words pl-5 ${ink}`}>{trail.map((t, i) => <li key={i}>{t}</li>)}</ul></div> : null}
        {r.shot ? <a href={`${API}?shot=${r.id}`} target="_blank" rel="noopener"><img src={`${API}?shot=${r.id}`} alt="Photo of the screen" className="w-full rounded-2xl border border-[#e4e6f0]" /></a> : null}
        {r.notes.map((n) => <div key={n.id} className={`rounded-2xl p-3 ${n.inside ? "bg-[#fff8e8]" : n.team ? "ml-6 bg-[#e3ebff]" : "bg-[#f6f7fb]"}`}><b className="text-xs">{n.team ? n.name || "Team" : r.name || "Customer"}{n.inside ? " (only for the team)" : ""} · {day(n.at)}</b><p className="whitespace-pre-line break-words">{n.text}</p></div>)}
        {can ? <><div><label className="block font-bold">{inside || !reach ? "Note for the team" : "Your answer"}<textarea className={`${inputCls} py-2`} rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /></label>{reach ? <label className="mt-2 flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5" checked={inside} onChange={(e) => setInside(e.target.checked)} />Only for the team, not for the customer</label> : null}
          <div className="mt-2"><Go disabled={text.trim().length < 2} run={async () => { const x = await call<{ whatsapp: boolean }>(API, { id: r.id, text, inside: inside || !reach }); setText(""); await reload(); return inside || !reach ? "Saved." : x.whatsapp ? "Sent, also on WhatsApp." : "Saved. The person sees it under My reports."; }}>{inside || !reach ? "Save the note" : "Send the answer"}</Go></div></div>
          <div className="grid grid-cols-2 gap-2">{r.status !== "WORKING" && r.status !== "DONE" ? <Go quiet run={set("WORKING")}>Working on it</Go> : null}{r.status !== "DONE" ? <Go quiet run={set("DONE")}>Solved</Go> : <Go quiet run={set("NEW")}>Open again</Go>}</div>
          {boss && r.orgId && (r.kind === "guard" || r.kind === "spam") ? <Go quiet run={async () => { const note = window.prompt(`Stop all sales of ${r.org}? Write the reason. The organiser reads it.`, "Your listing breaks the rules of NIGHTLIFEZ."); if (!note) return; await call(MARKET, { action: "decide", id: r.orgId, decision: "SUSPEND", note }); await call(API, { id: r.id, text: `Stopped the organiser: ${note}`, inside: true }); await reload(); return "The organiser is stopped. Nothing of him is on sale now."; }}>Stop this organiser</Go> : null}</> : null}
      </div>
    </Panel>
  );
}
