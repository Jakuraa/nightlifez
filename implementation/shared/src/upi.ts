/**
 * Canonical UPI payment request builder.
 *
 * Every NIGHTLIFEZ surface that shows a UPI QR code or a "Pay with UPI" deep link
 * (event bookings, payment orders, trips, Exclusive Access memberships, iOS
 * app-specific links) MUST derive its payload from `buildUpiPaymentRequest`, so
 * the QR and the deep link always carry byte-identical, validated parameters.
 *
 * Payload shape: a STATIC person-to-person (P2P) "pay" request with a fixed amount:
 *
 *   upi://pay?pa=<vpa>&pn=<payee>&am=<amount>&cu=INR&tn=NIGHTLIFEZ%20<REF>
 *
 * Two request types are distinguished here:
 *
 *  - Static P2P request (what NIGHTLIFEZ emits): payee VPA, name, amount, currency
 *    and a free-text note. No transaction reference. The payer's UPI app generates
 *    its own transaction reference, as it does for a static QR. The booking
 *    reference travels in `tn`, and the organiser verifies the credit against the
 *    UTR, which never depended on `tr`.
 *
 *  - Dynamic merchant (P2M) collection request: a bank-onboarded merchant VPA,
 *    `mc` (merchant category code), a unique `tr` per request, and, depending on
 *    the PSP, `url`, `mode`, `orgid` and `sign`. Google Pay's business-integration
 *    documentation lists `tr` and `mc` as mandatory for that flow. `tr` is a
 *    legitimate, required field THERE. It is not prohibited in general, and nothing
 *    here claims that a request carrying `tr` is always declined for a personal VPA.
 *
 * Earlier NIGHTLIFEZ versions sent a hybrid: a dynamic-merchant `tr` without `mc`
 * or a signature, to an organiser VPA whose account type is not known to the
 * application. The leading hypothesis for the P0 "You exceeded the bank limit"
 * declines (no debit, every app, every amount) is that payer apps or PSPs reject
 * that hybrid shape for the configured VPA. That is NOT proven: it must be
 * confirmed by a real-device payment (see docs/UPI_P0_BANK_LIMIT_INCIDENT.md).
 * If the organiser's VPA turns out to be a verified merchant VPA and the static
 * request is also declined, the correct next step is a full dynamic merchant
 * request (`mc` + unique `tr`, PSP-signed where required), not a smaller amount.
 *
 * Parameters not emitted: `tr`, `tid`, `mc`, `mode`, `orgid`, `sign`, `url`, `mam`.
 * Each of them belongs to the merchant/dynamic flow above. `tid` is also
 * documented as deprecated by Google Pay.
 *
 * The amount is never altered: it is validated and formatted, or the request is
 * refused.
 */

export const UPI_VPA_REGEX = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z0-9]{2,32}$/;

/** NPCI per-transaction ceiling for a standard P2P UPI payment (INR). */
export const UPI_P2P_MAX_AMOUNT_INR = 100_000;

/** Max payee-name / note length kept for cross-app compatibility. */
export const UPI_PAYEE_NAME_MAX_LENGTH = 50;
export const UPI_NOTE_MAX_LENGTH = 50;

/** Booking / order reference: uppercase alphanumerics and hyphens (e.g. NLZ-1A2B3C). */
export const UPI_REFERENCE_REGEX = /^[A-Z0-9][A-Z0-9-]{3,34}$/;

export const UPI_NOTE_PREFIX = "NIGHTLIFEZ";

/** Payee-only UPI intent parameter (manual amount entry inside payer app). */
export const UPI_PAYEE_ONLY_ALLOWED_PARAMS = ["pa"] as const;
export type UpiPayeeOnlyParamKey = (typeof UPI_PAYEE_ONLY_ALLOWED_PARAMS)[number];

/** Base UPI parameters without transaction note (used by description-free one-tap experiment). */
export const UPI_BASE_ALLOWED_PARAMS = ["pa", "pn", "am", "cu"] as const;
export type UpiBaseParamKey = (typeof UPI_BASE_ALLOWED_PARAMS)[number];

