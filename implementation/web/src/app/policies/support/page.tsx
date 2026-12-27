import type { Metadata } from "next";
import Link from "next/link";
import { COMPANY } from "@/lib/marketplace/config";

export const metadata: Metadata = { title: "Help | nightlifez", description: "Answers about bookings, payment, passes and refunds on nightlifez.", alternates: { canonical: "https://nightlifez.com/policies/support" } };
const ASK: [string, string][] = [
  ["I booked, but no payment came on WhatsApp", "Open the chat with NIGHTLIFEZ and press Send on the message with your order code. The payment picture comes within seconds."],
  ["I paid, but I have no pass", "Send the screenshot of the successful UPI payment in the same chat. Your pass comes right after."],
  ["Where is my pass?", "In your WhatsApp chat with NIGHTLIFEZ. Search the chat for “pass”. Show the QR code at the door."],
  ["My name is wrong", "Reply in the chat: NAME: your correct name. You get a new pass."],
  ["I can't come", "Look at “What if I can't come?” on the event page. If a refund is possible, write to us with your order code before that time."],
  ["The event is cancelled", "You get the full amount back. You don't have to do anything."],
  ["I was refused at the door", "Write to us the same night with your order code and what they told you."],
  ["Is somebody using your name?", `We write only from ${COMPANY.whatsapp} and ${COMPANY.email}. We never ask for a UPI PIN or a one-time password.`]
];
export default function SupportPolicyPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <h1 className="text-3xl font-extrabold text-[#111319]">Help</h1>
      <div className="mt-6 divide-y divide-[#e4e6f0] rounded-3xl border border-[#e4e6f0] bg-white px-5">{ASK.map(([q, a]) => <details key={q} className="group"><summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 py-2 font-bold [&::-webkit-details-marker]:hidden">{q}<span aria-hidden className="text-xl text-[#5b3df5] transition-transform group-open:rotate-45">+</span></summary><p className="pb-4 text-[#3b4050]">{a}</p></details>)}</div>
      <p className="mt-6 text-[#3b4050]">Something else? <a className="font-bold text-[#5b3df5]" href={COMPANY.whatsappUrl}>Write on WhatsApp</a> or see <Link className="font-bold text-[#5b3df5]" href="/policies/contact">all contacts</Link>.</p>
    </main>
  );
}
