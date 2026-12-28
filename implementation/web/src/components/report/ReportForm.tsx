"use client";

import { useCallback, useEffect, useState } from "react";
import { call, Field, Go, inputCls, smallPhoto } from "@/components/market/ui";
import { Panel } from "@/components/ui/Panel";
import type { Report } from "@/lib/marketplace/reports";
import { hasSignedInHint } from "@/lib/clientSession";
import { lastTrouble, phoneKind, reportOrg, type AskReport } from "@/lib/trouble";
import { Notify } from "./Notify";

const API = "/api/market/report", KEEP = "nlz_reports";
const KINDS = [["problem", "Something does not work"], ["confused", "I am stuck or confused"], ["spam", "Spam, fraud or a bad listing"], ["idea", "Idea or feedback"]] as const, ASK: Record<string, string> = { problem: "What did you tap, and what happened?", confused: "Where are you stuck? What do you want to do?", spam: "What is wrong with it?", idea: "What should be better?" };
type Kind = (typeof KINDS)[number][0];
const keys = (): { id: string; secret: string }[] => { try { const k = JSON.parse(localStorage.getItem(KEEP) ?? "[]") as { id: string; secret: string }[]; return Array.isArray(k) ? k.slice(0, 20) : []; } catch { return []; } };

export function ReportForm({ ask, done }: { ask: AskReport; done?: () => void }) {
  const [kind, setKind] = useState<Kind>(ask.kind ?? "problem"), [text, setText] = useState(""), [phone, setPhone] = useState(""), [file, setFile] = useState<File | null>(null), [sent, setSent] = useState(false), [login, setLogin] = useState(true);
  useEffect(() => setLogin(hasSignedInHint()), []);
  if (sent) return <div className="space-y-4"><div className="rounded-3xl bg-[#e3f7ec] p-5"><p className="text-lg font-extrabold text-[#0a6b3b]">Thank you. Our team has it now.</p><p className="mt-1 text-sm">{login ? "You see our answer under “My reports”, and on WhatsApp if you wrote to us today." : "You see our answer under “My reports” on this phone."}</p></div>{login ? <Notify kind="USER" /> : null}<a href="/report" className="flex min-h-12 items-center justify-center rounded-full border border-[#d5d8e6] font-bold">My reports</a>{done ? <button type="button" onClick={done} className="min-h-12 w-full rounded-full nlz-rgb font-bold text-white">Go on</button> : null}</div>;
  const send = async () => {
    const f = new FormData(), side = location.pathname.startsWith("/organiser") ? "organiser" : "guest";
    f.set("report", JSON.stringify({ kind, text, phone, side, org: reportOrg(), event: ask.event ?? /^\/events\/([a-z0-9-]+)/.exec(location.pathname)?.[1] ?? "", stage: ask.stage ?? "", page: location.pathname + location.hash.slice(0, 30), device: phoneKind(), trail: lastTrouble() }));
    if (file) f.set("file", new File([await smallPhoto(file)], "photo.jpg", { type: "image/jpeg" }));
    const r = await call<{ id: string; secret: string }>(API, f); try { localStorage.setItem(KEEP, JSON.stringify([r, ...keys()].slice(0, 20))); } catch { /* private window */ } setSent(true);
  };
  return (
    <div className="space-y-4">
      {ask.stage ? <p className="rounded-2xl bg-[#f6f7fb] p-3 text-sm">About: <b>{ask.stage}</b></p> : null}
      <div role="radiogroup" aria-label="What is it about?" className="grid gap-2 sm:grid-cols-2">{KINDS.map(([k, n]) => <button key={k} type="button" role="radio" aria-checked={kind === k} onClick={() => setKind(k)} className={`min-h-12 rounded-2xl border px-4 text-left text-sm font-bold ${kind === k ? "border-[#1f4fe0] bg-[#f5f8ff] text-[#173bb0]" : "border-[#e4e6f0] bg-white"}`}>{n}</button>)}</div>
      <Field label={ASK[kind]!} hint="Tamil, Hindi, Kannada or English, all fine."><textarea className={`${inputCls} py-3`} rows={4} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <Field label="Photo of the screen (optional)"><input type="file" accept="image/*" className="mt-2 block w-full text-sm font-medium" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></Field>
      {login ? null : <Field label="WhatsApp number (optional)" hint="Only if we may ask you back."><input className={inputCls} type="tel" inputMode="tel" autoComplete="tel-national" maxLength={18} value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>}
      <Go disabled={text.trim().length < 4} run={send}>Send to NIGHTLIFEZ</Go>
      <p className="text-xs text-[#5e6473]">We add the page you are on, your phone type and the last error, so we can find it fast. Never your passwords or payment details.</p>
    </div>
  );
}
export function ReportWindow({ ask, close }: { ask: AskReport; close: () => void }) { return <Panel title={ask.title ?? "Tell us"} close={close}><ReportForm ask={ask} done={close} /></Panel>; }

