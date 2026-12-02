import Link from "next/link";

export default function TermsOfServicePage() {
  return (
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-10">
      <Link href="/account" className="text-xs font-bold text-[#5b3df5] hover:underline">
        ← Back to Profile
      </Link>
      <h1 className="text-2xl font-extrabold text-[#111319]">nightlifez Terms of Service</h1>
      <p className="text-sm text-[#555c6e]">
        nightlifez provides event discovery, free RSVPs, venue reservations, exclusive access memberships,
        and digital ticketing in accordance with applicable Indian and international commerce regulations.
        Phone verification via one-time password secures attendee, creator, organiser, venue, and staff accounts.
      </p>
    </main>
  );
}
