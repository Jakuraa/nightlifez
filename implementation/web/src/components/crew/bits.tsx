"use client";

import { type ReactNode } from "react";
import { typeById } from "@/lib/crew/play";

export const API = "/api/market/crew", soft = "inline-flex min-h-11 items-center justify-center rounded-full border border-[#d5d8e6] bg-white px-4 text-sm font-bold", main = "min-h-12 rounded-full nlz-rgb px-6 font-bold text-white disabled:opacity-60", box = "rounded-3xl border border-[#e4e6f0] bg-white p-5";
export const WHO: Record<string, string> = { MIX: "Mixed", WOMEN: "Only women", MEN: "Only men" };
/** One seat at the table: a mask, a face, or an empty chair. */
export function Face({ type, photo, size = "size-14", me, empty, off }: { type?: string; photo?: string; size?: string; me?: boolean; empty?: boolean; off?: boolean }) {
  if (empty || !type) return <span aria-hidden className={`${size} grid shrink-0 place-items-center rounded-full border-2 border-dashed border-[#9aa0b5] text-xl font-extrabold text-[#5e6473]`}>?</span>;
  const t = typeById(type); return <span aria-hidden className={`${size} relative grid shrink-0 place-items-center overflow-hidden rounded-full text-2xl ${me ? "outline outline-[3px] outline-offset-2 outline-[#1f4fe0]" : ""} ${off ? "opacity-30 grayscale" : ""}`} style={{ background: `linear-gradient(140deg, ${t.from}, ${t.to})` }}>{photo ? <img src={photo} alt="" className="absolute inset-0 size-full object-cover" /> : t.e}</span>;
}
export function Table({ types, size }: { types: string[]; size?: string }) { return <span className="flex -space-x-2" role="img" aria-label={`${types.length} of 4 seats taken`}>{[0, 1, 2, 3].map((i) => <span key={i} className="rounded-full bg-white p-0.5"><Face type={types[i]} empty={!types[i]} size={size ?? "size-11"} /></span>)}</span>; }
export const Tag = ({ children, tone = "bg-[#f1f5ff] text-[#173bb0]" }: { children: ReactNode; tone?: string }) => <span className={`inline-block rounded-lg px-2.5 py-1 text-xs font-bold ${tone}`}>{children}</span>;
export const left = (iso: string, now: number) => { const m = Math.max(0, Math.round((Date.parse(iso) - now) / 6e4)), h = Math.floor(m / 60); return h >= 48 ? `${Math.floor(h / 24)} days` : h >= 1 ? `${h} h ${m % 60} min` : `${m} min`; };
export async function read<T>(q: string): Promise<{ ok: boolean; status: number; data: T | null; error: string }> { try { const r = await fetch(`${API}?${q}`, { cache: "no-store" }), j = (await r.json().catch(() => null)) as (T & { error?: string }) | null; return { ok: r.ok, status: r.status, data: r.ok ? j : null, error: j?.error ?? "" }; } catch { return { ok: false, status: 0, data: null, error: "No internet right now." }; } }
