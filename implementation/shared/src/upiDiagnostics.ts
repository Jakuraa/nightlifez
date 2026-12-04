/**
 * UPI intent-vs-manual isolation diagnostics (P0 follow-up to PR #9).
 *
 * Context: the organiser's beneficiary VPA receives a MANUAL UPI payment (payer
 * types the UPI ID and amount in their app), yet NIGHTLIFEZ-generated requests to
 * the same VPA are declined with "You exceeded the bank limit for this payment".
 *
 * This module builds controlled, PURE (no I/O, no persistence) request variants so
 * a real-device test can separate two independent factors:
 *
 *   1. Payload: which parameters the request carries (variants A, B, C).
 *   2. Initiation mode: how the same payload reaches the payer app. Tapping a
 *      `upi://pay` / app-scheme link is an INTENT (NPCI initiation mode 04);
 *      scanning the QR live with the payer phone's camera/scanner is a QR scan;
 *      uploading a saved QR image is "QR share & pay".
 *
 * Variants (same beneficiary, same payer, same amount):
 *   A  MINIMAL      pa, pn, am, cu
 *   B  WITH_NOTE    pa, pn, am, cu, tn   (neutral human note, no booking reference)
 *   C  PRODUCTION   exactly `buildUpiPaymentRequest` (the code every checkout uses)
 *
 * No variant may carry `tr`, `mc`, a signature or any other merchant-only field.
 * Diagnostic references use the `DIAG-` prefix, which no booking, order, trip or
 * membership reference ever uses, so a diagnostic payment can never be matched to,
 * claimed against, or auto-confirm a booking.
 */
import {
  UPI_ALLOWED_PARAMS,
  UPI_APP_SCHEME_PREFIX,
  UPI_NOTE_MAX_LENGTH,
  UpiPaymentRequestError,
  buildUpiPaymentRequest,
  formatUpiAmount,
  isValidUpiVpa,
  parseUpiPaymentUri,
  sanitizeUpiPayeeName,
  type UpiAppTarget
} from "./upi.ts";

export type UpiDiagnosticVariantId = "A_MINIMAL" | "B_WITH_NOTE" | "C_PRODUCTION";

export const UPI_DIAGNOSTIC_VARIANT_IDS: readonly UpiDiagnosticVariantId[] = Object.freeze([
  "A_MINIMAL",
  "B_WITH_NOTE",
  "C_PRODUCTION"
]);

/** Exact parameter set (and emission order) of every variant. */
export const UPI_DIAGNOSTIC_VARIANT_PARAMS: Readonly<Record<UpiDiagnosticVariantId, readonly string[]>> =
  Object.freeze({
    A_MINIMAL: Object.freeze(["pa", "pn", "am", "cu"]),
    B_WITH_NOTE: Object.freeze(["pa", "pn", "am", "cu", "tn"]),
    C_PRODUCTION: UPI_ALLOWED_PARAMS
  });

/**
 * Merchant / dynamic-QR / signed-intent parameters. None may appear in any
 * diagnostic variant (P2P isolation must not introduce merchant semantics).
 */
export const UPI_MERCHANT_ONLY_PARAMS: readonly string[] = Object.freeze([
  "tr",
  "tid",
  "mc",
  "mode",
  "orgid",
  "sign",
  "url",
  "mam",
  "purpose",
  "mid",
  "msid",
  "mtid",
  "qrMedium",
  "invoiceNo",
  "invoiceDate",
  "gstBrkUp",
  "gstIn",
  "refUrl"
]);

/** Variant B's note: plain text with no brand prefix and no booking/order reference. */
export const UPI_DIAGNOSTIC_NOTE = "Payment";

export const UPI_DIAGNOSTIC_REFERENCE_PREFIX = "DIAG-";
export const UPI_DIAGNOSTIC_REFERENCE_REGEX = /^DIAG-[A-Z0-9]{6,12}$/;

export const UPI_DIAGNOSTIC_APP_TARGETS: readonly UpiAppTarget[] = Object.freeze([
  "GENERIC",
  "GOOGLE_PAY",
  "PHONEPE",
  "PAYTM"
]);

export interface UpiDiagnosticInput {
  upiId: string;
  payeeName: string;
  amountInr: number;
  /** Must match `UPI_DIAGNOSTIC_REFERENCE_REGEX` (e.g. `DIAG-7F3A9C`). */
  referenceCode: string;
}