/** The only query parameters a NIGHTLIFEZ UPI request may contain, in emission order. */
export const UPI_ALLOWED_PARAMS = ["pa", "pn", "am", "cu", "tn"] as const;
export type UpiParamKey = (typeof UPI_ALLOWED_PARAMS)[number];
export interface UpiPaymentParams {
  pa: string;
  pn: string;
  am: string;
  cu: "INR";
  tn?: string;
}
export type UpiPaymentParamsWithNote = Required<UpiPaymentParams>;

export type UpiPaymentRequestErrorCode =
  | "INVALID_VPA"
  | "MISSING_PAYEE_NAME"
  | "INVALID_AMOUNT"
  | "AMOUNT_EXCEEDS_UPI_LIMIT"
  | "INVALID_REFERENCE"
  | "INVALID_MCC"
  | "INVALID_URI";

export class UpiPaymentRequestError extends Error {
  readonly code: UpiPaymentRequestErrorCode;
  constructor(code: UpiPaymentRequestErrorCode, message: string) {
    super(message);
    this.name = "UpiPaymentRequestError";
    this.code = code;
  }
}

export interface UpiPaymentRequestInput {
  /** Payee virtual payment address (VPA), e.g. `organiser@okicici`. */
  upiId: string;
  /** Beneficiary display name shown in the payer app. */
  payeeName: string;
  /** Exact payable amount in INR (rupees, up to 2 decimals). */
  amountInr: number;
  /** Unique booking / order reference; carried in the transaction note unless omitted by experiment. */
  referenceCode: string;
}

export interface UpiPaymentRequestOptions {
  /**
   * Controlled experiment (`UPI_ONE_TAP_OMIT_TRANSACTION_NOTE`): when true, omit `tn`
   * completely from `params`, `query`, and `uri` while still validating `referenceCode`
   * and preserving `pa`, `pn`, `am`, and `cu=INR`.
   */
  omitTransactionNote?: boolean;
}

export interface UpiPaymentRequest {
  /** `upi://pay?...`: use for the Android deep link AND the QR payload. */
  uri: string;
  /** The encoded query string including the leading `?`, for app-specific iOS schemes. */
  query: string;
  params: Readonly<UpiPaymentParams>;
  amountInr: number;
  referenceCode: string;
}

export interface UpiPaymentRequestWithNote extends UpiPaymentRequest {
  params: Readonly<UpiPaymentParamsWithNote>;
}

export interface UpiPayeeOnlyIntentRequest {
  /** Payee-only `upi://pay?pa=<vpa>` URI (never includes `am`, `tn`, `tr`, `mc`, `mode`, or `purpose`). */
  uri: string;
  query: string;
  params: Readonly<{ pa: string }>;
  amountInr: number;
  referenceCode: string;
}

export function isValidUpiVpa(vpa: string | null | undefined): boolean {
  if (!vpa) return false;
  return UPI_VPA_REGEX.test(vpa.trim());
}

/**
 * Restricts the payee name to characters every UPI app renders and decodes the
 * same way (letters, digits, space, dot, hyphen) and collapses whitespace.
 * `&`, `#`, `%`, `+`, `=` and quotes are removed so they can never break or
 * double-encode the query string.
 */
export function sanitizeUpiPayeeName(raw: string | null | undefined): string {
  return String(raw ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^A-Za-z0-9 .-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, UPI_PAYEE_NAME_MAX_LENGTH)
    .trim();
}

/** Formats a validated INR amount as NPCI expects: plain decimal, two places, no grouping. */
export function formatUpiAmount(amountInr: number): string {
  assertValidUpiAmount(amountInr);
  return amountInr.toFixed(2);
}

function assertValidUpiAmount(amountInr: number): void {
  if (typeof amountInr !== "number" || !Number.isFinite(amountInr)) {
    throw new UpiPaymentRequestError("INVALID_AMOUNT", "UPI amount must be a finite number of rupees.");
  }
  if (amountInr <= 0) {
    throw new UpiPaymentRequestError("INVALID_AMOUNT", "UPI amount must be greater than ₹0.");
  }
  const paise = amountInr * 100;
  if (Math.abs(paise - Math.round(paise)) > 1e-6) {
    throw new UpiPaymentRequestError(
      "INVALID_AMOUNT",
      "UPI amount cannot have more than 2 decimal places (paise)."
    );
  }
  if (amountInr > UPI_P2P_MAX_AMOUNT_INR) {
    throw new UpiPaymentRequestError(
      "AMOUNT_EXCEEDS_UPI_LIMIT",
      `UPI payments are limited to ₹${UPI_P2P_MAX_AMOUNT_INR.toLocaleString("en-IN")} per transaction; this amount cannot be collected in a single UPI payment.`
    );
  }
}

