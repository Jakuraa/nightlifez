import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";
import { type AdviceIn, advise, type Campaign, judgeAds, room, safeTimes } from "../src/lib/intel/advice.ts";
import { journey, type JRow, signOf, stays } from "../src/lib/insights/journey.ts";
import { ld } from "../src/lib/seo.ts";

const row = (x: Partial<JRow>): JRow => ({ d: "2026-12-30", v: "v", t: 0, l: 0, s: "", ct: "", dv: "", n: x.p?.length ?? 1, p: ["/"], paidN: 0, sent: false, ...x });
test("journey: ways, where they left and the last sign", () => {
  const E = "/events/a", j = journey([row({ p: ["/", E], m: 1, a: 60, sc: 80 }), row({ p: ["/", E], m: 1, a: 40, sc: 90, f: 1, fp: E }), row({ p: ["/", E], paidN: 1, f: 1, fp: E, o: ["X"] }), row({ p: ["/"], m: 1, a: 3 }), row({ p: [] })], (p) => p);
  assert.equal(j.people, 4); assert.equal(j.moves, 3); assert.deepEqual([j.ways[0]!.steps, j.ways[0]!.people, j.ways[0]!.booked, j.ways[0]!.paid], [["/", E], 3, 2, 1]);
  const e = j.pages.find((p) => p.path === E)!, h = j.pages.find((p) => p.path === "/")!; assert.deepEqual([e.people, e.left, e.booked, e.paid, h.started, h.left], [3, 2, 2, 1, 4, 1]); assert.deepEqual(h.next, [{ name: E, people: 3 }]); assert.equal(h.signs[0]!.name, "Left within 10 seconds");
  assert.equal(signOf(row({ er: "number", f: 1 })), "The form stopped them: WhatsApp number"); assert.equal(signOf(row({ m: 1, ld: 9000, a: 5 })), "Page opened slowly, left soon"); assert.equal(signOf(row({ sent: true })), "Went to WhatsApp, did not pay");
  assert.deepEqual(stays([[[1, "stay", "/", 10, 50], [2, "stay", "/", 5, 60]], [[1, "view", "/"], [3, "stay", "/", 40]]]), [{ path: "/", seconds: 40, visits: 2 }]);
});
const ad = (x: Partial<Campaign>): Campaign => ({ id: "1", name: "A", status: "ACTIVE", spend: 0, visitors: 0, booked: 0, paid: 0, sales: 0, quick: null, ...x });
test("ads are judged by paid bookings, never by visitors", () => {
  const l = judgeAds([ad({ id: "a", name: "Many", spend: 3000, visitors: 5000, paid: 3, sales: 1500 }), ad({ id: "b", name: "Few", spend: 900, visitors: 200, paid: 6, sales: 6000 }), ad({ id: "c", spend: 2000, visitors: 900 }), ad({ id: "d", spend: 100, visitors: 30 })], 50), v = (id: string) => l.find((x) => x.id === id)!;
  assert.equal(v("a").verdict, "Stop"); assert.equal(v("a").left, -2250); assert.equal(v("b").verdict, "Give more"); assert.equal(v("b").cost, 150); assert.equal(v("c").verdict, "Stop"); assert.equal(v("d").verdict, "Too early");
  assert.equal(judgeAds([ad({ spend: 900, visitors: 90, paid: 4, sales: 4000 })], null)[0]!.left, null, "no profit without the share that stays");
});
const steps = (visitors: number, paid: number, sales = 0) => ({ visitors, event: Math.round(visitors * 0.6), form: Math.round(visitors * 0.2), typed: Math.round(visitors * 0.15), filled: Math.round(visitors * 0.1), chat: Math.round(visitors * 0.09), paid, sales });
const ins = (a: ReturnType<typeof steps>, b: ReturnType<typeof steps> | null) => ({ steps: a, before: b ? { steps: b, views: 0, label: "the 7 days before" } : null, quality: { measured: 0, quick: 0 }, behaviour: { form: [], landing: [], speed: { measured: 0, slow: 0, middle: null, phones: [] } }, dims: { city: [], source: [] }, journey: { pages: [], ways: [], signs: [], people: 0, moves: 0 } }) as unknown as AdviceIn["now"];
const base: AdviceIn = { side: "owner", now: ins(steps(0, 0), null), ads: null, adsPeriod: "30 days", money: null, tech: null };
test("the advisor is quiet without enough people, and complete when it speaks", () => {
  assert.deepEqual(advise(base), []); assert.deepEqual(advise({ ...base, now: ins(steps(60, 0), steps(50, 6)) }), [], "60 visitors prove nothing");
  const l = advise({ ...base, now: ins(steps(1350, 22, 20000), steps(1000, 25, 25000)) }), c = l.find((a) => a.id === "conversion"); assert.match(c!.seen, /\+35%.*−12%/); assert.equal(c!.sure, "High");
});
test("a real fall becomes an alert with proof, a guess and a way to measure it", () => {
  const a = advise({ ...base, now: ins(steps(1350, 10, 9000), steps(1000, 25, 25000)) }), c = a.find((x) => x.id === "conversion")!; assert.ok(c.alert && c.level === 1); assert.match(c.seen, /\+35%.*−60%/); assert.ok(a.some((x) => x.id === "revenue"));
  for (const x of a) for (const k of ["title", "seen", "matters", "source", "period", "guess", "todo", "ifNot", "impact", "build", "monthly", "sure", "risk", "measure", "undo", "tab"] as const) assert.ok(x[k], `${x.id} has no ${k}`);
});
test("servers: errors, a full database and growth are seen", () => {
  const db = { ok: true, ms: 3, mb: 440, open: 80, max: 100, hit: 99 }, t = { days: 7, runs: 10000, errors: 300, cpuMs: 1, peakHour: 100, slowest: null, db, deep: { waiting: 0, idleTx: 0, dead: [], scans: [], doubles: [], broken: [{ what: "X", n: 2 }], rolledBack: null, slow: null, indexes: [] }, history: [1, 2, 3, 4, 5].map((d) => ({ day: `2026-12-0${d}`, mb: 420 + d * 4, runs: 1, errors: 0 })), watching: true, neon: ["The storage is 86% full."] };
  const ids = advise({ ...base, tech: t }).map((a) => a.id); for (const id of ["errors", "db-full", "db-neon-0", "data"]) assert.ok(ids.includes(id), id); assert.deepEqual(advise({ ...base, tech: { ...t, db: { ...db, ok: false } } }).map((a) => a.id).sort(), ["db-down", "errors"]);
});
test("capacity follows Cloudflare's price list and knows the limit", () => {
  const l = { runs: 1e6, cpuMs: 2e6, days: 5, peakHour: 9000 }, r = room(l); assert.equal(r[0]!.runs, 30e6); assert.equal(r[0]!.usd, 5 + 20 * 0.3 + 30 * 0.02); assert.equal(r[0]!.stops, true); assert.equal(safeTimes(l), 1);
  const s = { runs: 60000, cpuMs: 6e5, days: 5, peakHour: 9000 }; assert.equal(room(s)[0]!.usd, 5); const x = safeTimes(s)!; assert.ok(x > 5); assert.equal(room(s, [x])[0]!.stops, false); assert.equal(room(s, [x + 0.3])[0]!.stops, true);
});
test("structured data cannot break out of its script", () => { assert.ok(!ld({ a: "</script><script>alert(1)" }).includes("</")); });
test("the dark colours are up to date", () => { execFileSync(process.execPath, [path.resolve(import.meta.dirname, "../scripts/dark-css.mjs"), "--check"]); });
