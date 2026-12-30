"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { COMPANY } from "@/lib/marketplace/config";

const LINKS: [string, string][] = [["/how-it-works", "How it works"], ["/policies/support", "Help"], ["/report", "Report a problem"], ["/policies/contact", "Contact"], ["/terms", "Terms for buyers"], ["/organiser-terms", "Terms for organisers"], ["/policies/refunds", "Refunds"], ["/privacy", "Privacy"], ["/data-deletion", "Delete my data"]];

/** The same links as a list, for the Profile page on a phone. */
export function RulesList() {
  return (
    <section aria-label="Help and rules" className="rounded-3xl border border-[#e4e6f0] bg-white p-5 md:hidden">
      <h2 className="text-lg font-extrabold">Help and rules</h2>
      <ul className="mt-1 divide-y divide-[#eef0f5]">{LINKS.map(([h, n]) => <li key={h}><Link href={h} prefetch={false} className="flex min-h-12 items-center justify-between font-semibold">{n}<span aria-hidden="true" className="text-[#8a90a0]">›</span></Link></li>)}</ul>
      <address className="mt-3 text-sm not-italic leading-relaxed text-[#555c6e]">{COMPANY.office}<br /><a className="font-semibold text-[#1f4fe0]" href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a> · <a className="font-semibold text-[#1f4fe0]" href={COMPANY.whatsappUrl}>WhatsApp {COMPANY.whatsapp}</a></address>
    </section>
  );
}

/** Who we are and all rules, at the end of every page on a computer. A phone shows the same links under Profile, so pages end with their content. */
export function SiteFooter() {
  const path = usePathname() ?? "", work = /^\/(organiser|admin|stats|share)(\/|$)/.test(path);
  return (<>
    {work ? null : <div aria-hidden="true" className="h-24 md:hidden" />}
    <footer data-testid="site-footer" className="hidden pb-6 md:block border-t border-[#e5e8ef] bg-white pt-6 text-sm text-[#555c6e]">
      <div className="mx-auto max-w-7xl space-y-4 px-5 pb-0 md:px-6">
        <div className="flex items-center gap-2.5"><img src="/brand/nightlifez-header.png" alt="" width={22} height={22} className="h-5 w-5 rounded-md bg-[#0b0d14] object-contain p-0.5" /><span className="font-extrabold tracking-tight text-[#111319]">NIGHTLIFEZ</span></div>
        <nav aria-label="Rules and help" className="flex flex-wrap gap-x-5 gap-y-1 font-semibold">{LINKS.map(([h, n]) => <Link key={h} href={h} prefetch={false} className="inline-flex min-h-10 items-center hover:text-[#111319]">{n}</Link>)}<a href="https://partner.nightlifez.com" className="inline-flex min-h-10 items-center hover:text-[#111319]">Sell your event</a><a href="https://www.instagram.com/nightlifez_ai/" target="_blank" rel="noopener" className="inline-flex min-h-10 items-center hover:text-[#111319]">Instagram</a></nav>
        <address className="not-italic leading-relaxed"><b className="text-[#111319]">Corporate office:</b> {COMPANY.office}<br /><a className="font-semibold text-[#1f4fe0]" href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a> · <a className="font-semibold text-[#1f4fe0]" href={COMPANY.whatsappUrl}>WhatsApp {COMPANY.whatsapp}</a></address>
      </div>
    </footer>
  </>);
}
