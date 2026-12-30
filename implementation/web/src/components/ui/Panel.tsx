"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

/** A window from the bottom on a phone, from the right on a computer. It hangs on the page itself: inside a blurred or scrolling bar the browser would squeeze it into that bar. */
export function Panel({ title, close, children }: { title: ReactNode; close: () => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), end = useRef(close), [on, setOn] = useState(false);
  end.current = close;
  // once only: a new `close` on every key stroke must not take the cursor out of the field
  useEffect(() => { setOn(true); const k = (e: KeyboardEvent) => { if (e.key === "Escape") end.current(); }, was = document.activeElement as HTMLElement | null, before = document.body.style.overflow; document.addEventListener("keydown", k); document.body.style.overflow = "hidden"; return () => { document.removeEventListener("keydown", k); document.body.style.overflow = before; was?.focus?.(); }; }, []);
  useEffect(() => { if (on) box.current?.focus(); }, [on]);
  if (!on) return null;
  return createPortal(<div className="fixed inset-0 z-[80] flex items-end justify-end bg-black/45 text-[#111319] lg:items-stretch" onClick={(e) => { e.stopPropagation(); close(); }}><div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={typeof title === "string" ? title : undefined} onClick={(e) => e.stopPropagation()} className="flex max-h-[90dvh] w-full flex-col rounded-t-3xl bg-white outline-none lg:max-h-none lg:w-[440px] lg:rounded-none"><header className="flex items-start justify-between gap-3 border-b border-[#eef0f5] p-4"><div className="min-w-0 font-extrabold">{title}</div><button type="button" onClick={close} className="min-h-10 shrink-0 rounded-full border border-[#d5d8e6] px-4 text-sm font-bold">Close</button></header><div className="min-h-0 flex-1 overflow-y-auto p-4 nlz-safe-bottom">{children}</div></div></div>, document.body);
}
