"use client";

import { useContext, useState } from "react";
import type { Lead, LeadStatus, OrganiserBehaviour, SheetState, StepLine } from "@/lib/marketplace/leads";
import type { Period } from "@/lib/insights/service";
import { today } from "@/components/market/Accounts";
import { CanChange, call, day, Field, Go, inputCls } from "@/components/market/ui";
import { CopyButton } from "@/components/organiser/Share";
import { saveCsv } from "@/components/organiser/csv";
import { Bars, C, num, pct, Tile } from "./charts";
import { type Def, TimePick, useFilters } from "./filters";
import { Card, Chip, Grid, ink, List, Panel, Pick, useData, Wait, type State } from "./parts";
import { Organisers, type Market } from "./tools";

const MARKET = "/api/market/admin";
const STATUS: Record<LeadStatus, [string, "good" | "bad" | "wait" | "main" | ""]> = { NOT_SPOKEN: ["Not spoken yet", "wait"], PENDING: ["Pending", "main"], CONVERTED: ["Converted", "good"], NOT_CONVERTED: ["Not converted", ""] };
const KEYS = Object.keys(STATUS) as LeadStatus[];
const STEP = ["Only in contact", "Logged in", "Brand created", "Event added", "Details sent", "Approved", "Event on sale", "First sale"];
const shown = (p: string) => (p.length === 12 && p.startsWith("91") ? `+91 ${p.slice(2, 7)} ${p.slice(7)}` : `+${p}`);
const plain = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const nameOf = (l: Lead) => l.brand || l.name || "No name yet";
const due = (l: Lead) => Boolean(l.nextOn) && l.nextOn <= today() && l.status !== "CONVERTED" && l.status !== "NOT_CONVERTED";
type Sub = "leads" | "papers" | "behaviour";

/** Everything about organisers in one place: whom to call, whose papers to check, and what they do on the website. */
export function OrganiserDesk({ m, state, reload }: { m: Market | null; state: State; reload: () => Promise<void> }) {
  const [sub, setSub] = useState<Sub>("leads"), wait = m?.organisers.filter((o) => o.details_status === "SUBMITTED" && o.status !== "SUSPENDED").length ?? 0;
  return (
    <div className="space-y-4">
      <Pick<Sub> label="Part" value={sub} set={setSub} items={[["leads", "Leads and calls"], ["papers", wait ? `Accounts and papers (${wait} waiting)` : "Accounts and papers"], ["behaviour", "What they do"]]} />
      {sub === "leads" ? <Leads /> : sub === "papers" ? (m ? <Organisers d={m} reload={reload} /> : <Wait state={state} reload={reload} />) : <OrgBehaviour />}
    </div>
  );
}

