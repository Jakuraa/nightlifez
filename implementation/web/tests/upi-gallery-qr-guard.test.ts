import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildDirectUpiPaymentInstructions } from "@nightlifez/shared";
import { bankLimitHelp, canOfferSavedQr, GALLERY_QR_P2P_LIMIT_INR } from "../src/lib/directUpiUi.ts";
import { resolveAndRecordBookingAttributionTx } from "../src/lib/growthEngineService.ts";

/**
 * Guards for the mobile Direct UPI hardening:
 *  (a) NPCI caps P2P "QR share & pay" (QR scanned from the gallery) at ₹2,000, so a
 *      saved QR is offered only at or below that amount.
 *  (b) The buyer panel hides "Save QR image" above the cap and explains the
 *      "exceeded the bank limit" block (no money debited, use Pay to UPI ID).
 *  (c) Queries on the booking transaction's single pg client run sequentially.
 */

const instr = (amountInr: number) =>
  buildDirectUpiPaymentInstructions({
    upiId: "afterdark.club@okicici",
    payeeName: "Afterdark Club",
    amountInr,
    referenceCode: "NLZ-GALLERY1"
  });

test("(a) gallery QR cap is the NPCI P2P QR share & pay limit of ₹2,000", () => {
  assert.equal(GALLERY_QR_P2P_LIMIT_INR, 2000);
});

test("(a) canOfferSavedQr: true only for finite amounts > 0 and <= ₹2,000", () => {
  for (const ok of [0.01, 1, 10, 1999.99, 2000]) assert.equal(canOfferSavedQr(ok), true, `₹${ok} may use a saved QR`);
  for (const no of [2000.01, 2001, 2450, 10000, 0, -1, -2000, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assert.equal(canOfferSavedQr(no), false, `₹${no} must not offer a saved QR`);
  }
});

test("(a) bankLimitHelp says no money was debited and gives the exact UPI ID and server amount for Pay to UPI ID", () => {
  for (const amountInr of [10, 2000, 2450, 1234.5]) {
    const i = instr(amountInr);
    const help = bankLimitHelp(i);
    assert.match(help.title, /exceeded the bank limit/i);
    assert.ok(help.points.length >= 3);
    const text = help.points.join("\n");
    assert.match(text, /No money was debited/);
    assert.match(text, /Pay to UPI ID/);
    assert.ok(text.includes(i.upiId), "exact UPI ID");
    assert.ok(text.includes(i.amountText), `exact amount text ${i.amountText}, never rounded`);
    assert.ok(text.includes(i.payeeName));
    assert.ok(text.includes(i.referenceCode));
    assert.doesNotMatch(text, /(upi|tez|gpay|phonepe|paytmmp):/i, "help never carries an app-launch URL");
  }
  assert.ok(bankLimitHelp(instr(1234.5)).points.join(" ").includes("1234.50"));
});

test("(b) buyer panel: Save QR image only when canOfferSavedQr; above the cap it says scan live or Pay to UPI ID", () => {
  const panel = readFileSync(new URL("../src/components/DirectUpiPaymentPanel.tsx", import.meta.url), "utf8");
  assert.match(panel, /const savedQrAllowed = canOfferSavedQr\(i\.amountInr\);/);
  // The only render of the save link is gated on savedQrAllowed.
  const saveLinks = panel.match(/data-testid=\{t\("save-qr-link"\)\}/g) ?? [];
  assert.equal(saveLinks.length, 1);
  assert.match(panel, /\{qrDataUrl && savedQrAllowed \? \(\s*<a\s+href=\{qrDataUrl\}\s+download=/);
  // The save link is a data: PNG download, never a UPI URL.
  assert.doesNotMatch(panel, /href=\{[^}]*(upi|qrPayload|upiUri)/i);
  // Above the cap: no gallery suggestion, scan live or Pay to UPI ID instead.
  assert.match(panel, /Scan this QR live from a different phone/);
  assert.match(panel, /refuse a\s+QR saved to your gallery for amounts above ₹2,000/);
  assert.match(panel, /use &ldquo;Pay to UPI ID&rdquo; with the details above/);
});

test("(b) buyer panel renders a collapsible bank-limit help box built from bankLimitHelp", () => {
  const panel = readFileSync(new URL("../src/components/DirectUpiPaymentPanel.tsx", import.meta.url), "utf8");
  assert.match(panel, /<details[^>]*data-testid=\{t\("bank-limit-help"\)\}/);
  assert.match(panel, /const limitHelp = bankLimitHelp\(i\);/);
  assert.match(panel, /<summary[^>]*>\{limitHelp\.title\}<\/summary>/);
  assert.match(panel, /limitHelp\.points\.map/);
});

test("(c) attribution on the booking transaction client never runs client.query concurrently", async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  let calls = 0;
  const fakeClient = {
    query(_sql: string, _params?: unknown[]) {
      calls += 1;
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      return new Promise((resolve) =>
        setTimeout(() => {
          inFlight -= 1;
          resolve({ rows: [], rowCount: 0 });
        }, 5)
      );
    }
  };
  const booking = {
    id: "bk_seq_test",
    organizationId: "org-seq",
    attendeeEmail: "buyer@nightlifez.test",
    createdAt: new Date().toISOString()
  };
  const event = { id: "evt_seq_test", organizationId: "org-seq", offers: [] };
  await resolveAndRecordBookingAttributionTx(
    // Minimal shapes: only the fields the attribution path reads.
    { booking: booking as never, event: event as never, visitorToken: "visitor-seq", appliedOfferCode: null },
    fakeClient as never
  );
  assert.ok(calls >= 4, `expected the attribution lookups to run (got ${calls} queries)`);
  assert.equal(maxInFlight, 1, "a single pg client must never have two queries in flight");
});

test("(c) no Promise.all of client/tx/conn.query anywhere in growthEngineService", () => {
  const src = readFileSync(new URL("../src/lib/growthEngineService.ts", import.meta.url), "utf8");
  assert.doesNotMatch(src, /Promise\.all\(\[\s*(client|tx|conn)\.query/);
});
