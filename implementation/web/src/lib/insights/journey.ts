import type { Visit } from "../marketplace/bridge.ts";

/** The exact ways people take: from which page to which, where they left, and what we saw last. Pure, so every rule can be tested. */
export interface Named { name: string; people: number }
export interface PageNode { path: string; name: string; people: number; started: number; left: number; booked: number; paid: number; from: Named[]; next: Named[]; signs: Named[] }
export interface Way { steps: string[]; people: number; booked: number; paid: number; seconds: number | null; sign: string }
export interface Journey { people: number; ways: Way[]; pages: PageNode[]; signs: Named[]; moves: number }
export interface JRow extends Visit { paidN: number; sent: boolean }

/** What we saw last before somebody left. It is a sign, not a proof: nobody told us the reason. */
export function signOf(r: JRow): string {
  const sec = r.a ?? 0;
  if (r.paidN) return "Paid";
  if (r.sent) return "Went to WhatsApp, did not pay";
  if (r.er) return { name: "The form stopped them: name", age: "The form stopped them: age", under21: "Under 21", number: "The form stopped them: WhatsApp number", gender: "The form stopped them: gender", shop: "The night was closed or sold out" }[r.er] ?? "The form stopped them";
  if (r.ty) return "Started the form, did not finish";
  if (r.f) return "Opened the form, typed nothing";
  if (r.m && r.ld && r.ld > 4000 && sec < 15) return "Page opened slowly, left soon";
  if (r.m && sec < 10 && r.n < 2) return "Left within 10 seconds";
  if (!r.p.some((p) => p.startsWith("/events/"))) return "Looked at lists, opened no event";
  if (r.m && (r.sc ?? 0) < 30) return "Saw only the top of the event";
  return "Read the event, did not tap Book";
}
const top = (m: Map<string, number>, n: number): Named[] => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n).map(([name, people]) => ({ name, people }));
const add = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
const mid = (l: number[]) => (l.length ? [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)]! : null);

export function journey(rows: JRow[], nameOf: (path: string) => string): Journey {
  const nodes = new Map<string, { people: number; started: number; left: number; booked: number; paid: number; from: Map<string, number>; next: Map<string, number>; signs: Map<string, number> }>(), ways = new Map<string, JRow[]>(), signs = new Map<string, number>(); let moves = 0;
  const node = (p: string) => { let n = nodes.get(p); if (!n) { n = { people: 0, started: 0, left: 0, booked: 0, paid: 0, from: new Map(), next: new Map(), signs: new Map() }; nodes.set(p, n); } return n; };
  for (const r of rows) {
    if (!r.p.length) continue; const s = signOf(r); add(signs, s);
    for (const p of new Set(r.p)) { const n = node(p); n.people++; if (r.fp === p) n.booked++; if (r.paidN) n.paid++; }
    r.p.forEach((p, i) => { const n = node(p), z = r.p[i + 1]; if (!i) { n.started++; add(n.from, "Came from outside"); } if (z) { moves++; add(n.next, nameOf(z)); add(node(z).from, nameOf(p)); } });
    const last = node(r.p.at(-1)!); if (!r.paidN && !r.sent) { last.left++; add(last.signs, s); }
    const k = r.p.slice(0, 6).map(nameOf).join("\n"); ways.set(k, [...(ways.get(k) ?? []), r]);
  }
  return {
    people: rows.filter((r) => r.p.length).length, moves, signs: top(signs, 12),
    ways: [...ways].sort((a, b) => b[1].length - a[1].length).slice(0, 40).map(([k, l]) => { const m = new Map<string, number>(); for (const r of l) add(m, signOf(r)); return { steps: [...k.split("\n"), ...(l[0]!.p.length > 6 ? ["…"] : [])], people: l.length, booked: l.filter((r) => r.f || r.o).length, paid: l.filter((r) => r.paidN).length, seconds: mid(l.filter((r) => r.m).map((r) => r.a ?? 0)), sign: top(m, 1)[0]!.name }; }),
    pages: [...nodes].sort((a, b) => b[1].people - a[1].people).slice(0, 60).map(([path, n]) => ({ path, name: nameOf(path), people: n.people, started: n.started, left: n.left, booked: n.booked, paid: n.paid, from: top(n.from, 6), next: top(n.next, 6), signs: top(n.signs, 5) }))
  };
}

/** Seconds on each page, from the step lists of single visits ("stay" entries: [time, "stay", page, seconds, depth]). */
export function stays(lists: (string | number)[][][]): { path: string; seconds: number; visits: number }[] {
  const m = new Map<string, number[]>();
  for (const l of lists) { const one = new Map<string, number>(); for (const s of l) if (s[1] === "stay") one.set(String(s[2]), (one.get(String(s[2])) ?? 0) + (Number(s[3]) || 0)); for (const [p, n] of one) m.set(p, [...(m.get(p) ?? []), n]); }
  return [...m].map(([path, l]) => ({ path, seconds: mid(l)!, visits: l.length })).sort((a, b) => b.visits - a.visits);
}
