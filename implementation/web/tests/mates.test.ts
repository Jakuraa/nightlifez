import assert from "node:assert/strict";
import test from "node:test";
import { HELLO, hostFor, noTaste, reply, suggest } from "../src/lib/mates/host.ts";
import { forAll, both, chatWish, payWays, single, ticketFor, type Tix, toBuy, twoOnly } from "../src/lib/mates/pair.ts";
import { chatProblem, CIRCLE, circleName, cleanInterests, matesHour, type Pick, profileScore, vibeOf } from "../src/lib/mates/words.ts";
import { cropBox, fitFor, judge, WIDE } from "../src/lib/photo.ts";

const NOW = Date.parse("2026-12-29T12:00:00Z"), P = (slug: string, title: string, price: number, day: string, x: Partial<Pick> = {}): Pick => ({ slug, title, when: day, place: "HSR", city: "bengaluru", photo: "x", price, day, vibe: vibeOf(title), w: 0, m: 0, ...x });
const L = [P("a", "Rooftop NYE", 999, "2026-12-31"), P("b", "Masquerade Ball", 1499, "2026-12-31"), P("c", "Techno Club Night", 499, "2026-12-29"), P("d", "Pool Party", 799, "2027-01-02"), P("e", "Werewolf Game Night", 299, "2026-12-30"), P("f", "Sky Lounge Chennai", 700, "2026-12-31", { city: "chennai" }), P("s", "Speed Meets", 199, "2026-12-29", { own: true, vibe: "small" })], t = noTaste();
test("the bot: right partner, always an answer, always something to do next", () => {
  assert.equal(hostFor("Man"), "maya"); assert.equal(hostFor("Woman"), "kabir"); assert.equal(hostFor(""), null); assert.ok(/bot/.test(HELLO("maya")));
  for (const x of ["", "hi", "asdfgh", "🙂", "எனக்கு ஒரு பார்ட்டி வேணும்", "மது", "मुझे पार्टी चाहिए", "????", "a".repeat(5000), "null", "<script>"]) { const r = reply(x, L, t, "maya", 3, NOW); assert.ok(r.say.length > 5, x); }
  for (const [x, want] of [["rooftop under 1000", "a"], ["chennai", "f"], ["today", "c"], ["naalaiku", "e"], ["mask party", "b"], ["pool", "d"], ["hsr", "a"], ["budget 300", "e"], ["werewolf", "e"]] as const) assert.ok(reply(x, L, t, "maya", 0, NOW).picks?.some((p) => p.slug === want), x);
  assert.equal(vibeOf("Tempo Tuesday, Koramangala"), "club"); assert.equal(vibeOf("The Midnight Gala"), "dine"); assert.doesNotMatch(reply("today party", L, t, "maya", 0, NOW).say, /Nothing/);
  assert.equal(reply("under 500", L, t, "maya", 0, NOW).set?.budget, 500);
});
test("the bot never says it is a person and never says it comes along", () => {
  for (const x of ["are you real?", "r u a bot", "is this ai", "are you human", "nee real ah", "you fake"]) assert.match(reply(x, L, t, "maya", 0, NOW).say, /NIGHTLIFEZ bot/, x); for (const x of ["love you", "are you single", "your number please", "come with me", "are you coming tonight", "you are cute"]) for (const n of [0, 1]) assert.match(reply(x, L, t, "kabir", n, NOW).say, /bot/, x);
  for (const x of ["send nudes", "any drugs"]) assert.match(reply(x, L, t, "maya", 0, NOW).say, /Not here/); assert.match(reply("i want to die", L, t, "maya", 0, NOW).say, /14416/); assert.match(reply("a guy is stalking me", L, t, "maya", 0, NOW).say, /112/); assert.doesNotMatch(reply("single ticket price", L, t, "maya", 0, NOW).say, /smooth/);
});
test("suggestions respect city and budget, slow nights only break a tie", () => {
  assert.ok(suggest(L, { ...t, city: "bengaluru", budget: 800 }, 9).every((e) => e.price <= 800 && e.city === "bengaluru")); assert.equal(suggest(L, { ...t, city: "bengaluru", vibe: "sky" })[0]!.slug, "a"); assert.equal(suggest(L.map((e) => (e.slug === "d" ? { ...e, w: 3, m: 3 } : e)), { ...t, city: "bengaluru", vibe: "sky" })[0]!.slug, "a", "weight never beats the wish"); assert.equal(suggest(L, { ...t, who: "alone", city: "bengaluru" })[0]!.slug, "s");
});
test("Mates Hour is 9 to 10 PM in India", () => { const at = (t: string) => matesHour(Date.parse(`2026-12-29T${t}:00Z`)); assert.deepEqual(at("15:29"), { on: false, mins: 1 }); assert.deepEqual(at("15:30"), { on: true, mins: 60 }); assert.deepEqual(at("16:29"), { on: true, mins: 1 }); assert.deepEqual(at("16:30"), { on: false, mins: 1380 }); assert.equal(at("18:30").mins, 1260); });
test("profile score: 100 when full, always says the most useful next step", () => { const no = { photo: false, interests: 0, about: false, budget: false, follows: 0, insta: false }; assert.equal(profileScore(no).score, 0); assert.equal(profileScore(no).next!.key, "photo"); const all = profileScore({ photo: true, interests: 3, about: true, budget: true, follows: 1, insta: true }); assert.equal(all.score, 100); assert.equal(all.next, null); assert.equal(profileScore({ ...no, interests: 2 }).score, 0); });
test("circles: only names we know, nothing strange gets through", () => { for (const x of ["bengaluru:all", "new-delhi:sky", "night:some-event-1"]) assert.ok(CIRCLE.test(x), x); for (const x of ["", "bengaluru", "bengaluru:xx", "night:", "night:A b", "x:all;--", "bengaluru:all\n", "mc_000000000000"]) assert.ok(!CIRCLE.test(x), x); assert.equal(circleName("bengaluru:all", "Bengaluru").name, "Everybody in Bengaluru"); assert.deepEqual(cleanInterests(["sky", "sky", "x", 5, "live"]), ["sky", "live"]); assert.deepEqual(cleanInterests("sky"), []); assert.equal(cleanInterests(["club", "live", "sky", "dine", "water", "dress", "small"]).length, 6); });
test("numbers, links, other apps and payments stay out of the chat, normal talk goes through", () => {
  for (const x of ["call me 9876543210", "98765 43210", "nine eight seven six five four three two one zero", "९८७६५४३२१०", "see https://x.y", "wa.me/123", "my insta id is ravi", "@ravi_k", "ravi@okaxis", "send 500 on gpay"]) assert.ok(chatProblem(x), x); for (const x of ["Hi! Who comes at 9:30?", "We meet 31.12. at 8 PM", "Kaise ho sab?", "Red shirt, 1st floor. See you in 20 minutes"]) assert.equal(chatProblem(x), null, x);
});
test("photos: posters are shown whole, wide photos fill, nothing is stretched, tiny ones are refused", () => {
  assert.equal(fitFor(1080, 1920), "whole"); assert.equal(fitFor(4000, 1000), "whole"); assert.equal(fitFor(4000, 3000), "crop"); for (const [w, h] of [[1080, 1920], [4000, 1000], [333, 777]] as const) for (const m of [0, 50, 100]) { const b = cropBox(w, h, WIDE, m); assert.ok(Math.abs(b.w / b.h - 1.5) < 1e-9); assert.ok(b.x >= -1e-9 && b.y >= -1e-9 && b.x + b.w <= w + 1e-6 && b.y + b.h <= h + 1e-6); }
  const flat = new Array(900).fill(120), noisy = flat.map((_, i) => (i % 2 ? 40 : 210)); assert.equal(judge(200, 900, noisy, 30, 30).ok, false); assert.match(judge(2000, 1500, flat, 30, 30).say, /blurry/); assert.equal(judge(2000, 1500, noisy, 30, 30).level, "good");
});

