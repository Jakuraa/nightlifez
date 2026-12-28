/** The thinking part of the business page: every rule with made-up facts, no database. */
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { decide, decideOrg, goalView, judge, milestones, mind, type Move, ORG_PLAN, type OrgFacts, type OwnerFacts, OWNER_PLAN, type Plan, pnl, speed, type Window } from "../src/lib/intel/brain.ts";
import { dues } from "../src/lib/intel/dates.ts";
import { nextRound } from "../src/lib/intel/engine.ts";
import { gaps, type Listing } from "../src/lib/intel/market.ts";

const NOW = Date.parse("2026-12-28T06:00:00Z"), win = (o: Partial<Window> = {}): Window => ({ days: 28, own: 20000, fees: 1000, organisers: 10000, orders: 40, passes: 45, ads: 4000, costs: 1000, ...o });
const facts = (o: Partial<OwnerFacts> = {}): OwnerFacts => ({ today: "2026-12-28", hour: 11, week: pnl(win({ days: 7, orders: 10 }), 40), four: pnl(win(), 40), before: pnl(win({ own: 10000 }), 40), speed: null, goal: null, ads: [], adsRead: true, adsManage: true, adsMonth: 0, adHistory: { spend: 0, paid: 0, sales: 0 }, events: [], front: [], orgEvents: [], leads: [], calls: 0, visitors: { yesterday: 100, usual: 100, filled: 10, paid: 5, form: 20, week: 700, buyShare: 0.01 }, costs: [{ what: "Cloudflare", kind: "Server", amount: 500, monthly: true }], waiting: { ads: 0, payouts: 0, papers: 0, reports: 0, checking: 0 }, gst: 0, gaps: [], cloudUsd: null, ...o });
const plan = (o: Partial<Plan> = {}): Plan => ({ ...OWNER_PLAN, keep: 40, gst: "none", goal: { amount: 1e5, by: "2027-03-31", since: "2026-12-01" }, ...o });
const ad = (o = {}) => ({ id: "111", name: "Old ad", status: "ACTIVE", spend: 2000, clicks: 200, paid: 0, sales: 0, theirs: false, ...o }), ev = (o = {}) => ({ slug: "n1", title: "Speed Meet", city: "Bengaluru", theme: "speed", day: "2027-01-08", price: 599, left: 20, own: true, visitors: 200, form: 20, paid: 6, photo: true, ...o });
const move = (o: Partial<Move> = {}): Move => ({ id: "aaaaaaaa", key: "x", kind: "Stop an ad", state: "DONE", auto: true, level: 1, title: "", why: "", act: null, tab: "", cost: 0, expect: null, base: {}, at: NOW - 5 * 864e5, check: NOW, result: "", verdict: "", lesson: "", gain: null, ref: "", due: null, ...o });
const find = (l: { key: string }[], k: string) => l.find((d) => d.key.startsWith(k)) as ReturnType<typeof decide>[number] | undefined;

test("profit is only said when the partners' share is known", () => {
  assert.equal(pnl(win(), null).profit, null); const p = pnl(win(), 40); assert.equal(p.partners, 12000); assert.equal(p.profit, 21000 - 12000 - 5000); assert.equal(pnl(win({ own: 0 }), null).profit, 1000 - 5000);
});
test("speed needs a week of sales, and goals say what is needed", () => {
  const n = pnl(win(), 40), b = pnl(win({ own: 10000 }), 40); assert.equal(speed(n, b, "2026-12-25", "2026-12-28"), null); const s = speed(n, b, "2026-10-01", "2026-12-28")!; assert.equal(s.perDay, 750); assert.equal(s.year, 273750); assert.equal(s.change, 91);
  const young = speed(n, b, "2026-12-15", "2026-12-28")!; assert.equal(young.days, 14); assert.equal(young.change, null);
  const g = goalView({ amount: 100000, by: "2027-01-06", since: "2026-12-01" }, 20000, s, "2026-12-28", 500, 0.01); assert.equal(g.daysLeft, 10); assert.equal(g.needPerDay, 8000); assert.equal(g.passes, 112); assert.equal(g.visitors, 1600); assert.equal(g.onTrack, false);
});
test("milestones keep the day they were reached", () => { const m = milestones([{ day: "2026-12-01", passes: 1, money: 600 }, { day: "2026-12-05", passes: 9, money: 9400 }]); assert.deepEqual(m.filter((x) => x.at).map((x) => [x.name, x.at]), [["First pass sold", "2026-12-01"], ["10 passes sold", "2026-12-05"], ["₹10,000 in sales", "2026-12-05"]]); });

