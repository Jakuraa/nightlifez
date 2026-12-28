"use client";

import { openReport } from "@/lib/trouble";
import { useState } from "react";
import { inputCls } from "@/components/market/ui";
import { Card } from "@/components/admin/parts";
import type { Tab, TabProps } from "./OrganiserApp";

type Item = { q: string; a: string; go?: [Tab, string] };
/** Answers in the words organisers use. Each one leads to the page where the thing is done. */
export const FAQ: { group: string; items: Item[] }[] = [
  { group: "Start", items: [
    { q: "How do I start selling?", a: "Add your event, send your details, and wait for our approval, usually the same day. Then publish and share your link.", go: ["events", "Go to Events"] },
    { q: "What can I list?", a: "Events and parties, classes and workshops, 1-to-1 or group calls, memberships, and guides or recordings. Tap + Add under Events and choose one. Everything on NIGHTLIFEZ is for people from 21 up." },
    { q: "What does it cost me?", a: "Nothing. You get your full ticket price. The buyer pays our 10% booking fee on top. Free tickets have no fee." },
    { q: "Why do you need my PAN, bank account and ID?", a: "So the ticket money goes to the right person. They are stored encrypted, and buyers never see them." }
  ] },
  { group: "One number, two sides", items: [
    { q: "Can I buy tickets for other events with the same number?", a: "Yes. Tap Switch to guest in the menu. You see your own tickets, coming and past, and book like everybody else. Switch back in your profile. You never log in twice." },
    { q: "Do I need a second app?", a: "No. One app does both, and it opens on the side you used last." }
  ] },
  { group: "Events and tickets", items: [
    { q: "How do I manage many events without mixing them up?", a: "Under Events, each event is one line with its date, state and sales. Search or use the filters, then tap one: tickets, requests, codes, guests and numbers of only this event are on its page. Lines that need you say so in orange.", go: ["events", "See my events"] },
    { q: "My event is every week. Do I type it again each time?", a: "No. For a new event, open Selling settings and choose Repeat every week, up to 12 dates. For an old one, tap Copy to a new date. Each date has its own tickets and guest list." },
    { q: "How do early bird and phases work?", a: "Make two tickets. Set when Early bird stops selling, or let Phase 2 open only after Early bird is sold out. It changes by itself." },
    { q: "Can guests pay a part now and the rest at the venue?", a: "Yes. In the ticket, open the settings and type the rest to pay at the venue. At least 30% is paid online. The door scanner shows how much to collect from each guest." },
    { q: "How do I approve who comes?", a: "Open Booking rules in the event and switch on “I approve every guest”. People send a request with name, age and Instagram. You say yes or no, and only a yes can pay." },
    { q: "How do I keep men and women in balance?", a: "In Booking rules, choose how many more of one side you allow. The side that is ahead waits until the other side follows. It counts single tickets, not couple tickets." },
    { q: "What if too few people book?", a: "Set the fewest guests in Booking rules. Buyers see how many are still missing, and we remind you on WhatsApp when it is time to decide. If you cancel, everybody gets the money back." },
    { q: "Can I hide the address or the whole event?", a: "Yes. “Show the address only to people with a pass” hides the exact address. “Private event” takes the event off nightlifez.com, so only people with your link can book." },
    { q: "What can I still change after the first sale?", a: "Text, photos, prices and more tickets. The date, the start time and the place are fixed, because people paid for them. To move an event, cancel it and copy it to the new date." },
    { q: "How do membership passes work?", a: "Each membership works for the days you choose, from the day of the payment. The pass can be scanned once a day until it ends." },
    { q: "How do my buyers get the link for an online class or a guide?", a: "Type it under “What the buyer gets”. It comes on WhatsApp right after the payment." }
  ] },
  { group: "Buyers and calls", items: [
    { q: "Why does my phone number show on the event page?", a: "New buyers often call before they pay. A person who answers sells more tickets than any ad. You choose the number for each event, and in Settings for all of them.", go: ["account", "Open Settings"] },
    { q: "A caller wants to pay me directly. What do I say?", a: "Please send them your event link. Only tickets paid on NIGHTLIFEZ get a pass, a place on the guest list and a refund if you cancel. Taking the money outside is against the terms." },
    { q: "Can I see my buyers' phone numbers?", a: "No. We keep them private. Buyers get their pass from us on WhatsApp, and they can call you." },
    { q: "Somebody paid but has no pass.", a: "Payments show within a few minutes. If it takes longer, ask them to write in the same WhatsApp chat where they paid. They need their order code, for example NZ7K2QF." }
  ] },
  { group: "At the door", items: [
    { q: "How do I check tickets?", a: "Open Door on any phone and tap Scan a ticket. Green means let in. You can also search the name or type the order code.", go: ["door", "Open Door"] },
    { q: "Can my staff scan without seeing my money?", a: "Yes. Add them under Team as Door. They see only the guest list and the scanner.", go: ["team", "Open Team"] },
    { q: "How do I add free guests?", a: "Under Door, tap + Guest. Add one name or paste a whole list. Tap a name to send that guest a pass.", go: ["door", "Open Door"] },
    { q: "What if the internet fails at the venue?", a: "Print the guest list before the doors open. On a computer, open Door and tap Print." }
  ] },
  { group: "Money", items: [
    { q: "When do I get my money?", a: "You can ask for it from the day after the sale. Open Money and tap Request my money.", go: ["money", "Open Money"] },
    { q: "Who pays if I cancel an event?", a: "Every buyer gets the full amount back. You give back the ticket money, and we can take it from your next settlement." },
    { q: "How do refunds work when a guest cannot come?", a: "You choose the rule for each event: no refund, or until 24 hours, 48 hours or 7 days before. The page shows it to every buyer." }
  ] },
  { group: "More sales", items: [
    { q: "How do ads work?", a: "Under Ads and links, answer a few questions and pay the budget. We approve the ad, then it runs on Instagram by itself. You see views, taps and tickets every hour.", go: ["ads", "Plan an ad"] },
    { q: "What is a collab on Instagram?", a: "One post that shows on your page and on ours. You get an invitation in the Instagram app and accept it there." },
    { q: "How do I pay promoters for each ticket?", a: "Under Ads and links, make a special link, choose Promoter, and type what they get for each ticket. We count the tickets and show what you owe. You pay them yourself.", go: ["ads", "Make a link"] },
    { q: "How do I see where my buyers come from?", a: "Open Analytics, then Visitors. Sources shows each ad, link and app. Tap any part of a chart to look only at those people.", go: ["numbers", "Open Analytics"] },
    { q: "Can I sell on my own website?", a: "Yes. Open the event and copy the book button into your website." }
  ] }
];
const WA = "https://wa.me/919360403302?text=" + encodeURIComponent("Hi NIGHTLIFEZ, I am an organiser and need help with: ");

