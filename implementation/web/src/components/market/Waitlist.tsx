"use client";

import { useEffect, useState } from "react";
import { Login } from "@/components/organiser/Login";
import { call, Go } from "./ui";

const API = "/api/market/mates";
/** The event is full: leave your number once, and hear it when somebody gives a place back. */
export function Waitlist({ slug }: { slug: string }) {
  const [on, setOn] = useState<boolean | null>(null), [login, setLogin] = useState(false), join = async () => { const r = await fetch(`${API}?wait=${slug}`, { cache: "no-store" }).catch(() => null); if (r?.status === 401) { setLogin(true); return; } await call(API, { action: "wait", e: slug }); setOn(true); };
  useEffect(() => { if (new URLSearchParams(location.search).get("wait") === "1") void join().catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (on) return <p role="status" className="rounded-2xl bg-[#e3f7ec] p-4 text-center font-bold text-[#0a6b3b]">You are on the list. We tell you as soon as a place is free.</p>;
  if (login) return <Login guest next={`/events/${slug}?wait=1#book`} />;
  return <div className="space-y-3 text-center"><p className="font-bold">This one is full 🎉</p><Go run={join}>Tell me when a place is free</Go><a className="inline-block min-h-11 font-bold leading-[2.75rem] text-[#1f4fe0]" href="/events">See the next events</a></div>;
}
