"use client";

import { useEffect, useState } from "react";
import { rs } from "./ui";

/** Phone only: "Book" is always on the screen, until the real button or the form itself is in view. */
export function BookBar({ price, was, date, from, label = "Book my place" }: { from?: boolean; label?: string; price: number; was?: number; date: string }) {
  const [show, setShow] = useState(true);
  useEffect(() => {
    const box = document.getElementById("book"); if (!box) return;
    let raf = 0;
    const look = () => { raf = 0; const b = box.querySelector("[data-book]"), r = (b ?? box).getBoundingClientRect(); setShow(b ? r.bottom > innerHeight || r.top < 90 : r.bottom < 90 || r.top > innerHeight - 90); };
    const soon = () => { raf ||= requestAnimationFrame(look); };
    look(); addEventListener("scroll", soon, { passive: true }); addEventListener("resize", soon);
    const o = new MutationObserver(soon); o.observe(box, { childList: true, subtree: true });
    return () => { cancelAnimationFrame(raf); removeEventListener("scroll", soon); removeEventListener("resize", soon); o.disconnect(); };
  }, []);
  const go = () => { const el = document.getElementById("book"); el?.querySelector<HTMLButtonElement>("[data-book]")?.click(); requestAnimationFrame(() => (el?.querySelector("form") ?? el)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" })); };
  return (
    <div inert={!show} className={`fixed inset-x-0 bottom-0 z-30 flex items-center justify-between gap-3 border-t border-[#e4e6f0] bg-white px-4 py-3 transition-transform nlz-safe-bottom lg:hidden ${show ? "" : "translate-y-full"}`}>
      <p className="min-w-0"><b className="block text-lg leading-tight tabular-nums">{was ? <s className="mr-1.5 text-sm font-bold text-[#5e6473]"><span className="sr-only">Later price </span>{rs(was)}</s> : null}{from && price ? <span className="mr-1 text-sm">from</span> : null}{price ? rs(price) : from ? "Free and paid" : "Free"}</b><span className="block truncate text-sm text-[#5e6473]">{date}</span></p>
      <button type="button" data-nt onClick={go} className="min-h-12 shrink-0 rounded-full bg-[#a01aa6] px-6 font-bold text-white">{label}</button>
    </div>
  );
}
