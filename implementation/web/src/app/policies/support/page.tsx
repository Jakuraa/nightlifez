import Link from "next/link";

export default function SupportPolicyPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-10">
      <Link prefetch={false} href="/account" className="text-xs font-bold text-[#5b3df5] hover:underline">
        ← Back to Profile
      </Link>
      <h1 className="text-2xl font-extrabold text-[#111319]">nightlifez Help &amp; Support</h1>
      <p className="text-sm text-[#555c6e]">
        Need assistance with an event ticket, free RSVP pass, UPI verification, or Exclusive Access plan?
        Sign in with your verified mobile number on your Profile page to open a support case or view live
        booking status in your Digital Ticket Wallet.
      </p>
    </main>
  );
}