export function Help({ o, go }: TabProps) {
  const [q, setQ] = useState(""), w = q.trim().toLowerCase().split(/\s+/).filter((x) => x.length > 1), may = (t: Tab) => ({ events: "events", door: "door", money: "money", numbers: "insights", ads: "ads", team: "owner", account: "owner" } as Record<string, (typeof o.powers)[number]>)[t];
  const groups = FAQ.map((g) => ({ ...g, items: g.items.filter((i) => w.every((x) => `${i.q} ${i.a}`.toLowerCase().includes(x))) })).filter((g) => g.items.length);
  return (
    <div className="space-y-4">
      <input type="search" aria-label="Search the help" className={`${inputCls} !mt-0`} placeholder="Search, for example: refund" value={q} onChange={(e) => setQ(e.target.value)} />
      {groups.map((g) => <Card key={g.group} title={g.group}><div className="divide-y divide-[#eef0f5]">{g.items.map((i) => { const p = i.go ? may(i.go[0]) : undefined; return <details key={i.q} className="group" open={w.length > 0 && groups.reduce((a, x) => a + x.items.length, 0) < 4}><summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 py-2 font-bold [&::-webkit-details-marker]:hidden">{i.q}<span aria-hidden className="shrink-0 text-xl text-[#1f4fe0] transition-transform group-open:rotate-45">+</span></summary><div className="pb-4 text-[#3b4050]"><p className="max-w-prose">{i.a}</p>{i.go && (!p || o.powers.includes(p)) ? <button type="button" className="mt-2 min-h-11 font-bold text-[#1f4fe0]" onClick={() => go(i.go![0])}>{i.go[1]} ›</button> : null}</div></details>; })}</div></Card>)}
      <Card title={groups.length ? "Still stuck?" : "No answer found"}><p className="text-[#5e6473]">Send a report from here. We see the page and the last error by ourselves, and you get the answer under My reports.</p><div className="mt-3 flex flex-wrap gap-2"><button type="button" onClick={() => openReport()} className="min-h-12 rounded-full nlz-rgb px-6 font-bold text-white">Report a problem</button><a href="/report" className="inline-flex min-h-12 items-center rounded-full border border-[#d5d8e6] px-6 font-bold">My reports</a><a href={WA} target="_blank" rel="noopener" className="inline-flex min-h-12 items-center rounded-full bg-[#147a41] px-6 font-bold text-white">Write on WhatsApp</a></div></Card>
    </div>
  );
}