/** RFC 3986 component encoding; `@` is a legal query character and stays literal for VPA readability. */
function encodeUpiComponent(value: string): string {
  return encodeURIComponent(value).replace(/%40/g, "@");
}

/** Formats the standard NIGHTLIFEZ UPI transaction note (`tn`) from an uppercase reference code. */
export function formatUpiTransactionNote(referenceCode: string): string {
  return `${UPI_NOTE_PREFIX} ${referenceCode}`.slice(0, UPI_NOTE_MAX_LENGTH);
}

/**
 * Builds the single validated UPI payment request for a payment attempt.
 * Throws `UpiPaymentRequestError` rather than ever emitting a malformed or altered request.
 */
export function buildUpiPaymentRequest(input: UpiPaymentRequestInput): UpiPaymentRequestWithNote;
export function buildUpiPaymentRequest(
  input: UpiPaymentRequestInput,
  options: { omitTransactionNote: false }
): UpiPaymentRequestWithNote;
export function buildUpiPaymentRequest(
  input: UpiPaymentRequestInput,
  options?: UpiPaymentRequestOptions
): UpiPaymentRequest;
export function buildUpiPaymentRequest(
  input: UpiPaymentRequestInput,
  options?: UpiPaymentRequestOptions
): UpiPaymentRequest {
  const pa = String(input.upiId ?? "").trim();
  if (!isValidUpiVpa(pa)) {
    throw new UpiPaymentRequestError("INVALID_VPA", "Invalid organiser UPI ID.");
  }

  const pn = sanitizeUpiPayeeName(input.payeeName);
  if (pn.replace(/[^A-Za-z0-9]/g, "").length < 2) {
    throw new UpiPaymentRequestError(
      "MISSING_PAYEE_NAME",
      "Organiser UPI payee (beneficiary) name is missing or invalid."
    );
  }

  const am = formatUpiAmount(input.amountInr);

  const referenceCode = String(input.referenceCode ?? "").trim().toUpperCase();
  if (!UPI_REFERENCE_REGEX.test(referenceCode)) {
    throw new UpiPaymentRequestError(
      "INVALID_REFERENCE",
      "Payment reference must be 4–35 uppercase letters, digits or hyphens."
    );
  }

  const omitTn = Boolean(options?.omitTransactionNote);
  const params: UpiPaymentParams = omitTn
    ? { pa, pn, am, cu: "INR" }
    : { pa, pn, am, cu: "INR", tn: formatUpiTransactionNote(referenceCode) };

  const keys = omitTn ? UPI_BASE_ALLOWED_PARAMS : UPI_ALLOWED_PARAMS;
  const query = `?${keys.map((k) => `${k}=${encodeUpiComponent(params[k]!)}`).join("&")}`;

  return {
    uri: `upi://pay${query}`,
    query,
    params: Object.freeze({ ...params }),
    amountInr: input.amountInr,
    referenceCode
  };
}

export interface CanonicalUpiCheckoutPayloads {
  /** Canonical QR payload (always retains `pa, pn, am, cu, tn`). */
  qrRequest: UpiPaymentRequestWithNote;
  /** Canonical Android one-tap intent payload (omits `tn` only when `omitIntentTransactionNote` is true). */
  intentRequest: UpiPaymentRequest;
  omitIntentTransactionNote: boolean;
}

/**
 * Builds a validated payee-only UPI launch request (`upi://pay?pa=<vpa>`).
 * Validates VPA, payee display name, payable amount, and reference server-side
 * so invalid profiles or non-payable amounts fail closed, while omitting `am`,
 * `pn`, `cu`, `tn`, `tr`, `mc`, `mode`, and `purpose` from the emitted URI.
 */
