"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { call } from "@/components/market/ui";
import { track } from "@/lib/insights/track";
import type { nightTalk } from "@/lib/mates/social";
import { API, dark, Faces, HeartIcon, keep, read, share, ShareIcon, soft, TalkIcon } from "./bits";

/** On the home page: a companion for the night is one tap away. */
export function MatesPair() {
  const tile = "flex items-center gap-3 rounded-2xl border border-white/25 p-3.5 transition active:scale-[.98]";
  return <section aria-label="Mates" className="rounded-3xl bg-[#0b0d14] p-5 text-white sm:p-7"><h2 className="text-[1.6rem] font-extrabold leading-[1.1] tracking-tight min-[380px]:text-3xl">Don&apos;t go alone.<br className="sm:hidden" /> Find your companion.</h2><p className="mt-2 text-white/85">Chat first, then go out together.</p><div className="mt-4 grid max-w-2xl gap-2.5 sm:grid-cols-2"><a href="/mates?f=1" onClick={() => track("tap", "/", "Find a companion")} className={tile}><span className="text-3xl">👫</span><span><b className="block">Going solo?</b><span className="text-sm text-white/80">Find somebody for your night</span></span></a><a href="/mates" onClick={() => track("tap", "/", "Party for free")} className={tile}><span className="text-3xl">🎁</span><span><b className="block">Party for free</b><span className="text-sm text-white/80">When your companion pays your ticket</span></span></a></div><a href="/mates" onClick={() => track("tap", "/", "Meet people")} className="mt-4 inline-flex min-h-12 items-center rounded-full bg-white px-7 font-extrabold text-[#111319]">Meet people</a></section>;
}
/** On the event page: like, talk, share, and who goes. Asks the server only when it comes into view. */
export function MatesSpot({ slug, title }: { slug: string; title: string }) {
  const [v, setV] = useState<Awaited<ReturnType<typeof nightTalk>> | null>(null), box = useRef<HTMLElement>(null), load = useCallback(async () => { const r = await read<Awaited<ReturnType<typeof nightTalk>>>(`talk=${slug}`); if (r.data) setV(r.data); }, [slug]), to = `/mates?e=${slug}`;
  useEffect(() => { const b = box.current; if (!b) return; const o = new IntersectionObserver((e) => { if (!e.some((x) => x.isIntersecting)) return; o.disconnect(); void load(); }, { rootMargin: "100px" }); o.observe(b); return () => o.disconnect(); }, [load]);
  const n = v?.who.n ?? 0, f = v ? (v.who.people.length ? v.who.people.slice(0, 4) : v.who.first.slice(0, 4).map((x) => ({ pid: "", name: x, photo: false }))) : [];
  const like = async () => { if (!v) return; const on = !v.hearted; track("tap", `/events/${slug}`, "Like"); setV({ ...v, hearted: on, hearts: v.hearts + (on ? 1 : -1) }); try { await call(API, { action: "heart", ref: slug, on }); } catch { setV(v); keep({ todo: { do: "heart", e: slug } }); location.href = to; } };
  return <section ref={box} className="rounded-3xl border border-[#e4e6f0] bg-white p-4"><div className="flex items-center justify-between gap-3"><div className="flex min-w-0 items-center gap-3">{f.length ? <Faces l={f} size="size-10 text-sm" /> : <span aria-hidden className="text-3xl">👋</span>}<div className="min-w-0"><h2 className="font-extrabold leading-tight">Going solo?</h2><p className="text-sm text-[#5e6473]">{v?.plans ? `${v.plans} ${v.plans === 1 ? "person looks" : "people look"} for a companion.` : n ? `${n} ${n === 1 ? "person goes" : "people go"}. Say hi.` : "Find a companion for this night."}</p></div></div><a href={v?.plans || n ? to : `/mates?f=${slug}`} onClick={() => track("tap", `/events/${slug}`, "Mates")} className={`${dark} shrink-0`}>{v?.plans || n ? "See who" : "Find one"}</a></div>
    <div className="mt-3 flex gap-2"><button type="button" aria-label="Like this event" aria-pressed={v?.hearted} onClick={() => void like()} className={`${soft} min-w-0 flex-1 !px-2`}><HeartIcon on={Boolean(v?.hearted)} />{v?.hearts || "Like"}</button><a href={to} aria-label="Comments" className={`${soft} min-w-0 flex-1 !px-2`}><TalkIcon />{v?.notes.length || "Talk"}</a><button type="button" aria-label="Share this event" onClick={() => void share(`${title}. Come with me?`, `/events/${slug}`)} className={`${soft} min-w-0 flex-1 !px-2`}><ShareIcon />Share</button></div></section>;
}
