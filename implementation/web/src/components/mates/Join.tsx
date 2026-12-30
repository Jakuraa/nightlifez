"use client";

import { useState } from "react";
import { call, Field, Go, inputCls } from "@/components/market/ui";
import { track } from "@/lib/insights/track";
import { EVENT_CITY_NAMES } from "@/lib/cityNames";
import type { Meet, Mine, See } from "@/lib/mates/mates";
import { API, keep, kept, Likes, Look, LookButtons, Pills, Ring, soft } from "./bits";

export const SEE: [See, string][] = [["ALL", "Everybody"], ["WOMEN", "Only women"], ["MATES", "Only my mates"]];
export const MEET: [Meet, string][] = [["ALL", "Everybody"], ["WOMEN", "Women"], ["MEN", "Men"]];
/** Three small screens: name, photo, what you like. Then the people. */
export function Join({ mine, reload, done }: { mine: Mine; reload: () => Promise<Mine | null>; done: () => Promise<void> }) {
  const me = mine.me, [step, setStep] = useState(me ? 3 : 1), k = kept(), [f, setF] = useState({ name: mine.know.name, age: mine.know.age ? String(mine.know.age) : "", gender: mine.know.gender, rules: false }), [likes, setLikes] = useState(me?.interests.length ? me.interests : k.likes), [city, setCity] = useState(me?.city || k.city || "bengaluru"), [see, setSee] = useState<See>(me?.see ?? "ALL");
  return <div className="space-y-4"><div aria-label={`Step ${step} of 3`} role="img" className="flex gap-1.5">{[1, 2, 3].map((i) => <span key={i} className={`h-1.5 flex-1 rounded-full ${i <= step ? "bg-[#1f4fe0]" : "bg-[#e4e6f0]"}`} />)}</div>
    {step === 1 ? <><div className="grid grid-cols-2 gap-3"><Field label="First name"><input className={inputCls} maxLength={20} autoComplete="given-name" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field><Field label="Age"><input className={inputCls} inputMode="numeric" maxLength={2} placeholder="21 or above" value={f.age} onChange={(e) => setF({ ...f, age: e.target.value.replace(/\D/g, "") })} /></Field></div>
      <div><p className="mb-1.5 text-sm font-bold">I am a</p><Pills label="I am a" l={[["Woman", "Woman"], ["Man", "Man"], ["Other", "Other"]]} v={f.gender} set={(g) => setF({ ...f, gender: g })} /><p className="mt-1 text-xs text-[#5e6473]">This cannot be changed later.</p></div>{f.gender === "Woman" ? <div><p className="mb-1.5 text-sm font-bold">Who may see me</p><Pills label="Who may see me" l={SEE} v={see} set={setSee} /></div> : null}
      <label className="flex items-start gap-3"><input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-[#1f4fe0]" checked={f.rules} onChange={(e) => setF({ ...f, rules: e.target.checked })} /><span className="text-sm">I am 21 or above, I stay kind, and a no is a no. <a className="underline" href="/terms#mates" target="_blank">Rules</a></span></label>
      <Go run={async () => { await call(API, { action: "person", name: f.name, age: Number(f.age), gender: f.gender, rules: f.rules, see, city }); track("tap", "/mates", "Joined"); await reload(); setStep(2); }}>Next</Go><p className="text-center text-sm text-[#5e6473]">Your phone number is never shown.</p></>
      : step === 2 ? <div className="space-y-4 text-center"><h3 className="text-2xl font-extrabold leading-tight">Show your face</h3><p className="text-[#3b4050]">Profiles with a photo are shown first.</p><div className="flex justify-center"><Ring score={me?.score ?? 0} size="size-40"><Look name={me?.name ?? f.name} pid={me?.pid ?? ""} photo={Boolean(me?.photo)} className="size-36 rounded-full text-6xl" /></Ring></div><p className="font-bold">Your profile: {me?.score ?? 0}%</p><LookButtons has={me?.photo} done={async () => { await reload(); setStep(3); }} /><button type="button" className="min-h-11 px-4 text-sm font-bold text-[#5e6473]" onClick={() => setStep(3)}>{me?.photo ? "Next" : "Later"}</button></div>
      : <><h3 className="text-2xl font-extrabold leading-tight">What do you like?</h3><Likes big v={likes} set={setLikes} /><Field label="My city"><select className={inputCls} value={city} onChange={(e) => setCity(e.target.value)}>{Object.entries(EVENT_CITY_NAMES).map(([id, n]) => <option key={id} value={id}>{n}</option>)}</select></Field>
        <Go disabled={likes.length < 3} run={async () => { await call(API, { action: "look", interests: likes, city }); keep({ likes, city }); track("tap", "/mates", "Interests set"); await reload(); await done(); }}>{likes.length < 3 ? `Choose ${3 - likes.length} more` : "Done"}</Go>{me && step === 3 && !me.photo && !mine.me?.interests.length ? <button type="button" className={`${soft} w-full`} onClick={() => setStep(2)}>Add a photo first</button> : null}</>}</div>;
}
