import type { Metadata } from "next";
import Link from "next/link";
import { FAQ, faqLd, ld } from "@/lib/seo";

export const metadata: Metadata = { title: "How it works | nightlifez", description: "How booking works for guests, and how selling tickets works for organisers on nightlifez.", alternates: { canonical: "https://nightlifez.com/how-it-works" } };
const GUEST: [string, string][] = [["Pick your event", "Date, place, full price and all rules are on the page. Choose your ticket."], ["Tell us who comes", "Name, age and WhatsApp number. It takes 30 seconds."], ["Pay in WhatsApp", "WhatsApp opens with your booking. Press Send, and the UPI payment picture comes. Free tickets skip this step."], ["Get your pass", "Your personal pass with a QR code comes in the same chat."], ["Show it at the door", "They scan it, you walk in. Bring your ID, 21+ only."]];
const ORG: [string, string][] = [["Log in with WhatsApp", "Type your brand name on partner.nightlifez.com. No fee, no contract to sign on paper."], ["Add your event", "Tickets with selling times and phases, free tickets, codes, line-up, rules, photos, questions."], ["Send your details once", "ID, bank account and UPI ID. We check every organiser, usually the same day."], ["Share your link, or let us run an ad", "You see which reel, ad or friend brings buyers. For ads you only choose the budget."], ["Scan at the door", "Any phone is a scanner. Your team gets its own access."], ["Request your money", "From the day after the sale. It usually reaches your bank 2 to 3 hours after we send it."]];
const Steps = ({ list }: { list: [string, string][] }) => <ol className="mt-6 space-y-5">{list.map(([t, x], i) => <li key={t} className="flex gap-4"><span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full nlz-rgb font-extrabold text-white">{i + 1}</span><div><h3 className="font-extrabold text-[#111319]">{t}</h3><p className="text-[#3b4050]">{x}</p></div></li>)}</ol>;
export default function HowItWorksPage() {
  return (
    <main className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <h1 className="text-3xl font-extrabold tracking-tight text-[#111319] sm:text-4xl">How it works</h1>
      <div className="mt-8 grid gap-5 lg:grid-cols-2">
        <section className="rounded-3xl border border-[#e4e6f0] bg-white p-6"><h2 className="text-xl font-extrabold">You want to go out</h2><Steps list={GUEST} /><Link href="/events" className="mt-7 inline-flex min-h-12 items-center rounded-full nlz-rgb px-6 font-bold text-white">See events</Link></section>
        <section id="organisers" className="scroll-mt-28 rounded-3xl border border-[#e4e6f0] bg-white p-6"><h2 className="text-xl font-extrabold">You run events</h2><Steps list={ORG} /><a href="https://partner.nightlifez.com" className="mt-7 inline-flex min-h-12 items-center rounded-full bg-[#111319] px-6 font-bold text-white">Start free</a></section>
      </div>
      <section id="questions" className="mt-5 rounded-3xl border border-[#e4e6f0] bg-white p-6"><script type="application/ld+json" dangerouslySetInnerHTML={{ __html: ld(faqLd()) }} /><h2 className="text-xl font-extrabold">Questions</h2><dl className="mt-4 space-y-4">{FAQ.map(([q, a]) => <div key={q}><dt className="font-extrabold">{q}</dt><dd className="mt-1 text-[#3b4050]">{a}</dd></div>)}</dl></section>
      <section className="mt-5 rounded-3xl bg-[#f1f5ff] p-6"><h2 className="text-xl font-extrabold">Where does the money go?</h2><p className="mt-2 text-[#3b4050]">Example: an organiser sells a ticket for ₹500. The guest sees and pays ₹550. The organiser gets ₹500. NIGHTLIFEZ keeps ₹50, GST included. If the event is cancelled, the guest gets ₹550 back.</p><p className="mt-3 text-sm"><Link className="font-bold text-[#1f4fe0]" href="/terms">Terms for buyers</Link> · <Link className="font-bold text-[#1f4fe0]" href="/organiser-terms">Terms for organisers</Link> · <Link className="font-bold text-[#1f4fe0]" href="/policies/refunds">Refunds</Link></p></section>
    </main>
  );
}
