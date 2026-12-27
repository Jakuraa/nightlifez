"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { COMPANY } from "@/lib/marketplace/config";

const LINKS: [string, string][] = [["/how-it-works", "How it works"], ["/policies/support", "Help"], ["/policies/contact", "Contact"], ["/terms", "Terms for buyers"], ["/organiser-terms", "Terms for organisers"], ["/policies/refunds", "Refunds"], ["/privacy", "Privacy"], ["/data-deletion", "Delete my data"]];

/** Who we are and all rules, on every public page. Work screens (organiser, admin) show it only on a computer. */
export function SiteFooter() {
  const path = usePathname() ?? "", work = /^\/(organiser|admin|stats|share)(\/|$)/.test(path);
  return (
    <footer data-testid="site-footer" className={`${work ? "hidden md:block" : "pb-32 md:pb-6"} border-t border-[#ebe3eb] bg-white pt-6 text-sm text-[#555c6e]`}>
      <div className="mx-auto max-w-7xl space-y-4 px-5 pb-0 md:px-6">
        <div className="flex items-center gap-2.5"><img src="/brand/nightlifez-header.png" alt="" width={22} height={22} className="h-5 w-5 rounded-md bg-[#0b0d14] object-contain p-0.5" /><span className="font-extrabold tracking-tight text-[#111319]">NIGHTLIFEZ</span></div>
        <nav aria-label="Rules and help" className="flex flex-wrap gap-x-5 gap-y-1 font-semibold">{LINKS.map(([h, n]) => <Link key={h} href={h} prefetch={false} className="inline-flex min-h-10 items-center hover:text-[#111319]">{n}</Link>)}<a href="https://partner.nightlifez.com" className="inline-flex min-h-10 items-center hover:text-[#111319]">Sell your event</a><a href="https://www.instagram.com/nightlifez_ai/" target="_blank" rel="noopener" className="inline-flex min-h-10 items-center hover:text-[#111319]">Instagram</a></nav>
        <address className="not-italic leading-relaxed"><b className="text-[#111319]">Corporate office:</b> {COMPANY.office}<br /><a className="font-semibold text-[#a01aa6]" href={`mailto:${COMPANY.email}`}>{COMPANY.email}</a> · <a className="font-semibold text-[#a01aa6]" href={COMPANY.whatsappUrl}>WhatsApp {COMPANY.whatsapp}</a></address>
      </div>
    </footer>
  );
}