export function buildUpiPayeeOnlyIntentRequest(input: UpiPaymentRequestInput): UpiPayeeOnlyIntentRequest {
  const pa = String(input.upiId ?? "").trim();
  if (!isValidUpiVpa(pa)) {
    throw new UpiPaymentRequestError("INVALID_VPA", "Invalid organiser UPI ID.");
  }

  const pn = sanitizeUpiPayeeName(input.payeeName);
  if (pn.replace(/[^A-Za-z0-9]/g, "").length < 2) {
    throw new UpiPaymentRequestError(
      "MISSING_PAYEE_NAME",
      "Organiser UPI payee (beneficiary) name is missing or invalid."
    );
  }

  // Validate server amount and booking reference even though neither is emitted in the payee-only URI.
  formatUpiAmount(input.amountInr);

  const referenceCode = String(input.referenceCode ?? "").trim().toUpperCase();
  if (!UPI_REFERENCE_REGEX.test(referenceCode)) {
    throw new UpiPaymentRequestError(
      "INVALID_REFERENCE",
      "Payment reference must be 4–35 uppercase letters, digits or hyphens."
    );
  }

  const query = `?pa=${encodeUpiComponent(pa)}`;
  return {
    uri: `upi://pay${query}`,
    query,
    params: Object.freeze({ pa }),
    amountInr: input.amountInr,
    referenceCode
  };
}

/**
 * Derives both the QR payment request and the Android app-launch intent request from the
 * single shared canonical `buildUpiPaymentRequest` builder. The only intended difference
 * when `omitIntentTransactionNote` is enabled is complete omission of `tn` from `intentRequest`.
 */
export function buildCanonicalUpiCheckoutPayloads(
  input: UpiPaymentRequestInput,
  options?: { omitIntentTransactionNote?: boolean }
): CanonicalUpiCheckoutPayloads {
  const qrRequest = buildUpiPaymentRequest(input);
  const omitIntentTransactionNote = Boolean(options?.omitIntentTransactionNote);
  const intentRequest = omitIntentTransactionNote
    ? buildUpiPaymentRequest(input, { omitTransactionNote: true })
    : qrRequest;
  return {
    qrRequest,
    intentRequest,
    omitIntentTransactionNote
  };
}

/**
 * Backwards-compatible wrapper returning only the `upi://pay` URI.
 * Prefer `buildUpiPaymentRequest` when the caller also needs the QR/iOS variants.
 */
export function buildUpiPaymentUri(input: UpiPaymentRequestInput): string {
  return buildUpiPaymentRequest(input).uri;
}

/** Decodes a `upi://pay` URI into its parameters (used for QR/deep-link equality checks). */
export function parseUpiPaymentUri(uri: string): Record<string, string> {
  const match = /^upi:\/\/pay\?(.*)$/.exec(String(uri ?? ""));
  if (!match) {
    throw new UpiPaymentRequestError("INVALID_URI", "Not a upi://pay URI.");
  }
  const out: Record<string, string> = {};
  for (const pair of match[1].split("&")) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    const key = decodeURIComponent(eq >= 0 ? pair.slice(0, eq) : pair);
    const value = eq >= 0 ? decodeURIComponent(pair.slice(eq + 1)) : "";
    if (key in out) {
      throw new UpiPaymentRequestError("INVALID_URI", `Duplicate UPI parameter: ${key}.`);
    }
    out[key] = value;
  }
  return out;
}

export type UpiAppTarget = "GENERIC" | "GOOGLE_PAY" | "PHONEPE" | "PAYTM";

/**
 * URL prefix per UPI app. Provenance (verified 2026-12-05):
 *
 *  - GENERIC `upi://pay`: the NPCI UPI deep-link scheme. Google's official Google
 *    Pay India docs document it as an Android ACTION_VIEW intent (optionally pinned
 *    to package `com.google.android.apps.nbu.paisa.user`). On Android the system
 *    chooser offers every installed UPI app.
 *  - GOOGLE_PAY `tez://upi/pay`: Google publishes NO iOS URL scheme for Google
 *    Pay India. Its developer pages document only the Android intent and the web
 *    Payment Request method `https://tez.google.com/pay`. `tez://upi/pay` is the
 *    prefix in Cashfree's UPI-intent payload documentation. Juspay's iOS SDK maps
 *    scheme `tez` to Google Pay, and Cashfree/NTT also list `gpay` as a registered
 *    scheme, but with no documented path. Treat this as PSP-documented and
 *    unofficial; it must be confirmed on a real iPhone.
 *  - PHONEPE `phonepe://pay` and PAYTM `paytmmp://pay`: the prefixes in Cashfree's
 *    UPI-intent payload documentation (also unofficial with respect to the app
 *    vendors).
 */
