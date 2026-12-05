import test from "node:test";
import assert from "node:assert/strict";
import {
  DIRECT_UPI_PAYMENT_STATUSES,
  InvalidUtrError,
  PAYMENT_INBOX_MAX_PAGE_SIZE,
  UPI_P2P_MAX_AMOUNT_INR,
  UpiPaymentRequestError,
  buildDirectUpiPaymentInstructions,
  formatExactInr,
  normalizeEventBookingPaymentStatus,
  normalizeMembershipPaymentStatus,
  normalizeTripPaymentStatus,
  normalizeUtr,
  parseUpiPaymentUri,
  paymentDecisionSchema,
  paymentInboxQuerySchema
} from "../src/index.ts";

const VALID = {
  upiId: "afterdark.club@okicici",
  payeeName: "Afterdark Club",
  amountInr: 1299,
  referenceCode: "NLZ-AB12CD34"
};

test("instructions carry the organiser's exact UPI ID, payee name, amount and reference", () => {
  const i = buildDirectUpiPaymentInstructions({ ...VALID, organiserInstructions: "  Add ref in note  ", payByIso: "2026-12-05T10:30:00.000Z" });
  assert.equal(i.method, "DIRECT_UPI_MANUAL");
  assert.equal(i.upiId, "afterdark.club@okicici");
  assert.equal(i.payeeName, "Afterdark Club");
  assert.equal(i.amountInr, 1299);
  assert.equal(i.amountText, "1299.00");
  assert.equal(i.referenceCode, "NLZ-AB12CD34");
  assert.equal(i.note, "NIGHTLIFEZ NLZ-AB12CD34");
  assert.equal(i.organiserInstructions, "Add ref in note");
  assert.equal(i.payByIso, "2026-12-05T10:30:00.000Z");
});

test("QR payload is a static P2P request to the right beneficiary for the exact amount (no tr, no intent extras)", () => {
  const i = buildDirectUpiPaymentInstructions(VALID);
  assert.ok(i.qrPayload.startsWith("upi://pay?"));
  const parsed = parseUpiPaymentUri(i.qrPayload);
  assert.equal(parsed.pa, "afterdark.club@okicici");
  assert.equal(parsed.pn, "Afterdark Club");
  assert.equal(parsed.am, "1299.00");
  assert.equal(parsed.cu, "INR");
  assert.equal(parsed.tn, "NIGHTLIFEZ NLZ-AB12CD34");
  assert.deepEqual(Object.keys(parsed).sort(), ["am", "cu", "pa", "pn", "tn"]);
  assert.equal("tr" in parsed, false, "personal VPA payments must not carry a merchant transaction ref");
});

test("amounts are never rounded; zero/negative/sub-paise/non-finite/over-limit amounts are refused", () => {
  for (const amountInr of [0, -1, -500, 10.005, 0.001, Number.NaN, Number.POSITIVE_INFINITY, UPI_P2P_MAX_AMOUNT_INR + 1]) {
    assert.throws(() => buildDirectUpiPaymentInstructions({ ...VALID, amountInr }), UpiPaymentRequestError, `amount ${amountInr}`);
  }
  // Paise are legal UPI amounts and are carried exactly, never rounded to rupees.
  assert.equal(buildDirectUpiPaymentInstructions({ ...VALID, amountInr: 10.5 }).amountText, "10.50");
  assert.equal(buildDirectUpiPaymentInstructions({ ...VALID, amountInr: 0.01 }).amountText, "0.01");
  assert.equal(buildDirectUpiPaymentInstructions({ ...VALID, amountInr: 1 }).amountText, "1.00");
  assert.equal(buildDirectUpiPaymentInstructions({ ...VALID, amountInr: UPI_P2P_MAX_AMOUNT_INR }).amountText, "100000.00");
  assert.equal(formatExactInr(1299), "₹1,299.00");
  assert.equal(formatExactInr(100000), "₹1,00,000.00");
  // Display formatter must never throw (an empty inbox totals ₹0) and never round paise.
  assert.equal(formatExactInr(0), "₹0.00");
  assert.equal(formatExactInr(10.5), "₹10.50");
  assert.equal(formatExactInr(Number.NaN), "₹—");
});

test("missing or invalid organiser UPI configuration never produces instructions", () => {
  assert.throws(() => buildDirectUpiPaymentInstructions({ ...VALID, upiId: "" }), UpiPaymentRequestError);
  assert.throws(() => buildDirectUpiPaymentInstructions({ ...VALID, upiId: "not-a-vpa" }), UpiPaymentRequestError);
  assert.throws(() => buildDirectUpiPaymentInstructions({ ...VALID, upiId: "a@b@c" }), UpiPaymentRequestError);
  assert.throws(() => buildDirectUpiPaymentInstructions({ ...VALID, payeeName: "" }), UpiPaymentRequestError);
  assert.throws(() => buildDirectUpiPaymentInstructions({ ...VALID, referenceCode: "" }), UpiPaymentRequestError);
  assert.throws(() => buildDirectUpiPaymentInstructions({ ...VALID, referenceCode: "bad ref with spaces" }), UpiPaymentRequestError);
});

test("UTR normalisation: one rule for every module", () => {
  assert.equal(normalizeUtr("  4129 8374 6512 "), "412983746512");
  assert.equal(normalizeUtr("utr-abc_123"), "UTR-ABC_123");
  for (const bad of ["", "12345", "abc$123456", "x".repeat(65), null, undefined]) {
    assert.throws(() => normalizeUtr(bad as string), InvalidUtrError, String(bad));
  }
});

