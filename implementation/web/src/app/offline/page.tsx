"use client";

import Link from "next/link";

export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-4 py-12 text-center">
      <img
        src="/brand/nightlifez-globe.png"
        alt="nightlifez"
        width={64}
        height={64}
        className="h-16 w-16 rounded-2xl shadow-sm"
      />
      <h1 className="mt-4 text-2xl font-extrabold tracking-tight text-[#111319]">
        you&apos;re offline
      </h1>
      <p className="mt-2 text-sm text-[#555c6e]">
        nightlifez needs a connection to verify live ticket inventory, check-ins, and exclusive access passes.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="rounded-full bg-[#5b3df5] px-5 py-2.5 text-sm font-bold text-white"
        >
          Try Again
        </button>
        <Link
          href="/"
          className="rounded-full border border-[#e5e3f1] bg-white px-5 py-2.5 text-sm font-bold text-[#111319]"
        >
          Go Home
        </Link>
      </div>
    </main>
  );
}
