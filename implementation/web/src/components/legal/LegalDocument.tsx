import Link from "next/link";
import type { ReactNode } from "react";

export const LEGAL_CONTACT_EMAIL = "contact@nightlifez.com";
/** Links, headings and the plain summary look the same on all legal pages. */
export const Mail = () => <a href={`mailto:${LEGAL_CONTACT_EMAIL}`}>{LEGAL_CONTACT_EMAIL}</a>;
export const Short = ({ items }: { items: string[] }) => <div className="rounded-3xl bg-[#f1f5ff] p-5"><p className="font-extrabold text-[#111319]">In short</p><ul className="mt-2 list-disc space-y-1 pl-5">{items.map((x) => <li key={x}>{x}</li>)}</ul></div>;
export const LEGAL_SERVICE_NAME = "NIGHTLIFEZ";
export const LEGAL_SITE_URL = "https://nightlifez.com";

export type LegalSection = {
  id: string;
  title: string;
  body: ReactNode;
};

export function LegalDocument({
  title,
  effectiveDate,
  intro,
  sections,
  testId
}: {
  title: string;
  effectiveDate: string;
  intro: ReactNode;
  sections: LegalSection[];
  testId: string;
}) {
  return (
    <main data-testid={testId} className="mx-auto max-w-3xl px-4 py-10 text-[#2b2f3a] sm:px-6">
      <nav aria-label="Legal pages" className="mb-6 flex flex-wrap items-center gap-4 text-sm md:text-xs font-bold text-[#1f4fe0]">
        <Link href="/account" prefetch={false} className="inline-flex min-h-11 items-center hover:underline md:hidden">
          ← Profile
        </Link>
        <Link href="/" className="hidden hover:underline md:inline">
          ← nightlifez home
        </Link>
        <Link href="/how-it-works" className="hidden hover:underline md:inline">
          How it works
        </Link>
        <Link href="/privacy" className="hidden hover:underline md:inline">
          Privacy Policy
        </Link>
        <Link href="/terms" className="hidden hover:underline md:inline">
          Terms for buyers
        </Link>
        <Link href="/organiser-terms" className="hidden hover:underline md:inline">
          Terms for organisers
        </Link>
        <Link href="/policies/refunds" className="hidden hover:underline md:inline">
          Refunds
        </Link>
        <Link href="/data-deletion" className="hidden hover:underline md:inline">
          Data Deletion
        </Link>
      </nav>
      <h1 className="text-2xl font-extrabold text-[#111319] sm:text-3xl">{title}</h1>
      <p className="mt-2 text-xs font-semibold uppercase tracking-wide text-[#555c6e]">
        Effective date: {effectiveDate}
      </p>
      <div className="mt-6 space-y-4 text-sm leading-6">{intro}</div>
      <ol className="mt-8 space-y-8">
        {sections.map((section, index) => (
          <li key={section.id} id={section.id} className="scroll-mt-24">
            <h2 className="text-lg font-extrabold text-[#111319]">
              {index + 1}. {section.title}
            </h2>
            <div className="mt-3 space-y-3 text-sm leading-6 [&_li]:ml-5 [&_li]:list-disc [&_a]:font-semibold [&_a]:text-[#1f4fe0] [&_a]:underline">
              {section.body}
            </div>
          </li>
        ))}
      </ol>
    </main>
  );
}
