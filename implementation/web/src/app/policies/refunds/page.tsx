import type { Metadata } from "next";
import Link from "next/link";
import { LegalDocument, Mail, Short, type LegalSection } from "@/components/legal/LegalDocument";
import { COMPANY } from "@/lib/marketplace/config";

export const metadata: Metadata = { title: "Refund and Cancellation Policy | nightlifez", description: "When you get your money back for an event booked on nightlifez, how much, and how fast.", alternates: { canonical: "https://nightlifez.com/policies/refunds" }, robots: { index: true, follow: true } };
const CASES: [string, string][] = [
  ["The event is cancelled", "Full amount, with our fee"], ["The date or the city changes and you can't come", "Full amount, with our fee"], ["A Speed Meets night with fewer than 4 people", "Full amount"], ["You paid twice or too much", "The extra amount"],
  ["You kept to all shown rules but were refused at the door", "Full amount, after we checked it"], ["Your own plan changes", "What the event page says. If a refund is possible, you get the ticket price; our booking fee stays"], ["You don't come, or come too late", "No refund"], ["No ID, under 21, drunk, or house rules broken", "No refund"], ["Free ticket", "Nothing to refund. Please tell us, so somebody else can come"]
];
const sections: LegalSection[] = [
  { id: "when", title: "When you get money back", body: <dl className="divide-y divide-[#eef0f5] rounded-3xl border border-[#e4e6f0] bg-white px-5">{CASES.map(([a, b]) => <div key={a} className="grid gap-1 py-3 sm:grid-cols-2 sm:gap-6"><dt className="font-bold text-[#111319]">{a}</dt><dd>{b}</dd></div>)}</dl> },
  { id: "how", title: "How to ask", body: <p>Write on WhatsApp {COMPANY.whatsapp} or to <Mail /> with your order code (it starts with NZ). For a changed plan, write before the time shown on the event page. For a problem at the event, write within 7 days.</p> },
  { id: "time", title: "How long it takes", body: <p>We confirm your message within 48 hours. When a refund is due, we send it within 7 working days to the UPI ID or bank account you paid from. Your bank can need a little longer to show it. We never ask for your UPI PIN or a one-time password for a refund.</p> },
  { id: "pass", title: "After a refund", body: <p>Your pass stops working. If the event goes ahead, your place is sold to somebody else.</p> },
  { id: "organisers", title: "For organisers", body: <p>Refunds of cancelled events are taken back from the organiser. See the <Link href="/organiser-terms#refunds">Terms for organisers</Link>.</p> }
];
export default function RefundPolicyPage() {
  return <LegalDocument testId="refund-policy" title="nightlifez Refund and Cancellation Policy" effectiveDate="27 December 2026" intro={<Short items={["Event cancelled: you get everything back.", "Your plan changes: the rule on the event page counts.", "Refunds go back the way you paid, within 7 working days."]} />} sections={sections} />;
}
