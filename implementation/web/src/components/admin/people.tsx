"use client";

import { useState } from "react";
import { cleanGrants, LOOK_ONLY, BOSS_ONLY, TAB_NAME, TABS, TEMPLATES, templateOf, type Grants, type Person, type Tab } from "@/lib/admin/powers";
import { CanChange, call, day, Field, Go, inputCls } from "@/components/market/ui";
import { Card, Chip, ink, List, Panel, Pick, useData, Wait } from "./parts";

const API = "/api/admin/people", LOGIN = "https://wa.me/919360403302?text=LOGIN";
const NAME: Record<string, string> = { main: "Main owner", platform_operations: "Operations (old role)", support_agent: "Support (old role)", finance_ops: "Accounts (old role)" }, nameOf = (p: Person) => NAME[p.template] ?? templateOf(p.template)?.name ?? p.template;
interface Data { people: Person[]; boss: boolean; main: boolean }
const LEVEL = [["", "Closed"], ["r", "Look"], ["w", "Change"]] as const;

/** Share the admin page: a template with one tap, or page by page. */
export function People() {
  const l = useData<Data>(API), [at, setAt] = useState<Person | "new" | null>(null), d = l.data; if (!d) return <Wait state={l.state} reload={l.reload} />;
  return (
    <Card title="People with access" note="Give anybody the whole admin page or a part of it. The person logs in with WhatsApp from this number, nothing else is needed. You can close it at any time, and it works at once." action={d.boss ? <button type="button" onClick={() => setAt("new")} className="min-h-11 rounded-full nlz-rgb px-5 text-sm font-bold text-white">Add a person</button> : undefined}>
      <List rows={d.people} id={(p) => p.id} step={12} search={(p) => `${p.name} ${p.phone} ${nameOf(p)}`} open={d.boss ? (p) => setAt(p) : undefined} empty="Only you." cols={[
        { name: "Person", main: true, get: (p) => <>{p.name}{p.me ? " (you)" : ""}<span className={`block text-xs font-medium ${ink}`}>{p.phone}</span></> },
        { name: "Access", left: true, get: (p) => <>{nameOf(p)}{p.template === "custom" ? <span className={`block text-xs ${ink}`}>{sum(p.can)}</span> : null}</> },
        { name: "State", get: (p) => <Chip tone={p.off ? "bad" : p.joined ? "good" : "wait"}>{p.off ? "Closed" : p.joined ? "Active" : "Not logged in yet"}</Chip> }, { name: "Last here", get: (p) => (p.lastSeen ? day(p.lastSeen) : "") }]} />
      {at ? <Edit p={at === "new" ? null : at} d={d} close={() => setAt(null)} reload={l.reload} /> : null}
    </Card>
  );
}
const sum = (g: Grants) => { const n = (l: string) => TABS.filter((t) => g[t] === l).map((t) => TAB_NAME[t]); const w = n("w"), r = n("r"); return [w.length ? `Can change: ${w.join(", ")}` : "", r.length ? `Can look: ${r.join(", ")}` : ""].filter(Boolean).join(". "); };
function Edit({ p, d, close, reload }: { p: Person | null; d: Data; close: () => void; reload: () => Promise<void> }) {
  const old = p?.id.startsWith("role:"), [f, setF] = useState({ name: p?.name ?? "", phone: p?.phone.replace(/^\+91/, "") ?? "", template: p && templateOf(p.template) ? p.template : "readonly", days: "0" as "0" | "1" | "7" | "30" | "90" | "keep" }), [can, setCan] = useState<Grants>(p?.can ?? cleanGrants({})), [papers, setPapers] = useState(p?.papers ?? false), [phones, setPhones] = useState(p?.phones ?? false), t = templateOf(f.template)!, own = f.template === "custom", show = own ? can : t.can, locked = Boolean(p && (p.me || p.template === "main" || (p.template === "full" && !d.main)));
  const [done, setDone] = useState(false);
  if (p && old) return <Panel title={p.name} close={close}><div className="space-y-4 text-sm"><p>{p.template === "main" ? "This is the main owner. Nobody can change or remove this access." : `Has the role “${nameOf(p)}”.`}</p>{p.template !== "main" && !p.me ? <Go quiet run={async () => { if (!window.confirm(`Take this away from ${p.name}?`)) return; const r = await fetch(`/api/admin/roles?assignmentId=${encodeURIComponent(p.id.slice(5))}`, { method: "DELETE" }); if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? "Please try again."); await reload(); close(); }}>Take the role away</Go> : null}</div></Panel>;
  if (done) return <Panel title="Ready" close={close}><div className="space-y-4 text-sm"><p className="rounded-2xl bg-[#e3f7ec] p-4 font-semibold">{f.name} has access now. The person only has to log in with WhatsApp from this number.</p><a href={`https://wa.me/91${f.phone.replace(/\D/g, "").slice(-10)}?text=${encodeURIComponent(`Hi ${f.name}, you can open the NIGHTLIFEZ admin page now (${t.name}).\n1. Send LOGIN to our WhatsApp: ${LOGIN}\n2. Open the link you get.\n3. The page: https://nightlifez.com/admin`)}`} target="_blank" rel="noopener noreferrer" className="flex min-h-12 items-center justify-center rounded-full bg-[#157f45] px-4 font-bold text-white">Tell {f.name} on WhatsApp</a><button type="button" onClick={close} className="min-h-12 w-full rounded-full border border-[#d5d8e6] font-bold">Close</button></div></Panel>;
  const save = async () => { await call(API, { action: "save", name: f.name, phone: f.phone, template: f.template, can, papers, phones, ...(f.days === "keep" ? { days: 0, keepUntil: true } : { days: Number(f.days) }) }); await reload(); if (p) close(); else setDone(true); }, act = (action: string) => async () => { if (action === "remove" && !window.confirm(`Remove ${p!.name}? The access ends at once.`)) return; await call(API, { action, id: p!.id }); await reload(); close(); };
  const level = (x: Tab, v: "" | "r" | "w") => setCan((c) => { const n = { ...c }; if (v) n[x] = v; else delete n[x]; return n; });
  return (
    <Panel title={p ? p.name : "Add a person"} close={close}>
      <CanChange.Provider value={!locked}>
      <div className="space-y-5 text-sm">
        {locked ? <p className="rounded-2xl bg-[#fff1d6] p-3 font-semibold">{p!.me ? "This is your own access. Another super admin can change it." : "Only the main owner can change this."}</p> : null}
        <Field label="Name"><input className={inputCls} value={f.name} maxLength={60} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="WhatsApp number" hint={p ? "The number cannot change. For a new number, add the person again." : "10 digits. This number is the login."}><input className={inputCls} type="tel" inputMode="tel" disabled={Boolean(p)} value={f.phone} maxLength={18} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <div><p className="mb-2 font-bold">What may this person do?</p><div role="radiogroup" aria-label="Template" className="grid gap-2">{TEMPLATES.map((x) => <button key={x.id} type="button" role="radio" aria-checked={f.template === x.id} disabled={x.id === "full" && !d.main} onClick={() => { setF({ ...f, template: x.id }); if (x.id === "custom" && Object.keys(can).length < 2) { setCan(cleanGrants(t.id === "full" ? {} : t.can)); setPapers(t.papers && t.id !== "full"); setPhones(t.phones && t.id !== "full"); } }} className={`rounded-2xl border p-3 text-left disabled:opacity-50 ${f.template === x.id ? "border-[#1f4fe0] bg-[#f5f8ff]" : "border-[#e4e6f0]"}`}><b>{x.name}</b><span className={`block ${ink}`}>{x.what}{x.id === "full" && !d.main ? " Only the main owner can give this." : ""}</span></button>)}</div></div>
        {own ? <div><p className="mb-1 font-bold">Page by page</p><ul className="divide-y divide-[#eef0f5]">{TABS.filter((x) => x !== "home").map((x) => <li key={x} className="flex flex-wrap items-center justify-between gap-2 py-2"><span className="font-semibold">{TAB_NAME[x]}</span><span role="group" aria-label={TAB_NAME[x]} className="flex gap-1 rounded-full bg-[#eceef3] p-1">{LEVEL.filter(([v]) => v !== "w" || !(LOOK_ONLY.includes(x) || BOSS_ONLY.includes(x))).map(([v, n]) => <button key={v} type="button" aria-pressed={(can[x] ?? "") === v} onClick={() => level(x, v)} className={`min-h-9 rounded-full px-3 text-xs font-bold ${(can[x] ?? "") === v ? "bg-white shadow-sm" : "text-[#4a5060]"}`}>{n}</button>)}</span></li>)}</ul>
          <label className="mt-3 flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 shrink-0" checked={phones} onChange={(e) => setPhones(e.target.checked)} /><span><b>Phone numbers and chats</b><span className={`block ${ink}`}>Off: only the last 3 digits, and no chats.</span></span></label>
          <label className="mt-2 flex min-h-11 items-center gap-3"><input type="checkbox" className="size-5 shrink-0" checked={papers} onChange={(e) => setPapers(e.target.checked)} /><span><b>ID papers and bank numbers</b><span className={`block ${ink}`}>Needed to approve organisers and to pay them.</span></span></label></div>
          : <p className={`rounded-2xl bg-[#f6f7fb] p-3 ${ink}`}>{f.template === "full" ? "Everything on every page." : <>{sum(show)}. {t.phones ? "Sees phone numbers." : "Phone numbers are hidden."} {t.papers ? "Sees ID papers and bank numbers." : "ID papers and bank numbers are closed."}</>}</p>}
        <div><p className="mb-1.5 font-bold">How long?</p><Pick label="How long" value={f.days} set={(days) => setF({ ...f, days })} items={[...(p?.until ? [["keep", `Until ${day(p.until)}`] as const] : []), ["0", "Until I close it"], ["1", "1 day"], ["7", "7 days"], ["30", "30 days"], ["90", "90 days"]]} /></div>
        <Go disabled={f.name.trim().length < 2 || f.phone.replace(/\D/g, "").length < 10} run={async () => { if (f.template === "full" && !window.confirm(`Give ${f.name} everything, also money, customers and people?`)) return; await save(); }}>{p ? "Save" : "Give access"}</Go>
        {p ? <div className="grid grid-cols-2 gap-2"><Go quiet run={act(p.off ? "on" : "off")}>{p.off ? "Open again" : "Close now"}</Go><Go quiet run={act("remove")}>Remove</Go></div> : null}
      </div>
      </CanChange.Provider>
    </Panel>
  );
}

