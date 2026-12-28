"use client";

import { useState } from "react";
import { track } from "@/lib/insights/track";
import { AIMS, QUESTIONS, type Quiz, TOPICS, typeById, typeOf } from "@/lib/crew/play";
import { main } from "./bits";

const STEPS = QUESTIONS.length + 2, TEASE = ["Your night type is waking up", "Interesting…", "Three more, then we know the energy", "Halfway. It is not what most people expect", "Almost there", "Now what you love", "Last one"];
/** Eight taps, one after the other. The colour of the mask changes with every answer. */
export function QuizFlow({ done, close }: { done: (q: Quiz) => void; close: () => void }) {
  const [n, setN] = useState(0), [a, setA] = useState<number[]>([]), [topics, setTopics] = useState<string[]>([]), t = typeOf([...a, 0, 0, 0, 0, 0, 0].slice(0, 6));
  const next = (x: number) => { const l = [...a.slice(0, n), x]; setA(l); if (n === 0) track("form", "/crew"); setN(n + 1); };
  return <section className="nlz-crew overflow-hidden rounded-3xl p-5 text-white sm:p-8" style={{ background: `radial-gradient(120% 90% at 85% 0%, ${a.length ? t.from : "#2b6bff"}66, transparent 60%), #0b0d14` }}>
    <div className="flex items-center justify-between gap-3"><button type="button" className="min-h-11 font-bold text-white/80" onClick={() => (n ? setN(n - 1) : close())}>‹ Back</button><p className="text-sm font-bold text-white/80">{n + 1} of {STEPS}</p></div>
    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/15"><div className="nlz-rgb-bar h-full rounded-full transition-all duration-300" style={{ width: `${((n + 1) / STEPS) * 100}%` }} /></div>
    <p className="mt-4 text-sm font-semibold text-white/70" aria-live="polite">{n ? TEASE[n - 1] : "No right answers. Just tap."}</p>
    {n < QUESTIONS.length ? <><h2 className="mt-1 text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl">{QUESTIONS[n]!.q}</h2><div key={n} className="nlz-pop mt-6 grid grid-cols-2 gap-3">{QUESTIONS[n]!.a.map((x, i) => <button key={x} type="button" onClick={() => next(i)} className={`flex min-h-44 flex-col items-center justify-center gap-3 rounded-3xl border-2 p-4 text-center text-lg font-bold leading-snug transition active:scale-95 ${a[n] === i ? "border-white bg-white/20" : "border-white/20 bg-white/10 hover:bg-white/15"}`}><span aria-hidden className="text-5xl">{QUESTIONS[n]!.e[i]}</span>{x}</button>)}</div></>
      : n === QUESTIONS.length ? <><h2 className="mt-1 text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl">What can you talk about for hours?</h2><p className="mt-1 text-white/70">Choose up to 3.</p><div className="nlz-pop mt-5 flex flex-wrap gap-2">{TOPICS.map(([id, name]) => { const on = topics.includes(id); return <button key={id} type="button" aria-pressed={on} disabled={!on && topics.length >= 3} onClick={() => setTopics(on ? topics.filter((x) => x !== id) : [...topics, id])} className={`min-h-12 rounded-full border-2 px-4 font-bold disabled:opacity-40 ${on ? "border-white bg-white text-[#111319]" : "border-white/25 bg-white/10"}`}>{name}</button>; })}</div><button type="button" disabled={!topics.length} onClick={() => setN(n + 1)} className="mt-6 min-h-13 w-full rounded-full bg-white px-6 py-3.5 font-extrabold text-[#111319] disabled:opacity-40">Next</button></>
      : <><h2 className="mt-1 text-2xl font-extrabold leading-tight tracking-tight sm:text-3xl">What would make the night perfect?</h2><div className="nlz-pop mt-5 grid gap-3">{AIMS.map(([id, name, note]) => <button key={id} type="button" onClick={() => { track("tap", "/crew", `Night type: ${t.name}`); done({ a, topics, aim: id }); }} className="min-h-18 rounded-3xl border-2 border-white/20 bg-white/10 px-5 py-4 text-left transition hover:bg-white/15 active:scale-[.98]"><b className="block text-lg">{name}</b><span className="text-white/70">{note}</span></button>)}</div></>}
  </section>;
}
/** The answer to all that curiosity. It can be sent to friends, which brings them here. */
export function TypeCard({ quiz, go, small }: { quiz: Quiz; go?: () => void; small?: boolean }) {
  const t = typeOf(quiz.a), best = typeById(t.best), text = `I am ${t.name} ${t.e} on a night out. What are you? 8 taps: https://nightlifez.com/crew?utm_content=crew-type`;
  if (small) return <div className="flex items-center gap-4 rounded-3xl p-4 text-white" style={{ background: `linear-gradient(120deg, #0b0d14 35%, ${t.from})` }}><span aria-hidden className="text-4xl">{t.e}</span><span className="min-w-0"><b className="block text-lg leading-tight">{t.name}</b><span className="text-sm text-white/80">{t.line}</span></span></div>;
  return <section className="nlz-pop overflow-hidden rounded-3xl p-6 text-center text-white sm:p-10" style={{ background: `radial-gradient(90% 70% at 50% 0%, ${t.from}, transparent 75%), #0b0d14` }}>
    <p className="text-sm font-bold text-white/85">Your night type</p><p aria-hidden className="mt-3 text-7xl">{t.e}</p><h2 className="mt-3 text-4xl font-extrabold tracking-tight">{t.name}</h2><p className="mx-auto mt-2 max-w-xs text-lg text-white/90">{t.line}</p>
    <p className="mt-5 text-white/85">You are best with <b className="text-white">{best.name} {best.e}</b></p>
    <div className="mx-auto mt-6 grid max-w-sm gap-3">{go ? <button type="button" onClick={go} className={main}>See who goes out</button> : null}<a href={`https://wa.me/?text=${encodeURIComponent(text)}`} target="_blank" rel="noopener" onClick={() => track("tap", "/crew", "Type shared")} className="flex min-h-12 items-center justify-center rounded-full border-2 border-white/40 px-5 font-bold">Ask a friend what they are</a></div>
  </section>;
}