test("a losing ad is stopped, but never an organiser's, never an unfair one, never when counting looks broken", () => {
  const h = { spend: 4000, paid: 8, sales: 5000 }, d = find(decide(facts({ ads: [ad()], adHistory: h }), plan(), [], NOW), "stop:")!; assert.equal(d.power, "stop"); assert.deepEqual(d.act, { do: "stopAd", id: "111", name: "Old ad" });
  assert.equal(find(decide(facts({ ads: [ad({ theirs: true })], adHistory: h }), plan(), [], NOW), "stop:"), undefined);
  for (const o of [{ spend: 400 }, { clicks: 10 }, { status: "PAUSED" }, { paid: 3, sales: 9000 }]) assert.equal(find(decide(facts({ ads: [ad(o)], adHistory: h }), plan(), [], NOW), "stop:"), undefined, JSON.stringify(o));
  assert.equal(find(decide(facts({ ads: [ad({ chats: 9 })], adHistory: h }), plan(), [], NOW), "stop:")!.power, undefined, "sales in WhatsApp chats may be missing");
  assert.equal(find(decide(facts({ ads: [ad()], adHistory: { spend: 2000, paid: 0, sales: 0 } }), plan(), [], NOW), "stop:")!.power, undefined);
});
test("an ad starts alone only inside the limit, with the share known, and with a budget that fits", () => {
  const f = facts({ events: [ev()], adHistory: { spend: 1000, paid: 5, sales: 3000 } }), get = (p: Plan, past: Move[] = [], x = f) => find(decide(x, p, past, NOW), "ad:");
  assert.equal(get(plan())!.power, undefined, "no limit set"); assert.equal(get(plan({ cap: 5000, keep: null }))!.power, undefined); assert.equal(get(plan({ cap: 5000 }), [], { ...f, adsManage: false })!.power, undefined);
  assert.equal(get(plan({ cap: 5000 }), [], facts({ events: [ev()] }))!.power, undefined, "without measured results it asks, it never tries with his money");
  const d = get(plan({ cap: 5000 }))!; assert.equal(d.power, "ads"); assert.ok(d.cost! >= 500 && d.cost! <= 2000, String(d.cost)); assert.equal((d.act as { budget: number }).budget, d.cost); assert.equal(d.cost! % 50, 0);
  const used = move({ kind: "Start an ad", key: "ad:zz", act: { do: "ad", slug: "zz", title: "", budget: 4800, days: 3, theme: "q", city: "x" }, cost: 4800, at: NOW - 6 * 864e5 }); assert.equal(get(plan({ cap: 5000 }), [used])!.power, undefined, "limit used up");
  for (const o of [{ left: 2 }, { photo: false }, { own: false }, { day: "2026-12-29" }]) assert.equal(get(plan({ cap: 5000 }), [], facts({ events: [ev(o)] })), undefined, JSON.stringify(o));
});
test("whatever the settings are, all ads of one month stay under the limit", () => {
  for (const cap of [500, 1300, 5000, 20000]) { let past: Move[] = [], spent = 0; for (let i = 0; i < 25; i++) { const now = Date.parse("2026-12-02T06:00:00Z") + i * 864e5, today = new Date(now).toISOString().slice(0, 10); for (const d of decide(facts({ today, events: [ev({ slug: `s${i}`, day: new Date(now + 9 * 864e5).toISOString().slice(0, 10) })], adHistory: { spend: 500, paid: 9, sales: 9000 } }), plan({ cap }), past, now)) if (d.power === "ads" && d.act?.do === "ad") { spent += d.cost!; past = [move({ id: `m${i}`, key: d.key, kind: d.kind, act: d.act, cost: d.cost!, at: now, verdict: "RIGHT", gain: 100 }), ...past]; } } assert.ok(spent <= cap, `${spent} of ${cap}`); assert.ok(spent > 0, String(cap)); }
});
test("half of the limit lost: no new ads", () => {
  const lost = move({ kind: "Start an ad", key: "ad:o", verdict: "WRONG", gain: -2600, act: { do: "ad", slug: "o", title: "", budget: 2600, days: 3, theme: "yoga", city: "Pune" }, cost: 900, at: NOW - 8 * 864e5 }), l = decide(facts({ events: [ev()] }), plan({ cap: 5000 }), [lost], NOW); assert.ok(find(l, "pause-ads")); assert.equal(find(l, "ad:"), undefined);
});
test("it learns from mistakes", () => {
  const w = move({ verdict: "WRONG" }); assert.equal(mind([w], NOW).strict, 1.5); assert.equal(mind([w, w, w, w, w, w], NOW).strict, 3);
  const a = (v: Move["verdict"]) => move({ kind: "Start an ad", verdict: v, act: { do: "ad", slug: "a", title: "", budget: 1, days: 1, theme: "speed", city: "Bengaluru" } }); assert.equal(mind([a("WRONG")], NOW).brave, 0.5); assert.equal(mind([a("RIGHT")], NOW).brave, 1.5); assert.ok(mind([a("WRONG")], NOW).blocked.has("speed|Bengaluru"));
  const j = judge(move({ base: { perDay: 2 } }), { perDay: 0.5 }, 1); assert.equal(j.verdict, "WRONG"); assert.match(j.lesson, /helped more/); assert.equal(judge(move({ base: { perDay: 2 } }), { perDay: 1.9 }, 1).verdict, "RIGHT");
  const g = judge(a(""), { sales: 3000, spend: 1000 }, 0.4); assert.deepEqual([g.verdict, g.gain], ["RIGHT", 200]); assert.equal(judge(a(""), { sales: 1000, spend: 1000 }, 0.4).gain, -600);
});
test("a refused step stays away for its rest", () => { const f = facts({ calls: 3 }), no = move({ key: "calls", state: "DISMISSED", at: NOW - 36e5 }); assert.ok(find(decide(f, plan(), [], NOW), "calls")); assert.equal(find(decide(f, plan(), [no], NOW), "calls"), undefined); assert.ok(find(decide(f, plan(), [{ ...no, at: NOW - 2 * 864e5 }], NOW), "calls")); });
test("messages to other people need the owner's switch", () => { assert.equal(OWNER_PLAN.can.tell, false); assert.equal(OWNER_PLAN.cap, 0); assert.equal(ORG_PLAN.auto, false); });

