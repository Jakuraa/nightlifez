"use client";

import { useState } from "react";
import type { InstagramView } from "@/lib/admin/instagram";
import type { Results as R } from "@/lib/admin/results";
import type { ShareLink } from "@/app/api/admin/share/route";
import type { Insights } from "@/lib/insights/service";
import { call, day, Field, Go, inputCls, rs } from "@/components/market/ui";
import { Bars, C, Lines, num, pct, Split, Tile } from "./charts";
import { Card, Chip, Grid, ink, List, Pick, useData, Wait } from "./parts";
import { rupee } from "./views";

type Reload = () => Promise<void>;
const short = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const today = () => new Date(Date.now() + 330 * 6e4).toISOString().slice(0, 10);

/** Money in, money out. The owner adds costs here; an investor only reads. */
export function Results({ r, d, edit, reload }: { r: R; d: Insights; edit: boolean; reload: Reload }) {
  const [f, setF] = useState({ what: "", amount: "", kind: "Server", day: today(), monthly: "no" }), one = r.since === r.until, v = d.steps.visitors;
  const add = async () => { await call("/api/admin/results", { action: "add", ...f }); setF({ ...f, what: "", amount: "" }); await reload(); return "Added."; };
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Sales" value={rs(Math.round(r.sales))} sub={`${num(r.passes)} ${r.passes === 1 ? "pass" : "passes"} sold`} /><Tile label="Spent" value={rupee(r.spent)} sub={r.ads === null ? "ad spend is missing" : `${rupee(r.ads)} of it on ads`} />
        <Tile label="Result" value={`${r.result < 0 ? "−" : ""}${rupee(Math.abs(r.result))}`} sub="sales minus all costs" /><Tile label="Cost for each visitor" value={v && r.spent ? rupee(r.spent / v) : "–"} sub={`${num(v)} visitors`} />
      </div>
      {r.ads === null ? <Card title="Ad spend could not be read"><p className="text-sm">{r.adsError || "Meta did not answer."} The numbers below are without ads.</p></Card> : null}
      <Grid>
        {!one ? <Card title="Money in and out by day" wide><Lines labels={r.days.map((x) => short(x.day))} series={[{ name: "Sales", values: r.days.map((x) => Math.round(x.in)), format: rs }, { name: "Spent", values: r.days.map((x) => Math.round(x.out)), format: rs }]} /></Card> : null}
        <Card title="Where the money goes" note="Ad spend comes straight from Meta, before tax."><Bars rows={r.kinds.map((k) => ({ name: k.name, value: k.amount, note: pct(k.amount, r.spent) }))} format={rupee} color={C[2]} empty="Nothing spent in this time." /></Card>
        <Card title="Other costs" note={edit ? "Server, places, staff and everything besides ads." : undefined}><List rows={r.costs} id={(c) => c.id + c.day} step={6} empty="No other costs in this time." cols={[{ name: "Cost", main: true, get: (c) => <>{c.what}<span className={`block text-xs font-medium ${ink}`}>{c.kind}, {short(c.day)}{c.monthly ? ", every month" : ""}</span></> }, { name: "Amount", get: (c) => rupee(c.amount) }]} /></Card>
        {edit ? <Card title="Add a cost" note="Investors see it in their results."><div className="space-y-3">
          <Field label="What did you pay for?"><input className={inputCls} value={f.what} maxLength={60} onChange={(e) => setF({ ...f, what: e.target.value })} placeholder="Cloudflare server" /></Field>
          <div className="grid grid-cols-2 gap-3"><Field label="Amount in ₹"><input className={inputCls} inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value.replace(/[^\d.]/g, "") })} /></Field><Field label="Day"><input type="date" className={inputCls} value={f.day} onChange={(e) => setF({ ...f, day: e.target.value })} /></Field></div>
          <div><p className="mb-1.5 text-sm font-bold">Kind</p><Pick label="Kind" value={f.kind} set={(k) => setF({ ...f, kind: k })} items={["Server", "Venue", "Staff", "Marketing", "Other"].map((k) => [k, k] as const)} /></div>
          <div><p className="mb-1.5 text-sm font-bold">How often</p><Pick label="How often" value={f.monthly} set={(m) => setF({ ...f, monthly: m })} items={[["no", "One time"], ["yes", "Every month"]]} /></div>
          <Go run={add}>Add this cost</Go></div></Card> : null}
        {edit && r.all.length ? <Card title="All costs you added"><List rows={r.all} id={(c) => c.id} step={8} cols={[{ name: "Cost", main: true, get: (c) => <>{c.what}<span className={`block text-xs font-medium ${ink}`}>{c.kind}, {short(c.day)}{c.monthly ? c.end ? `, monthly until ${short(c.end)}` : ", every month" : ""}</span></> }, { name: "Amount", get: (c) => rupee(c.amount) }, { name: "Change", left: true, get: (c) => <span className="flex gap-2">{c.monthly && !c.end ? <span className="w-24"><Go quiet run={async () => { await call("/api/admin/results", { action: "end", id: c.id }); await reload(); }}>End</Go></span> : null}<span className="w-24"><Go quiet run={async () => { if (!window.confirm(`Delete “${c.what}”?`)) return; await call("/api/admin/results", { action: "delete", id: c.id }); await reload(); }}>Delete</Go></span></span> }]} /></Card> : null}
      </Grid>
      <p className={`text-xs ${ink}`}>Test orders never count. {r.organisers ? `${rs(r.organisers)} of these sales belong to organisers and are taken off. ` : ""}Sales are counted since 24 December 2026.</p>
    </div>
  );
}