const NONE: Lead[] = [];
const LEAD_DEFS: Def<Lead>[] = [{ key: "last", name: "Last seen", kind: "date", get: (x) => x.last }, { key: "first", name: "First seen", kind: "date", get: (x) => x.first }, { key: "next", name: "Call again on", kind: "date", ahead: true, get: (x) => x.nextOn || null }, { key: "city", name: "City", kind: "pick", get: (x) => x.city }, { key: "step", name: "Reached", kind: "pick", order: STEP, get: (x) => STEP[x.step]! }, { key: "from", name: "Came from", kind: "pick", get: (x) => x.source }, { key: "calls", name: "Calls", kind: "pick", get: (x) => (x.calls > 2 ? "3 or more" : String(x.calls)) }];
function Leads() {
  const can = useContext(CanChange);
  const { data, state, reload } = useData<{ leads: Lead[]; sheet: SheetState }>(`${MARKET}?view=leads`), [f, setF] = useState<"all" | "due" | LeadStatus>("all"), [at, setAt] = useState<Lead | "new" | null>(null), flt = useFilters(data?.leads ?? NONE, LEAD_DEFS, "leads");
  if (!data) return <Wait state={state} reload={reload} />;
  const l = flt.list, count = (s: LeadStatus) => l.filter((x) => x.status === s).length, late = l.filter(due), rows = f === "all" ? l : f === "due" ? late : l.filter((x) => x.status === f);
  const csv = () => saveCsv("organiser-leads", [["Phone", "Name", "Brand", "City", "Status", "Reached", "Note", "Call again on", "Calls", "Last call", "Came from", "First seen", "Last seen"], ...rows.map((x) => [x.phone, x.name, x.brand, x.city, STATUS[x.status][0], STEP[x.step]!, x.note, x.nextOn, x.calls, day(x.calledAt), x.source, day(x.first), day(x.last)])]);
  return (
    <div className="space-y-4">
      {flt.bar}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Not spoken yet" value={num(count("NOT_SPOKEN"))} sub="call these first" onClick={() => setF("NOT_SPOKEN")} /><Tile label="Pending" value={num(count("PENDING"))} sub={late.length ? `${num(late.length)} to call today` : "waiting for an answer"} onClick={() => setF("PENDING")} /><Tile label="Converted" value={num(count("CONVERTED"))} sub={pct(count("CONVERTED"), l.length)} onClick={() => setF("CONVERTED")} /><Tile label="Not converted" value={num(count("NOT_CONVERTED"))} onClick={() => setF("NOT_CONVERTED")} /></div>
      <Card title="Organiser leads" note="Every organiser who wrote on WhatsApp or logged in. Tap one, call, then set the status yourself." action={<div className="flex shrink-0 flex-wrap justify-end gap-2">{can ? <button type="button" onClick={() => setAt("new")} className="min-h-11 rounded-full nlz-rgb px-4 text-sm font-bold text-white">Add a lead</button> : null}{rows.length ? <button type="button" onClick={csv} className="min-h-11 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">Download</button> : null}</div>}>
        <div className="mb-3"><Pick label="Which leads" value={f} set={setF} items={[["all", `All ${l.length}`], ...(late.length || f === "due" ? [["due", `Call today ${late.length}`] as const] : []), ...KEYS.map((k) => [k, `${STATUS[k][0]} ${count(k)}`] as const)]} /></div>
        <List key={f + flt.key} rows={rows} id={(x) => x.phone} step={15} open={setAt} search={(x) => `${x.name} ${x.brand} ${x.city} ${x.phone} ${x.note}`} empty={f === "all" ? "No organiser has written yet." : "Nobody in this group."} cols={[
          { name: "Organiser", main: true, get: (x) => <>{nameOf(x)}<span className={`block text-xs font-medium ${ink}`}>{shown(x.phone)}{x.city ? ` · ${x.city}` : ""}</span></> },
          { name: "Status", left: true, get: (x) => <Chip tone={STATUS[x.status][1]}>{STATUS[x.status][0]}</Chip> },
          { name: "Reached", left: true, get: (x) => STEP[x.step], sort: (x) => x.step },
          { name: "Call again", get: (x) => (x.nextOn ? <b className={due(x) ? "text-[#a81f30]" : ""}>{plain(x.nextOn)}</b> : "–") },
          { name: "Calls", get: (x) => num(x.calls), sort: (x) => x.calls },
          { name: "Last seen", get: (x) => day(x.last), sort: (x) => x.last }]} />
      </Card>
      <Sheet s={data.sheet} reload={reload} />
      {at ? <LeadPanel key={at === "new" ? "new" : at.phone} l={at === "new" ? null : at} close={() => setAt(null)} reload={reload} /> : null}
    </div>
  );
}

