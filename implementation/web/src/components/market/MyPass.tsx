"use client";

import { AppHeader } from "@/components/AppHeader";
import { Box, LOGIN_LINK } from "./ui";

const CHAT = "https://wa.me/919360403302?text=" + encodeURIComponent("Hi NIGHTLIFEZ, please send my pass again.");
const wa = "mt-4 flex min-h-12 items-center justify-center rounded-full bg-[#157f45] px-5 font-bold text-white";

/** Tickets live in the WhatsApp chat, so there is nothing to log in to. */
export function MyPass() {
  return (
    <div className="min-h-screen pb-20"><AppHeader cities={[]} />
      <main className="mx-auto max-w-md space-y-4 px-3 py-6">
        <h1 className="text-2xl font-extrabold tracking-tight">My pass</h1>
        <Box title="Your pass is in WhatsApp" note="We send it in the same chat right after you pay. It has your name, the place, the time and the entry code."><a className={wa} href={CHAT}>Open my WhatsApp chat</a></Box>
        <Box title="Paid, but no pass yet?"><p className="text-sm text-[#3b4050]">Send the payment screenshot in the same chat. We check it and send your pass there.</p></Box>
        <p className="text-center text-sm"><a className="inline-flex min-h-12 items-center font-bold text-[#5b3df5]" href="https://www.instagram.com/nightlifez_ai/" target="_blank" rel="noopener">Follow @nightlifez_ai on Instagram</a></p>
        <p className="text-center text-sm"><a className="font-bold text-[#5b3df5]" href="/policies/refunds">Refunds</a></p>
      </main>
    </div>
  );
}
export function MarketLogin() {
  return (
    <div className="mx-auto max-w-md space-y-4">
      <Box title="I bought a ticket" note="No login needed. Your pass is in our WhatsApp chat."><a className={wa} href={CHAT}>Open my WhatsApp chat</a></Box>
      <Box title="I organise events" note="Sell your event here. Log in with WhatsApp, no password."><ol className="list-decimal space-y-1 pl-5 text-sm text-[#3b4050]"><li>Tap the button and press Send.</li><li>Open the link we send you. It works for 10 minutes.</li></ol><a className={wa} href={LOGIN_LINK}>Log in with WhatsApp</a></Box>
    </div>
  );
}