const KIND: Record<string, string> = { REELS: "Reel", FEED: "Post", STORY: "Story", AD: "Ad" };
export function Instagram({ g }: { g: InstagramView }) {
  const s = g.site;
  if (!g.connected) return <Card title="Instagram is not connected"><p className="text-sm">The Meta key is missing. The steps are on the Ads page.</p></Card>;
  return (
    <div className="space-y-4">
      {g.error ? <Card title="Instagram did not answer fully"><p className="text-sm">{g.error}</p></Card> : null}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="People reached" value={num(g.reach)} sub="posts, reels and ads" /><Tile label="Profile visits" value={num(g.profile)} sub={g.reach ? `${pct(g.profile, g.reach)} of people reached` : undefined} /><Tile label="Came to the website" value={num(s.visitors)} sub="over the link in the profile" /><Tile label="Followers" value={num(g.followers)} sub={g.user ? `@${g.user}` : undefined} /></div>
      <Grid>
        <Card title="From Instagram to a booking" note="Visitors over your profile link, counted by the website."><Bars rows={[{ name: "Came to the website", value: s.visitors }, { name: "Tapped Book", value: s.booked, note: pct(s.booked, s.visitors) }, { name: "Finished the form", value: s.filled, note: pct(s.filled, s.visitors) }, { name: "Paid", value: s.paid, note: pct(s.paid, s.visitors) }]} empty="Nobody came over the profile link in this time." />{s.seconds !== null ? <p className={`mt-4 text-sm ${ink}`}>They usually stay {s.seconds} seconds.</p> : null}</Card>
        <Card title="What reached people"><Split parts={g.from.map((x) => ({ name: x.name, value: x.people }))} /></Card>
        {g.days.length > 1 ? <Card title="People reached by day" note="Instagram adds the newest day a little later." wide><Lines labels={g.days.map((x) => short(x.day))} series={[{ name: "People reached", values: g.days.map((x) => x.people) }]} /></Card> : null}
        <Card title="Posts and reels" note="All-time numbers, newest first." wide><List rows={g.posts} id={(p) => p.id} step={8} empty="No posts yet." cols={[{ name: "Post", main: true, get: (p) => <><a href={p.url} target="_blank" rel="noopener noreferrer" className="hover:text-[#a01aa6]">{p.text || "Without text"}</a><span className={`block text-xs font-medium ${ink}`}>{KIND[p.kind] ?? "Post"}, {day(p.at)}</span></> }, { name: "Reached", get: (p) => num(p.reach), sort: (p) => p.reach }, { name: "Views", get: (p) => num(p.views), sort: (p) => p.views }, { name: "Likes", get: (p) => num(p.likes), sort: (p) => p.likes }, { name: "Comments", get: (p) => num(p.comments), sort: (p) => p.comments, big: true }, { name: "Saved", get: (p) => num(p.saved), sort: (p) => p.saved }, { name: "Shared", get: (p) => num(p.shares), sort: (p) => p.shares, big: true }]} /></Card>
      </Grid>
      {g.updated ? <p className={`text-xs ${ink}`}>Instagram numbers from {day(g.updated)}. They can change for a day.</p> : null}
    </div>
  );
}