function LeadPanel({ l, close, reload }: { l: Lead | null; close: () => void; reload: () => Promise<void> }) {
  const [f, setF] = useState({ phone: l?.phone ?? "", name: l?.name ?? "", city: l?.city ?? "", status: l?.status ?? ("NOT_SPOKEN" as LeadStatus), note: l?.note ?? "", nextOn: l?.nextOn ?? "" });
  const story = useData<{ story: StepLine[] }>(l ? `${MARKET}?view=lead&phone=${l.phone}` : null), chat = useData<{ chat: { history: { me: boolean; text: string }[] } | null }>(l ? `/api/admin/customers?chat=${l.phone}` : null);
  const save = (called: boolean) => async () => { await call(MARKET, { action: "lead", ...f, called, ...(l ? {} : { add: true }) }); await reload(); close(); };
  const talk = chat.data?.chat?.history ?? [];
  return (
    <Panel title={l ? <>{nameOf(l)}<span className={`block text-sm font-medium ${ink}`}>{shown(l.phone)}</span></> : "Add a lead"} close={close}>
      <div className="space-y-4">
        {l ? <><div className="flex flex-wrap gap-2"><a href={`tel:+${l.phone}`} className="inline-flex min-h-11 items-center rounded-full nlz-rgb px-5 text-sm font-bold text-white">Call</a><a href={`https://wa.me/${l.phone}`} target="_blank" rel="noopener" className="inline-flex min-h-11 items-center rounded-full border border-[#d5d8e6] px-5 text-sm font-bold">Open in WhatsApp</a></div>
          <p className={`text-sm ${ink}`}>Reached: <b className="text-[#111319]">{STEP[l.step]}</b>. Came from: {l.source}. {l.calls ? `${l.calls} ${l.calls === 1 ? "call" : "calls"}, last ${day(l.calledAt)}.` : "No call yet."}</p></> : <Field label="Mobile number"><input className={inputCls} inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>}
        <div><p className="mb-2 text-sm font-bold">Status</p><Pick label="Status" value={f.status} set={(status) => setF({ ...f, status })} items={KEYS.map((k) => [k, STATUS[k][0]] as const)} /></div>
        <div className="grid grid-cols-2 gap-3"><Field label="Name"><input className={inputCls} maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="City"><input className={inputCls} maxLength={60} value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} /></Field></div>
        <Field label="Note"><textarea className={`${inputCls} py-2`} rows={3} maxLength={1000} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <Field label="Call again on"><input type="date" className={inputCls} value={f.nextOn} onChange={(e) => setF({ ...f, nextOn: e.target.value })} /></Field>
        <div className="grid gap-2 sm:grid-cols-2"><Go disabled={!f.phone.trim()} run={save(true)}>I called, save</Go><Go quiet disabled={!f.phone.trim()} run={save(false)}>Save only</Go></div>
        {l ? <><div><h3 className="font-extrabold">What they did in the account</h3>{!story.data ? <Wait state={story.state} reload={story.reload} /> : story.data.story.length ? <ul className="mt-2 space-y-1.5 text-sm">{story.data.story.slice(0, 30).map((s, i) => <li key={i} className="flex gap-3"><span className={`w-28 shrink-0 text-xs leading-5 ${ink}`}>{day(s.at)}</span><span className={s.kind === "error" ? "font-semibold text-[#a81f30]" : s.kind === "did" ? "font-semibold" : ""}>{s.kind === "open" ? `Opened ${s.what}` : s.kind === "error" ? `Stopped at ${s.what}` : s.what}</span></li>)}</ul> : <p className={`mt-1 text-sm ${ink}`}>Nothing yet. Steps are counted from this version on.</p>}</div>
          {talk.length ? <div><h3 className="font-extrabold">Last messages</h3><ul className="mt-2 space-y-2">{talk.slice(-10).map((x, i) => <li key={i} className={`max-w-[85%] whitespace-pre-line break-words rounded-2xl px-3.5 py-2.5 text-sm ${x.me ? "ml-auto bg-[#e3f7ec]" : "bg-[#f1f2f8]"}`}>{x.text}</li>)}</ul></div> : null}</> : null}
      </div>
    </Panel>
  );
}

