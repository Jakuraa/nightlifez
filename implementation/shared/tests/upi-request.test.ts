import test from "node:test";
import assert from "node:assert/strict";
import {
  UPI_ALLOWED_PARAMS,
  UPI_APP_SCHEME_PREFIX,
  UPI_BASE_ALLOWED_PARAMS,
  UPI_P2P_MAX_AMOUNT_INR,
  UPI_PAYEE_ONLY_ALLOWED_PARAMS,
  UpiPaymentRequestError,
  buildCanonicalUpiCheckoutPayloads,
  buildUpiAppDeepLink,
  buildUpiPayeeOnlyIntentRequest,
  buildUpiPaymentRequest,
  buildUpiPaymentUri,
  formatUpiAmount,
  formatUpiTransactionNote,
  parseUpiPaymentUri,
  sanitizeUpiPayeeName,
  upsertOrganiserPaymentProfileSchema,
  type UpiPaymentRequestErrorCode
} from "../src/index.ts";

const VALID = {
  upiId: "nightlifez.events@okicici",
  payeeName: "NIGHTLIFEZ Events",
  amountInr: 1499,
  referenceCode: "NLZ-7F3A9C"
};

/**
 * Dynamic-merchant / gateway parameters NIGHTLIFEZ's static P2P request does not use.
 * (They are valid in a merchant flow; they are excluded here by design, not because
 * the UPI spec forbids them.)
 */
const FORBIDDEN_PARAMS = ["tr", "tid", "mc", "mode", "orgid", "sign", "url", "mam", "purpose", "gstBrkUp", "qrMedium"];

function assertUpiError(fn: () => unknown, code: UpiPaymentRequestErrorCode) {
  assert.throws(fn, (err: unknown) => {
    assert.ok(err instanceof UpiPaymentRequestError, `expected UpiPaymentRequestError, got ${String(err)}`);
    assert.equal(err.code, code);
    return true;
  });
}

test("valid beneficiary request produces the exact canonical static P2P payload", () => {
  const req = buildUpiPaymentRequest(VALID);
  assert.equal(
    req.uri,
    "upi://pay?pa=nightlifez.events@okicici&pn=NIGHTLIFEZ%20Events&am=1499.00&cu=INR&tn=NIGHTLIFEZ%20NLZ-7F3A9C"
  );
  assert.equal(req.query, req.uri.slice("upi://pay".length));
  assert.deepEqual(Object.keys(parseUpiPaymentUri(req.uri)), [...UPI_ALLOWED_PARAMS]);
  for (const p of FORBIDDEN_PARAMS) {
    assert.equal(new URL(req.uri).searchParams.has(p), false, `must not emit ${p}`);
  }
  assert.equal(req.amountInr, 1499, "amount is passed through unchanged");
  assert.equal(req.referenceCode, "NLZ-7F3A9C");
  assert.equal(buildUpiPaymentUri(VALID), req.uri, "wrapper and builder must agree");
  assert.ok(Object.isFrozen(req.params));
});

test("realistic VPA handles from major PSPs are accepted", () => {
  for (const vpa of ["club-99@ybl", "merchant_1@paytm", "9876543210@ibl", "afterdark.club@okhdfcbank", "venue@axl", "pay.nlz@okaxis"]) {
    assert.equal(parseUpiPaymentUri(buildUpiPaymentUri({ ...VALID, upiId: vpa })).pa, vpa);
  }
  assert.equal(parseUpiPaymentUri(buildUpiPaymentUri({ ...VALID, upiId: "  club@okicici  " })).pa, "club@okicici");
});

test("invalid VPA is rejected", () => {
  for (const vpa of ["", "   ", "no-at-sign", "a@b", "bad space@okaxis", "user@bank.com", "x@@okicici", "club@ok icici", "club&am=1@ybl", "club@ybl?tr=1"]) {
    assertUpiError(() => buildUpiPaymentRequest({ ...VALID, upiId: vpa }), "INVALID_VPA");
  }
  assertUpiError(() => buildUpiPaymentRequest({ ...VALID, upiId: null as unknown as string }), "INVALID_VPA");
});