const WHO: Record<ShareLink["kind"], [string, string]> = { investor: ["Investor", "Sales, costs, visitors, ads and Instagram. No single visitors, no customers."], team: ["Website and ads team", "Every page, tap, visitor step and ad. No costs, no customers, no names."] };
/** Private links: whoever has the link can look, nobody can change anything. */
export function Share() {
  const l = useData<{ links: ShareLink[] }>("/api/admin/share"), [f, setF] = useState<{ name: string; kind: ShareLink["kind"]; days: "0" | "7" | "30" | "90" }>({ name: "", kind: "investor", days: "0" }), [copied, setCopied] = useState("");
  const url = (x: ShareLink) => `${location.origin}/share/${x.id}${x.key}`, ended = (x: ShareLink) => Boolean(x.until && Date.now() > x.until), set = (x: ShareLink, action: string) => async () => { await call("/api/admin/share", { action, id: x.id }); await l.reload(); };
  const copy = async (x: ShareLink) => { try { await navigator.clipboard.writeText(url(x)); setCopied(x.id); setTimeout(() => setCopied(""), 2500); } catch { window.prompt("Copy this link", url(x)); } };
  return (
    <Grid>
      <Card title="Share the numbers" note="They open a private link. No login, and they can only look."><div className="space-y-4">
        <Field label="Who gets it?"><input className={inputCls} value={f.name} maxLength={40} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Name of the person" /></Field>
        <div className="space-y-2" role="radiogroup" aria-label="What they see">{(Object.keys(WHO) as ShareLink["kind"][]).map((k) => <label key={k} className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3 text-sm ${f.kind === k ? "border-[#a01aa6] bg-[#fdf5fd]" : "border-[#e4e6f0]"}`}><input type="radio" name="kind" className="mt-1" checked={f.kind === k} onChange={() => setF({ ...f, kind: k })} /><span><b>{WHO[k][0]}</b><span className={`block ${ink}`}>{WHO[k][1]}</span></span></label>)}</div>
        <div><p className="mb-1.5 text-sm font-bold">How long it works</p><Pick label="How long it works" value={f.days} set={(days) => setF({ ...f, days })} items={[["0", "Until I close it"], ["7", "7 days"], ["30", "30 days"], ["90", "90 days"]]} /></div>
        <Go run={async () => { await call("/api/admin/share", { action: "new", ...f }); setF({ ...f, name: "" }); await l.reload(); return "The link is ready in the list."; }}>Make the link</Go></div></Card>
      <Card title="Links you gave" note="Give each person an own link. Then you can close one without the others.">{!l.data ? <Wait state={l.state} reload={l.reload} /> : !l.data.links.length ? <p className={`text-sm ${ink}`}>No links yet.</p> : <ul className="divide-y divide-[#eef0f5]">{l.data.links.map((x) => { const live = !x.off && !ended(x); return <li key={x.id} className="py-3 first:pt-0"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><b className="break-words">{x.name}</b><p className={`text-xs ${ink}`}>{WHO[x.kind][0]}, {x.until ? `works until ${day(new Date(x.until).toISOString())}` : "no end date"}<br />{x.last ? `Last opened ${day(new Date(x.last).toISOString())}` : "Not opened yet"}</p></div><Chip tone={live ? "good" : "bad"}>{live ? "Open" : x.off ? "Closed" : "Ended"}</Chip></div>
        <div className="mt-2 grid grid-cols-2 gap-2 text-sm">{live ? <><button type="button" onClick={() => void copy(x)} className="min-h-12 rounded-full bg-[#a01aa6] px-4 font-bold text-white">{copied === x.id ? "Copied" : "Copy link"}</button><a href={`https://wa.me/?text=${encodeURIComponent(`NIGHTLIFEZ performance, your private link: ${url(x)}`)}`} target="_blank" rel="noopener noreferrer" className="grid min-h-12 place-items-center rounded-full bg-[#157f45] px-4 font-bold text-white">Send on WhatsApp</a><Go quiet run={set(x, "close")}>Close</Go></> : !ended(x) ? <Go quiet run={set(x, "open")}>Open again</Go> : null}<Go quiet run={async () => { if (window.confirm(`Delete the link of ${x.name}? It stops at once.`)) await set(x, "delete")(); }}>Delete</Go></div></li>; })}</ul>}</Card>
    </Grid>
  );
}