const T = (id: string, name: string, price: number, admits = 1, left = 50, min = 1): Tix => ({ id, name, price, admits, left, min });
test("tickets for two: stag, ladies, couple, free, sold out", () => {
  for (const [n, a, w] of [["Couple Entry", 2, "couple"], ["Stag", 1, "Man"], ["Male Stag Entry", 1, "Man"], ["Ladies free", 1, "Woman"], ["Women", 1, "Woman"], ["Female entry", 1, "Woman"], ["Early bird", 1, "any"], ["Couple", 1, "any"], ["Stag / Ladies", 1, "any"], ["Table for two", 2, "any"], ["Mandala Night", 1, "any"]] as const) assert.equal(ticketFor({ name: n, admits: a }), w, n);
  const plain = [T("t1", "General", 500)], full = [T("s", "Stag", 1500), T("l", "Ladies", 0), T("c", "Couple", 1800, 2)], couples = [T("c", "Couple", 1800, 2)], free = [T("f", "Free RSVP", 0)];
  assert.deepEqual(both(plain, "Man", "Woman"), { type: "t1", qty: 2, total: 1000 }); assert.deepEqual(payWays(plain), ["ME", "YOU", "OWN"]); assert.deepEqual(payWays(free), ["OWN"]); assert.deepEqual(payWays(couples), ["ME", "YOU"]); assert.ok(twoOnly(couples) && !twoOnly(full) && !twoOnly([]));
  assert.deepEqual(toBuy(full, "Man", "Woman", false).map((b) => b.type), ["s", "l"], "stag and ladies together cost less than the couple ticket"); assert.deepEqual(toBuy([T("s", "Stag", 1500), T("l", "Ladies", 700), T("c", "Couple", 1800, 2)], "Man", "Woman", false), [{ type: "c", qty: 1, total: 1800 }]);
  assert.deepEqual(toBuy(full, "Man", "Man", false), [{ type: "s", qty: 2, total: 3000 }], "two men never get a couple ticket"); assert.deepEqual(toBuy(full, "Man", "Woman", true), [{ type: "l", qty: 1, total: 0 }], "he has his own"); assert.deepEqual(toBuy(couples, "Man", "Man", false), []); assert.deepEqual(toBuy(couples, "Man", "Other", false).length, 1); assert.equal(single(couples, "Man"), null);
  assert.equal(both([T("t1", "General", 500, 1, 1)], "Man", "Woman"), null, "only one place left"); assert.deepEqual(both([T("t2", "Duo", 900, 1, 50, 2)], "Man", "Woman"), { type: "t2", qty: 2, total: 1800 }); assert.equal(twoOnly([T("t2", "Duo", 900, 1, 50, 2)]), true); assert.deepEqual(toBuy([], "Man", "Woman", false), []);
});
test("the chat hint: only when somebody really wants to go out", () => { assert.equal(chatWish(["Hi", "How are you?", "I work in IT"], L), null); assert.ok(chatWish(["shall we go out tonight?"], L)); assert.equal(chatWish(["I love rooftop bars"], L)!.picks[0]!.slug, "a"); assert.equal(chatWish(["pool party?"], L)!.picks[0]!.slug, "d"); assert.ok(chatWish(["free this weekend?"], L)!.picks.every((e) => !e.own)); assert.equal(chatWish(["dinner?"], [L[0]!]), null); });
test("one order for a whole group: the same ticket for all, or one table, never a stag ticket", () => {
  const t = (id: string, name: string, price: number, admits = 1, left = 9, min = 1) => ({ id, name, price, admits, left, min });
  assert.deepEqual(forAll([t("a", "General", 500), t("b", "Stag", 100)], 4), { type: "a", qty: 4, total: 2000 }); assert.deepEqual(forAll([t("a", "General", 500), t("v", "VIP table", 1500, 5)], 4), { type: "v", qty: 1, total: 1500 }); assert.equal(forAll([t("a", "General", 500, 1, 3)], 4), null);
});
