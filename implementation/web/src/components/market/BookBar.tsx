"use client";

import { useEffect, useState } from "react";
import { rs } from "./ui";

/** Phone only: keeps "Book now" in reach until the booking box is on the screen. */
export function BookBar({ price, date }: { price: number; date: string }) {
  const [show, setShow] = useState(false);
  useEffect(() => { const el = document.getElementById("book"); if (!el) return; const o = new IntersectionObserver((x) => setShow(!x[0]!.isIntersecting), { threshold: 0.25 }); o.observe(el); return () => o.disconnect(); }, []);
  const go = () => { const el = document.getElementById("book"), b = el?.querySelector<HTMLButtonElement>("[data-book]"); b?.click(); requestAnimationFrame(() => el?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" })); };
  return (
    <div inert={!show} className={`fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-3 border-t border-[#e4e6f0] bg-white px-4 py-3 transition-transform nlz-safe-bottom lg:hidden ${show ? "" : "translate-y-full"}`}>
      <p><b className="block text-lg leading-tight tabular-nums">{rs(price)}</b><span className="text-sm text-[#5e6473]">{date}</span></p>
      <button type="button" onClick={go} className="min-h-12 rounded-full bg-[#5b3df5] px-7 font-bold text-white">Book now</button>
    </div>
  );
}
