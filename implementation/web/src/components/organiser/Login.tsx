"use client";

import { useState } from "react";
import { call, Go, inputCls } from "@/components/market/ui";

export const ORGANISER_LOGIN = "https://wa.me/919360403302?text=LOGIN%20ORGANISER";
/** Phone: one tap. Computer: the number and the 6 digits that come in WhatsApp. */
export function Login() {
  const [phone, setPhone] = useState(""), [code, setCode] = useState(""), [pc, setPc] = useState(false);
  return (
    <div className="rounded-3xl bg-white p-5 text-[#111319] shadow-[0_20px_60px_-30px_rgba(17,19,25,.6)] sm:p-6">
      <h2 className="text-xl font-extrabold tracking-tight">Start or log in with WhatsApp</h2>
      <p className="mt-1 text-sm text-[#5e6473]">No password. WhatsApp opens with a ready message. Press Send and open the link you get.</p>
      <a href={ORGANISER_LOGIN} className="mt-4 flex min-h-14 items-center justify-center rounded-full bg-[#147a41] px-5 text-lg font-bold text-white">Continue with WhatsApp</a>
      {!pc ? <button type="button" onClick={() => setPc(true)} className="mt-2 min-h-11 w-full text-sm font-bold text-[#5b3df5]">I&apos;m on a computer, I have a code</button> : (
        <form className="mt-4 space-y-3 border-t border-[#eef0f5] pt-4" onSubmit={(e) => e.preventDefault()}>
          <p className="text-sm text-[#5e6473]">Send <b className="text-[#111319]">LOGIN ORGANISER</b> from your phone to <b className="whitespace-nowrap text-[#111319]">+91 93604 03302</b>. We answer with a 6-digit code.</p>
          <label className="block text-sm font-bold">Your WhatsApp number<input className={inputCls} type="tel" inputMode="tel" autoComplete="tel-national" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="10-digit number" /></label>
          <label className="block text-sm font-bold">6-digit code<input className={`${inputCls} text-xl tracking-[.3em]`} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} /></label>
          <Go disabled={code.length !== 6 || phone.replace(/\D/g, "").length < 10} run={async () => { await call("/api/market/login", { phone, code }); location.href = "/organiser/sell"; }}>Log in</Go>
        </form>)}
    </div>
  );
}
