import {
  buildCanonicalUpiCheckoutPayloads,
  buildUpiP2mIntentRequest,
  isValidUpiMcc,
  isValidUpiVpa,
  sanitizeUpiPayeeName,
  UPI_P2M_DEFAULT_MCC,
  UpiPaymentRequestError,
  type CheckoutP2mIntentView,
  type P2mIntentIneligibleReason,
  type UpiIntentBookingCategory
} from "@nightlifez/shared";
import { getOrganiserPaymentProfile } from "./organiserPaymentService.ts";
import { isProductionRuntime } from "./runtimeEnv.ts";
import { buildUpiIntentDiagnostics, logUpiIntentDiagnostic, sanitizeUpiDiagnosticEvent } from "./upiIntentDiagnostics.ts";
import { isEligibleP2mMobileUserAgent } from "./upiLaunch.ts";

/**
 * Server-controlled feature flag for P2M merchant intent checkout (requires valid MCC).
 * Default is OFF in all environments unless explicitly set to "true" / "1".
 */
export function isUpiP2mIntentCheckoutEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  const raw = String(env.UPI_P2M_INTENT_CHECKOUT_ENABLED ?? "").trim().toLowerCase();
  return raw === "true" || raw === "1";
}

/**
 * Server-controlled feature flag for standard direct UPI one-tap app launch
 * (`upi://pay?pa=...&pn=...&am=...&cu=INR&tn=...` without inventing P2M merchant metadata).
 * Default is OFF unless explicitly set to "true" / "1".
 */
export function isUpiOneTapIntentEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  const raw = String(env.UPI_ONE_TAP_INTENT_ENABLED ?? "").trim().toLowerCase();
  return raw === "true" || raw === "1";
}

/**
 * Server-controlled experiment flag for omitting the prefilled transaction note (`tn`)
 * from standard direct UPI one-tap app-launch URIs (`pa, pn, am, cu` only).
 * Default is OFF unless explicitly set to "true" / "1".
 */
export function isUpiOneTapOmitTransactionNoteEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  const raw = String(env.UPI_ONE_TAP_OMIT_TRANSACTION_NOTE ?? "").trim().toLowerCase();
  return raw === "true" || raw === "1";
}

function parseCsvAllowlist(raw: string | undefined): Set<string> {
  const out = new Set<string>();
  for (const item of String(raw ?? "").split(",")) {
    const trimmed = item.trim();
    if (trimmed) out.add(trimmed);
  }
  return out;
}

const STRICT_ALLOWLIST_ID_REGEX = /^[A-Za-z0-9._:-]{1,128}$/;

function parseStrictCsvAllowlist(raw: string | undefined): Set<string> {
  const trimmedRaw = String(raw ?? "").trim();
  if (!trimmedRaw) return new Set();
  const out = new Set<string>();
  for (const item of trimmedRaw.split(",")) {
    const token = item.trim();
    if (!token) continue;
    if (!STRICT_ALLOWLIST_ID_REGEX.test(token)) {
      // Fail closed on malformed entries (wildcards, whitespace, semicolons, JSON, etc.).
      return new Set();
    }
    out.add(token);
  }
  return out;
}

/**
 * Fail-closed allowlist guard for the description-free UPI experiment (`UPI_ONE_TAP_OMIT_TRANSACTION_NOTE`).
 * - Unauthenticated callers (missing/blank/invalid `viewerUserId`) are NEVER eligible.
 * - Missing, empty, or malformed allowlists fail closed (nobody is eligible).
 * - Only activates when `viewerUserId` matches `UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_USER_IDS`
 *   OR the server-verified `organizationId` matches `UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_ORGS`.
 */