test("missing or unusable beneficiary (payee) name is rejected", () => {
  for (const name of ["", "   ", "#", "&&&", "!", "नाइटलाइफ़", "A"]) {
    assertUpiError(() => buildUpiPaymentRequest({ ...VALID, payeeName: name }), "MISSING_PAYEE_NAME");
  }
  assertUpiError(() => buildUpiPaymentRequest({ ...VALID, payeeName: undefined as unknown as string }), "MISSING_PAYEE_NAME");
});

test("zero, negative and non-finite amounts are rejected (never clamped)", () => {
  for (const amountInr of [0, -0, -1, -1499, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
    assertUpiError(() => buildUpiPaymentRequest({ ...VALID, amountInr }), "INVALID_AMOUNT");
  }
  assertUpiError(() => buildUpiPaymentRequest({ ...VALID, amountInr: "1499" as unknown as number }), "INVALID_AMOUNT");
});

test("decimal INR amount formatting: two places, no grouping, never rounded", () => {
  assert.equal(formatUpiAmount(1), "1.00");
  assert.equal(formatUpiAmount(0.01), "0.01");
  assert.equal(formatUpiAmount(1499.5), "1499.50");
  assert.equal(formatUpiAmount(1234.56), "1234.56");
  assert.equal(formatUpiAmount(0.1 + 0.2), "0.30", "binary float noise must not leak into am");
  assert.equal(formatUpiAmount(99999.99), "99999.99");
  assert.equal(formatUpiAmount(UPI_P2P_MAX_AMOUNT_INR), "100000.00");
  assert.doesNotMatch(buildUpiPaymentUri({ ...VALID, amountInr: 25000 }), /am=25,000|am=2\.5e/);

  // Sub-paise precision would require rounding (altering the amount) -> refuse.
  assertUpiError(() => formatUpiAmount(10.005), "INVALID_AMOUNT");
  assertUpiError(() => formatUpiAmount(1499.999), "INVALID_AMOUNT");
  // Above the NPCI per-transaction ceiling -> refuse; never lowered to fit.
  assertUpiError(() => buildUpiPaymentRequest({ ...VALID, amountInr: 100000.01 }), "AMOUNT_EXCEEDS_UPI_LIMIT");
  assertUpiError(() => buildUpiPaymentRequest({ ...VALID, amountInr: 250000 }), "AMOUNT_EXCEEDS_UPI_LIMIT");
});

test("reference: unique per payment attempt, conforms to UPI format, carried only in tn", () => {
  const refs = Array.from({ length: 500 }, (_, i) => `NLZ-${i.toString(16).toUpperCase().padStart(6, "0")}`);
  const uris = new Set(refs.map((referenceCode) => buildUpiPaymentUri({ ...VALID, referenceCode })));
  assert.equal(uris.size, refs.length, "distinct references must yield distinct requests");
  for (const ref of ["TRP-0A1B2C", "MEM-FFEE01", "NLZ-RS-ABC123"]) {
    assert.equal(parseUpiPaymentUri(buildUpiPaymentUri({ ...VALID, referenceCode: ref })).tn, `NIGHTLIFEZ ${ref}`);
  }
  assert.equal(buildUpiPaymentRequest({ ...VALID, referenceCode: " nlz-7f3a9c " }).referenceCode, "NLZ-7F3A9C");

  for (const ref of ["", "ABC", "NLZ 7F3A9C", "NLZ_7F3A9C", "NLZ-7F3A9C&am=1", "-NLZ123", "NLZ-" + "X".repeat(40), "NLZ-7F3A9C%20"]) {
    assertUpiError(() => buildUpiPaymentRequest({ ...VALID, referenceCode: ref }), "INVALID_REFERENCE");
  }
});

test("long and special-character payee names / notes are sanitised and bounded", () => {
  assert.equal(sanitizeUpiPayeeName("Club & Bar #1 — Rooftop's 100% Live!!"), "Club Bar 1 Rooftop s 100 Live");
  assert.equal(sanitizeUpiPayeeName("Café  Mocha\tLounge"), "Cafe Mocha Lounge");
  assert.equal(sanitizeUpiPayeeName("A+B=C?D/E"), "A B C D E");
  const longName = "The Extremely Long Named Nightlife Collective Of Greater Hyderabad Pvt Ltd";
  const req = buildUpiPaymentRequest({ ...VALID, payeeName: longName, referenceCode: "NLZ-RS-ABCDEF123456" });
  assert.ok(req.params.pn.length <= 50, "pn bounded to 50 chars");
  assert.ok(req.params.tn.length <= 50, "tn bounded to 50 chars");
  assert.equal(req.params.pn, req.params.pn.trim());
  for (const value of Object.values(req.params)) {
    assert.doesNotMatch(value, /[&#%+=?]/, "no query-breaking characters survive into a parameter");
  }
});

test("URI encoding round-trips exactly, uses %20 (never '+'), and is never double-encoded", () => {
  const req = buildUpiPaymentRequest({ ...VALID, payeeName: "After Dark Club Hyd" });
  assert.doesNotMatch(req.uri, /\+/, "spaces must be %20; some UPI apps show '+' literally");
  assert.doesNotMatch(req.uri, /%25/, "no double encoding");
  assert.doesNotMatch(req.uri, /%40/, "VPA '@' stays literal");
  assert.deepEqual(parseUpiPaymentUri(req.uri), { ...req.params });
  // Standard WHATWG URL parsing (as Android/iOS do) yields the same values.
  const viaUrl = Object.fromEntries(new URL(req.uri).searchParams.entries());
  assert.deepEqual(viaUrl, { ...req.params });

  // Pre-encoded input cannot produce a double-encoded payload.
  const preEncoded = buildUpiPaymentRequest({ ...VALID, payeeName: "Club%20Pulse" });
  assert.doesNotMatch(preEncoded.uri, /%25/);

  assert.throws(() => parseUpiPaymentUri("https://example.com/pay?pa=x@ybl"), UpiPaymentRequestError);
  assert.throws(() => parseUpiPaymentUri("upi://pay?pa=a@ybl&pa=b@ybl"), /Duplicate UPI parameter/);
});

test("Android intent and iOS app links carry byte-identical parameters to the QR payload", () => {
  const req = buildUpiPaymentRequest(VALID);
  // Android: Chrome hands `upi://pay?...` to the system UPI chooser unchanged.
  assert.ok(req.uri.startsWith("upi://pay?"));
  assert.equal(buildUpiAppDeepLink(req, "GENERIC"), req.uri);
  const ios = {
    GOOGLE_PAY: buildUpiAppDeepLink(req, "GOOGLE_PAY"),
    PHONEPE: buildUpiAppDeepLink(req, "PHONEPE"),
    PAYTM: buildUpiAppDeepLink(req, "PAYTM")
  };
  assert.equal(ios.GOOGLE_PAY, `tez://upi/pay${req.query}`);
  assert.equal(ios.PHONEPE, `phonepe://pay${req.query}`);
  assert.equal(ios.PAYTM, `paytmmp://pay${req.query}`);
  for (const link of Object.values(ios)) {
    assert.equal(link.slice(link.indexOf("?")), req.query);
  }
  // String form (server-provided URI) gives the same result.
  assert.equal(buildUpiAppDeepLink(req.uri, "PHONEPE"), ios.PHONEPE);
  assert.throws(() => buildUpiAppDeepLink("tez://upi/pay?pa=x@ybl", "PHONEPE"), UpiPaymentRequestError);
});

test("exact app URL schemes: Google Pay, PhonePe, Paytm and generic UPI", () => {
  // Pinned prefixes: changing any of these must be a deliberate, reviewed change.
  assert.deepEqual(
    { ...UPI_APP_SCHEME_PREFIX },
    {
      GENERIC: "upi://pay",
      GOOGLE_PAY: "tez://upi/pay",
      PHONEPE: "phonepe://pay",
      PAYTM: "paytmmp://pay"
    }
  );
  assert.ok(Object.isFrozen(UPI_APP_SCHEME_PREFIX));

  const req = buildUpiPaymentRequest(VALID);
  const q = "?pa=nightlifez.events@okicici&pn=NIGHTLIFEZ%20Events&am=1499.00&cu=INR&tn=NIGHTLIFEZ%20NLZ-7F3A9C";
  assert.equal(buildUpiAppDeepLink(req, "GENERIC"), `upi://pay${q}`);
  assert.equal(buildUpiAppDeepLink(req, "GOOGLE_PAY"), `tez://upi/pay${q}`);
  assert.equal(buildUpiAppDeepLink(req, "PHONEPE"), `phonepe://pay${q}`);
  assert.equal(buildUpiAppDeepLink(req, "PAYTM"), `paytmmp://pay${q}`);

  // Guard against known-wrong variants.
  for (const app of ["GOOGLE_PAY", "PHONEPE", "PAYTM"] as const) {
    const link = buildUpiAppDeepLink(req, app);
    assert.doesNotMatch(link, /^upi:\/\//, `${app} must use its own scheme`);
    assert.doesNotMatch(link, /\/\/upi:\/\//, "never nest upi:// inside an app scheme");
    assert.equal((link.match(/\?/g) ?? []).length, 1, "exactly one query separator");
  }
  assert.doesNotMatch(buildUpiAppDeepLink(req, "PAYTM"), /^paytmmp:\/\/upi\/pay/);
  assert.doesNotMatch(buildUpiAppDeepLink(req, "PHONEPE"), /^phonepe:\/\/upi\/pay/);

  // Every app link decodes to exactly the canonical parameters.
  for (const app of ["GOOGLE_PAY", "PHONEPE", "PAYTM"] as const) {
    const link = buildUpiAppDeepLink(req, app);
    assert.deepEqual(parseUpiPaymentUri(`upi://pay${link.slice(link.indexOf("?"))}`), { ...req.params });
  }
});

test("tampered amount: the request reflects exactly the payable amount passed in", () => {
  const payable = 2398;
  const req = buildUpiPaymentRequest({ ...VALID, amountInr: payable });
  assert.equal(parseUpiPaymentUri(req.uri).am, "2398.00");
  // A tampered URI is detectable: it no longer matches the canonical rebuild.
  const tampered = req.uri.replace("am=2398.00", "am=1.00");
  assert.notEqual(tampered, buildUpiPaymentUri({ ...VALID, amountInr: payable }));
});

test("organiser payment profile schema rejects payee names that cannot form a UPI request", () => {
  const base = { upiEnabled: true, upiId: "organiser@okhdfcbank" };
  assert.equal(upsertOrganiserPaymentProfileSchema.safeParse({ ...base, payeeDisplayName: "Afterdark Events" }).success, true);
  assert.equal(upsertOrganiserPaymentProfileSchema.safeParse({ ...base, payeeDisplayName: "##" }).success, false);
  assert.equal(upsertOrganiserPaymentProfileSchema.safeParse({ ...base, payeeDisplayName: "नाइटलाइफ़" }).success, false);
});

test("description-free experiment: omitTransactionNote omits tn completely while preserving pa, pn, am, cu and reference validation", () => {
  const falcorInput = {
    upiId: "biz.falcorco354@fbl",
    payeeName: "FALCOR COMMERCIAL PRIVATE LIMITED",
    amountInr: 1,
    referenceCode: "MEM-AFE91A"
  };

  const baseline = buildUpiPaymentRequest(falcorInput);
  assert.equal(
    baseline.uri,
    "upi://pay?pa=biz.falcorco354@fbl&pn=FALCOR%20COMMERCIAL%20PRIVATE%20LIMITED&am=1.00&cu=INR&tn=NIGHTLIFEZ%20MEM-AFE91A"
  );
  assert.equal(baseline.params.tn, formatUpiTransactionNote("MEM-AFE91A"));

  const exp = buildUpiPaymentRequest(falcorInput, { omitTransactionNote: true });
  assert.equal(
    exp.uri,
    "upi://pay?pa=biz.falcorco354@fbl&pn=FALCOR%20COMMERCIAL%20PRIVATE%20LIMITED&am=1.00&cu=INR"
  );
  assert.deepEqual(Object.keys(exp.params), [...UPI_BASE_ALLOWED_PARAMS]);
  assert.equal("tn" in exp.params, false, "tn property must be absent from params object");
  assert.equal(new URL(exp.uri).searchParams.has("tn"), false, "tn must not appear in query string");
  assert.doesNotMatch(exp.uri, /(?:^|[?&])tn=/i, "must never emit tn=, tn=null, or empty tn");
  assert.doesNotMatch(exp.uri, /\+/, "RFC 3986 encoding uses %20, never '+'");
  assert.equal(exp.params.pa, baseline.params.pa);
  assert.equal(exp.params.pn, baseline.params.pn);
  assert.equal(exp.params.am, baseline.params.am);
  assert.equal(exp.params.cu, "INR");
  assert.equal(exp.amountInr, baseline.amountInr);
  assert.equal(exp.referenceCode, "MEM-AFE91A");

  const parsed = parseUpiPaymentUri(exp.uri);
  assert.deepEqual(Object.keys(parsed), ["pa", "pn", "am", "cu"]);
  assert.equal(parsed.pa, "biz.falcorco354@fbl");
  assert.equal(parsed.pn, "FALCOR COMMERCIAL PRIVATE LIMITED");
  assert.equal(parsed.am, "1.00");
  assert.equal(parsed.cu, "INR");

  // Still validates referenceCode even when tn is omitted
  assertUpiError(() => buildUpiPaymentRequest({ ...falcorInput, referenceCode: "bad ref" }, { omitTransactionNote: true }), "INVALID_REFERENCE");

  // Shared canonical payload helper derives both QR (with tn) and intent (without tn when enabled)
  const canonicalBaseline = buildCanonicalUpiCheckoutPayloads(falcorInput, { omitIntentTransactionNote: false });
  assert.equal(canonicalBaseline.qrRequest.uri, baseline.uri);
  assert.equal(canonicalBaseline.intentRequest.uri, baseline.uri);

  const canonicalExperiment = buildCanonicalUpiCheckoutPayloads(falcorInput, { omitIntentTransactionNote: true });
  assert.equal(canonicalExperiment.qrRequest.uri, baseline.uri);
  assert.equal(canonicalExperiment.intentRequest.uri, exp.uri);
  assert.equal(canonicalExperiment.qrRequest.params.pa, canonicalExperiment.intentRequest.params.pa);
  assert.equal(canonicalExperiment.qrRequest.params.pn, canonicalExperiment.intentRequest.params.pn);
  assert.equal(canonicalExperiment.qrRequest.params.am, canonicalExperiment.intentRequest.params.am);
  assert.equal(canonicalExperiment.qrRequest.params.cu, canonicalExperiment.intentRequest.params.cu);
  assert.equal(canonicalExperiment.qrRequest.referenceCode, canonicalExperiment.intentRequest.referenceCode);
});

test("payee-only UPI intent emits only pa=<vpa> with no am, tn, tr, mc, mode, purpose, or empty params", () => {
  const input = {
    upiId: "biz.falcorco354@fbl",
    payeeName: "FALCOR COMMERCIAL PRIVATE LIMITED",
    amountInr: 1,
    referenceCode: "MEM-087E46"
  };

  const req = buildUpiPayeeOnlyIntentRequest(input);
  assert.equal(req.uri, "upi://pay?pa=biz.falcorco354@fbl");
  assert.equal(req.query, "?pa=biz.falcorco354@fbl");
  assert.deepEqual(Object.keys(req.params), [...UPI_PAYEE_ONLY_ALLOWED_PARAMS]);
  assert.equal(req.params.pa, "biz.falcorco354@fbl");
  assert.equal(req.amountInr, 1);
  assert.equal(req.referenceCode, "MEM-087E46");

  const parsed = parseUpiPaymentUri(req.uri);
  assert.deepEqual(Object.keys(parsed), ["pa"]);
  for (const forbidden of ["am", "pn", "cu", "tn", "tr", "mc", "mode", "purpose"]) {
    assert.equal(forbidden in parsed, false, `must not emit ${forbidden}`);
  }
  assert.doesNotMatch(req.uri, /=&|&$/);

  assertUpiError(() => buildUpiPayeeOnlyIntentRequest({ ...input, upiId: "bad-vpa" }), "INVALID_VPA");
  assertUpiError(() => buildUpiPayeeOnlyIntentRequest({ ...input, payeeName: "#" }), "MISSING_PAYEE_NAME");
  assertUpiError(() => buildUpiPayeeOnlyIntentRequest({ ...input, amountInr: 0 }), "INVALID_AMOUNT");
  assertUpiError(() => buildUpiPayeeOnlyIntentRequest({ ...input, referenceCode: "bad ref" }), "INVALID_REFERENCE");
});
