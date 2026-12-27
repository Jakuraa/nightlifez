"use client";

import { useState } from "react";
import { call, Field, Go, inputCls } from "@/components/market/ui";
import { Card } from "@/components/admin/parts";
import type { TabProps } from "./OrganiserApp";
import { InstallCard } from "@/components/InstallApp";
import { Photo } from "./Photo";
import { api, type Details } from "./types";

export function Account({ o, org, reload, go }: TabProps) {
  const [change, setChange] = useState(false), [edit, setEdit] = useState(false), [upi, setUpi] = useState(false), d = o.details;
  if (o.status === "SUSPENDED") return <Card title="Your account is on hold"><p>{d?.review_note ?? "Please write to NIGHTLIFEZ on WhatsApp."}</p></Card>;
  if (!d || change || o.status === "REJECTED") return (
    <div className="space-y-4">
      {o.status === "REJECTED" && d?.review_note ? <Card title="Please correct this"><p className="font-semibold text-[#a81f30]">{d.review_note}</p></Card> : null}
      <Verify d={d} org={org} back={change ? () => setChange(false) : undefined} onDone={async () => { setChange(false); await reload(); go("home"); }} />
    </div>);
  return (
    <div className="space-y-4">
      {o.status === "PENDING" ? <Card title="We are checking your details"><p>You hear from us on WhatsApp, usually the same day. You can prepare your event now and publish it after approval.</p></Card> : null}
      {o.status === "APPROVED" && d.status === "SUBMITTED" ? <Card title="We are checking your new details"><p>Your events keep selling. Settlements wait until the check is done, usually the same day.</p></Card> : null}
      {upi ? <Upi d={d} org={org} close={() => setUpi(false)} reload={reload} /> : edit ? <Contact d={d} org={org} close={() => setEdit(false)} reload={reload} /> : <Card title={o.name}><dl className="divide-y divide-[#eef0f5] text-sm">{([["Name", d.contact_name], ["Mobile", d.contact_phone], ["Address", d.address], ["Instagram or website", d.social_link || "–"], ["GST number", d.gstin || "–"], ["PAN", `ends with ${d.pan_last4}`], ["Bank account", `ends with ${d.account_last4}`], ["UPI ID", d.upi_shown || "–"]] as const).map(([a, b]) => <div key={a} className="flex justify-between gap-4 py-3"><dt className="text-[#5e6473]">{a}</dt><dd className="min-w-0 break-words text-right font-bold">{b}</dd></div>)}</dl>
        <div className="mt-4 grid gap-2 sm:flex"><button type="button" className="min-h-12 rounded-full border border-[#d5d8e6] px-6 font-bold" onClick={() => setEdit(true)}>Change phone or address</button><button type="button" className="min-h-12 rounded-full border border-[#d5d8e6] px-6 font-bold" onClick={() => setUpi(true)}>{d.upi_shown ? "Change UPI ID" : "Add UPI ID"}</button><button type="button" className="min-h-12 rounded-full border border-[#d5d8e6] px-6 font-bold" onClick={() => setChange(true)}>Change bank or ID</button></div><p className="mt-3 text-sm text-[#5e6473]">We check a new bank account, UPI ID or ID before the next settlement. Your events keep selling.</p></Card>}
      <InstallCard always />
    </div>
  );
}

function Contact({ d, org, close, reload }: { d: Details; org: string; close: () => void; reload: () => Promise<void> }) {
  const [f, setF] = useState({ contactPhone: d.contact_phone ?? "", address: d.address ?? "", socialLink: d.social_link ?? "" });
  return <Card title="Phone and address" action={<button type="button" onClick={close} className="min-h-11 px-3 font-bold text-[#5b3df5]">Back</button>}><div className="grid gap-4 sm:grid-cols-2"><Field label="Mobile number"><input className={inputCls} inputMode="tel" value={f.contactPhone} onChange={(e) => setF({ ...f, contactPhone: e.target.value })} /></Field><Field label="Instagram or website" hint="Optional"><input className={inputCls} value={f.socialLink} onChange={(e) => setF({ ...f, socialLink: e.target.value })} /></Field><div className="sm:col-span-2"><Field label="Full address with pincode"><input className={inputCls} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field></div></div><div className="mt-5 sm:max-w-xs"><Go run={async () => { await call(api(org), { action: "contact", details: f }); await reload(); close(); }}>Save</Go></div></Card>;
}

function Upi({ d, org, close, reload }: { d: Details; org: string; close: () => void; reload: () => Promise<void> }) {
  const [v, setV] = useState("");
  const send = (upiId: string) => async () => { await call(api(org), { action: "upi", upiId }); await reload(); close(); };
  return <Card title="Your UPI ID" note="We can send your money to it. We check a new UPI ID before the next settlement." action={<button type="button" onClick={close} className="min-h-11 px-3 font-bold text-[#5b3df5]">Back</button>}><Field label="UPI ID" hint={d.upi_shown ? `Now: ${d.upi_shown}` : "For example name@okicici. It must belong to the same person or company as your bank account."}><input className={inputCls} autoCapitalize="none" autoComplete="off" spellCheck={false} value={v} onChange={(e) => setV(e.target.value)} /></Field><div className="mt-5 grid gap-2 sm:max-w-md sm:grid-cols-2"><Go disabled={!v.trim()} run={send(v)}>Save</Go>{d.upi_shown ? <Go quiet run={send("")}>Remove UPI ID</Go> : null}</div></Card>;
}

