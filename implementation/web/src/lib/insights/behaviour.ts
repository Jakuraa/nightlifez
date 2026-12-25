import type { Visit } from "../marketplace/bridge.ts";

/** What people do on the website, worked out from visits and the day counters. No names, no phone numbers. */
export interface Share { name: string; people: number }
export interface Page { name: string; path: string; visitors: number; quick: number | null; booked: number }
export interface Behaviour {
  /** visitors by weekday (0 = Monday) and hour, Indian time */
  heat: number[][];
  landing: Page[]; exits: Share[]; next: { from: string; to: string; people: number }[];
  taps: { name: string; page: string; count: number }[]; nights: { name: string; event: string; count: number }[];
  time: Share[]; scroll: Share[]; depth: Share[];
  /** seconds until the main picture was visible, on real phones */
  speed: { measured: number; middle: number | null; slow: number; phones: { name: string; seconds: number; people: number }[]; nets: Share[] };
  /** how far people got in the booking form, among those who opened it and did not finish */
  form: Share[];
}
type Row = Visit & { step: { form: number } };
const PAGES: Record<string, string> = { "/": "Home", "/events": "All events", "/search": "Search", "/account": "Account", "/bookings": "My pass", "/privacy": "Privacy", "/terms": "Terms" };
const FIELD: [string, string][] = [["name", "Stopped at the name"], ["age", "Stopped at the age"], ["number", "Stopped at the WhatsApp number"], ["gender", "Stopped after the gender"]];
const top = (m: Map<string, number>, n: number): Share[] => [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([name, people]) => ({ name, people }));
const add = (m: Map<string, number>, k: string, n = 1) => m.set(k, (m.get(k) ?? 0) + n);
const mid = (l: number[]) => (l.length ? [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)]! : null);

export function behaviour(rows: Row[], hits: Record<string, number>[], eventName: (slug: string) => string, nightsOf: (slug: string) => { id: string; d: string }[]): Behaviour {
  const pageName = (p: string) => { const s = /^\/events\/([a-z0-9-]+)$/.exec(p)?.[1], c = /^\/c\/([a-z-]+)/.exec(p)?.[1]; return s ? eventName(s) : c ? `${c.replace(/^./, (x) => x.toUpperCase())} page` : PAGES[p] ?? p; };
  const heat = Array.from({ length: 7 }, () => Array<number>(24).fill(0)), land = new Map<string, Row[]>(), exit = new Map<string, number>(), next = new Map<string, number>();
  for (const r of rows) {
    const t = new Date(r.t + 330 * 6e4); heat[(t.getUTCDay() + 6) % 7]![t.getUTCHours()]! += 1;
    const a = r.p[0], z = r.p.at(-1); if (!a || !z) continue;
    land.set(a, [...(land.get(a) ?? []), r]); add(exit, z); if (r.p[1]) add(next, `${a}>${r.p[1]}`);
  }
  const timed = rows.filter((r) => r.m), taps = new Map<string, number>(), nights = new Map<string, number>();
  for (const h of hits) for (const [k, n] of Object.entries(h)) { if (k.startsWith("tap:")) add(taps, k.slice(4), n); else if (k.startsWith("n:")) add(nights, k.slice(2), n); }
  const band = (l: [string, (r: Row) => boolean][]) => l.map(([name, f]) => ({ name, people: timed.filter(f).length })), s = (r: Row) => r.a ?? 0, c = (r: Row) => r.sc ?? 0;
  const loaded = rows.filter((r) => r.ld), phones = new Map<string, number[]>(); for (const r of loaded) phones.set(r.dv, [...(phones.get(r.dv) ?? []), r.ld!]);
  const nets = new Map<string, number>(); for (const r of rows) if (r.net) add(nets, r.net.toUpperCase());
  const open = rows.filter((r) => r.step.form && !r.o), m = mid(loaded.map((r) => r.ld!));
  return {
    heat, exits: top(exit, 8).map((x) => ({ ...x, name: pageName(x.name) })), next: [...next].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, people]) => { const [a = "", b = ""] = k.split(">"); return { from: pageName(a), to: pageName(b), people }; }),
    landing: [...land].sort((a, b) => b[1].length - a[1].length).slice(0, 30).map(([p, l]) => { const t = l.filter((r) => r.m); return { name: pageName(p), path: p, visitors: l.length, quick: t.length ? t.filter((r) => s(r) < 10).length / t.length : null, booked: l.filter((r) => r.step.form).length }; }),
    taps: [...taps].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([k, count]) => { const i = k.indexOf("|"), x = k.slice(i + 1); return { name: x.startsWith("event ") ? `Event: ${eventName(x.slice(6))}` : x, page: pageName(k.slice(0, i)), count }; }),
    nights: [...nights].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, count]) => { const [slug = "", id = ""] = k.split("|"); return { name: nightsOf(slug).find((n) => n.id === id)?.d ?? id.replace(/:.*/, ""), event: eventName(slug), count }; }),
    time: band([["Under 10 seconds", (r) => s(r) < 10], ["10 to 30 seconds", (r) => s(r) >= 10 && s(r) < 30], ["30 to 60 seconds", (r) => s(r) >= 30 && s(r) < 60], ["1 to 3 minutes", (r) => s(r) >= 60 && s(r) < 180], ["More than 3 minutes", (r) => s(r) >= 180]]),
    scroll: band([["Only the top", (r) => c(r) < 25], ["A quarter", (r) => c(r) >= 25 && c(r) < 50], ["Half", (r) => c(r) >= 50 && c(r) < 75], ["Most of it", (r) => c(r) >= 75 && c(r) < 95], ["To the bottom", (r) => c(r) >= 95]]),
    depth: [1, 2, 3, 4].map((n) => ({ name: n === 1 ? "1 page" : n === 4 ? "4 or more" : `${n} pages`, people: rows.filter((r) => (n === 4 ? r.p.length >= 4 : Math.max(1, r.p.length) === n)).length })),
    speed: { measured: loaded.length, middle: m, slow: loaded.filter((r) => r.ld! > 4000).length, phones: [...phones].map(([name, l]) => ({ name, seconds: mid(l)! / 1000, people: l.length })).sort((a, b) => b.people - a.people), nets: top(nets, 4) },
    form: [{ name: "Opened it, touched nothing", people: open.filter((r) => !r.fl && !r.ty).length }, ...FIELD.map(([k, name]) => ({ name, people: open.filter((r) => r.fl === k).length }))]
  };
}

/** Short findings in plain words. Each needs enough people; otherwise it stays quiet. */
export interface Finding { tone: "bad" | "good" | "info"; text: string; tip: string; tab: string }
