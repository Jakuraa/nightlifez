"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { call } from "@/components/market/ui";
import { track } from "@/lib/insights/track";
import type { nightTalk } from "@/lib/mates/social";
import { INTERESTS } from "@/lib/mates/words";
import { API, dark, Faces, HeartIcon, keep, kept, read, share, ShareIcon, soft, TalkIcon } from "./bits";

/** On the home page: choose what you like, and the people are one tap away. */
export function MatesPair() {
  const [l, setL] = useState<string[]>([]); useEffect(() => setL(kept().likes), []);
  return <section aria-label="Mates" className="rounded-3xl bg-[#0b0d14] p-5 text-white sm:p-7"><h2 className="text-3xl font-extrabold leading-[1.05] tracking-tight">Chat first.<br className="sm:hidden" /> Meet at the event.</h2><p className="mt-2 text-white/85">Find people who like what you like.</p><div className="mt-3 grid max-w-xl grid-cols-3 gap-2 sm:grid-cols-6">{INTERESTS.slice(0, 6).map((i) => { const on = l.includes(i.id); return <button key={i.id} type="button" aria-pressed={on} onClick={() => { const n = on ? l.filter((x) => x !== i.id) : [...l, i.id].slice(-6); setL(n); keep({ likes: n }); track("tap", "/", "Mates interest"); }} className={`flex min-h-18 flex-col items-center justify-center rounded-2xl border-2 p-1.5 text-center text-xs font-bold leading-tight transition active:scale-95 ${on ? "border-white bg-white text-[#111319]" : "border-white/25"}`}><span className="text-2xl">{i.e}</span>{i.name}</button>; })}</div><a href="/mates" onClick={() => track("tap", "/", "Meet people")} className="mt-4 inline-flex min-h-12 items-center rounded-full bg-white px-7 font-extrabold text-[#111319]">Meet people</a></section>;
}
/** On the event page: like, talk, share, and who goes. Asks the server only when it comes into view. */
export function MatesSpot({ slug, title }: { slug: string; title: string }) {
  const [v, setV] = useState<Awaited<ReturnType<typeof nightTalk>> | null>(null), box = useRef<HTMLElement>(null), load = useCallback(async () => { const r = await read<Awaited<ReturnType<typeof nightTalk>>>(`talk=${slug}`); if (r.data) setV(r.data); }, [slug]), to = `/mates?e=${slug}`;
  useEffect(() => { const b = box.current; if (!b) return; const o = new IntersectionObserver((e) => { if (!e.some((x) => x.isIntersecting)) return; o.disconnect(); void load(); }, { rootMargin: "100px" }); o.observe(b); return () => o.disconnect(); }, [load]);
  const n = v?.who.n ?? 0, f = v ? (v.who.people.length ? v.who.people.slice(0, 4) : v.who.first.slice(0, 4).map((x) => ({ pid: "", name: x, photo: false }))) : [];
  const like = async () => { if (!v) return; const on = !v.hearted; track("tap", `/events/${slug}`, "Like"); setV({ ...v, hearted: on, hearts: v.hearts + (on ? 1 : -1) }); try { await call(API, { action: "heart", ref: slug, on }); } catch { setV(v); keep({ todo: { do: "heart", e: slug } }); location.href = to; } };
  return <section ref={box} className="rounded-3xl border border-[#e4e6f0] bg-white p-4"><div className="flex items-center justify-between gap-3"><div className="flex min-w-0 items-center gap-3">{f.length ? <Faces l={f} size="size-10 text-sm" /> : <span aria-hidden className="text-3xl">👋</span>}<div className="min-w-0"><h2 className="font-extrabold leading-tight">{n ? `${n} ${n === 1 ? "person goes" : "people go"}` : "Who's going?"}</h2><p className="text-sm text-[#5e6473]">{n ? "Say hi before the night." : "Meet them before the night."}</p></div></div><a href={to} onClick={() => track("tap", `/events/${slug}`, "Mates")} className={`${dark} shrink-0`}>{n ? "Say hi" : "Open"}</a></div>
    <div className="mt-3 flex gap-2"><button type="button" aria-label="Like this event" aria-pressed={v?.hearted} onClick={() => void like()} className={`${soft} flex-1`}><HeartIcon on={Boolean(v?.hearted)} />{v?.hearts || "Like"}</button><a href={to} aria-label="Comments" className={`${soft} flex-1`}><TalkIcon />{v?.notes.length || "Comment"}</a><button type="button" aria-label="Share this event" onClick={() => void share(`${title}. Come with me?`, `/events/${slug}`)} className={`${soft} flex-1`}><ShareIcon />Share</button></div></section>;
}