export function isAllowedByOmitTransactionNoteAllowlist(
  organizationId: string | null | undefined,
  viewerUserId: string | null | undefined,
  env: Record<string, string | undefined> = process.env
): boolean {
  const cleanUserId = typeof viewerUserId === "string" ? viewerUserId.trim() : "";
  if (
    !cleanUserId ||
    !STRICT_ALLOWLIST_ID_REGEX.test(cleanUserId) ||
    cleanUserId.toLowerCase() === "null" ||
    cleanUserId.toLowerCase() === "undefined"
  ) {
    return false;
  }

  const allowedUsers = parseStrictCsvAllowlist(env.UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_USER_IDS);
  const allowedOrgs = parseStrictCsvAllowlist(env.UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_ORGS);
  if (allowedUsers.size === 0 && allowedOrgs.size === 0) {
    return false;
  }

  const userMatched = allowedUsers.size > 0 && allowedUsers.has(cleanUserId);
  const cleanOrgId = typeof organizationId === "string" ? organizationId.trim() : "";
  const orgMatched = Boolean(
    cleanOrgId &&
      STRICT_ALLOWLIST_ID_REGEX.test(cleanOrgId) &&
      allowedOrgs.size > 0 &&
      allowedOrgs.has(cleanOrgId)
  );
  return userMatched || orgMatched;
}

function matchesAllowlists(
  organizationId: string | null | undefined,
  viewerUserId: string | null | undefined,
  userEnvValue: string | undefined,
  orgEnvValue: string | undefined
): boolean {
  const allowedUsers = parseCsvAllowlist(userEnvValue);
  if (allowedUsers.size > 0) {
    if (!viewerUserId || !allowedUsers.has(viewerUserId)) return false;
  }
  const allowedOrgs = parseCsvAllowlist(orgEnvValue);
  if (allowedOrgs.size > 0) {
    if (!organizationId || !allowedOrgs.has(organizationId)) return false;
  }
  return true;
}

/**
 * Optional server-side allowlists for P2M merchant mode.
 */
export function isAllowedByP2mAllowlist(
  organizationId: string | null | undefined,
  viewerUserId: string | null | undefined,
  env: Record<string, string | undefined> = process.env
): boolean {
  return matchesAllowlists(
    organizationId,
    viewerUserId,
    env.UPI_P2M_INTENT_ALLOWED_USER_IDS,
    env.UPI_P2M_INTENT_ALLOWED_ORGS
  );
}

/**
 * Optional server-side allowlists for standard one-tap UPI app launch.
 */
export function isAllowedByOneTapAllowlist(
  organizationId: string | null | undefined,
  viewerUserId: string | null | undefined,
  env: Record<string, string | undefined> = process.env
): boolean {
  return matchesAllowlists(
    organizationId,
    viewerUserId,
    env.UPI_ONE_TAP_INTENT_ALLOWED_USER_IDS,
    env.UPI_ONE_TAP_INTENT_ALLOWED_ORGS
  );
}

/**
 * Resolves the 4-digit ISO 18245 MCC for an organisation without a schema migration.
 * Checks `UPI_P2M_MERCHANT_MCC_ORGS="org-a=7922,org-b=7999"`, then `UPI_P2M_DEFAULT_MCC`.
 * In Production, an explicit MCC must be configured (never falls back to an unconfirmed default).
 * In non-production Preview/dev, falls back to `UPI_P2M_DEFAULT_MCC` ("7922").
 */
export function resolveOrgP2mMerchantMcc(
  organizationId: string | null | undefined,
  env: Record<string, string | undefined> = process.env,
  production = isProductionRuntime()
): string | null {
  const overrides = String(env.UPI_P2M_MERCHANT_MCC_ORGS ?? "");
  if (organizationId && overrides) {
    for (const pair of overrides.split(",")) {
      const [org, mcc] = pair.split("=").map((x) => x?.trim());
      if (org && mcc !== undefined && org === organizationId) {
        return mcc;
      }
    }
  }
  const configuredDefault = String(env.UPI_P2M_DEFAULT_MCC ?? "").trim();
  if (configuredDefault) return configuredDefault;
  return production ? null : UPI_P2M_DEFAULT_MCC;
}

const P2M_DISCLOSURES = Object.freeze([
  "Direct organiser-to-buyer UPI intent (mode=04, unsigned).",
  "Merchant VPA onboarding and PSP acceptance under NPCI OC-76A depend on the organiser's UPI account.",
  "Returning from a UPI app never confirms payment; tickets/passes issue only after organiser bank-credit verification."
]);

