"use client";

import { useEffect, useState } from "react";
import { bookingFee } from "@/lib/marketplace/fee";
import { rs } from "@/components/market/ui";
import { Login } from "./Login";

const WHAT: [string, string, string][] = [
  ["Tickets and phases", "Early bird, phase 2, couple, VIP, free. Each opens and closes by itself, at the time or number you set.", "M4 7h16v4a2 2 0 000 4v3H4v-3a2 2 0 000-4zM14 7v11"],
  ["Door check", "Scan the QR with any phone. A ticket works only once.", "M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M8 12h8"],
  ["Your team", "Door staff, marketing and accounts get their own login and see only their part.", "M9 11a4 4 0 100-8 4 4 0 000 8zm-7 9c0-4 3-6 7-6s7 2 7 6m1-9a3 3 0 100-6m5 15c0-3-2-5-4-5.500"],
  ["Analytics and forecast", "Sales by day and hour, who buys, where they stop, and how many tickets you will likely sell.", "M4 20V10m6 10V4m6 16v-7m4 7H2"],
  ["Ads that run by themselves", "Say who should see it and how much to spend. We approve it, and the Instagram ad runs by itself. Your own Meta and Google ads are found and counted without any set-up.", "M3 11v3l12 5V6L3 11zm12-2a4 4 0 010 7M6 15v4h3"],
  ["You decide who comes", "Approve each guest, keep men and women in balance, set a minimum number, or hide the address until they book.", "M12 21s-8-5-8-11a8 8 0 0116 0c0 6-8 11-8 11zM9 10l2 2 4-4"],
  ["Buyers can call you", "Your number shows on your event page, so new people can ask first and then book.", "M6.6 10.8a15 15 0 006.6 6.6l2.2-2.2 4.6 1V20A17 17 0 013 4h4z"],
  ["Accounts built in", "Every sale, refund, ad and settlement with its balance. Add your costs and see the profit of each event.", "M5 3h14v18H5zM9 8h6M9 12h6M9 16h3"],
  ["Money on request", "Tap “Request my money” from the day after the sale. Every sale and settlement with its bank reference.", "M6 4h12M6 9h12M9 4c6 0 6 8 0 8H6l8 8"]
];
const STEPS: [string, string][] = [["Log in with a WhatsApp code", "Type your brand name. That's all to begin."], ["Add your event", "Photo, place, time and tickets. About 3 minutes."], ["Send your details once", "ID, bank account and UPI ID. We check every organiser, usually the same day."], ["Share your link", "Your people pay by UPI in WhatsApp and get the pass there."]];
const ASK: [string, string][] = [
  ["What does it cost me?", "Nothing. The buyer pays a 10% booking fee on top of your ticket. You get your full ticket price."],
  ["When do I get my money?", "From the day after the sale you tap “Request my money”. We check it with our bank and send it; it usually arrives 2 to 3 hours after that. You don't wait until your event is over."],
  ["Who can see my buyers?", "You see names, ticket types, age groups and who came. Phone numbers stay with NIGHTLIFEZ, so your buyers don't get spam."],
  ["What if I cancel?", "Buyers get their full money back. If we already settled that ticket to you, we take it from your next settlement."],
  ["Do you help with Instagram ads?", "Yes. Choose the event and the budget in your account. We approve it, then it starts by itself, and you see views, taps and tickets. You pay only the ad budget."],
  ["Can I give free tickets?", "Yes. Free tickets have no fee for you or your guests. The pass comes at once on WhatsApp."],
  ["Which events can I sell?", "Real events in India for people aged 21 and above: club nights, parties, live music, comedy, meetups, games, trips and workshops. Also classes, 1-to-1 calls, memberships, and guides or recordings."]
];
const POINTS = ["No setup fee, no monthly fee", "You keep 100% of your ticket price", "Tickets, door, team and accounts", "Works on your phone"];
const Point = ({ x }: { x: string }) => <li className="flex items-center gap-2.5"><span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-[#7ef0b0] text-sm font-black text-[#0b3d22]">✓</span>{x}</li>;
const Icon = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;

export function Landing() {
  const [price, setPrice] = useState(500), [n, setN] = useState(100), [bar, setBar] = useState(false), fee = bookingFee(price);
  // the button at the bottom shows only when the first one is out of sight
  useEffect(() => { const el = document.getElementById("start"); if (!el) return; const o = new IntersectionObserver(([x]) => setBar(!x!.isIntersecting)); o.observe(el); return () => o.disconnect(); }, []);
  return (
    <main data-organiser-offer className="min-h-screen bg-[#f6f7fb] pb-24 text-[#111319] lg:pb-0">
      <section className="bg-[#0b0d14] text-white">
        <div className="mx-auto max-w-6xl px-4 pb-10 pt-5 sm:px-6 lg:pb-16">
          <header className="flex items-center gap-2.5"><img src="/brand/nightlifez-globe.png" alt="" className="size-9 rounded-xl" /><span className="font-extrabold tracking-tight">NIGHTLIFEZ <span className="font-medium text-white/70">for organisers</span></span></header>
          <div className="mt-6 grid items-start gap-6 lg:mt-14 lg:grid-cols-[1.15fr_1fr] lg:gap-14">
            <div>
              <h1 className="text-balance text-[2.1rem] font-extrabold leading-[1.05] tracking-tight sm:text-6xl">Sell today. Ask for your money tomorrow.</h1>
              <p className="mt-3 max-w-xl text-white/80 sm:text-lg">List your event free. Buyers pay by UPI in WhatsApp. You keep your full ticket price.</p>
              <ul className="mt-6 hidden gap-2.5 font-semibold lg:grid lg:grid-cols-2">{POINTS.map((x) => <Point key={x} x={x} />)}</ul>
            </div>
            <div id="start" className="scroll-mt-6"><Login /></div>
            <ul className="grid gap-2.5 font-semibold sm:grid-cols-2 lg:hidden">{POINTS.map((x) => <Point key={x} x={x} />)}</ul>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:py-16">
        <div className="grid gap-8 lg:grid-cols-2 lg:items-center">
          <div><h2 className="text-3xl font-extrabold tracking-tight">See what you get</h2><p className="mt-2 text-[#3b4050]">Move the sliders to your own ticket price.</p>
            <label className="mt-6 block text-sm font-bold">Ticket price: <span className="tabular-nums">{rs(price)}</span><input type="range" min={100} max={3000} step={50} value={price} onChange={(e) => setPrice(Number(e.target.value))} className="mt-2 h-8 w-full accent-[#1f4fe0]" /></label>
            <label className="mt-4 block text-sm font-bold">Tickets sold: <span className="tabular-nums">{n}</span><input type="range" min={10} max={500} step={10} value={n} onChange={(e) => setN(Number(e.target.value))} className="mt-2 h-8 w-full accent-[#1f4fe0]" /></label>
          </div>
          <dl className="divide-y divide-[#eef0f5] rounded-3xl border border-[#e4e6f0] bg-white p-5 sm:p-6">
            <div className="flex items-baseline justify-between py-3"><dt className="text-[#5e6473]">Buyer pays for one ticket</dt><dd className="font-bold tabular-nums">{rs(price + fee)}</dd></div>
            <div className="flex items-baseline justify-between py-3"><dt className="text-[#5e6473]">Our booking fee, paid by the buyer</dt><dd className="font-bold tabular-nums">{rs(fee)}</dd></div>
            <div className="flex items-baseline justify-between py-3"><dt className="text-[#5e6473]">You pay us</dt><dd className="font-bold tabular-nums">₹0</dd></div>
            <div className="flex items-baseline justify-between pt-4"><dt className="font-bold">You get for {n} tickets</dt><dd className="text-3xl font-extrabold tabular-nums text-[#0a6b3b]">{rs(price * n)}</dd></div>
          </dl>
        </div>
      </section>

      <section className="border-y border-[#e4e6f0] bg-white"><div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:py-16">
        <h2 className="text-3xl font-extrabold tracking-tight">Everything to run your event</h2>
        <div className="mt-8 grid gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3">{WHAT.map(([t, x, d]) => <div key={t} className="flex gap-4"><span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-[#e3ebff] text-[#173bb0]"><Icon d={d} /></span><div><h3 className="font-extrabold">{t}</h3><p className="mt-1 text-[#3b4050]">{x}</p></div></div>)}</div>
      </div></section>

      <section className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:py-16">
        <h2 className="text-3xl font-extrabold tracking-tight">How to start</h2>
        <ol className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">{STEPS.map(([t, x], i) => <li key={t} className="border-t-4 border-[#1f4fe0] pt-4"><span className="text-sm font-bold text-[#1f4fe0]">Step {i + 1}</span><h3 className="mt-1 text-lg font-extrabold">{t}</h3><p className="mt-1 text-[#3b4050]">{x}</p></li>)}</ol>
        <h2 className="mt-14 text-3xl font-extrabold tracking-tight">Organisers ask us</h2>
        <div className="mt-4 divide-y divide-[#e4e6f0] rounded-3xl border border-[#e4e6f0] bg-white px-5">{ASK.map(([q, a]) => <details key={q} className="group"><summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 py-2 font-bold [&::-webkit-details-marker]:hidden">{q}<span aria-hidden className="text-xl text-[#1f4fe0] transition-transform group-open:rotate-45">+</span></summary><p className="pb-4 text-[#3b4050]">{a}</p></details>)}</div>
        <p className="mt-6 hidden text-sm md:block text-[#5e6473]"><a className="underline" href="https://nightlifez.com/how-it-works#organisers">How it works</a> · <a className="underline" href="https://nightlifez.com/organiser-terms">Terms for organisers</a> · <a className="underline" href="https://nightlifez.com/privacy">Privacy</a> · <a className="underline" href="mailto:contact@nightlifez.com">contact@nightlifez.com</a> · <a className="underline" href="https://nightlifez.com">nightlifez.com</a></p>
      </section>
      <div inert={!bar} className={`fixed inset-x-0 bottom-0 z-30 border-t border-[#e4e6f0] bg-white p-3 transition-transform nlz-safe-bottom lg:hidden ${bar ? "" : "translate-y-full"}`}><a href="#start" className="flex min-h-12 items-center justify-center rounded-full nlz-rgb font-bold text-white">Start free</a></div>
    </main>
  );
}