const org = (o: Partial<OrgFacts> = {}): OrgFacts => ({ today: "2026-12-28", org: "o", month: { sales: 0, costs: 0, ads: 0, profit: 0, refunds: 0 }, quarter: { sales: 0, costs: 0, ads: 0, profit: 0 }, forecast: [], ads: [], canAsk: 0, sure: 10000, costsTyped: 2, past: [], approved: true, gaps: [], repeat: { buyers: 0, back: 0 }, best: null, goal: null, ...o }), fc = (o = {}) => ({ id: "e1", title: "Gig", sold: 10, cap: 100, daysLeft: 7, perDay: 2, expected: 24, early: false, price: 500, ...o });
test("an organiser's money moves only with his limit and his real balance", () => {
  const p = { ...ORG_PLAN, auto: true, gst: "none" as const }, get = (o: Partial<OrgFacts>, cap: number) => find(decideOrg(org({ forecast: [fc()], ...o }), { ...p, cap }, [], NOW), "ad:");
  const good = [{ id: "g", event: "Other", spend: 1000, budget: 1000, tickets: 12, sales: 6000, clicks: 300, running: false }];
  assert.equal(get({}, 5000)!.power, undefined, "no result yet: it asks"); assert.equal(get({ ads: good }, 0)!.power, undefined); assert.equal(get({ ads: good }, 5000)!.power, "ads"); assert.equal(get({ sure: 100, ads: good }, 5000)!.power, undefined); assert.equal(get({ approved: false }, 5000), undefined);
  const paidTooMuch = [{ id: "a", event: "Other", spend: 6000, budget: 6000, tickets: 3, sales: 1500, clicks: 300, running: false }]; assert.equal(get({ ads: paidTooMuch }, 5000), undefined, "₹2,360 for a ₹500 ticket is never proposed"); assert.ok(find(decideOrg(org({ forecast: [fc()], ads: paidTooMuch }), p, [], NOW), "code:"));
  const c = find(decideOrg(org({ forecast: [fc()], ads: paidTooMuch }), p, [], NOW), "code:")!; assert.equal(c.power, undefined, "a lower price always needs his yes"); assert.equal((c.act as { percent: number }).percent, 10);
});
test("all organiser ads of one month stay under his limit", () => {
  let past: Move[] = [], spent = 0; const p: Plan = { ...ORG_PLAN, auto: true, gst: "none", cap: 1200 };
  for (let i = 0; i < 6; i++) for (const d of decideOrg(org({ ads: [{ id: "g", event: "Other", spend: 1000, budget: 1000, tickets: 12, sales: 6000, clicks: 300, running: false }], forecast: [fc({ id: `e${i}a`, title: `A${i}` }), fc({ id: `e${i}b`, title: `B${i}` })] }), p, past, NOW)) if (d.power === "ads") { spent += d.cost!; past = [move({ key: d.key, kind: d.kind, act: d.act!, cost: d.cost!, at: NOW }), ...past]; }
  assert.ok(spent <= 1200 && spent > 0, `spent ${spent}`);
});

