import Link from "next/link";

export default function RefundPolicyPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-10">
      <Link prefetch={false} href="/account" className="text-xs font-bold text-[#5b3df5] hover:underline">
        ← Back to Profile
      </Link>
      <h1 className="text-2xl font-extrabold text-[#111319]">nightlifez Refund &amp; Cancellation Policy</h1>
      <p className="text-sm text-[#555c6e]">
        Free RSVPs may be cancelled at any time from your Digital Ticket Wallet to release capacity to
        waitlisted guests. For paid bookings and Exclusive Access plans, refund eligibility follows the
        organiser&apos;s published cancellation window and verified settlement status.
      </p>
      <p className="text-sm text-[#555c6e]">
        Approved refunds automatically invalidate associated QR passes, revoke gated access links where
        applicable, and reverse attributed promoter commissions in the financial ledger.
      </p>
    </main>
  );
}
