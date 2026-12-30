"use client";

import { useEffect, useRef, useState } from "react";
import { track } from "@/lib/insights/track";
import { openReport } from "@/lib/trouble";
import { call, Field, inputCls } from "@/components/market/ui";

export const ORGANISER_LOGIN = "https://wa.me/919360403302?text=LOGIN%20ORGANISER";
const GUEST_LOGIN = "https://wa.me/919360403302?text=LOGIN";
const URL = "/api/market/login";
/** The number, then the 6 digits that arrive in WhatsApp. Works on phone, computer and in the installed app. */
export function Login({ next = "/organiser/sell", guest }: { next?: string; /** a buyer: other words, and no link that leads to the organisers */ guest?: boolean } = {}) {
  const [phone, setPhone] = useState(""), [code, setCode] = useState(""), [step, setStep] = useState<"number" | "code">("number"), [busy, setBusy] = useState(false), [err, setErr] = useState(""), [wait, setWait] = useState(0), box = useRef<HTMLInputElement>(null);
  const digits = phone.replace(/\D/g, "").replace(/^(0|91)(?=\d{10}$)/, ""), good = /^[6-9]\d{9}$/.test(digits);
  useEffect(() => { if (!wait) return; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t); }, [wait]);
  useEffect(() => { if (step === "code") box.current?.focus(); }, [step]);
  const work = async (f: () => Promise<void>) => { if (busy) return; setBusy(true); setErr(""); try { await f(); } catch (e) { setErr(e instanceof Error ? e.message : "Please try again."); } finally { setBusy(false); } };
  const send = () => work(async () => { if (!good) throw new Error("Please type your 10-digit mobile number."); await call(URL, { send: true, phone: digits }); if (document.querySelector("[data-organiser-offer]")) track("form"); setCode(""); setStep("code"); setWait(30); });
  const login = (c: string) => work(async () => { try { await call(URL, { phone: digits, code: c }); } catch (e) { setCode(""); throw e; } location.href = next; });
  const btn = "min-h-14 w-full rounded-full px-5 text-lg font-bold disabled:opacity-50";
  return (
    <div className="rounded-3xl bg-white p-5 text-[#111319] shadow-[0_20px_60px_-30px_rgba(17,19,25,.6)] sm:p-6">
      <h2 className="text-xl font-extrabold tracking-tight">{guest ? "Log in" : "Start or log in"}</h2>
      {step === "number" ? (
        <form className="mt-1 space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); void send(); }}>
          <p className="text-sm text-[#5e6473]">We send a 6-digit code to your WhatsApp. No password.</p>
          <Field label="Your WhatsApp number"><span className="mt-1 flex items-stretch overflow-hidden rounded-xl border border-[#d5d8e6] bg-white focus-within:border-[#1f4fe0]"><span aria-hidden className="grid place-items-center bg-[#f6f7fb] px-3 font-bold text-[#5e6473]">+91</span><input className="min-h-14 w-full min-w-0 px-3 text-lg font-semibold tabular-nums outline-none" type="tel" inputMode="tel" autoComplete="tel-national" maxLength={16} value={phone} onChange={(e) => { setPhone(e.target.value); setErr(""); }} /></span></Field>
          <button type="submit" disabled={busy || !good} className={`${btn} nlz-rgb text-white`}>{busy ? "Sending…" : "Send me the code"}</button>
        </form>) : (
        <form className="mt-1 space-y-4" noValidate onSubmit={(e) => { e.preventDefault(); if (code.length === 6) void login(code); }}>
          <p className="text-sm text-[#5e6473]">Sent to WhatsApp <b className="whitespace-nowrap text-[#111319]">+91 {digits.slice(0, 5)} {digits.slice(5)}</b>. <button type="button" className="min-h-11 font-bold text-[#1f4fe0]" onClick={() => { setStep("number"); setErr(""); }}>Change number</button></p>
          <Field label="6-digit code"><input ref={box} className={`${inputCls} min-h-14 text-center text-2xl font-bold tracking-[.35em]`} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => { const c = e.target.value.replace(/\D/g, "").slice(0, 6); setCode(c); setErr(""); if (c.length === 6) void login(c); }} /></Field>
          <button type="submit" disabled={busy || code.length !== 6} className={`${btn} nlz-rgb text-white`}>{busy ? "Please wait…" : "Log in"}</button>
          <button type="button" disabled={busy || wait > 0} onClick={() => void send()} className="min-h-11 w-full text-sm font-bold text-[#1f4fe0] disabled:text-[#5e6473]">{wait ? `New code in ${wait} seconds` : "Send a new code"}</button>
        </form>)}
      {err ? <><p role="alert" className="mt-3 text-sm font-semibold text-[#c02636]">{err}</p><button type="button" data-nt onClick={() => openReport({ kind: "problem", stage: `Log in: ${err}`.slice(0, 150) })} className="min-h-11 text-sm font-bold text-[#1f4fe0] underline underline-offset-4">Stuck? Tell us</button></> : null}
      <div className="mt-4 border-t border-[#eef0f5] pt-4"><p className="mb-2 text-center text-sm text-[#5e6473]">{step === "code" ? "No code? Get a login link instead." : "Or open WhatsApp and press Send"}</p><a href={guest ? GUEST_LOGIN : ORGANISER_LOGIN} className="flex min-h-12 items-center justify-center rounded-full border-2 border-[#147a41] px-5 font-bold text-[#147a41]">Continue with WhatsApp</a></div>
      <p className="mt-3 text-center text-xs text-[#5e6473]">By logging in you agree to our <a className="underline" href={guest ? "/terms" : "https://nightlifez.com/organiser-terms"}>terms</a> and <a className="underline" href="https://nightlifez.com/privacy">privacy policy</a>.</p>
    </div>
  );
}
