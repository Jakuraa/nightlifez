"use client";

import { useState } from "react";
import type { Insights } from "@/lib/insights/service";
import type { OrgRow } from "@/lib/admin/god";
import type { Review } from "@/lib/intel/advisor";
import { WeekCard } from "@/components/intel/Advisor";
import { day, rs } from "@/components/market/ui";
import { num, Tile } from "./charts";
import { useFilters } from "./filters";
import { JourneyReport } from "./journey";
import { Card, Chip, ink, List, Panel, useData, Wait } from "./parts";
import { Visitors } from "./views";

const wait = (s: number | null) => (s === null ? "" : s < 90 ? `${s} s later` : s < 5400 ? `${Math.round(s / 60)} min later` : s < 172800 ? `${Math.round(s / 3600)} h later` : `${Math.round(s / 86400)} days later`);
/** What every visitor and every organiser does, step by step. Only looks, changes nothing. */
export function God({ d, sub, go }: { d: Insights; sub: string; go: (t: string) => void }) {
  if (sub === "people") return <Card title="Each visitor" note={`${num(d.steps.visitors)} people, the newest 300 are listed. Tap one for every tap and every second.`}><Visitors d={d} step={15} /></Card>;
  if (sub === "orgs") return <Orgs />; if (sub === "week") return <Week go={go} />; return <JourneyReport d={d} stay="/api/admin/god?part=stay" />;
}
function Orgs() {
  const v = useData<OrgRow[]>("/api/admin/god?part=orgs"), [at, setAt] = useState<OrgRow | null>(null), l = v.data ?? [], f = useFilters<OrgRow>(l, [{ key: "stuck", name: "Where they are", kind: "pick", get: (o) => o.stuck }, { key: "status", name: "Status", kind: "pick", get: (o) => o.status.toLowerCase().replace(/^./, (c) => c.toUpperCase()) }, { key: "last", name: "Last seen", kind: "date", get: (o) => o.last }, { key: "sales", name: "Sales", kind: "money", get: (o) => o.sales }], "god_orgs"); if (!v.data) return <Wait state={v.state} reload={v.reload} />;
  const week = l.filter((o) => o.last && Date.now() - Date.parse(o.last) < 7 * 864e5).length;
  return <div className="space-y-4"><div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Organisers" value={num(l.length)} /><Tile label="Here in the last 7 days" value={num(week)} /><Tile label="On sale, nothing sold" value={num(l.filter((o) => o.stuck === "On sale, nothing sold").length)} /><Tile label="Saw an error" value={num(l.filter((o) => o.errors).length)} sub="in 30 days" /></div>
    <Card title="Every organiser" note="30 days. Tap one to follow each step."><div className="mb-3">{f.bar}</div><List rows={f.list} id={(o) => o.id} step={15} first={2} open={setAt} search={(o) => o.name} empty="No organiser here." cols={[{ name: "Organiser", main: true, get: (o) => <>{o.name}<span className={`block text-xs font-medium ${ink}`}>{o.last ? `last here ${day(o.last)}` : "not here in 30 days"}</span></> }, { name: "Stands at", left: true, get: (o) => <Chip tone={o.stuck === "Selling" ? "good" : o.stuck === "On sale, nothing sold" ? "bad" : "wait"}>{o.stuck}</Chip> }, { name: "Days here", get: (o) => num(o.days), sort: (o) => o.days }, { name: "Things done", get: (o) => num(o.did), sort: (o) => o.did }, { name: "Errors", get: (o) => num(o.errors), sort: (o) => o.errors }, { name: "Sales", get: (o) => rs(o.sales), sort: (o) => o.sales }]} /></Card>
    {at ? <Life o={at} close={() => setAt(null)} /> : null}</div>;
}
function Life({ o, close }: { o: OrgRow; close: () => void }) {
  const v = useData<{ steps: { at: string; kind: string; what: string; wait: number | null }[]; pages: { name: string; times: number }[] }>(`/api/admin/god?part=org&id=${encodeURIComponent(o.id)}`), d = v.data, W: Record<string, string> = { open: "Opened", did: "Did", error: "Saw an error:" };
  return <Panel title={o.name} close={close}>{!d ? <Wait state={v.state} reload={v.reload} /> : <><p className={`text-sm ${ink}`}>Pages opened: {d.pages.map((p) => `${p.name} ${p.times}×`).join(", ") || "none"}</p>{d.steps.length ? <ol className="mt-4 border-l-2 border-[#e4e6f0] pl-4">{d.steps.map((s, i) => <li key={i} className="relative pb-4 text-sm"><span className="absolute -left-[23px] top-1 size-3 rounded-full" style={{ background: s.kind === "did" ? "#0f9d8a" : s.kind === "error" ? "#d23a4c" : "#a9aec0" }} /><time className={`text-xs ${ink}`}>{day(s.at)}</time><p><b>{W[s.kind] ?? ""}</b> {s.what}</p>{s.wait !== null ? <p className={`text-xs ${ink}`}>next step {wait(s.wait)}</p> : <p className={`text-xs ${ink}`}>last step</p>}</li>)}</ol> : <p className="mt-4 text-sm">No steps stored.</p>}</>}</Panel>;
}
function Week({ go }: { go: (t: string) => void }) {
  const v = useData<{ now: Review; at: string; past: Review[]; advice: { id: string; title: string; todo: string; area: string }[] }>("/api/admin/god?part=week"), d = v.data; if (!d) return <Wait state={v.state} reload={v.reload} />;
  return <div className="space-y-4"><WeekCard r={d.now} title="The last 7 days" />
    <Card title="Improve this next" note="From the advisor, most important first." action={<button type="button" onClick={() => go("intel/advisor")} className="min-h-10 text-sm font-bold text-[#1f4fe0]">All advice</button>}>{d.advice.length ? <ol className="list-decimal space-y-3 pl-5 text-sm">{d.advice.map((a) => <li key={a.id}><b>{a.title}</b><span className={`block ${ink}`}>{a.todo}</span></li>)}</ol> : <p className={`text-sm ${ink}`}>Nothing stands out this week.</p>}</Card>
    {d.past.length ? d.past.map((r) => <details key={r.to} className="rounded-3xl border border-[#e4e6f0] bg-white p-4"><summary className="min-h-11 cursor-pointer font-bold">Week until {r.to}</summary><div className="mt-3"><WeekCard r={r} title="Numbers" /></div></details>) : <p className={`px-1 text-sm ${ink}`}>Each Monday morning the finished week is kept here, and your phone gets a note.</p>}</div>;
}