export interface UpiDiagnosticChecks {
  payeeVpaMatches: boolean;
  payeeNameMatches: boolean;
  amountExact: boolean;
  currencyInr: boolean;
  noteMatches: boolean;
  /** Decoded parameter keys are exactly the variant's declared keys, in order. */
  exactParamSet: boolean;
  noMerchantOnlyParams: boolean;
  /** Re-encoding the decoded params reproduces the emitted query byte-for-byte. */
  canonicalEncoding: boolean;
  /** QR payload is byte-identical to the generic `upi://pay` URI. */
  qrMatchesUri: boolean;
  /** Every app-specific link carries the identical query string. */
  appLinksShareQuery: boolean;
}

export interface UpiDiagnosticParamDiff {
  key: string;
  variant: string | null;
  production: string | null;
}

export interface UpiDiagnosticVariant {
  id: UpiDiagnosticVariantId;
  label: string;
  description: string;
  paramKeys: readonly string[];
  /** Intended (decoded) parameter values. */
  params: Readonly<Record<string, string>>;
  /** Parameters decoded back from `uri` (what a payer app parses). */
  decoded: Readonly<Record<string, string>>;
  /** Encoded query string including the leading `?`. */
  query: string;
  /** Generic `upi://pay` URI (Android intent / system chooser). */
  uri: string;
  /** QR payload: identical to `uri`. */
  qrPayload: string;
  /** Same query under each app-specific scheme. */
  appLinks: Readonly<Record<UpiAppTarget, string>>;
  /** `uri` with the VPA masked, for display. */
  maskedUri: string;
  checks: UpiDiagnosticChecks;
  allChecksPass: boolean;
  /** Parameter-level differences from variant C (empty for C itself). */
  diffFromProduction: UpiDiagnosticParamDiff[];
}

export interface UpiDiagnosticReport {
  maskedVpa: string;
  payeeName: string;
  amount: string;
  amountInr: number;
  referenceCode: string;
  variants: UpiDiagnosticVariant[];
}

/**
 * Masks a VPA for display/logging: `organiser.events@okicici` → `or•••s@okicici`.
 * The PSP handle (after `@`) is kept because it identifies the bank/app, not the person.
 */
export function maskUpiVpa(vpa: string | null | undefined): string {
  const value = String(vpa ?? "").trim();
  const at = value.lastIndexOf("@");
  if (at <= 0) return value ? "•••" : "";
  const handle = value.slice(0, at);
  const psp = value.slice(at + 1);
  const masked =
    handle.length <= 3
      ? `${handle[0]}•••`
      : `${handle.slice(0, 2)}•••${handle.slice(-1)}`;
  return `${masked}@${psp}`;
}

/** Same RFC 3986 encoding as the production builder (`@` literal). */
function encodeUpiComponent(value: string): string {
  return encodeURIComponent(value).replace(/%40/g, "@");
}

function encodeQuery(params: Record<string, string>, keys: readonly string[]): string {
  return `?${keys.map((k) => `${k}=${encodeUpiComponent(params[k])}`).join("&")}`;
}

function buildAppLinks(query: string): Record<UpiAppTarget, string> {
  const out = {} as Record<UpiAppTarget, string>;
  for (const app of UPI_DIAGNOSTIC_APP_TARGETS) {
    out[app] = `${UPI_APP_SCHEME_PREFIX[app]}${query}`;
  }
  return out;
}

function evaluate(
  id: UpiDiagnosticVariantId,
  label: string,
  description: string,
  params: Record<string, string>,
  query: string,
  expected: { pa: string; pn: string; am: string; tn: string | null }
): Omit<UpiDiagnosticVariant, "diffFromProduction"> {
  const paramKeys = UPI_DIAGNOSTIC_VARIANT_PARAMS[id];
  const uri = `upi://pay${query}`;
  const qrPayload = uri;
  const appLinks = buildAppLinks(query);
  const decoded = parseUpiPaymentUri(uri);
  const decodedKeys = Object.keys(decoded);

  const checks: UpiDiagnosticChecks = {
    payeeVpaMatches: decoded.pa === expected.pa,
    payeeNameMatches: decoded.pn === expected.pn,
    amountExact: decoded.am === expected.am && Number(decoded.am).toFixed(2) === expected.am,
    currencyInr: decoded.cu === "INR",
    noteMatches: expected.tn === null ? !("tn" in decoded) : decoded.tn === expected.tn,
    exactParamSet:
      decodedKeys.length === paramKeys.length && decodedKeys.every((k, i) => k === paramKeys[i]),
    noMerchantOnlyParams: !decodedKeys.some((k) =>
      UPI_MERCHANT_ONLY_PARAMS.some((m) => m.toLowerCase() === k.toLowerCase())
    ),
    canonicalEncoding: encodeQuery(decoded, decodedKeys) === query,
    qrMatchesUri: qrPayload === uri,
    appLinksShareQuery: UPI_DIAGNOSTIC_APP_TARGETS.every((app) =>
      appLinks[app] === `${UPI_APP_SCHEME_PREFIX[app]}${query}` && appLinks[app].endsWith(query)
    )
  };

  // Display-only: the bullet characters are left unencoded so they read clearly.
  const maskedUri = uri.replace(`pa=${encodeUpiComponent(expected.pa)}`, `pa=${maskUpiVpa(expected.pa)}`);

  return {
    id,
    label,
    description,
    paramKeys,
    params: Object.freeze({ ...params }),
    decoded: Object.freeze({ ...decoded }),
    query,
    uri,
    qrPayload,
    appLinks: Object.freeze(appLinks),
    maskedUri,
    checks,
    allChecksPass: Object.values(checks).every(Boolean)
  };
}

