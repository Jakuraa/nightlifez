import type { Pick } from "./words.ts";

/** Which ticket two people need. Without a database, so page, server and tests say the same. */
export interface Tix { id: string; name: string; /** what the buyer pays for one */ price: number; /** people for one ticket */ admits: number; /** what one order can still take */ left: number; min: number }
export type Pay = "ME" | "YOU" | "OWN";
export interface Buy { type: string; qty: number; total: number }
/** "Ladies" and "Stag" are for one side; a couple ticket is for a man and a woman; everything else is for anybody. */
export const ticketFor = (t: Pick2): "couple" | "Man" | "Woman" | "any" => { const n = t.name.toLowerCase(), w = /\b(ladies|lady|women|woman|females?|girls?)\b/.test(n), m = /\b(stags?|men|man|males?|gents?|gentlemen|boys?|guys?)\b/.test(n); return /\bcouples?\b/.test(n) && t.admits > 1 ? "couple" : w === m ? "any" : w ? "Woman" : "Man"; };
type Pick2 = { name: string; admits: number };
const open = (l: Tix[]) => l.filter((t) => t.left >= Math.max(1, t.min)), cheap = <T extends { total: number }>(l: T[]): T | null => l.reduce<T | null>((a, b) => (!a || b.total < a.total ? b : a), null), mixed = (a: string, b: string) => !(a === b && (a === "Man" || a === "Woman"));
/** One ticket for one person of this gender. */
export const single = (l: Tix[], g: string): Buy | null => cheap(open(l).filter((t) => t.admits === 1 && t.min <= 1 && (ticketFor(t) === "any" || ticketFor(t) === g)).map((t) => ({ type: t.id, qty: 1, total: t.price })));
/** One order for two: a couple ticket, or the same ticket twice. */
export const both = (l: Tix[], a: string, b: string): Buy | null => cheap(open(l).flatMap((t): Buy[] => { const k = ticketFor(t); if (k === "couple" ? !mixed(a, b) : k !== "any" && !(a === k && b === k)) return []; return t.admits === 2 && t.min <= 1 ? [{ type: t.id, qty: 1, total: t.price }] : t.admits === 1 && t.min <= 2 && t.left >= 2 ? [{ type: t.id, qty: 2, total: t.price * 2 }] : []; }));
/** One order for a whole group: a ticket for anybody, n times, or one table. */
export const forAll = (l: Tix[], n: number): Buy | null => cheap(open(l).filter((t) => ticketFor(t) === "any").flatMap((t): Buy[] => (t.admits === 1 && t.min <= n && t.left >= n ? [{ type: t.id, qty: n, total: t.price * n }] : t.admits >= n && t.min <= 1 ? [{ type: t.id, qty: 1, total: t.price }] : [])));
/** No ticket for one person alone, only for two. */
export const twoOnly = (l: Tix[]): boolean => { const o = open(l); return o.length > 0 && !o.some((t) => t.admits === 1 && t.min <= 1); };
/** Who may pay at this night. Free nights need no answer; a night for couples has one ticket, so one of the two pays. */
export const payWays = (l: Tix[]): Pay[] => (!open(l).some((t) => t.price > 0) ? ["OWN"] : twoOnly(l) ? ["ME", "YOU"] : ["ME", "YOU", "OWN"]);
/** What the payer still has to buy. `has`: he has his own ticket already. */
export function toBuy(l: Tix[], me: string, other: string, has: boolean): Buy[] { if (has) { const s = single(l, other); return s ? [s] : []; } const one = both(l, me, other), a = single(l, me), b = single(l, other), two = a && b ? a.total + b.total : Infinity; return one && one.total <= two ? [one] : a && b ? [a, b] : one ? [one] : []; }
export const PAY_SAY: Record<Pay, string> = { ME: "I pay for both", YOU: "Somebody treats me", OWN: "Each pays their own" };
export const buyUrl = (slug: string, b: Buy) => `/events/${slug}?${b.type ? `t=${b.type}&` : ""}q=${b.qty}#book`;
/** What two people write about, read on their own phone: is there a wish for a night in it? */
export function chatWish(lines: string[], l: Pick[]): { say: string; picks: Pick[] } | null {
  const t = ` ${lines.slice(-6).join(" ").toLowerCase().replace(/[^\p{L}\p{N}\p{M} ]/gu, " ").replace(/\s+/g, " ")} `, W: [Pick["vibe"], RegExp][] = [["sky", / (roof ?top|terrace|sky ?bar|open air) /], ["live", / (live music|live band|band|concert|gig|singer|acoustic) /], ["water", / (pool|beach|trip|trek|camp|camping) /], ["dine", / (dinner|food|biryani|brunch|buffet|eat|hungry) /], ["dress", / (mask|masquerade|costume|theme party) /], ["small", / (comedy|stand ?up|games?|karaoke|quiz) /], ["club", / (club|clubbing|dance|dancing|dj|techno|house music|party|pub) /]];
  const all = W.filter(([, r]) => r.test(t)).map(([x]) => x), v = all.length > 1 ? all.filter((x) => x !== "club") : all, out = / (tonight|today|innaiku|inniku|aaj|this evening|go out|going out|bored|let s go|lets go|shall we go|where to go|meet up|plan|weekend|free on|saturday|friday|sunday|polama|chalo) /.test(t); if (!v.length && !out) return null;
  const day = new Date(Date.now() + 330 * 6e4).toISOString().slice(0, 10), now = / (tonight|today|innaiku|inniku|aaj|this evening) /.test(t), all2 = l.filter((e) => !e.own), today = now ? all2.filter((e) => e.day === day) : [], pool = today.length ? today : all2, fit = v.length ? pool.filter((e) => v.includes(e.vibe)) : pool, r = (fit.length ? fit : v.length && !out ? [] : pool).filter((e, i, a) => a.findIndex((x) => x.title === e.title) === i).slice(0, 3); return r.length ? { say: today.length ? "Going out tonight?" : "Going out together?", picks: r } : null;
}
