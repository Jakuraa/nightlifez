import assert from "node:assert/strict";
import test from "node:test";
import { chatProblem, cleanQuiz, DAILY, dailyOf, match, QUESTIONS, TYPES, typeOf } from "../src/lib/crew/play.ts";
import { cropBox, fitFor, judge, WIDE } from "../src/lib/photo.ts";

test("all 64 ways to answer give a type, and all 8 types can be reached", () => { const seen = new Set<string>(); for (let i = 0; i < 64; i++) seen.add(typeOf(QUESTIONS.map((_, k) => (i >> k) & 1)).id); assert.equal(seen.size, 8); for (const t of TYPES) assert.ok(TYPES.some((x) => x.id === t.best), t.id); });
test("the match is fair: same for both, 0 to 100", () => { const a = { a: [0, 0, 0, 0, 0, 0], topics: ["music", "food"], aim: "friends" }, b = { a: [1, 1, 1, 1, 1, 1], topics: ["tech"], aim: "work" }; assert.equal(match(a, a), 100); assert.equal(match(a, b), match(b, a)); assert.ok(match(a, b) < 20); });
test("broken answers are refused", () => { const ok = { a: [0, 1, 0, 1, 0, 1], topics: ["music"], aim: "night" }; assert.ok(cleanQuiz(ok)); for (const x of [null, {}, { ...ok, a: [0, 1] }, { ...ok, a: [0, 1, 2, 0, 0, 0] }, { ...ok, topics: ["x"] }, { ...ok, aim: "sex" }]) assert.equal(cleanQuiz(x), null); assert.equal(cleanQuiz({ ...ok, topics: ["music", "music", "food", "tech", "pets"] })!.topics.length, 3); });
test("numbers, links, other apps and payments stay out of the chat, normal talk goes through", () => {
  for (const x of ["call me 9876543210", "98765 43210", "9-8-7-6-5-4-3-2-1-0", "nine eight seven six five four three two one zero", "９８７６５４３２１０", "९८७६५४३२१०", "see https://x.y", "wa.me/123", "find me on mysite.com", "my insta id is ravi", "@ravi_k", "ravi@okaxis", "send 500 on gpay"]) assert.ok(chatProblem(x), x);
  for (const x of ["Hi! Who comes at 9:30?", "I am at the entrance, 2 of us, table 14", "We meet 31.12. at 8 PM", "Kaise ho sab?", "Red shirt, 1st floor. See you in 20 minutes", "One or two songs, then food?"]) assert.equal(chatProblem(x), null, x);
});
test("every day has a question with answers", () => { for (const [, a] of DAILY) assert.ok(a.length >= 2 && a.length <= 4); assert.notEqual(dailyOf("cw_1", 1).q, dailyOf("cw_1", 2).q); });
test("photos: posters are shown whole, wide photos fill, nothing is stretched, tiny ones are refused", () => {
  assert.equal(fitFor(1080, 1350), "whole"); assert.equal(fitFor(1080, 1920), "whole"); assert.equal(fitFor(4000, 1000), "whole"); assert.equal(fitFor(4000, 3000), "crop"); assert.equal(fitFor(1920, 1080), "crop");
  for (const [w, h] of [[1080, 1920], [4000, 1000], [1500, 1000], [333, 777]] as const) for (const m of [0, 25, 50, 100]) { const b = cropBox(w, h, WIDE, m); assert.ok(Math.abs(b.w / b.h - 1.5) < 1e-9); assert.ok(b.x >= -1e-9 && b.y >= -1e-9 && b.x + b.w <= w + 1e-6 && b.y + b.h <= h + 1e-6); }
  const flat = new Array(900).fill(120), noisy = flat.map((_, i) => (i % 2 ? 40 : 210)); assert.equal(judge(200, 900, noisy, 30, 30).ok, false); assert.match(judge(2000, 1500, flat, 30, 30).say, /blurry/); assert.equal(judge(2000, 1500, noisy, 30, 30).level, "good"); assert.equal(judge(700, 500, noisy, 30, 30).level, "soft");
});