/** The script goes into the owner's own Google Sheet. It accepts only messages with the secret key. */
const script = (key: string) => `const KEY = "${key}";
function doPost(e) {
  const out = (x) => ContentService.createTextOutput(JSON.stringify(x)).setMimeType(ContentService.MimeType.JSON);
  const d = JSON.parse(e.postData.contents);
  if (d.key !== KEY) return out({ ok: false, error: "key" });
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const book = SpreadsheetApp.getActiveSpreadsheet();
    const tab = book.getSheetByName("Organisers") || book.insertSheet("Organisers");
    const all = [d.head].concat(d.rows);
    if (tab.getMaxRows() < all.length) tab.insertRowsAfter(tab.getMaxRows(), all.length - tab.getMaxRows());
    tab.clearContents();
    tab.getRange(1, 1, all.length, d.head.length).setNumberFormat("@").setValues(all);
    tab.setFrozenRows(1);
    return out({ ok: true });
  } finally { lock.releaseLock(); }
}`;
function Sheet({ s, reload }: { s: SheetState; reload: () => Promise<void> }) {
  const [url, setUrl] = useState(s.url), [open, setOpen] = useState(false);
  const save = (u: string) => async () => { try { await call(MARKET, { action: "sheet", url: u }); } finally { await reload(); } return u ? "Your Google Sheet is connected." : "Switched off."; };
  return (
    <Card title="Copy in Google Sheets" note={s.url ? "Every change here goes to the tab “Organisers”. New leads arrive every hour. Change the status here, not in the Sheet." : "Connect it once. After that every lead and every status goes to your Sheet by itself."} action={<button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="min-h-11 shrink-0 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">{open ? "Close" : s.url ? "Change" : "Connect"}</button>}>
      <p className="text-sm">{s.error ? <><Chip tone="bad">Not sent</Chip> <span className="ml-1">{s.error}</span></> : s.url ? <><Chip tone="good">Connected</Chip> <span className={`ml-1 ${ink}`}>{s.at ? `Last sent ${day(s.at)}` : "Nothing sent yet"}</span></> : <Chip>Not connected</Chip>}</p>
      {open ? <div className="mt-4 space-y-4 text-sm">
        <ol className="list-decimal space-y-2 pl-5"><li>Open your Google Sheet, then Extensions, then Apps Script.</li><li>Delete what is there and paste this script. <span className="mt-1.5 block"><CopyButton text={script(s.key)}>Copy the script</CopyButton></span></li><li>Tap Deploy, New deployment, type Web app. Execute as: Me. Who has access: Anyone. Tap Deploy and allow it.</li><li>Copy the web app link and paste it here.</li></ol>
        <Field label="Web app link"><input className={inputCls} value={url} placeholder="https://script.google.com/macros/s/…/exec" onChange={(e) => setUrl(e.target.value)} /></Field>
        <div className="grid gap-2 sm:max-w-md sm:grid-cols-2"><Go disabled={!url.trim()} run={save(url)}>Connect and send</Go>{s.url ? <Go quiet run={async () => { const t = await save("")(); setUrl(""); return t; }}>Switch off</Go> : null}</div>
      </div> : null}
    </Card>
  );
}

const secs = (n: number | null) => (n === null ? "–" : n < 60 ? `${n} s` : `${Math.floor(n / 60)} min ${n % 60} s`);
function OrgBehaviour() {
  const [p, setP] = useState<Period>("week"), { data: b, state, reload } = useData<OrganiserBehaviour>(`${MARKET}?view=organiserBehaviour&period=${p}`);
  const s = b?.site, rows = (l: { name: string; people: number; times: number }[]) => l.slice(0, 12).map((x) => ({ name: x.name, value: x.people, note: `${num(x.times)} times` }));
  return (
    <div className="space-y-4">
      <TimePick value={p} set={setP} />
      {!b ? <Wait state={state} reload={reload} /> : <>
        <Card title="How far organisers come" note="All leads until today. The biggest drop is where they need your help."><Bars rows={b.reached.map((x) => ({ name: x.name, value: x.people, note: pct(x.people, b.reached[0]!.people) }))} /></Card>
        <Card title="Offer page, before the login" note="partner.nightlifez.com. Visitors have no name here.">{s ? <><div className="grid grid-cols-2 gap-3 lg:grid-cols-4"><Tile label="Visitors" value={num(s.visitors)} /><Tile label="Asked for the login code" value={num(s.asked)} sub={pct(s.asked, s.visitors)} /><Tile label="Left within 10 seconds" value={pct(s.quick, s.measured)} /><Tile label="Usual time on the page" value={secs(s.seconds)} /></div>
          <div className="mt-5 grid gap-6 lg:grid-cols-2"><div><h3 className="mb-2 text-sm font-extrabold">Where they came from</h3><Bars rows={s.from.slice(0, 8).map((x) => ({ name: x.name, value: x.visitors, note: `${num(x.asked)} asked for the code` }))} empty="No visitors in this time." /></div><div><h3 className="mb-2 text-sm font-extrabold">What they tapped</h3><Bars rows={s.taps.slice(0, 8).map((x) => ({ name: x.name, value: x.count }))} color={C[1]} empty="Nobody tapped anything in this time." /></div></div></> : <p className={`text-sm ${ink}`}>The visitor counter could not be read.</p>}</Card>
        <Grid>
          <Card title="Pages they open" note={`${num(b.active)} organisers were active in this time.`}><Bars rows={rows(b.opens)} empty="Nobody opened a page in this time." /></Card>
          <Card title="What they finish"><Bars rows={rows(b.did)} color={C[1]} empty="Nothing finished in this time." /></Card>
        </Grid>
        <Card title="Where they get stuck" note="The message the organiser saw. Help these people first."><Bars rows={rows(b.errors)} color={C[2]} empty="No errors in this time." /></Card>
      </>}
    </div>
  );
}