function diffParams(variant: Record<string, string>, production: Record<string, string>): UpiDiagnosticParamDiff[] {
  const keys = Array.from(new Set([...Object.keys(production), ...Object.keys(variant)]));
  const out: UpiDiagnosticParamDiff[] = [];
  for (const key of keys) {
    const v = key in variant ? variant[key] : null;
    const p = key in production ? production[key] : null;
    if (v !== p) out.push({ key, variant: v, production: p });
  }
  return out;
}

/**
 * Builds variants A, B and C for one beneficiary + amount. Throws
 * `UpiPaymentRequestError` for any invalid input rather than emitting a request.
 */
export function buildUpiDiagnosticReport(input: UpiDiagnosticInput): UpiDiagnosticReport {
  const referenceCode = String(input.referenceCode ?? "").trim().toUpperCase();
  if (!UPI_DIAGNOSTIC_REFERENCE_REGEX.test(referenceCode)) {
    throw new UpiPaymentRequestError(
      "INVALID_REFERENCE",
      "Diagnostic reference must look like DIAG-XXXXXX (never a booking reference)."
    );
  }

  // Variant C: the real production builder (validates VPA, payee name, amount).
  const production = buildUpiPaymentRequest({
    upiId: input.upiId,
    payeeName: input.payeeName,
    amountInr: input.amountInr,
    referenceCode
  });

  const pa = String(input.upiId).trim();
  if (!isValidUpiVpa(pa)) {
    throw new UpiPaymentRequestError("INVALID_VPA", "Invalid organiser UPI ID.");
  }
  const pn = sanitizeUpiPayeeName(input.payeeName);
  const am = formatUpiAmount(input.amountInr);
  const tnB = UPI_DIAGNOSTIC_NOTE.slice(0, UPI_NOTE_MAX_LENGTH);

  const paramsA: Record<string, string> = { pa, pn, am, cu: "INR" };
  const paramsB: Record<string, string> = { pa, pn, am, cu: "INR", tn: tnB };
  const paramsC: Record<string, string> = { ...production.params };

  const a = evaluate(
    "A_MINIMAL",
    "A · Minimal static request",
    "pa, pn, am, cu only. No note.",
    paramsA,
    encodeQuery(paramsA, UPI_DIAGNOSTIC_VARIANT_PARAMS.A_MINIMAL),
    { pa, pn, am, tn: null }
  );
  const b = evaluate(
    "B_WITH_NOTE",
    "B · Static request with transaction note",
    `pa, pn, am, cu, tn ("${tnB}"), a plain note with no brand or booking reference.`,
    paramsB,
    encodeQuery(paramsB, UPI_DIAGNOSTIC_VARIANT_PARAMS.B_WITH_NOTE),
    { pa, pn, am, tn: tnB }
  );
  const c = evaluate(
    "C_PRODUCTION",
    "C · Existing production request",
    "Output of buildUpiPaymentRequest(), the builder every checkout surface uses.",
    paramsC,
    production.query,
    { pa, pn, am, tn: production.params.tn }
  );

  const variants: UpiDiagnosticVariant[] = [a, b, c].map((v) => ({
    ...v,
    diffFromProduction: v.id === "C_PRODUCTION" ? [] : diffParams({ ...v.decoded }, { ...c.decoded })
  }));

  return {
    maskedVpa: maskUpiVpa(pa),
    payeeName: pn,
    amount: am,
    amountInr: input.amountInr,
    referenceCode,
    variants
  };
}
