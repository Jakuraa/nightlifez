"use client";

import { useEffect } from "react";
import { crash, openReport } from "@/lib/trouble";

/** When a page breaks: say so in plain words, tell the team by itself, and offer a way on. */
export default function PageError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => { crash(error.message || "Page broke", `${error.digest ?? ""} ${(error.stack ?? "").split("\n").slice(1, 4).join(" ")}`); }, [error]);
  return (
    <main className="mx-auto grid min-h-[70vh] max-w-lg content-center gap-4 px-5 text-center">
      <h1 className="text-3xl font-extrabold tracking-tight">This page took a break</h1>
      <p className="text-[#5e6473]">Our team was told already. Please try once more.</p>
      <div className="flex flex-wrap justify-center gap-2"><button type="button" onClick={reset} className="min-h-12 rounded-full nlz-rgb px-6 font-bold text-white">Try again</button><button type="button" onClick={() => openReport({ kind: "problem", stage: "A page that broke" })} className="min-h-12 rounded-full border border-[#d5d8e6] bg-white px-6 font-bold">Tell us more</button><a href="/" className="inline-flex min-h-12 items-center rounded-full border border-[#d5d8e6] bg-white px-6 font-bold">Start page</a></div>
    </main>
  );
}
