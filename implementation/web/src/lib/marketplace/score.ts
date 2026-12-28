import { advanceOk, kindOf } from "./kinds.ts";
import type { Extras } from "./events.ts";

/** How complete an event page is, from 0 to 100. The same rules on the phone and on the server, no database here. */
export interface ScoreIn { title: string; about: string; photo: boolean; starts: string; city: string; category: string; venue: string; types: { price: number; rest: number; door: number; tickets: number; admits: number; until: string; after: string; perks: string; hidden: boolean }[]; x: Extras; codes: number }
export type Where = "about" | "place" | "tickets" | "lineup" | "doors" | "reserve" | "refund" | "media" | "faq" | "code";
export interface Part { key: string; name: string; points: number; done: boolean; /** why it helps, for the buyer */ why: string; where: Where }
export interface Score { score: number; parts: Part[]; /** what brings the most, first */ missing: Part[] }
export function scoreOf(e: ScoreIn): Score {
  const x = e.x, paid = e.types.some((t) => t.price > 0), k = kindOf(x.kind).id, online = x.online || k === "guide", night = k === "event", seen = e.types.filter((t) => !t.hidden), l: (Part | null)[] = [
    { key: "photo", name: "A photo", points: 15, done: e.photo, why: "It is the first thing people see.", where: "about" },
    { key: "title", name: "A clear name", points: 5, done: e.title.trim().length >= 10, why: "Say what it is and who plays.", where: "about" },
    { key: "about", name: "A good description", points: 10, done: e.about.trim().length >= 150, why: "At least 3 lines: what happens, who comes, what they get.", where: "about" },
    { key: "phone", name: "A number to call", points: 7, done: Boolean(x.phone), why: "New buyers trust an event where somebody answers.", where: "about" },
    online ? null : { key: "map", name: "The place on the map", points: 4, done: Boolean(x.map), why: "People check the way before they pay.", where: "media" },
    paid && !online ? { key: "door", name: "A higher price at the door", points: 14, done: seen.some((t) => t.door > 0), why: "It gives people a reason to book here and not at the venue.", where: "tickets" } : null,
    paid ? { key: "early", name: "An early bird price", points: 8, done: seen.some((t) => t.after || (t.until && e.starts && t.until < e.starts)), why: "People book now and do not wait.", where: "tickets" } : null,
    night ? { key: "group", name: "A couple or group ticket", points: 5, done: seen.some((t) => t.admits > 1), why: "One buyer brings more people.", where: "tickets" } : null,
    paid ? { key: "code", name: "A promo code", points: 6, done: e.codes > 0, why: "For your groups and your past guests.", where: "code" } : null,
    paid ? { key: "refund", name: "A refund rule", points: 7, done: x.refund !== "none", why: "Less fear to pay early.", where: "refund" } : null,
    { key: "includes", name: "What is included", points: 6, done: x.includes.length > 0 || seen.some((t) => t.perks), why: "People see what they get for the price.", where: "lineup" },
    night ? { key: "lineup", name: "The line-up", points: 5, done: x.lineup.length > 0, why: "Fans of the artist come too.", where: "lineup" } : null,
    { key: "gallery", name: "2 more photos or a video", points: 6, done: x.gallery.length >= 2 || Boolean(x.video), why: "Shows the mood of your last event.", where: "media" },
    night && !online ? { key: "doors", name: "Doors and dress code", points: 3, done: Boolean(x.doors && x.dress), why: "Nobody is turned away at the door.", where: "doors" } : null,
    { key: "faq", name: "2 answers", points: 4, done: x.faq.length >= 2, why: "Parking, food, coming alone: fewer calls for you.", where: "faq" }
  ];
  const parts = l.filter((p): p is Part => Boolean(p)), all = parts.reduce((a, p) => a + p.points, 0), have = parts.filter((p) => p.done).reduce((a, p) => a + p.points, 0);
  // shown as parts of 100, whatever kind of event it is
  const out = parts.map((p) => ({ ...p, points: Math.max(1, Math.round((p.points / all) * 100)) })); return { score: Math.round((have / all) * 100), parts: out, missing: out.filter((p) => !p.done).sort((a, b) => b.points - a.points) };
}
export const evScore = (e: { title: string; about: string; photoId: string; starts: string; city: string; category: string; venueName: string; types: { price: number; rest: number; door: number; tickets: number; admits: number; until: string; after: string; perks: string; hidden: boolean }[]; extras: Extras; codes: number }): Score => scoreOf({ title: e.title, about: e.about, photo: Boolean(e.photoId), starts: e.starts, city: e.city, category: e.category, venue: e.venueName, types: e.types, x: e.extras, codes: e.codes });

// ---------- how many people may see it ----------
/** Real visitors in 30 days of the events on this website: the lower fifth, the middle and the upper tenth. n = how many events were counted. */
export interface Reach { n: number; lo: number; mid: number; hi: number }
export type ReachBase = { at: string; by: Record<string, Reach> } | null;
export function reachFrom(l: { city: string; cat: string; visitors: number }[]): Record<string, Reach> {
  const m = new Map<string, number[]>(); for (const e of l) for (const k of [`${e.city}|${e.cat}`, `${e.city}|*`, `*|${e.cat}`, "*|*"]) m.set(k, [...(m.get(k) ?? []), e.visitors]);
  const at = (v: number[], q: number) => v[Math.min(v.length - 1, Math.floor(q * v.length))]!; return Object.fromEntries([...m].filter(([, v]) => v.length >= 8).map(([k, v]) => { v.sort((a, b) => a - b); return [k, { n: v.length, lo: at(v, 0.2), mid: at(v, 0.5), hi: at(v, 0.9) }]; }));
}
/** The nearest group with enough events. A fuller page is placed higher between the weak and the strong ones: that part is our assumption, and the page says so. */
export function reachOf(base: ReachBase | undefined, city: string, cat: string, score: number): { now: number; full: number; n: number } | null {
  const r = base ? [`${city}|${cat}`, `${city}|*`, `*|${cat}`, "*|*"].map((k) => base.by[k]).find((x) => x && x.hi >= 5) : null; if (!r) return null;
  const at = (s: number) => { const v = r.lo + (r.hi - r.lo) * (s / 100), step = v >= 200 ? 10 : v >= 50 ? 5 : 1; return Math.max(1, Math.round(v / step) * step); }; return { now: at(score), full: at(100), n: r.n };
}
export { advanceOk };
