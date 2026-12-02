import Link from "next/link";

export default function PrivacyPolicyPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-10">
      <Link href="/account" className="text-xs font-bold text-[#5b3df5] hover:underline">
        ← Back to Profile
      </Link>
      <h1 className="text-2xl font-extrabold text-[#111319]">nightlifez Privacy Policy</h1>
      <p className="text-sm text-[#555c6e]">
        Your verified phone number is stored in normalized E.164 format solely for authentication,
        ticket &amp; RSVP delivery, and account security. One-time passcodes are stored only as cryptographic
        hashes with strict 5-minute expiration.
      </p>
      <p className="text-sm text-[#555c6e]">
        Marketing and promotional messaging consent is always collected separately from transactional booking
        or RSVP verification and may be withdrawn at any time.
      </p>
    </main>
  );
}
