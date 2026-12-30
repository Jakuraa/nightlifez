/** What rings and when, the score of an event page and the estimate of its visitors. */
import assert from "node:assert/strict";
import test from "node:test";
import { cleanSettings, defaults, mayRing, ORG_KINDS } from "../src/lib/marketplace/bellTypes.ts";
import { organiserEventSchema, readExtras } from "../src/lib/marketplace/events.ts";
import { reachFrom, reachOf, scoreOf, type ScoreIn } from "../src/lib/marketplace/score.ts";

const at = (hm: string) => Date.parse(`2026-12-29T${hm}:00+05:30`);
test("silent means silent, and quiet hours go over midnight", () => {
  const s = defaults("ORG"); for (const k of ORG_KINDS) assert.ok(mayRing(s, k.id, at("12:00"))); assert.equal(mayRing({ ...s, muted: new Date(at("13:00")).toISOString() }, "reserve", at("12:00")), false); assert.ok(mayRing({ ...s, muted: new Date(at("13:00")).toISOString() }, "sale", at("13:01")));
  const q = { ...s, quiet: { on: true, from: "23:30", to: "09:00" } }; assert.equal(mayRing(q, "sale", at("23:45")), false); assert.equal(mayRing(q, "sale", at("08:59")), false); assert.ok(mayRing(q, "sale", at("09:00"))); assert.ok(mayRing(q, "reserve", at("02:00")), "somebody waits"); assert.equal(mayRing({ ...q, always: false }, "reserve", at("02:00")), false);
  assert.equal(mayRing({ ...s, on: { ...s.on, sale: false } }, "sale"), false); assert.equal(mayRing(s, "unknown"), false);
});
test("settings keep only what we know", () => {
  const s = cleanSettings("ORG", { on: { sale: false, evil: true, __proto__: { x: true } }, sound: { sale: "javascript:1", reserve: "bell" }, volume: 900, quiet: { on: true, from: "99:99", to: "08:00" }, muted: "2099-01-01T00:00:00Z" });
  assert.equal(s.on.sale, false); assert.ok(!("evil" in s.on)); assert.equal(s.sound.sale, "cash"); assert.equal(s.sound.reserve, "bell"); assert.equal(s.volume, 100); assert.equal(s.quiet.from, "23:30"); assert.ok(Date.parse(s.muted) < Date.now() + 32 * 864e5, "never silent for ever"); assert.equal(cleanSettings("ORG", { muted: "2020-01-01" }).muted, ""); assert.deepEqual(cleanSettings("TEAM", null), defaults("TEAM"));
});
const e = (o: Partial<ScoreIn> = {}, x = {}): ScoreIn => ({ title: "Bollywood Night", about: "x".repeat(200), photo: true, starts: "2027-01-08T21:00", city: "bengaluru", category: "party", venue: "Loft", types: [{ price: 500, rest: 0, door: 0, tickets: 50, admits: 1, until: "", after: "", perks: "", hidden: false }], codes: 0, x: { ...readExtras({}), ...x }, ...o });
test("the score goes from 0 to 100 and only up when something is added", () => {
  const none = scoreOf(e({ title: "", about: "", photo: false })); assert.equal(none.score, 0); const some = scoreOf(e()); assert.ok(some.score > 20 && some.score < 60, String(some.score)); assert.equal(some.missing[0]!.key, "door", "the door price brings most");
  const t = { ...e().types[0]!, door: 800 }, more = scoreOf(e({ types: [t] })); assert.ok(more.score > some.score);
  const full = scoreOf(e({ codes: 1, types: [{ ...t, perks: "drink" }, { ...t, admits: 2, after: "x" }] }, { phone: "9876543210", map: "https://maps.app.goo.gl/x", refund: "24h", lineup: [{ name: "a", role: "" }], video: "https://youtu.be/x", doors: "20:00", dress: "smart", faq: [{ q: "a", a: "b" }, { q: "c", a: "d" }] })); assert.equal(full.score, 100); assert.equal(full.missing.length, 0);
  const free = scoreOf(e({ types: [{ ...e().types[0]!, price: 0 }] })); assert.ok(!free.parts.some((p) => ["door", "refund", "code"].includes(p.key)), "a free event is not asked for prices"); const online = scoreOf(e({}, { online: true })); assert.ok(!online.parts.some((p) => ["door", "map", "doors"].includes(p.key)));
});
test("the estimate comes from real visitors only", () => {
  assert.equal(reachOf(null, "x", "y", 50), null); const few = { at: "", by: reachFrom(Array.from({ length: 5 }, () => ({ city: "a", cat: "b", visitors: 50 }))) }; assert.equal(reachOf(few, "a", "b", 50), null, "too few events: no number");
  const base = { at: "", by: reachFrom(Array.from({ length: 10 }, (_, i) => ({ city: "a", cat: "b", visitors: (i + 1) * 10 }))) }, lo = reachOf(base, "a", "b", 0)!, hi = reachOf(base, "a", "b", 100)!; assert.equal(hi.now, 100); assert.equal(hi.full, 100); assert.equal(lo.now, 30); assert.equal(lo.n, 10); assert.ok(reachOf(base, "a", "other", 50), "the city as a whole"); assert.ok(reachOf(base, "z", "q", 50), "everything");
  assert.equal(reachOf({ at: "", by: reachFrom(Array.from({ length: 20 }, () => ({ city: "a", cat: "b", visitors: 1 }))) }, "a", "b", 90), null, "nobody comes yet: no number");
});
test("the price at the door must be higher than what buyers pay here", () => {
  const ev = (t: object) => organiserEventSchema.safeParse({ title: "Night out", category: "party", starts: "2027-01-08T21:00", ends: "2027-01-09T01:00", venueName: "Loft", venueAddress: "12 Church Street, Bengaluru", about: "A long enough text about it.", photoId: `ev_${"a".repeat(32)}`, publish: false, types: [{ name: "Entry", price: 500, tickets: 10, ...t }] });
  assert.ok(ev({}).success); assert.ok(ev({ door: 700 }).success); assert.ok(!ev({ door: 550 }).success, "the same as here"); assert.ok(ev({ door: 551 }).success); assert.ok(!ev({ door: 700, rest: 200 }).success); assert.ok(ev({ door: 800, rest: 200 }).success); assert.ok(!ev({ door: -5 }).success);
});