const STANDARD_UPI_DISCLOSURES = Object.freeze([
  "Direct organiser-to-buyer standard UPI app-launch intent (pa, pn, am, cu, tn; not P2M merchant-signed).",
  "Payer PSP acceptance depends on the organiser's VPA and NPCI OC-76A risk rules; manual UPI ID and QR remain available as fallback.",
  "Returning from a UPI app never confirms payment; tickets/passes issue only after organiser bank-credit verification."
]);

const STANDARD_UPI_NO_TN_DISCLOSURES = Object.freeze([
  "Direct organiser-to-buyer standard UPI app-launch intent (pa, pn, am, cu; tn omitted; not P2M merchant-signed).",
  "Payer PSP acceptance depends on the organiser's VPA and NPCI OC-76A risk rules; manual UPI ID and QR remain available as fallback.",
  "Returning from a UPI app never confirms payment; tickets/passes issue only after organiser bank-credit verification."
]);

function ineligible(enabled: boolean, reason: P2mIntentIneligibleReason): CheckoutP2mIntentView {
  return {
    enabled,
    eligible: false,
    ineligibleReason: reason,
    intentMode: null,
    intentVariant: null,
    upiPayUri: null,
    mcc: null,
    signed: false,
    disclosures: [],
    diagnostics: null
  };
}

function mapRequestErrorCode(code: UpiPaymentRequestError["code"]): P2mIntentIneligibleReason {
  switch (code) {
    case "INVALID_VPA":
      return "INVALID_VPA";
    case "MISSING_PAYEE_NAME":
      return "MISSING_PAYEE_NAME";
    case "INVALID_AMOUNT":
      return "INVALID_AMOUNT";
    case "AMOUNT_EXCEEDS_UPI_LIMIT":
      return "AMOUNT_EXCEEDS_UPI_LIMIT";
    case "INVALID_REFERENCE":
      return "INVALID_REFERENCE";
    case "INVALID_MCC":
      return "INVALID_MCC";
    default:
      return "INVALID_VPA";
  }
}

export interface EvaluateOrgP2mIntentInput {
  organizationId: string | null | undefined;
  amountInr: number;
  referenceCode: string;
  payable: boolean;
  bookingCategory?: UpiIntentBookingCategory;
  holdExpiresAt?: string | null;
  userAgent?: string | null;
  viewerUserId?: string | null;
  env?: Record<string, string | undefined>;
  production?: boolean;
}

/**
 * Evaluates server-side feature flags (`UPI_P2M_INTENT_CHECKOUT_ENABLED` and
 * `UPI_ONE_TAP_INTENT_ENABLED`), allowlists, session device/browser eligibility,
 * organiser VPA/MCC readiness, hold status, and exact server amount.
 *
 * If P2M mode is enabled with a valid MCC, emits a P2M intent URI (`mode=04`, `mc`, `tr`).
 * If standard one-tap UPI mode is enabled (or P2M metadata is absent while one-tap is enabled),
 * emits a standard direct UPI URI (`pa`, `pn`, `am`, `cu`, `tn`) without inventing an MCC.
 */