/** The super admin's own number, mail address and logged-in devices. */
export function MyLogin() {
  const l = useData<{ name: string; phone: string | null; email: string | null; main: boolean; others: number }>("/api/admin/self"), d = l.data, [phone, setPhone] = useState(""), [step, setStep] = useState(0), [a, setA] = useState(""), [b, setB] = useState(""), [mail, setMail] = useState(""), SELF = "/api/admin/self"; if (!d) return <Wait state={l.state} reload={l.reload} />;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="My WhatsApp number" note={<>Now: <b>{d.phone ?? "none"}</b>. This number is your login.</>}>
        <div className="space-y-4 text-sm">
          <Field label="New number"><input className={inputCls} type="tel" inputMode="tel" maxLength={18} value={phone} disabled={step === 1} onChange={(e) => setPhone(e.target.value)} placeholder="10 digits" /></Field>
          {step === 0 ? <><p className={ink}>We send a code to both numbers, so nobody else can take your account.</p><Go disabled={phone.replace(/\D/g, "").length < 10} run={async () => { await call(SELF, { action: "codes", phone }); setStep(1); }}>Send both codes</Go></> : <>
            <Field label={`Code on your present number (ends ${d.phone?.slice(-3)})`}><input className={inputCls} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={a} onChange={(e) => setA(e.target.value.replace(/\D/g, ""))} /></Field><Field label={`Code on the new number (ends ${phone.replace(/\D/g, "").slice(-3)})`}><input className={inputCls} inputMode="numeric" maxLength={6} value={b} onChange={(e) => setB(e.target.value.replace(/\D/g, ""))} /></Field>
            <Go disabled={a.length !== 6 || b.length !== 6} run={async () => { const r = await call<{ bot: boolean }>(SELF, { action: "phone", phone, oldCode: a, newCode: b }); setStep(0); setPhone(""); setA(""); setB(""); await l.reload(); return r.bot ? "Your new number is your login now. All other devices are logged out." : "Your new number is your login now. The WhatsApp assistant did not take it over yet: please send us a report."; }}>Change my number</Go><button type="button" onClick={() => { setStep(0); setA(""); setB(""); }} className="min-h-11 font-bold text-[#1f4fe0]">Start again</button></>}
        </div></Card>
      <Card title="My mail address" note={<>Now: <b className="break-all">{d.email ?? "none"}</b>. For contact only. You log in with WhatsApp.</>}><div className="space-y-4"><Field label="New mail address"><input className={inputCls} type="email" autoComplete="email" maxLength={120} value={mail} onChange={(e) => setMail(e.target.value)} /></Field><Go disabled={!mail.includes("@")} run={async () => { await call(SELF, { action: "email", email: mail }); setMail(""); await l.reload(); return "Saved."; }}>Save</Go></div></Card>
      <Card title="Other devices" note={d.others ? `${d.others} other ${d.others === 1 ? "device is" : "devices are"} logged in with your account.` : "Only this device is logged in."}><Go quiet disabled={!d.others} run={async () => { await call(SELF, { action: "others" }); await l.reload(); return "Done. Only this device is logged in now."; }}>Log out all other devices</Go></Card>
    </div>
  );
}
