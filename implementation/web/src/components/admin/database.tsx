"use client";

import type { Cleaned, Neon } from "@/lib/admin/neon";
import { call, day, Go } from "@/components/market/ui";
import { Columns, Lines, num, Tile } from "./charts";
import { API } from "./cloud";
import { Card, Grid, ink, List, useData, Wait } from "./parts";

const mb = (b: number) => (b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`), short = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }), h1 = (n: number) => `${Math.round(n * 10) / 10}`;
const FREE_HOURS = 100;
function Meter({ label, share, text, sub }: { label: string; share: number | null; text: string; sub: string }) {
  const p = share === null ? 0 : Math.min(100, Math.max(1, share * 100)), color = p > 80 ? "#d6293e" : p > 60 ? "#c77700" : "#12925a";
  return <div><div className="flex items-baseline justify-between gap-3 text-sm"><b>{label}</b><span className="text-right font-bold tabular-nums">{text}</span></div><div className="mt-2 h-3 overflow-hidden rounded-full bg-[#eef0f5]" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(p)}><div className="h-full rounded-full" style={{ width: `${p}%`, background: color }} /></div><p className={`mt-1.5 text-xs ${ink}`}>{sub}</p></div>;
}
/** The database at Neon on one screen: room, hours, cost, what takes the room, and the cleaning. */
export function Database({ write }: { write: boolean }) {
  const n = useData<Neon>(`${API}?part=db`, undefined, 5 * 60_000), d = n.data; if (!d) return <Wait state={n.state} reload={n.reload} />;
  const a = d.awake, bad = d.say.filter((s) => s.bad), top = d.tables[0];
  return <div className="space-y-4">
    <section className={`rounded-3xl p-5 ${bad.length ? "bg-[#ffe6e8]" : "bg-[#e3f7ec]"}`}><h2 className="text-lg font-extrabold">{bad.length ? "Please look" : "The database is fine"}</h2>{bad.length ? <ul className="mt-1 list-disc pl-5 text-sm font-semibold">{bad.map((s) => <li key={s.text}>{s.text}</li>)}</ul> : <p className="mt-0.5 text-sm">{d.limit ? `${mb(d.bytes)} of ${mb(d.limit)} used. ` : ""}The free plan never sends a bill. At a limit it stops instead, and you are warned here before.</p>}</section>
    <Grid>
      <Card title="Free plan of Neon" note="Measured inside the database."><div className="space-y-5">
        <Meter label="Storage" share={d.share} text={d.limit ? `${mb(d.bytes)} of ${mb(d.limit)}` : mb(d.bytes)} sub={d.fullIn !== null ? `Full in about ${num(d.fullIn)} days at the speed of the last days.` : d.growth.length < 6 ? "The forecast starts after 5 days of measuring." : "It does not grow in a way that matters."} />
        <Meter label="Hours this month" share={a.cuHours / FREE_HOURS} text={`at least ${h1(a.cuHours)} of ${FREE_HOURS}`} sub={`Awake ${h1(a.month)} hours since ${a.since ? day(a.since) : "today"}. One hour awake counts as a quarter, and more under heavy load.`} />
      </div></Card>
      <Card title="Cost"><dl className="space-y-2 text-sm">{[["Now", "Free plan, $0"], ["This month at this pace", a.pace === null ? "after 24 hours of counting" : `about ${num(Math.round(a.pace))} of ${FREE_HOURS} hours`], ["Same use on the paid plan", d.paid === null ? "after 24 hours of counting" : `about $${d.paid.toFixed(2)} a month`]].map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className={ink}>{k}</dt><dd className="text-right font-bold">{v}</dd></div>)}</dl><p className={`mt-3 text-xs ${ink}`}>Prices of Neon: $0.106 an hour, $0.35 a GB. The 5 GB of data a month that may leave the free plan can only be read at Neon.</p><a href="https://console.neon.tech/app/projects" target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-10 items-center text-sm font-bold text-[#1f4fe0]">Open Neon</a></Card>
      <Card title="Hours awake a day" note="It sleeps after 5 quiet minutes. Sleep costs nothing.">{a.days.some((x) => x.hours) ? <Columns rows={a.days.slice(-14).map((x) => ({ name: short(x.day), value: x.hours }))} unit="hours" color="#8a5cf0" /> : <p className={`text-sm ${ink}`}>The counting started today.</p>}</Card>
      <Card title="Size a day">{d.growth.length > 1 ? <Lines labels={d.growth.map((g) => short(g.day))} series={[{ name: "MB", values: d.growth.map((g) => g.mb) }]} /> : <p className={`text-sm ${ink}`}>The line starts with the second day.</p>}</Card>
    </Grid>
    <Card title="Cleaning" note="Every night: old counters, ended logins, used codes, pictures in finished reports. Orders, money, tickets, people and the security log stay." action={write ? <Go quiet run={async () => { const r = (await call(API, { action: "clean" })) as unknown as { clean: Cleaned }; await n.reload(); return r.clean.rows ? `${num(r.clean.rows)} old rows removed.` : "Nothing old was left."; }}>Clean now</Go> : undefined}>{d.clean ? <p className="text-sm">Last time {day(d.clean.at)}: {d.clean.rows ? <><b>{num(d.clean.rows)} old rows</b> removed ({d.clean.what.map((w) => `${w.name.toLowerCase()} ${num(w.rows)}`).join(", ")}).</> : "nothing old was left."}</p> : <p className={`text-sm ${ink}`}>The first cleaning runs tonight.</p>}</Card>
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="All data" value={mb(d.bytes)} /><Tile label="Biggest part" value={top ? mb(top.bytes) : "–"} sub={top?.name} /><Tile label="Awake since" value={new Date(a.now).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })} sub={day(a.now)} /><Tile label="Room left" value={d.limit ? mb(Math.max(0, d.limit - d.bytes)) : "–"} sub="on the free plan" /></div>
    <Card title="What takes the room" note="New photos are made small on the phone before they are sent, and photos of past events are deleted."><List rows={d.tables} id={(t) => t.table} step={12} cols={[{ name: "Part", main: true, get: (t) => t.name }, { name: "Size", get: (t) => mb(t.bytes), sort: (t) => t.bytes }, { name: "Of it index", get: (t) => mb(t.index), sort: (t) => t.index }, { name: "Rows", get: (t) => (t.rows === null ? "–" : num(t.rows)), sort: (t) => t.rows ?? 0 }]} />{d.others.n ? <p className={`mt-3 text-sm ${ink}`}>{num(d.others.n)} smaller parts: {mb(d.others.bytes)}</p> : null}</Card>
  </div>;
}
