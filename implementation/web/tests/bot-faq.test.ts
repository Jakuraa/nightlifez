import test from "node:test";
import assert from "node:assert/strict";
import { NEW_QA, REPLACE, patch } from "../scripts/cf-prod/bot-faq-v26.mjs";

const hit = (t: string): number => (NEW_QA as [RegExp, string][]).findIndex(([r]) => r.test(t));

test("organiser questions reach the new answers", () => {
  for (const [q, i] of [["can you send my money to my UPI?", 0], ["settlement to gpay possible?", 0], ["Is my UPI ID needed?", 0], ["can I change the price after publishing?", 1], ["how to edit my event", 1], ["how do I pause sales?", 2], ["can I stop ticket booking for a while", 2], ["do you provide venue?", 3], ["what is the minimum ticket price?", 4]] as [string, number][]) assert.equal(hit(q), i, q);
});
test("questions that already have an answer keep it", () => {
  for (const q of ["how do buyers pay?", "do buyers pay by upi?", "when do I get my money?", "what is your fee?", "how to list my event?", "what if I cancel the event?", "what documents do you need?", "can I run ads?", "login code not coming", "how does it work?", "which cities?", "can you reduce the commission?", "do you give early bird tickets?", "is GST included?"]) assert.equal(hit(q), -1, q);
});
test("the patch needs every place exactly once", () => {
  const live = (REPLACE as { from: string }[]).map((r) => r.from).join("\n");
  assert.ok(patch(live).includes("UPI ID once"));
  assert.throws(() => patch(live + live), /expected once/);
});
