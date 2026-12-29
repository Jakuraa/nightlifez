"use client";

import { useEffect, useRef, useState } from "react";
import { track } from "@/lib/insights/track";
import { hostFor, type HostId, HOSTS } from "@/lib/mates/host";
import { type Pick, VIBES } from "@/lib/mates/words";
import { dark, HostFace, keep, kept, read } from "./bits";

const known = (): HostId => { const k = kept().host; if (k) return k; try { return hostFor((JSON.parse(localStorage.getItem("nlz") ?? "{}") as { g?: string }).g ?? "") ?? "maya"; } catch { return "maya"; } };
/** On the home page: the talk starts right here. The first tap is already the first answer. */
export function MatesPair({ picks }: { picks: Pick[] }) {
  const [p, setP] = useState<Pick[]>(picks.slice(0, 2)), [h, setH] = useState<HostId>("maya");
  useEffect(() => { setH(known()); const a = picks[Math.floor(Math.random() * picks.length)], o = picks.filter((x) => x.vibe !== a?.vibe), b = o[Math.floor(Math.random() * o.length)]; if (a && b) setP([a, b]); }, [picks]);
  if (p.length < 2) return null;
  return <section aria-label="Mates" className="rounded-3xl bg-[#0b0d14] p-4 text-white sm:p-6"><div className="flex items-center gap-3"><HostFace id={h} size="size-12" /><div><p className="text-xs font-bold text-white/70">{HOSTS[h].name}, NIGHTLIFEZ bot</p><h2 className="text-xl font-extrabold leading-tight tracking-tight sm:text-2xl">Which one would you go to?</h2></div></div><div className="mt-4 grid grid-cols-2 gap-2.5 sm:max-w-2xl sm:gap-4">{p.map((e) => <a key={e.slug} href={`/mates?pick=${e.slug}`} onClick={() => { keep({ host: h }); track("tap", "/", "Mates photo"); }} className="relative aspect-[4/5] overflow-hidden rounded-3xl bg-[#222] transition active:scale-95 sm:aspect-[4/3]"><img src={e.photo} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" /><span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/70 to-transparent p-3 pt-14"><span className="block text-xs font-bold">{VIBES[e.vibe].e} {VIBES[e.vibe].name}</span><b className="line-clamp-2 leading-tight">{e.title}</b></span></a>)}</div><p className="mt-3 text-sm text-white/80">Tap one, and see who else goes there.</p></section>;
}
/** On the event page: who else goes. Asks the server only when it comes into view. */
export function MatesSpot({ slug }: { slug: string }) {
  const [v, setV] = useState<{ n: number; first: string[]; people: { name: string }[]; mine: boolean } | null>(null), box = useRef<HTMLElement>(null);
  useEffect(() => { const b = box.current; if (!b) return; const o = new IntersectionObserver((e) => { if (!e.some((x) => x.isIntersecting)) return; o.disconnect(); void read<{ n: number; first: string[]; people: { name: string }[]; mine: boolean }>(`who=${slug}`).then((r) => setV(r.data)); }, { rootMargin: "100px" }); o.observe(b); return () => o.disconnect(); }, [slug]);
  const f = v ? (v.first.length ? v.first : v.people.slice(0, 5).map((p) => [...p.name][0]!.toUpperCase())) : [];
  return <section ref={box} className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-[#e4e6f0] bg-white p-4"><div className="flex min-w-0 items-center gap-3">{f.length ? <span className="flex -space-x-2">{f.map((c, i) => <span key={i} className="grid size-10 place-items-center rounded-full border-2 border-white bg-[#1f4fe0] text-sm font-extrabold text-white">{c}</span>)}</span> : <span aria-hidden className="text-3xl">👋</span>}<div className="min-w-0"><h2 className="font-extrabold leading-tight">{v?.n ? `${v.n === 1 ? "One person says" : `${v.n} people say`} “I'm going”` : "Who's going?"}</h2><p className="text-sm text-[#5e6473]">{v?.mine ? "You are on the list." : v?.n ? "Say hi before the night." : "Put your name first, and others say hi."}</p></div></div><a href={`/mates?e=${slug}`} onClick={() => track("tap", `/events/${slug}`, "Mates")} className={dark}>{v?.n ? "See who" : "Open the list"}</a></section>;
}
