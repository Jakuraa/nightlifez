import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import QRCode from "qrcode";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { buildDirectUpiPaymentInstructions, parseUpiPaymentUri } from "@nightlifez/shared";
import {
  canSubmitUtr,
  checkUtrInput,
  directUpiSteps,
  paymentStatusCopy,
  primaryCopyAction
} from "../src/lib/directUpiUi.ts";

const I = buildDirectUpiPaymentInstructions({
  upiId: "afterdark.club@okicici",
  payeeName: "Afterdark Club",
  amountInr: 2450,
  referenceCode: "NLZ-PH1TEST1"
});

test("primary 'Copy UPI ID & Amount' copies the UPI ID first, then the exact amount, in UPI-app field order", () => {
  const first = primaryCopyAction("UPI_ID", I);
  assert.equal(first.label, "Copy UPI ID & Amount");
  assert.equal(first.value, "afterdark.club@okicici");
  assert.equal(first.next, "AMOUNT");

  const second = primaryCopyAction(first.next, I);
  assert.equal(second.value, "2450.00", "exact amount text, never rounded or reformatted");
  assert.match(second.label, /₹2,450\.00/);
  assert.equal(second.next, "DONE");

  const done = primaryCopyAction(second.next, I);
  assert.equal(done.value, null);
  assert.equal(done.next, "UPI_ID", "tapping again restarts the sequence");
});

test("mobile instructions are the 8 manual pay-to-UPI-ID steps with the organiser's ID, payee name, exact amount and reference", () => {
  const steps = directUpiSteps("mobile", I);
  assert.equal(steps.length, 8);
  assert.match(steps[0], /UPI app/);
  assert.match(steps[1], /Pay to UPI ID/);
  assert.ok(steps[2].includes("afterdark.club@okicici"));
  assert.ok(steps[3].includes("Afterdark Club"), "buyer must check the payee name");
  assert.ok(steps[4].includes("₹2,450.00"));
  assert.ok(steps[5].includes("NLZ-PH1TEST1"));
  assert.match(steps[6], /UTR/);
  assert.match(steps[7], /NIGHTLIFEZ/);
  // No step promises universal gallery-QR support or auto-confirmation.
  assert.ok(steps.every((s) => !/gallery/i.test(s)));
  assert.ok(steps.every((s) => !/automatic/i.test(s)));

  const desktop = directUpiSteps("desktop", I);
  assert.equal(desktop.length, 8);
  assert.match(desktop[0], /Scan QR/);
  assert.ok(desktop.some((s) => s.includes("Afterdark Club")));
  assert.ok(desktop.some((s) => s.includes("₹2,450.00")));
});

test("desktop QR image decodes to the exact beneficiary, payee and amount", async () => {
  const png = PNG.sync.read(await QRCode.toBuffer(I.qrPayload, { width: 560, margin: 2, errorCorrectionLevel: "M" }));
  const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  assert.ok(decoded, "QR must be decodable");
  assert.equal(decoded.data, I.qrPayload);
  const p = parseUpiPaymentUri(decoded.data);
  assert.equal(p.pa, "afterdark.club@okicici");
  assert.equal(p.pn, "Afterdark Club");
  assert.equal(p.am, "2450.00");
  assert.equal(p.cu, "INR");
});

test("status copy never implies confirmation before the organiser verifies", () => {
  for (const s of ["PENDING_PAYMENT", "AWAITING_ORGANISER_VERIFICATION"] as const) {
    const c = paymentStatusCopy(s, "tickets");
    assert.match(c.message, /organiser/i);
    assert.doesNotMatch(c.label, /confirmed|verified/i);
  }
  assert.equal(paymentStatusCopy("CONFIRMED", "tickets").tone, "success");
  assert.equal(paymentStatusCopy("REJECTED", "tickets").tone, "error");
  assert.equal(canSubmitUtr("PENDING_PAYMENT"), true);
  assert.equal(canSubmitUtr("AWAITING_ORGANISER_VERIFICATION"), true);
  for (const s of ["CONFIRMED", "REJECTED", "EXPIRED", "CANCELLED"] as const) assert.equal(canSubmitUtr(s), false);
});

test("client UTR check mirrors the server rule", () => {
  assert.deepEqual(checkUtrInput(" 4129 8374 6512 "), { ok: true, utr: "412983746512" });
  assert.equal(checkUtrInput("123").ok, false);
  assert.equal(checkUtrInput("abc$12345").ok, false);
});

test("buyer UI has no UPI intent links and keeps mobile copy-first / desktop large-QR layouts", () => {
  const panel = readFileSync(new URL("../src/components/DirectUpiPaymentPanel.tsx", import.meta.url), "utf8");
  for (const file of [
    "../src/components/DirectUpiPaymentPanel.tsx",
    "../src/components/BookingFlow.tsx",
    "../src/app/exclusive-access/page.tsx",
    "../src/app/trips/page.tsx"
  ]) {
    const src = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(src, /href=\{[^}]*(upi|qrPayload|upiUri)/i, `${file} must not link to a UPI intent`);
    assert.doesNotMatch(src, /buildUpiAppDeepLink/, `${file} must not build app-specific UPI links`);
  }
  assert.match(panel, /md:hidden[^"]*"[^>]*data-testid=\{t\("mobile-layout"\)\}/);
  assert.match(panel, /hidden gap-5 md:flex[^"]*"[^>]*data-testid=\{t\("desktop-layout"\)\}/);
  assert.match(panel, /copy-vpa-btn/);
  assert.match(panel, /copy-amount-btn/);
  assert.match(panel, /copy-ref-btn/);
  assert.match(panel, /primary-copy-btn/);
  assert.match(panel, /Some UPI apps can scan a QR saved in your photo gallery; not all can/);
});