export async function evaluateOrgP2mIntentCheckout(
  input: EvaluateOrgP2mIntentInput
): Promise<CheckoutP2mIntentView> {
  const env = input.env ?? process.env;
  const p2mFlagOn = isUpiP2mIntentCheckoutEnabled(env);
  const oneTapFlagOn = isUpiOneTapIntentEnabled(env);
  if (!p2mFlagOn && !oneTapFlagOn) {
    return ineligible(false, "FEATURE_DISABLED");
  }

  const p2mAllowed = p2mFlagOn && isAllowedByP2mAllowlist(input.organizationId, input.viewerUserId, env);
  const oneTapAllowed = oneTapFlagOn && isAllowedByOneTapAllowlist(input.organizationId, input.viewerUserId, env);
  if (!p2mAllowed && !oneTapAllowed) {
    return ineligible(true, "ALLOWLIST_RESTRICTED");
  }

  if (!input.payable) {
    return ineligible(true, "BOOKING_NOT_PAYABLE");
  }

  if (input.holdExpiresAt && Date.parse(input.holdExpiresAt) <= Date.now()) {
    return ineligible(true, "HOLD_EXPIRED");
  }

  const uaCheck = isEligibleP2mMobileUserAgent(input.userAgent);
  if (!uaCheck.eligible) {
    return ineligible(true, uaCheck.reason);
  }

  if (!input.organizationId) {
    return ineligible(true, "MISSING_VPA");
  }

  const profile = await getOrganiserPaymentProfile(input.organizationId);
  if (!profile.upiEnabled || !profile.upiId || !profile.upiId.trim()) {
    return ineligible(true, "MISSING_VPA");
  }
  if (!isValidUpiVpa(profile.upiId)) {
    return ineligible(true, "INVALID_VPA");
  }
  const cleanPayee = sanitizeUpiPayeeName(profile.payeeDisplayName);
  if (cleanPayee.replace(/[^A-Za-z0-9]/g, "").length < 2) {
    return ineligible(true, "MISSING_PAYEE_NAME");
  }

  if (p2mAllowed) {
    const production = input.production ?? isProductionRuntime();
    const mcc = resolveOrgP2mMerchantMcc(input.organizationId, env, production);
    if (isValidUpiMcc(mcc)) {
      try {
        const req = buildUpiP2mIntentRequest({
          upiId: profile.upiId,
          payeeName: profile.payeeDisplayName ?? "",
          amountInr: input.amountInr,
          referenceCode: input.referenceCode,
          merchantCategoryCode: mcc!
        });
        const diagnostics = buildUpiIntentDiagnostics({
          variant: "P2M_MERCHANT",
          tnPresent: true,
          trPresent: true,
          mcPresent: true,
          modePresent: true,
          purposePresent: true,
          bookingCategory: input.bookingCategory,
          referenceCode: req.referenceCode
        });
        logUpiIntentDiagnostic(sanitizeUpiDiagnosticEvent({ diagnostics, launchResult: "GENERATED" }));
        return {
          enabled: true,
          eligible: true,
          ineligibleReason: null,
          intentMode: "P2M_MERCHANT",
          intentVariant: "P2M_MERCHANT",
          upiPayUri: req.uri,
          mcc: req.merchantCategoryCode,
          signed: false,
          disclosures: [...P2M_DISCLOSURES],
          diagnostics
        };
      } catch (err) {
        if (err instanceof UpiPaymentRequestError) {
          return ineligible(true, mapRequestErrorCode(err.code));
        }
        return ineligible(true, "INVALID_VPA");
      }
    }
    if (!oneTapAllowed) {
      return ineligible(true, "INVALID_MCC");
    }
  }

  try {
    const omitTn =
      isUpiOneTapOmitTransactionNoteEnabled(env) &&
      isAllowedByOmitTransactionNoteAllowlist(input.organizationId, input.viewerUserId, env);
    const { intentRequest } = buildCanonicalUpiCheckoutPayloads(
      {
        upiId: profile.upiId,
        payeeName: profile.payeeDisplayName ?? "",
        amountInr: input.amountInr,
        referenceCode: input.referenceCode
      },
      { omitIntentTransactionNote: omitTn }
    );
    const variant = omitTn ? "STANDARD_UPI_NO_TN" : "STANDARD_UPI_BASELINE";
    const diagnostics = buildUpiIntentDiagnostics({
      variant,
      tnPresent: !omitTn,
      trPresent: false,
      mcPresent: false,
      modePresent: false,
      purposePresent: false,
      bookingCategory: input.bookingCategory,
      referenceCode: intentRequest.referenceCode
    });
    logUpiIntentDiagnostic(sanitizeUpiDiagnosticEvent({ diagnostics, launchResult: "GENERATED" }));
    return {
      enabled: true,
      eligible: true,
      ineligibleReason: null,
      intentMode: "STANDARD_UPI",
      intentVariant: variant,
      upiPayUri: intentRequest.uri,
      mcc: null,
      signed: false,
      disclosures: [...(omitTn ? STANDARD_UPI_NO_TN_DISCLOSURES : STANDARD_UPI_DISCLOSURES)],
      diagnostics
    };
  } catch (err) {
    if (err instanceof UpiPaymentRequestError) {
      return ineligible(true, mapRequestErrorCode(err.code));
    }
    return ineligible(true, "INVALID_VPA");
  }
}
