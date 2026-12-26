import test from "node:test";
import assert from "node:assert/strict";
import { codeOf, isPayAd, payOrders } from "../src/lib/admin/ads.ts";

const at = Date.parse("2026-12-26T13:00:00Z"), o = (x: object) => ({ code: "A", slug: "speed-meets", name: "Speed Meets", qty: 1, total: 699, status: "payment sent", buyer: "", at, wa: "91900", src: "pay-chn-speed", ...x });
test("payment ads: one phone is one person, tests and website orders never count, paid counts on its own day", () => {
  const m = payOrders([o({}), o({ code: "B", status: "changed" }), o({ code: "C", wa: "91901", status: "paid", paidAt: at }), o({ code: "D", wa: "91902", test: true }), o({ code: "E", src: "blr-speed" }), o({ code: "F", src: "pay-blr-affair", wa: "91903", at: at - 864e5, status: "paid", paidAt: at }), o({ code: "G", src: "pay-xxx-speed" }), o({ code: "H", src: "pay-cok-affair", wa: "91904", status: "paid", paidAt: at })], "2026-12-26", "2026-12-26");
  assert.deepEqual(m.get("chn-speed"), { opened: 2, paid: 1, sales: 699 });
  assert.deepEqual(m.get("blr-affair"), { opened: 0, paid: 1, sales: 699 });
  assert.deepEqual(m.get("cok-affair"), { opened: 1, paid: 1, sales: 699 });
  assert.equal(m.size, 3);
});
test("the payment campaign is told apart from the website campaign, and its ad names are understood", () => {
  assert.equal(isPayAd({ campaign: "NLZ | WhatsApp Pay | Speed Meet + Strangers Affair | 4 Cities | Dec" }), true);
  assert.equal(isPayAd({ campaign: "NLZ | Website | Speed Meets | 4 Cities | Dec" }), false);
  assert.equal(codeOf({ id: "52653577698441", name: "Pay | Chennai | Strangers Affair", set: "Chennai | Men 21-35 | 26-31 Dec" }), "chn-affair");
  assert.equal(codeOf({ id: "1", name: "Pay | Kochi | Speed Meet", set: "Kochi | Men 21-35 | 26-31 Dec" }), "cok-speed");
  assert.equal(codeOf({ id: "52653577698641", name: "Pay | Bengaluru | Speed Meet", set: "Bengaluru | Men 21-35 | 26-31 Dec" }), "blr-speed");
});
