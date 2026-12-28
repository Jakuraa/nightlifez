import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto grid min-h-[70vh] max-w-lg content-center gap-4 px-5 text-center">
      <h1 className="text-3xl font-extrabold tracking-tight">This page is not here</h1>
      <p className="text-[#5e6473]">The link is old or has a mistake.</p>
      <div className="flex flex-wrap justify-center gap-2"><Link href="/" className="inline-flex min-h-12 items-center rounded-full nlz-rgb px-6 font-bold">Go to the start page</Link><Link href="/bookings" prefetch={false} className="inline-flex min-h-12 items-center rounded-full border border-[#d5d8e6] bg-white px-6 font-bold">My tickets</Link><Link href="/report" prefetch={false} className="inline-flex min-h-12 items-center rounded-full border border-[#d5d8e6] bg-white px-6 font-bold">Tell us</Link></div>
    </main>
  );
}
