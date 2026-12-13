import test from "node:test";
import assert from "node:assert/strict";
import {
  buildUpiP2mIntentRequest,
  buildUpiPaymentRequest,
  isValidUpiMcc,
  parseUpiP2mIntentUri,
  UPI_P2M_ALLOWED_PARAMS,
  UPI_P2M_DEFAULT_MCC,
  UPI_P2M_INTENT_MODE,
  UPI_P2M_PURPOSE_DEFAULT,
  UpiPaymentRequestError
} from "../src/index.ts";

const VALID = {
  upiId: "nightlifez.merchant@ybl",
  payeeName: "Nightlifez Originals Pvt Ltd",
  amountInr: 499.5,
  referenceCode: "NLZ-P2M101",
  merchantCategoryCode: UPI_P2M_DEFAULT_MCC
};

function assertP2mError(fn: () => unknown, code: UpiPaymentRequestError["code"]): void {
  assert.throws(fn, (err: unknown) => err instanceof UpiPaymentRequestError && err.code === code);
}

test("buildUpiP2mIntentRequest emits exact NPCI P2M parameters in order with RFC 3986 encoding", () => {
  const req = buildUpiP2mIntentRequest(VALID);
  assert.equal(req.signed, false, "must honestly declare unsigned intent without gateway/PSP key");
  assert.equal(req.merchantCategoryCode, "7922");
  assert.equal(req.referenceCode, "NLZ-P2M101");
  assert.equal(req.transactionRef, "NLZ-P2M101");
  assert.ok(req.uri.startsWith("upi://pay?"));
  assert.ok(req.androidIntentBase.startsWith("intent://pay?"));
  assert.equal(req.androidIntentBase.slice("intent://pay".length), req.query);
  assert.doesNotMatch(req.uri, /\+/, "spaces must use %20, never '+'");

  const parsed = parseUpiP2mIntentUri(req.uri);
  assert.deepEqual(Object.keys(parsed), [...UPI_P2M_ALLOWED_PARAMS]);
  assert.equal(parsed.pa, "nightlifez.merchant@ybl");
  assert.equal(parsed.pn, "Nightlifez Originals Pvt Ltd");
  assert.equal(parsed.mc, "7922");
  assert.equal(parsed.tr, "NLZ-P2M101");
  assert.equal(parsed.am, "499.50");
  assert.equal(parsed.cu, "INR");
  assert.equal(parsed.tn, "NIGHTLIFEZ NLZ-P2M101");
  assert.equal(parsed.mode, UPI_P2M_INTENT_MODE);
  assert.equal(parsed.purpose, UPI_P2M_PURPOSE_DEFAULT);

  // Also parses wrapped Android intent:// URI
  const wrapped = `${req.androidIntentBase}#Intent;scheme=upi;action=android.intent.action.VIEW;S.browser_fallback_url=https%3A%2F%2Fexample.com%2Fcheckout%23upi-app-unavailable;end`;
  assert.deepEqual(parseUpiP2mIntentUri(wrapped), parsed);
});

test("static P2P QR builder remains strictly separate from P2M intent builder", () => {
  const p2p = buildUpiPaymentRequest({
    upiId: VALID.upiId,
    payeeName: VALID.payeeName,
    amountInr: VALID.amountInr,
    referenceCode: VALID.referenceCode
  });
  const p2m = buildUpiP2mIntentRequest(VALID);
  assert.equal("tr" in p2p.params, false);
  assert.equal("mc" in p2p.params, false);
  assert.equal(p2m.params.tr, VALID.referenceCode);
  assert.equal(p2m.params.mc, "7922");
});

test("buildUpiP2mIntentRequest rejects invalid VPA, missing payee name, invalid/zero/over-limit amount, bad ref, and invalid MCC", () => {
  for (const badVpa of ["", "notavpa", "a@b", "user@bank@extra", "bad space@okicici"]) {
    assertP2mError(() => buildUpiP2mIntentRequest({ ...VALID, upiId: badVpa }), "INVALID_VPA");
  }
  for (const badName of ["", "   ", "!", "A"]) {
    assertP2mError(() => buildUpiP2mIntentRequest({ ...VALID, payeeName: badName }), "MISSING_PAYEE_NAME");
  }
  for (const badAmt of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 10.125]) {
    assertP2mError(() => buildUpiP2mIntentRequest({ ...VALID, amountInr: badAmt }), "INVALID_AMOUNT");
  }
  assertP2mError(() => buildUpiP2mIntentRequest({ ...VALID, amountInr: 100000.01 }), "AMOUNT_EXCEEDS_UPI_LIMIT");
  for (const badRef of ["", "ab", "bad ref!"]) {
    assertP2mError(() => buildUpiP2mIntentRequest({ ...VALID, referenceCode: badRef }), "INVALID_REFERENCE");
  }
  for (const badMcc of ["", "0000", "792", "79221", "abcd", "79 2"]) {
    assert.equal(isValidUpiMcc(badMcc), false);
    assertP2mError(() => buildUpiP2mIntentRequest({ ...VALID, merchantCategoryCode: badMcc }), "INVALID_MCC");
  }
  assert.equal(isValidUpiMcc("7922"), true);
  assert.equal(isValidUpiMcc("5813"), true);
});