const STEPS = ["About you", "Your ID", "Your bank"] as const;
/** Three short steps. Nothing is sent before the last one. */
function Verify({ d, org, onDone, back }: { d: Details | null; org: string; onDone: () => Promise<void>; back?: () => void }) {
  const [f, setF] = useState({ contactName: d?.contact_name ?? "", contactPhone: d?.contact_phone ?? "", address: d?.address ?? "", socialLink: d?.social_link ?? "", gstin: d?.gstin ?? "", pan: "", bankHolder: "", bankAccount: "", bankAccountAgain: "", ifsc: "", upiId: "", idDocumentId: "" });
  const [agree, setAgree] = useState(false), [noUpi, setNoUpi] = useState(false), [step, setStep] = useState(0), [err, setErr] = useState("");
  const t = (k: keyof typeof f, p: Record<string, unknown> = {}) => <input className={inputCls} value={f[k]} onChange={(e) => { setF({ ...f, [k]: e.target.value }); setErr(""); }} {...p} />;
  const phone = f.contactPhone.replace(/[\s-]/g, "").replace(/^(\+?91|0)(?=\d{10}$)/, "");
  const next = () => {
    const bad = step === 0 ? (f.contactName.trim().length < 3 ? "Please type your full name." : !/^[6-9]\d{9}$/.test(phone) ? "Please type a 10-digit mobile number." : f.address.trim().length < 15 ? "Please type the full address with pincode." : "") : !/^[A-Z]{5}\d{4}[A-Z]$/i.test(f.pan.trim()) ? "This PAN does not look right." : !f.idDocumentId ? "Please add a photo of your ID." : "";
    setErr(bad); if (!bad) { setStep(step + 1); window.scrollTo(0, 0); }
  };
  return (
    <Card title={`${STEPS[step]}`} note={`Step ${step + 1} of 3. Your PAN, bank account, UPI ID and ID photo are stored encrypted.`} action={back ? <button type="button" onClick={back} className="min-h-11 px-3 font-bold text-[#5b3df5]">Back</button> : undefined}>
      <div className="mb-5 grid grid-cols-3 gap-1.5" aria-hidden>{STEPS.map((s, i) => <span key={s} className={`h-1.5 rounded-full ${i <= step ? "bg-[#5b3df5]" : "bg-[#eef0f5]"}`} />)}</div>
      {step === 0 ? <div className="grid gap-4 sm:grid-cols-2"><Field label="Your full name">{t("contactName", { autoComplete: "name" })}</Field><Field label="Mobile number">{t("contactPhone", { inputMode: "tel", autoComplete: "tel" })}</Field><div className="sm:col-span-2"><Field label="Full address with pincode">{t("address", { autoComplete: "street-address" })}</Field></div><div className="sm:col-span-2"><Field label="Instagram or website" hint="Optional. It helps us approve you faster.">{t("socialLink")}</Field></div></div> : null}
      {step === 1 ? <div className="grid gap-4 sm:grid-cols-2"><Field label="PAN">{t("pan", { autoCapitalize: "characters", maxLength: 10 })}</Field><Field label="GST number" hint="Optional">{t("gstin", { autoCapitalize: "characters" })}</Field><div className="sm:col-span-2"><Field label="Photo of your ID" hint="PAN card, driving licence, passport or voter ID. Please don't send Aadhaar."><Photo kind="ID" org={org} value={f.idDocumentId} onDone={(id) => { setF((x) => ({ ...x, idDocumentId: id })); setErr(""); }} /></Field></div></div> : null}
      {step === 2 ? <><div className="grid gap-4 sm:grid-cols-2"><Field label="Bank account holder">{t("bankHolder")}</Field><Field label="IFSC">{t("ifsc", { autoCapitalize: "characters", maxLength: 11 })}</Field><Field label="Bank account number">{t("bankAccount", { inputMode: "numeric", autoComplete: "off" })}</Field><Field label="Account number again">{t("bankAccountAgain", { inputMode: "numeric", autoComplete: "off" })}</Field><div className="sm:col-span-2"><Field label="UPI ID" hint="For example name@okicici. It must belong to the same person or company as the bank account.">{t("upiId", { autoCapitalize: "none", autoComplete: "off", spellCheck: false, disabled: noUpi })}</Field><label className="mt-2 flex min-h-11 items-center gap-3 text-sm text-[#3b4050]"><input type="checkbox" className="size-5 shrink-0 accent-[#5b3df5]" checked={noUpi} onChange={(e) => { setNoUpi(e.target.checked); if (e.target.checked) setF({ ...f, upiId: "" }); }} />I have no UPI ID</label></div></div>
        <label className="mt-4 flex gap-3 text-sm text-[#3b4050]"><input type="checkbox" className="mt-1 size-5 shrink-0 accent-[#5b3df5]" checked={agree} onChange={(e) => setAgree(e.target.checked)} /><span>I agree to the <a className="font-bold text-[#5b3df5] underline" href="https://nightlifez.com/organiser-terms" target="_blank">terms for organisers</a>. In short: my events are real and I may sell them. NIGHTLIFEZ collects the ticket money for me and adds its own booking fee for the buyer. I can ask for my ticket price from the day after the sale. If I cancel an event, I give back the ticket money, and NIGHTLIFEZ can take it from my next settlement.</span></label></> : null}
      {err ? <p role="alert" className="mt-4 text-sm font-semibold text-[#c02636]">{err}</p> : null}
      <div className="mt-5 grid gap-2 sm:grid-cols-2">{step < 2 ? <button type="button" onClick={next} className="min-h-12 rounded-full bg-[#5b3df5] px-5 font-bold text-white">Next</button> : <Go run={async () => { await call(api(org), { action: "verify", details: { ...f, noUpi, agree } }); await onDone(); }}>Send for approval</Go>}{step ? <button type="button" onClick={() => { setStep(step - 1); setErr(""); }} className="min-h-12 rounded-full border border-[#d5d8e6] px-5 font-bold">Previous</button> : null}</div>
    </Card>
  );
}