test("module-native states map onto one lifecycle", () => {
  assert.deepEqual([...DIRECT_UPI_PAYMENT_STATUSES], [
    "PENDING_PAYMENT",
    "AWAITING_ORGANISER_VERIFICATION",
    "CONFIRMED",
    "REJECTED",
    "EXPIRED",
    "CANCELLED"
  ]);
  assert.equal(normalizeEventBookingPaymentStatus({ status: "AWAITING_PAYMENT_VERIFICATION" }), "PENDING_PAYMENT");
  assert.equal(
    normalizeEventBookingPaymentStatus({ status: "AWAITING_PAYMENT_VERIFICATION", paymentSubmittedAt: "2026-12-05T10:00:00Z" }),
    "AWAITING_ORGANISER_VERIFICATION"
  );
  assert.equal(normalizeEventBookingPaymentStatus({ status: "CONFIRMED" }), "CONFIRMED");
  assert.equal(normalizeEventBookingPaymentStatus({ status: "REJECTED" }), "REJECTED");
  assert.equal(normalizeEventBookingPaymentStatus({ status: "EXPIRED" }), "EXPIRED");

  assert.equal(normalizeMembershipPaymentStatus({ status: "PENDING_PAYMENT" }), "PENDING_PAYMENT");
  assert.equal(normalizeMembershipPaymentStatus({ status: "AWAITING_VERIFICATION" }), "AWAITING_ORGANISER_VERIFICATION");
  assert.equal(normalizeMembershipPaymentStatus({ status: "ACTIVE" }), "CONFIRMED");
  assert.equal(normalizeMembershipPaymentStatus({ status: "EXPIRED", startsAt: "2026-01-01T00:00:00Z" }), "CONFIRMED");
  assert.equal(normalizeMembershipPaymentStatus({ status: "EXPIRED", startsAt: null }), "EXPIRED");
  assert.equal(normalizeMembershipPaymentStatus({ status: "REJECTED" }), "REJECTED");

  assert.equal(normalizeTripPaymentStatus({ paymentStatus: "PENDING", approvalStatus: "PENDING_APPROVAL" }), "PENDING_PAYMENT");
  assert.equal(
    normalizeTripPaymentStatus({ paymentStatus: "AWAITING_VERIFICATION", approvalStatus: "PENDING_APPROVAL" }),
    "AWAITING_ORGANISER_VERIFICATION"
  );
  assert.equal(normalizeTripPaymentStatus({ paymentStatus: "ADVANCE_PAID", approvalStatus: "APPROVED" }), "CONFIRMED");
  assert.equal(normalizeTripPaymentStatus({ paymentStatus: "PENDING", approvalStatus: "REJECTED" }), "CANCELLED");
});

test("approval schema demands explicit bank-credit confirmation, exact amount and reference", () => {
  const ok = paymentDecisionSchema.parse({
    decision: "APPROVE",
    bankCreditConfirmed: true,
    expectedAmountInr: 1299,
    expectedReferenceCode: "NLZ-AB12CD34",
    expectedUtr: "412983746512"
  });
  assert.equal(ok.decision, "APPROVE");

  const base = { decision: "APPROVE", expectedAmountInr: 1299, expectedReferenceCode: "NLZ-AB12CD34" };
  assert.equal(paymentDecisionSchema.safeParse(base).success, false, "missing bank confirmation");
  assert.equal(paymentDecisionSchema.safeParse({ ...base, bankCreditConfirmed: false }).success, false);
  assert.equal(paymentDecisionSchema.safeParse({ ...base, bankCreditConfirmed: "true" }).success, false);
  assert.equal(paymentDecisionSchema.safeParse({ ...base, bankCreditConfirmed: true, expectedAmountInr: 0 }).success, false);
  assert.equal(paymentDecisionSchema.safeParse({ ...base, bankCreditConfirmed: true, expectedAmountInr: 12.5 }).success, false);
  assert.equal(paymentDecisionSchema.safeParse({ ...base, bankCreditConfirmed: true, expectedReferenceCode: "" }).success, false);

  assert.equal(
    paymentDecisionSchema.safeParse({ decision: "REJECT", reason: "no", expectedReferenceCode: "NLZ-AB12CD34" }).success,
    false,
    "rejection needs a reason"
  );
  assert.equal(
    paymentDecisionSchema.safeParse({ decision: "REJECT", reason: "Credit not found", expectedReferenceCode: "NLZ-AB12CD34" }).success,
    true
  );
  assert.equal(paymentDecisionSchema.safeParse({ decision: "BULK_APPROVE" }).success, false);
});

test("inbox query schema bounds page size and validates filters", () => {
  const q = paymentInboxQuerySchema.parse({ organizationId: "org-1" });
  assert.equal(q.page, 1);
  assert.equal(q.pageSize, 25);
  assert.equal(q.sort, "submitted_desc");
  assert.equal(paymentInboxQuerySchema.safeParse({ organizationId: "org-1", pageSize: PAYMENT_INBOX_MAX_PAGE_SIZE + 1 }).success, false);
  assert.equal(paymentInboxQuerySchema.safeParse({ organizationId: "org-1", status: "PAID" }).success, false);
  assert.equal(paymentInboxQuerySchema.safeParse({ organizationId: "org-1", from: "yesterday" }).success, false);
  assert.equal(paymentInboxQuerySchema.safeParse({ organizationId: "" }).success, false);
  assert.equal(paymentInboxQuerySchema.safeParse({ organizationId: "org-1", sort: "amount_desc", kind: "TRIP_ADVANCE" }).success, true);
});
