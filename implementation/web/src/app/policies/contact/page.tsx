import Link from "next/link";

export default function ContactPage() {
  return (
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-10">
      <Link prefetch={false} href="/account" className="text-xs font-bold text-[#5b3df5] hover:underline">
        ← Back to Profile
      </Link>
      <h1 className="text-2xl font-extrabold text-[#111319]">Contact nightlifez</h1>
      <p className="text-sm text-[#555c6e]">
        For attendee ticket support, organiser onboarding, venue partnerships, or creator affiliate inquiries,
        reach out through your verified Profile support desk or contact our operations team at
        nightlifezofficial@gmail.com.
      </p>
    </main>
  );
}