test("tax days", () => {
  const d = dues({ gst: "month", tds: true, company: false, platform: true }, "2026-12-28", 60).map((x) => `${x.day} ${x.name}`);
  for (const x of ["2026-12-31 GSTR-9", "2027-01-07 TDS payment", "2027-01-10 GSTR-8", "2027-01-11 GSTR-1", "2027-01-20 GSTR-3B", "2027-01-31 TDS return"]) assert.ok(d.includes(x), x + "\n" + d.join("\n")); assert.ok(!d.some((x) => /Income tax/.test(x)));
  assert.ok(!dues({ gst: "none", tds: false, company: false, platform: true }, "2026-12-28", 60).some((x) => /GST/.test(x.name))); const y = dues({ gst: "quarter", tds: false, company: true, platform: false }, "2027-01-01", 365).map((x) => `${x.day} ${x.name}`); for (const x of ["2027-01-13 GSTR-1, quarter", "2027-02-25 GST payment (PMT-06)", "2027-03-15 Advance tax", "2027-10-31 Income tax return"]) assert.ok(y.includes(x), x); assert.equal(new Set(y).size, y.length);
});
test("gaps need enough visitors", () => { const e = (cat: string, visitors: number, n: number): Listing[] => Array.from({ length: n }, (_, i) => ({ slug: cat + i, title: "", cat, city: "bengaluru", day: "2027-01-08", price: 500, side: "outside", visitors, form: 0, paid: 0 })); assert.deepEqual(gaps(e("comedy", 5, 10)), []); const g = gaps([...e("comedy", 5, 20), ...e("workshops", 60, 2)]); assert.equal(g[0]!.cat, "workshops"); assert.equal(g[0]!.weekday, "Friday"); });
test("no product name of somebody else on the page", () => { for (const f of ["components/intel/Intel.tsx", "lib/intel/brain.ts", "lib/intel/engine.ts", "components/admin/AdminApp.tsx"]) assert.ok(!/power ?bi/i.test(fs.readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8")), f); });

test("the rounds of the autopilot, Indian time", () => { const at = (s: string) => new Date(nextRound(Date.parse(`${s}+05:30`)) + 330 * 6e4).toISOString().slice(0, 16); assert.equal(at("2026-12-29T02:40:00"), "2026-12-29T09:00"); assert.equal(at("2026-12-29T09:07:00"), "2026-12-29T12:00"); assert.equal(at("2026-12-29T21:07:00"), "2026-12-30T09:00"); assert.equal(at("2026-12-31T22:00:00"), "2027-01-01T09:00"); });