const STATE = { NEW: ["We have it", "bg-[#e3ebff] text-[#173bb0]"], WORKING: ["We are on it", "bg-[#fff1d6] text-[#7a4f00]"], DONE: ["Solved", "bg-[#e3f7ec] text-[#0a6b3b]"] } as const, when = (s: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(s));
/** The page /report: write something new, and see our answers. */
export function MyReports() {
  const [d, setD] = useState<{ reports: Report[]; login: boolean } | null>(null), [bad, setBad] = useState(false), [ask, setAsk] = useState<AskReport | null>(null);
  const load = useCallback(async () => { try { setD(await call(API, { action: "mine", keys: keys() })); setBad(false); } catch { setBad(true); } }, []);
  useEffect(() => { void load(); const q = new URLSearchParams(location.search), e = q.get("event") ?? ""; if (/^[a-z0-9-]{3,120}$/.test(e)) setAsk({ kind: "spam", event: e, stage: e.replace(/-/g, " ") }); else setAsk({}); }, [load]);
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <section className="rounded-3xl border border-[#e4e6f0] bg-white p-5"><h2 className="mb-4 text-lg font-extrabold">Tell us</h2>{ask ? <ReportForm key={ask.event ?? ""} ask={ask} done={() => { setAsk({ ...ask, event: undefined, stage: undefined, kind: "problem" }); void load(); window.scrollTo(0, 0); }} /> : null}</section>
      <section className="rounded-3xl border border-[#e4e6f0] bg-white p-5"><h2 className="text-lg font-extrabold">My reports</h2>
        {bad ? <p className="mt-2 text-sm">This could not be read. <button type="button" onClick={() => void load()} className="min-h-11 font-bold text-[#1f4fe0]">Try again</button></p> : !d ? <div className="mt-3 h-24 animate-pulse rounded-2xl bg-[#eef0f5]" /> : !d.reports.length ? <p className="mt-2 text-sm text-[#5e6473]">Nothing yet. Your reports and our answers stand here.</p> : <ul className="mt-3 space-y-3">{d.reports.map((r) => <One key={r.id} r={r} reload={load} />)}</ul>}
        {d?.login && d.reports.length ? <div className="mt-4"><Notify kind="USER" /></div> : null}
      </section>
    </div>
  );
}
function One({ r, reload }: { r: Report; reload: () => Promise<void> }) {
  const [text, setText] = useState(""), [n, cls] = STATE[r.status];
  return <li className="rounded-2xl bg-[#f6f7fb] p-4 text-sm"><div className="flex items-center justify-between gap-3"><span className={`rounded-xl px-2.5 py-1 text-xs font-bold ${cls}`}>{n}</span><span className="text-xs text-[#5e6473]">{when(r.at)}</span></div><p className="mt-2 whitespace-pre-line break-words font-semibold">{r.body}</p>
    {r.notes.map((x) => <div key={x.id} className={`mt-2 rounded-2xl p-3 ${x.team ? "bg-white" : "ml-6 bg-[#e3ebff]"}`}><b className="text-xs">{x.team ? "NIGHTLIFEZ" : "You"} · {when(x.at)}</b><p className="whitespace-pre-line break-words">{x.text}</p></div>)}
    <details className="mt-2"><summary className="flex min-h-11 cursor-pointer items-center font-bold text-[#1f4fe0]">Write more</summary><textarea aria-label="Your message" className={`${inputCls} py-2`} rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} /><div className="mt-2"><Go quiet disabled={text.trim().length < 2} run={async () => { await call(API, { action: "write", id: r.id, secret: keys().find((k) => k.id === r.id)?.secret ?? "", text }); setText(""); await reload(); }}>Send</Go></div></details></li>;
}