export const UPI_APP_SCHEME_PREFIX: Readonly<Record<UpiAppTarget, string>> = Object.freeze({
  GENERIC: "upi://pay",
  GOOGLE_PAY: "tez://upi/pay",
  PHONEPE: "phonepe://pay",
  PAYTM: "paytmmp://pay"
});

/**
 * App-specific deep link (used on iOS, where there is no system UPI chooser).
 * Accepts a `UpiPaymentRequest` or a canonical `upi://pay` URI string, and reuses
 * its query string verbatim, so every app receives the same parameters as the QR.
 */
export function buildUpiAppDeepLink(request: UpiPaymentRequest | string, app: UpiAppTarget): string {
  let query: string;
  if (typeof request === "string") {
    parseUpiPaymentUri(request); // validates scheme + well-formedness
    query = request.slice(request.indexOf("?"));
  } else {
    query = request.query;
  }
  return `${UPI_APP_SCHEME_PREFIX[app]}${query}`;
}

// ---------------------------------------------------------------------------
// P2M (Person-to-Merchant) Intent Checkout URI builder (gated feature)
//
// Per NPCI UPI Linking & Intent Specification:
//   upi://pay?pa=<merchant_vpa>&pn=<merchant_name>&mc=<4_digit_mcc>&tr=<unique_ref>
//            &am=<amount>&cu=INR&tn=<note>&mode=04&purpose=00
//
// Important regulatory/PSP constraints (documented honestly, never faked):
//  - Requires a bank/PSP-onboarded merchant VPA (`pa`) matching `mc`.
//  - Under NPCI Circular NPCI/UPI/2023-24/OC/76A, payer apps block P2P intent
//    and restrict unsigned / offline small-merchant intent requests.
//  - NIGHTLIFEZ operates direct-to-organiser without a payment gateway or PSP
//    signing key, so `sign` / `orgid` are NOT present (`signed: false`). Real
//    bank/PSP acceptance depends on the organiser's VPA onboarding & risk policy.
// ---------------------------------------------------------------------------

/** 4-digit ISO 18245 Merchant Category Code (rejects 0000 unassigned/P2P code). */
export const UPI_MCC_REGEX = /^\d{4}$/;

/** Default ISO 18245 MCC for event ticketing / theatrical producers (7922). */
export const UPI_P2M_DEFAULT_MCC = "7922";

/** NPCI initiation mode 04 = UPI Intent (mobile/app-to-app deep link). */
export const UPI_P2M_INTENT_MODE = "04";

/** NPCI default retail/general purpose code. */
export const UPI_P2M_PURPOSE_DEFAULT = "00";

/** P2M intent parameters emitted in deterministic order. */
export const UPI_P2M_ALLOWED_PARAMS = [
  "pa",
  "pn",
  "mc",
  "tr",
  "am",
  "cu",
  "tn",
  "mode",
  "purpose"
] as const;
export type UpiP2mParamKey = (typeof UPI_P2M_ALLOWED_PARAMS)[number];
export type UpiP2mParams = Record<UpiP2mParamKey, string>;

export interface UpiP2mIntentInput {
  upiId: string;
  payeeName: string;
  amountInr: number;
  referenceCode: string;
  merchantCategoryCode: string;
  transactionRef?: string;
}

export interface UpiP2mIntentRequest {
  /** Standard NPCI P2M `upi://pay?...` URI. */
  uri: string;
  /** Encoded query string including leading `?`. */
  query: string;
  /** Android Chrome intent base `intent://pay?...` (without `#Intent;...`). */
  androidIntentBase: string;
  params: Readonly<UpiP2mParams>;
  amountInr: number;
  referenceCode: string;
  transactionRef: string;
  merchantCategoryCode: string;
  /** Always false in gateway-free direct-to-organiser mode (no PSP private key). */
  signed: false;
}

