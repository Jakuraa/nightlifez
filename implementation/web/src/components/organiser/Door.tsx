"use client";

import jsQR from "jsqr";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { call, day, Field, Go, inputCls, rs } from "@/components/market/ui";
import { Card, Chip, Panel, Pick, useData, Wait } from "@/components/admin/parts";
import type { CheckResult, DoorView, Guest } from "@/lib/marketplace/door";
import type { TabProps } from "./OrganiserApp";
import { saveCsv } from "./csv";
import { CopyButton } from "./Share";
import { api } from "./types";

const time = (s: string) => new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" }).format(new Date(s));

export function Door({ d, o, org, openId }: TabProps & { openId: string }) {
  const list = useMemo(() => (d.events ?? []).filter((e) => e.status !== "DRAFT" && e.status !== "CANCELLED").sort((a, b) => Number(a.over) - Number(b.over) || Number(["member", "guide"].includes(a.extras.kind)) - Number(["member", "guide"].includes(b.extras.kind)) || (a.over ? b.starts.localeCompare(a.starts) : a.starts.localeCompare(b.starts))), [d.events]);
  const [id, setId] = useState(openId || list[0]?.id || ""), [q, setQ] = useState(""), [only, setOnly] = useState<"all" | "out" | "in">("all"), [bus, setBus] = useState(""), [kind, setKind] = useState(""), [scan, setScan] = useState(false), [add, setAdd] = useState(false), [at, setAt] = useState<Guest | null>(null), [last, setLast] = useState<CheckResult | null>(null), [n, setN] = useState(40);
  useEffect(() => { if (openId) setId(openId); }, [openId]);
  const v = useData<DoorView>(id ? api(org, `view=door&fresh=1&event=${id}`) : null, undefined, 20_000), x = v.data;
  const check = useCallback(async (code: string, people: number | null = null): Promise<CheckResult> => {
    let r: CheckResult; try { r = await call<CheckResult>(api(org), { action: "checkin", eventId: id, code, people }); } catch (e) { r = { ok: false, reason: "unknown", text: e instanceof Error && e.message !== "Failed to fetch" ? e.message : "No internet. Please try again." }; }
    setLast(r); try { navigator.vibrate?.(r.ok ? 80 : [80, 60, 200]); } catch { /* no vibration */ } if (r.ok) void v.reload(); return r;
  }, [org, id, v]);
  const stops = [...new Set((x?.guests ?? []).map((g) => g.pickup).filter(Boolean))].sort(), types = [...new Set((x?.guests ?? []).map((g) => g.type))].sort(), dues = (x?.guests ?? []).reduce((a, g) => a + g.due, 0);
  if (!list.length) return <Card title="No guest list yet"><p className="text-[#5e6473]">The guest list opens when an event is on sale.</p></Card>;
  const w = q.trim().toLowerCase(), rows = (x?.guests ?? []).filter((g) => (only === "all" || (only === "in" ? g.inside > 0 : g.inside < g.people)) && (!bus || g.pickup === bus) && (!kind || g.type === kind) && (!w || `${g.name} ${g.code} ${g.type}`.toLowerCase().includes(w)));
  return (
    <div className="space-y-4">
      <select aria-label="Event" className={`${inputCls} !mt-0 font-bold`} value={id} onChange={(e) => { setId(e.target.value); setLast(null); setBus(""); setKind(""); }}>{list.map((e) => <option key={e.id} value={e.id}>{e.title}, {e.when}{e.over ? " (over)" : ""}</option>)}</select>
      {!x || x.event.id !== id ? <Wait state={v.state} reload={v.reload} /> : (<>
        <section className="rounded-3xl bg-[#150f33] p-5 text-white"><div className="flex items-end justify-between gap-4"><p><b className="text-5xl font-extrabold tabular-nums tracking-tight">{x.inside}</b> <span className="text-lg text-white/75">of {x.people} inside{x.event.daily ? " today" : ""}</span></p><button type="button" onClick={() => void v.reload()} className="min-h-11 rounded-full border border-white/30 px-4 text-sm font-bold">Refresh</button></div>
          <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-white/15"><div className="h-full rounded-full bg-[#7ef0b0]" style={{ width: `${x.people ? (x.inside / x.people) * 100 : 0}%` }} /></div>
          <button type="button" onClick={() => { setLast(null); setScan(true); }} className="mt-4 min-h-14 w-full rounded-full bg-[#7ef0b0] text-lg font-extrabold text-[#0b3d22]">Scan a ticket</button>{dues ? <p className="mt-3 text-sm text-white/85">To collect at the door: <b className="tabular-nums text-white">{rs(dues)}</b> from {x.guests.filter((g) => g.due).length} bookings. The scanner shows the amount.</p> : null}</section>
        {last && !scan ? <Answer r={last} close={() => setLast(null)} /> : null}
        <Card title="Guest list" action={<div className="flex shrink-0 gap-2">{o.powers.includes("events") ? <button type="button" onClick={() => setAdd(true)} className="min-h-11 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">+ Guest</button> : null}{x.guests.length && o.powers.includes("events") ? <button type="button" onClick={() => saveCsv("guest-list", [["Name", "Ticket", "People", "Inside", "Order", "Pickup", "To pay at the door", "Note"], ...x.guests.map((g) => [g.name, g.type, g.people, g.inside, g.code, g.pickup, g.due, g.note])])} className="min-h-11 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">Download</button> : null}{x.guests.length ? <button type="button" onClick={() => print(x)} className="hidden min-h-11 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold sm:block">Print</button> : null}</div>}>
          <div className="flex flex-col gap-2 sm:flex-row"><input aria-label="Search the guest list" value={q} onChange={(e) => { setQ(e.target.value); setN(40); }} placeholder="Name or order code" className={`${inputCls} !mt-0`} /><select aria-label="Show" value={only} onChange={(e) => setOnly(e.target.value as typeof only)} className={`${inputCls} !mt-0 sm:max-w-44`}><option value="all">Everybody</option><option value="out">Not inside yet</option><option value="in">Inside</option></select>{types.length > 1 ? <select aria-label="Ticket" value={kind} onChange={(e) => setKind(e.target.value)} className={`${inputCls} !mt-0 sm:max-w-44`}><option value="">All tickets</option>{types.map((t) => <option key={t}>{t}</option>)}</select> : null}{stops.length ? <select aria-label="Pickup point" value={bus} onChange={(e) => setBus(e.target.value)} className={`${inputCls} !mt-0 sm:max-w-52`}><option value="">All pickup points</option>{stops.map((t) => <option key={t} value={t}>{t} ({x.guests.filter((g) => g.pickup === t).reduce((a, g) => a + g.people, 0)})</option>)}</select> : null}</div>
          <ul className="mt-3 divide-y divide-[#eef0f5]">{rows.slice(0, n).map((g) => <li key={g.ref} className="flex items-center gap-3 py-2.5"><button type="button" onClick={() => setAt(g)} className="min-w-0 flex-1 text-left"><b className="block break-words">{g.name}</b><span className="block text-sm text-[#5e6473]">{g.type}, {g.people} {g.people === 1 ? "person" : "people"}{g.code ? ` · ${g.code}` : ""}{g.pickup ? ` · ${g.pickup}` : ""}{g.until ? ` · works until ${day(g.until).split(",")[0]}` : ""}{g.note ? ` · ${g.note}` : ""}{g.due ? <b className="block text-[#a04a00]">Pays {rs(g.due)} at the door</b> : null}</span></button>{g.inside >= g.people ? <Chip tone="good">Inside ✓</Chip> : <Let g={g} run={() => check(g.ref)} />}</li>)}</ul>
          {!rows.length ? <p className="py-3 text-sm text-[#5e6473]">{x.guests.length ? "No match." : "Nobody has a ticket yet. New buyers show here by themselves."}</p> : rows.length > n ? <button type="button" onClick={() => setN(n + 100)} className="mt-2 min-h-11 w-full rounded-full border border-[#d5d8e6] font-bold">Show more</button> : null}
        </Card>
        {x.log.length ? <Card title="Last at the door"><ul className="space-y-2 text-sm">{x.log.slice(0, 10).map((l, i) => <li key={i} className="flex justify-between gap-3"><span className="min-w-0 break-words"><b>{l.guest}</b> {l.people < 0 ? "taken back" : l.people > 1 ? `with ${l.people} people` : ""}</span><span className="shrink-0 text-[#5e6473]">{time(l.at)}, {l.by}</span></li>)}</ul></Card> : null}
      </>)}
      {scan ? <Scanner check={check} last={last} clear={() => setLast(null)} close={() => setScan(false)} /> : null}
      {add ? <Panel title="Add guests" close={() => setAdd(false)}><AddGuest paste={async (text) => { const r = await call<{ added: number }>(api(org), { action: "guests", eventId: id, text }); await v.reload(); return `${r.added} guests added.`; }} run={async (g) => { await call(api(org), { action: "guest", eventId: id, ...g }); await v.reload(); setAdd(false); }} /></Panel> : null}
      {at ? <Panel title={at.name} close={() => setAt(null)}><p className="text-[#5e6473]">{at.type}, {at.people} {at.people === 1 ? "person" : "people"}. {at.inside} inside.</p>{at.due ? <p className="mt-2 font-bold text-[#a04a00]">Pays {rs(at.due)} at the door.</p> : null}{at.kind === "list" ? <div className="mt-3 flex flex-wrap gap-2"><CopyButton text={`https://nightlifez.com/g/${at.ref}`}>Copy the pass link</CopyButton><a className="inline-flex min-h-11 items-center rounded-full bg-[#147a41] px-5 text-sm font-bold text-white" target="_blank" rel="noopener" href={`https://wa.me/?text=${encodeURIComponent(`Hi ${at.name}, you are on the guest list. Show this pass at the door: https://nightlifez.com/g/${at.ref}`)}`}>Send on WhatsApp</a></div> : null}{at.note ? <p className="mt-2 rounded-2xl bg-[#f6f7fb] p-3 text-sm">{at.note}</p> : null}
        <div className="mt-4 space-y-2">{at.people > 1 && at.inside < at.people ? <><p className="text-sm font-bold">How many come in now?</p><div className="flex flex-wrap gap-2">{Array.from({ length: at.people - at.inside }, (_, i) => i + 1).map((k) => <button key={k} type="button" onClick={async () => { await check(at.ref, k); setAt(null); }} className="min-h-12 min-w-12 rounded-xl border border-[#d5d8e6] px-4 font-bold">{k}</button>)}</div></> : null}
          {at.inside ? <Go quiet run={async () => { await call(api(org), { action: "undo", eventId: id, ref: at.ref }); await v.reload(); setAt(null); setLast(null); }}>Undo: not inside</Go> : at.kind === "list" && o.powers.includes("events") ? <Go quiet run={async () => { await call(api(org), { action: "guestOff", eventId: id, id: at.ref }); await v.reload(); setAt(null); }}>Take off the guest list</Go> : null}</div></Panel> : null}
    </div>
  );
}
function Let({ g, run }: { g: Guest; run: () => Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  return <button type="button" disabled={busy} aria-label={`Let ${g.name} in`} onClick={async () => { setBusy(true); await run(); setBusy(false); }} className="min-h-11 shrink-0 rounded-full bg-[#147a41] px-5 text-sm font-bold text-white disabled:opacity-50">{busy ? "…" : g.inside ? `Let in, ${g.people - g.inside} more` : "Let in"}</button>;
}
function Answer({ r, close, big }: { r: CheckResult; close: () => void; big?: boolean }) {
  return <div role="status" className={`rounded-3xl p-5 ${r.ok ? "bg-[#147a41]" : r.reason === "used" || r.reason === "refunded" ? "bg-[#a81f30]" : "bg-[#7a4f00]"} text-white`}><p className="text-3xl font-extrabold tracking-tight">{r.ok ? "Let in ✓" : r.reason === "used" ? "Already used" : r.reason === "refunded" ? "Cancelled ticket" : r.reason === "other" ? "Other event" : r.reason === "over" ? "Pass is over" : "Not found"}</p>
    <p className="mt-1 text-lg font-semibold">{r.ok ? `${r.name}, ${r.now} ${r.now === 1 ? "person" : "people"}` : r.name ? `${r.name}. ${r.text}` : r.text}</p>{r.ok && r.due ? <p className="mt-2 rounded-2xl bg-white px-4 py-3 text-xl font-extrabold text-[#a04a00]">Take {rs(r.due)} now</p> : null}{r.ok ? <p className="text-white/85">{r.type}{r.inside < r.people ? `. ${r.people - r.inside} still to come` : ""}</p> : null}
    <button type="button" onClick={close} className="mt-3 min-h-12 w-full rounded-full bg-white font-bold text-[#111319]">{big ? "Next ticket" : "OK"}</button></div>;
}
function AddGuest({ run, paste }: { run: (g: { name: string; people: number; note: string }) => Promise<void>; paste: (text: string) => Promise<string> }) {
  const [name, setName] = useState(""), [people, setPeople] = useState(1), [note, setNote] = useState(""), [how, setHow] = useState<"one" | "many">("one"), [text, setText] = useState("");
  return <div className="space-y-4"><Pick label="How many guests" value={how} set={setHow} items={[["one", "One guest"], ["many", "Paste a list"]]} />{how === "many" ? <><p className="text-sm text-[#5e6473]">One name on each line. You can add the number of people and a note, with commas. Copying from Excel works too.</p><Field label="Your list"><textarea className={`${inputCls} py-3`} rows={9} value={text} placeholder={"Priya Rao\nArjun Nair, 2\nMeera, 1, friend of the DJ"} onChange={(e) => setText(e.target.value)} /></Field><Go disabled={!text.trim()} run={async () => { const r = await paste(text); setText(""); return r; }}>Add all to the guest list</Go></> : <><p className="text-sm text-[#5e6473]">For free guests: friends, artists, press. They give their name at the door, or show the pass you send them.</p><Field label="Name"><input className={inputCls} maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></Field><Field label="How many people?"><input className={inputCls} type="number" min={1} max={20} inputMode="numeric" value={people} onChange={(e) => setPeople(Number(e.target.value))} /></Field><Field label="Note" hint="Optional, for example: friend of the DJ"><input className={inputCls} maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} /></Field><Go run={() => run({ name, people, note })}>Add to guest list</Go></>}</div>;
}
/** A paper list for the door, in case the internet fails. */
function print(x: DoorView) {
  const w = window.open("", "_blank"); if (!w) return; const doc = w.document, el = (tag: string, text = "") => { const n = doc.createElement(tag); n.textContent = text; return n; };
  doc.title = `Guest list, ${x.event.title}`; const css = el("style", "body{font:13px sans-serif;margin:20px}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #ccc;padding:6px;text-align:left}h1{font-size:18px}"); doc.head.append(css);
  doc.body.append(el("h1", x.event.title), el("p", `${x.event.when}, ${x.event.place}. ${x.people} people.`)); const t = el("table"), row = (c: string[], tag = "td") => { const r = el("tr"); c.forEach((y) => r.append(el(tag, y))); return r; };
  t.append(row(["In", "Name", "Ticket", "People", "Order", "Pickup", "To pay", "Note"], "th"), ...[...x.guests].sort((a, b) => a.name.localeCompare(b.name)).map((g) => row([g.inside >= g.people ? "✓" : "☐", g.name, g.type, String(g.people), g.code, g.pickup, g.due ? rs(g.due) : "", g.note]))); doc.body.append(t); w.focus(); w.print();
}

/** Camera scanner. After each ticket it waits for a tap, so nobody is let in by accident. */
function Scanner({ check, last, clear, close }: { check: (code: string) => Promise<CheckResult>; last: CheckResult | null; clear: () => void; close: () => void }) {
  const video = useRef<HTMLVideoElement>(null), busy = useRef(false), shown = useRef(false), run = useRef(check), [err, setErr] = useState(""), [typed, setTyped] = useState("");
  run.current = check; shown.current = last !== null;
  useEffect(() => {
    let stream: MediaStream | null = null, timer: ReturnType<typeof setTimeout> | undefined, stop = false; const c = document.createElement("canvas"), g = c.getContext("2d", { willReadFrequently: true })!;
    const look = async () => {
      if (stop) return; const v = video.current;
      if (v && v.readyState >= 2 && !busy.current && !shown.current) {
        const k = Math.min(1, 720 / Math.max(v.videoWidth, v.videoHeight)); c.width = Math.round(v.videoWidth * k); c.height = Math.round(v.videoHeight * k); g.drawImage(v, 0, 0, c.width, c.height);
        const hit = jsQR(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height, { inversionAttempts: "attemptBoth" });
        if (hit?.data) { busy.current = true; await run.current(hit.data); busy.current = false; }
      }
      timer = setTimeout(() => void look(), 180);
    };
    (async () => {
      try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment", width: { ideal: 1280 } }, audio: false }); if (stop) return stream.getTracks().forEach((t) => t.stop()); if (video.current) { video.current.srcObject = stream; await video.current.play().catch(() => {}); } void look(); }
      catch { setErr("The camera is not open. Allow the camera for this page, or type the order code from the guest's WhatsApp."); }
    })();
    return () => { stop = true; clearTimeout(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, []);
  return (
    <div role="dialog" aria-modal="true" aria-label="Scan a ticket" className="fixed inset-0 z-[90] flex flex-col bg-[#0d0a1f] text-white">
      <header className="flex items-center justify-between p-4"><b className="text-lg">Scan a ticket</b><button type="button" onClick={close} className="min-h-11 rounded-full border border-white/30 px-5 font-bold">Close</button></header>
      <div className="relative min-h-0 flex-1 overflow-hidden">{err ? <p className="p-6 text-lg">{err}</p> : <><video ref={video} playsInline muted className="absolute inset-0 h-full w-full object-cover" /><div aria-hidden className="absolute left-1/2 top-1/2 size-60 -translate-x-1/2 -translate-y-1/2 rounded-3xl border-4 border-white/90" /></>}</div>
      <div className="p-4 nlz-safe-bottom">{last ? <Answer r={last} big close={clear} /> : <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (typed.trim()) void check(typed).then(() => setTyped("")); }}><input aria-label="Order code or pass number" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Or type the order code" className="min-h-12 min-w-0 flex-1 rounded-xl bg-white px-3 text-base text-[#111319]" /><button className="min-h-12 rounded-xl bg-[#7ef0b0] px-5 font-bold text-[#0b3d22]">Check</button></form>}</div>
    </div>
  );
}
