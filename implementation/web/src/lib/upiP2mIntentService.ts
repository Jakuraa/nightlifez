import {
  buildUpiP2mIntentRequest,
  isValidUpiMcc,
  isValidUpiVpa,
  sanitizeUpiPayeeName,
  UPI_P2M_DEFAULT_MCC,
  UpiPaymentRequestError,
  type CheckoutP2mIntentView,
  type P2mIntentIneligibleReason
} from "@nightlifez/shared";
import { getOrganiserPaymentProfile } from "./organiserPaymentService.ts";
import { isProductionRuntime } from "./runtimeEnv.ts";
import { isEligibleP2mMobileUserAgent } from "./upiLaunch.ts";

/**
 * Server-controlled feature flag for one-tap UPI P2M intent checkout.
 * Default is OFF in all environments unless explicitly set to "true" / "1".
 */
export function isUpiP2mIntentCheckoutEnabled(
  env: Record<string, string | undefined> = process.env
): boolean {
  const raw = String(env.UPI_P2M_INTENT_CHECKOUT_ENABLED ?? "").trim().toLowerCase();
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

/**
 * Optional server-side allowlists for controlled production testing:
 *  - `UPI_P2M_INTENT_ALLOWED_USER_IDS`: comma-separated user IDs (e.g. owner test account)
 *  - `UPI_P2M_INTENT_ALLOWED_ORGS`: comma-separated organisation IDs
 * When an allowlist env var is non-empty, only matching sessions/organisations are eligible.
 */
export function isAllowedByP2mAllowlist(
  organizationId: string | null | undefined,
  viewerUserId: string | null | undefined,
  env: Record<string, string | undefined> = process.env
): boolean {
  const allowedUsers = parseCsvAllowlist(env.UPI_P2M_INTENT_ALLOWED_USER_IDS);
  if (allowedUsers.size > 0) {
    if (!viewerUserId || !allowedUsers.has(viewerUserId)) return false;
  }
  const allowedOrgs = parseCsvAllowlist(env.UPI_P2M_INTENT_ALLOWED_ORGS);
  if (allowedOrgs.size > 0) {
    if (!organizationId || !allowedOrgs.has(organizationId)) return false;
  }
  return true;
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

function ineligible(enabled: boolean, reason: P2mIntentIneligibleReason): CheckoutP2mIntentView {
  return {
    enabled,
    eligible: false,
    ineligibleReason: reason,
    upiPayUri: null,
    mcc: null,
    signed: false,
    disclosures: []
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
  holdExpiresAt?: string | null;
  userAgent?: string | null;
  viewerUserId?: string | null;
  env?: Record<string, string | undefined>;
  production?: boolean;
}

/**
 * Evaluates server-side feature flag, owner/org allowlists, session device/browser eligibility,
 * organiser VPA/MCC readiness, hold status, and exact server amount for P2M intent.
 */
export async function evaluateOrgP2mIntentCheckout(
  input: EvaluateOrgP2mIntentInput
): Promise<CheckoutP2mIntentView> {
  const env = input.env ?? process.env;
  if (!isUpiP2mIntentCheckoutEnabled(env)) {
    return ineligible(false, "FEATURE_DISABLED");
  }

  if (!isAllowedByP2mAllowlist(input.organizationId, input.viewerUserId, env)) {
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

  const production = input.production ?? isProductionRuntime();
  const mcc = resolveOrgP2mMerchantMcc(input.organizationId, env, production);
  if (!isValidUpiMcc(mcc)) {
    return ineligible(true, "INVALID_MCC");
  }

  try {
    const req = buildUpiP2mIntentRequest({
      upiId: profile.upiId,
      payeeName: profile.payeeDisplayName ?? "",
      amountInr: input.amountInr,
      referenceCode: input.referenceCode,
      merchantCategoryCode: mcc!
    });
    return {
      enabled: true,
      eligible: true,
      ineligibleReason: null,
      upiPayUri: req.uri,
      mcc: req.merchantCategoryCode,
      signed: false,
      disclosures: [...P2M_DISCLOSURES]
    };
  } catch (err) {
    if (err instanceof UpiPaymentRequestError) {
      return ineligible(true, mapRequestErrorCode(err.code));
    }
    return ineligible(true, "INVALID_VPA");
  }
}