export function isValidUpiMcc(mcc: string | null | undefined): boolean {
  const clean = String(mcc ?? "").trim();
  return UPI_MCC_REGEX.test(clean) && clean !== "0000";
}

/**
 * Builds a validated NPCI P2M intent payment request from trusted server data.
 * Throws `UpiPaymentRequestError` on any invalid VPA, payee name, MCC, amount,
 * or reference rather than ever emitting a malformed or altered request.
 */
export function buildUpiP2mIntentRequest(input: UpiP2mIntentInput): UpiP2mIntentRequest {
  const pa = String(input.upiId ?? "").trim();
  if (!isValidUpiVpa(pa)) {
    throw new UpiPaymentRequestError("INVALID_VPA", "Invalid organiser UPI ID.");
  }

  const pn = sanitizeUpiPayeeName(input.payeeName);
  if (pn.replace(/[^A-Za-z0-9]/g, "").length < 2) {
    throw new UpiPaymentRequestError(
      "MISSING_PAYEE_NAME",
      "Organiser UPI payee (beneficiary) name is missing or invalid."
    );
  }

  const mc = String(input.merchantCategoryCode ?? "").trim();
  if (!isValidUpiMcc(mc)) {
    throw new UpiPaymentRequestError(
      "INVALID_MCC",
      "A valid 4-digit non-zero Merchant Category Code (MCC) is required for P2M intent."
    );
  }

  const am = formatUpiAmount(input.amountInr);

  const referenceCode = String(input.referenceCode ?? "").trim().toUpperCase();
  if (!UPI_REFERENCE_REGEX.test(referenceCode)) {
    throw new UpiPaymentRequestError(
      "INVALID_REFERENCE",
      "Payment reference must be 4–35 uppercase letters, digits or hyphens."
    );
  }

  const tr = String(input.transactionRef ?? referenceCode).trim().toUpperCase();
  if (!UPI_REFERENCE_REGEX.test(tr)) {
    throw new UpiPaymentRequestError(
      "INVALID_REFERENCE",
      "Transaction reference (`tr`) must be 4–35 uppercase letters, digits or hyphens."
    );
  }

  const tn = `${UPI_NOTE_PREFIX} ${referenceCode}`.slice(0, UPI_NOTE_MAX_LENGTH);

  const params: UpiP2mParams = {
    pa,
    pn,
    mc,
    tr,
    am,
    cu: "INR",
    tn,
    mode: UPI_P2M_INTENT_MODE,
    purpose: UPI_P2M_PURPOSE_DEFAULT
  };

  const query = `?${UPI_P2M_ALLOWED_PARAMS.map((k) => `${k}=${encodeUpiComponent(params[k])}`).join("&")}`;

  return {
    uri: `upi://pay${query}`,
    query,
    androidIntentBase: `intent://pay${query}`,
    params: Object.freeze({ ...params }),
    amountInr: input.amountInr,
    referenceCode,
    transactionRef: tr,
    merchantCategoryCode: mc,
    signed: false
  };
}

/** Parses a P2M `upi://pay?...` or `intent://pay?...#Intent;...` URI into decoded params. */
export function parseUpiP2mIntentUri(uri: string): Record<string, string> {
  const raw = String(uri ?? "");
  let queryPart: string | null = null;
  const upiMatch = /^upi:\/\/pay\?(.*)$/.exec(raw);
  if (upiMatch) {
    queryPart = upiMatch[1];
  } else {
    const intentMatch = /^intent:\/\/pay\?([^#]+)#Intent;.*$/.exec(raw);
    if (intentMatch) queryPart = intentMatch[1];
  }
  if (queryPart === null) {
    throw new UpiPaymentRequestError("INVALID_URI", "Not a valid UPI P2M intent URI.");
  }
  const out: Record<string, string> = {};
  for (const pair of queryPart.split("&")) {
    if (!pair) continue;
    const eq = pair.indexOf("=");
    const key = decodeURIComponent(eq >= 0 ? pair.slice(0, eq) : pair);
    const value = eq >= 0 ? decodeURIComponent(pair.slice(eq + 1)) : "";
    if (key in out) {
      throw new UpiPaymentRequestError("INVALID_URI", `Duplicate UPI parameter: ${key}.`);
    }
    out[key] = value;
  }
  return out;
}
