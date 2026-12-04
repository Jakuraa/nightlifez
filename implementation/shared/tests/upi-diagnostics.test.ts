import test from "node:test";
import assert from "node:assert/strict";
import {
  UPI_DIAGNOSTIC_NOTE,
  UPI_DIAGNOSTIC_VARIANT_PARAMS,
  UPI_MERCHANT_ONLY_PARAMS,
  UpiPaymentRequestError,
  buildUpiAppDeepLink,
  buildUpiDiagnosticReport,
  buildUpiPaymentRequest,
  maskUpiVpa,
  parseUpiPaymentUri
} from "../src/index.ts";

// Synthetic beneficiary: never a production VPA.
const VPA = "organiser.events@okicici";
const PAYEE = "Aurora Nights & Co.";
const REF = "DIAG-7F3A9C";

function report(amountInr = 499) {
  return buildUpiDiagnosticReport({ upiId: VPA, payeeName: PAYEE, amountInr, referenceCode: REF });
}

test("emits exactly variants A, B, C with the declared parameter sets", () => {
  const r = report();
  assert.deepEqual(r.variants.map((v) => v.id), ["A_MINIMAL", "B_WITH_NOTE", "C_PRODUCTION"]);
  for (const v of r.variants) {
    assert.deepEqual(Object.keys(v.decoded), [...UPI_DIAGNOSTIC_VARIANT_PARAMS[v.id]], v.id);
    assert.equal(v.allChecksPass, true, `${v.id} checks: ${JSON.stringify(v.checks)}`);
  }
});

test("exact payloads: same beneficiary, same payee name, same amount in every variant", () => {
  const [a, b, c] = report(499).variants;
  assert.equal(a.uri, "upi://pay?pa=organiser.events@okicici&pn=Aurora%20Nights%20Co.&am=499.00&cu=INR");
  assert.equal(
    b.uri,
    `upi://pay?pa=organiser.events@okicici&pn=Aurora%20Nights%20Co.&am=499.00&cu=INR&tn=${UPI_DIAGNOSTIC_NOTE}`
  );
  assert.equal(
    c.uri,
    "upi://pay?pa=organiser.events@okicici&pn=Aurora%20Nights%20Co.&am=499.00&cu=INR&tn=NIGHTLIFEZ%20DIAG-7F3A9C"
  );
  for (const v of [a, b, c]) {
    assert.equal(v.decoded.pa, VPA);
    assert.equal(v.decoded.pn, "Aurora Nights Co.");
    assert.equal(v.decoded.am, "499.00");
    assert.equal(v.decoded.cu, "INR");
  }
});

test("variant C is byte-identical to the production builder output (no reimplementation drift)", () => {
  const c = report(1234.5).variants[2];
  const prod = buildUpiPaymentRequest({ upiId: VPA, payeeName: PAYEE, amountInr: 1234.5, referenceCode: REF });
  assert.equal(c.uri, prod.uri);
  assert.equal(c.query, prod.query);
  assert.deepEqual({ ...c.decoded }, { ...prod.params });
  for (const app of ["GENERIC", "GOOGLE_PAY", "PHONEPE", "PAYTM"] as const) {
    assert.equal(c.appLinks[app], buildUpiAppDeepLink(prod, app));
  }
});

test("A and B share C's encoding of every common parameter (prefix-identical)", () => {
  const [a, b, c] = report(250).variants;
  const prefix = a.query; // ?pa=..&pn=..&am=..&cu=INR
  assert.ok(b.query.startsWith(`${prefix}&tn=`));
  assert.ok(c.query.startsWith(`${prefix}&tn=`));
});

test("no variant carries tr, mc, a signature or any merchant-only parameter", () => {
  for (const v of report().variants) {
    const keys = Object.keys(parseUpiPaymentUri(v.uri)).map((k) => k.toLowerCase());
    for (const forbidden of UPI_MERCHANT_ONLY_PARAMS) {
      assert.ok(!keys.includes(forbidden.toLowerCase()), `${v.id} must not contain ${forbidden}`);
    }
    for (const link of Object.values(v.appLinks)) {
      assert.ok(!/[?&](tr|mc|sign|tid|mode|orgid|url|mam)=/i.test(link), `${v.id} app link: ${link}`);
    }
  }
});

test("QR payload equals the generic URI; app links reuse the identical query string", () => {
  for (const v of report().variants) {
    assert.equal(v.qrPayload, v.uri);
    assert.equal(v.appLinks.GENERIC, v.uri);
    assert.equal(v.appLinks.GOOGLE_PAY, `tez://upi/pay${v.query}`);
    assert.equal(v.appLinks.PHONEPE, `phonepe://pay${v.query}`);
    assert.equal(v.appLinks.PAYTM, `paytmmp://pay${v.query}`);
  }
});

test("diffFromProduction isolates the only differences (tn) for A and B", () => {
  const [a, b, c] = report().variants;
  assert.deepEqual(c.diffFromProduction, []);
  assert.deepEqual(a.diffFromProduction, [{ key: "tn", variant: null, production: "NIGHTLIFEZ DIAG-7F3A9C" }]);
  assert.deepEqual(b.diffFromProduction, [
    { key: "tn", variant: UPI_DIAGNOSTIC_NOTE, production: "NIGHTLIFEZ DIAG-7F3A9C" }
  ]);
});

test("amount is never rounded or altered; invalid amounts are refused", () => {
  assert.equal(report(1).amount, "1.00");
  assert.equal(report(99999.99).amount, "99999.99");
  for (const bad of [0, -1, 10.005, Number.NaN, 100_001]) {
    assert.throws(() => report(bad), UpiPaymentRequestError, `amount ${bad}`);
  }
});

test("only DIAG- references are accepted, so a diagnostic can never target a booking", () => {
  for (const ref of ["NLZ-1A2B3C", "NLZ-RS-ABC123", "ORD-123456", "DIAG-", "diag-12"]) {
    assert.throws(
      () => buildUpiDiagnosticReport({ upiId: VPA, payeeName: PAYEE, amountInr: 10, referenceCode: ref }),
      (err: unknown) => err instanceof UpiPaymentRequestError && err.code === "INVALID_REFERENCE",
      ref
    );
  }
});

test("invalid VPA or payee name is refused", () => {
  assert.throws(() => buildUpiDiagnosticReport({ upiId: "not-a-vpa", payeeName: PAYEE, amountInr: 10, referenceCode: REF }));
  assert.throws(() => buildUpiDiagnosticReport({ upiId: VPA, payeeName: "&&", amountInr: 10, referenceCode: REF }));
});

test("VPA masking hides the handle but keeps the PSP", () => {
  assert.equal(maskUpiVpa("organiser.events@okicici"), "or•••s@okicici");
  assert.equal(maskUpiVpa("abc@ybl"), "a•••@ybl");
  assert.equal(maskUpiVpa(""), "");
  const r = report();
  assert.equal(r.maskedVpa, "or•••s@okicici");
  for (const v of r.variants) {
    assert.ok(!v.maskedUri.includes(VPA), "masked URI must not contain the full VPA");
    assert.ok(v.maskedUri.includes("pa=or•••s@okicici"));
  }
});
