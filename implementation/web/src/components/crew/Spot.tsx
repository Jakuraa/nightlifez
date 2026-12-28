"use client";

import { useEffect, useRef, useState } from "react";
import { track } from "@/lib/insights/track";
import type { CrewCard } from "@/lib/crew/crew";
import { read, Table } from "./bits";

/** On the event page: the friend who is missing should not be the reason to stay at home. Asks the server only when it comes into view. */
export function CrewSpot({ slug }: { slug: string }) {
  const [l, setL] = useState<CrewCard[] | null>(null), box = useRef<HTMLElement>(null);
  useEffect(() => { const b = box.current; if (!b) return; const o = new IntersectionObserver((e) => { if (!e.some((x) => x.isIntersecting)) return; o.disconnect(); void read<{ crews: CrewCard[] }>(`open=1&e=${slug}`).then((r) => setL(r.data?.crews ?? [])); }, { rootMargin: "100px" }); o.observe(b); return () => o.disconnect(); }, [slug]);
  const first = l?.[0];
  return <section ref={box} className="rounded-3xl bg-[#0b0d14] p-5 text-white"><div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><h2 className="text-xl font-extrabold tracking-tight">Nobody to go with?</h2><p className="mt-0.5 text-white/85">{l?.length ? `${l.length === 1 ? "A crew has" : `${l.length} crews have`} a free seat for this night.` : "Join a crew: four people, one night, first time together."}</p></div><Table types={first ? first.seats.map((s) => s.type) : []} /></div><a href={`/crew?e=${slug}`} onClick={() => track("tap", `/events/${slug}`, "Crew")} className="mt-4 flex min-h-12 items-center justify-center rounded-full bg-white px-6 font-extrabold text-[#111319]">{l?.length ? "See who has a seat" : "Find my crew"}</a></section>;
}
