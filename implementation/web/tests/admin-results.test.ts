import assert from "node:assert/strict";
import { test } from "node:test";
import { paidOn, type Cost } from "../src/lib/admin/results.ts";

const c = (x: Partial<Cost>): Cost => ({ id: "a", day: "2026-12-10", what: "Server", kind: "Server", amount: 450, monthly: false, end: null, ...x });
test("a one-time cost counts only on its own day", () => {
  assert.deepEqual(paidOn(c({}), "2026-12-01", "2026-12-31"), ["2026-12-10"]);
  assert.deepEqual(paidOn(c({}), "2026-12-11", "2026-12-31"), []);
});
test("a monthly cost comes back each month, on the last day of short months, and stops when it ends", () => {
  assert.deepEqual(paidOn(c({ monthly: true, day: "2027-01-31" }), "2027-01-01", "2027-04-30"), ["2027-01-31", "2027-02-28", "2027-03-31", "2027-04-30"]);
  assert.deepEqual(paidOn(c({ monthly: true, end: "2027-01-15" }), "2026-12-01", "2027-03-31"), ["2026-12-10", "2027-01-10"]);
  assert.deepEqual(paidOn(c({ monthly: true }), "2026-11-01", "2026-12-09"), []);
});
