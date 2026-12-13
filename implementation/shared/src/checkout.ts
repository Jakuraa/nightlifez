/**
 * Linear buyer checkout (no gateway): picker → pay → waiting → ticket/pass.
 *
 * Proven on a real Android device (6 Dec 2026): a pre-filled UPI payment started from
 * a link (upi://pay with pa/am) is declined for both a personal and a merchant UPI ID.
 * A manual "Pay to UPI ID" payment works. So the buyer always pays by hand, then tells
 * us they paid; only the organiser's Confirm (bank-credit checkbox) issues anything.
 */
import { z } from "zod";
import { UTR_FORMAT_REGEX } from "./directUpi.ts";

/** Two pay-screen experiments. Both share picker, waiting screen and organiser inbox. */
export const CHECKOUT_PAY_VARIANTS = ["yano", "applaunch"] as const;
export type CheckoutPayVariant = (typeof CHECKOUT_PAY_VARIANTS)[number];
export const DEFAULT_CHECKOUT_PAY_VARIANT: CheckoutPayVariant = "yano";

/** Unknown / empty values fall back to "yano" (no app opening). */
export function parseCheckoutPayVariant(raw: string | null | undefined): CheckoutPayVariant {
  const v = String(raw ?? "").trim().toLowerCase();
  return (CHECKOUT_PAY_VARIANTS as readonly string[]).includes(v) ? (v as CheckoutPayVariant) : DEFAULT_CHECKOUT_PAY_VARIANT;
}

/** An unpaid (not yet "I've paid") booking or pass request holds stock for this long. */
export const CHECKOUT_HOLD_MINUTES = 5;
export const CHECKOUT_HOLD_MS = CHECKOUT_HOLD_MINUTES * 60 * 1000;

/**
 * Waiting screen polling. Each poll is a function invocation (Vercel Active CPU), and the
 * organiser usually takes minutes, so: start at 10s, back off ×1.5 per unchanged poll up to
 * 30s, pause while the tab is hidden, and stop after CHECKOUT_POLL_BUDGET_MS of waiting
 * (the screen then offers "Check again"). A state change resets the delay.
 */
export const CHECKOUT_POLL_MS = 10_000;
export const CHECKOUT_POLL_MAX_MS = 30_000;
export const CHECKOUT_POLL_BACKOFF = 1.5;
export const CHECKOUT_POLL_BUDGET_MS = 30 * 60 * 1000;

/** Delay before the next waiting-screen poll, given the delay just used (null = first poll). */
export function nextCheckoutPollDelay(previousMs: number | null): number {
  if (previousMs === null || !Number.isFinite(previousMs) || previousMs < CHECKOUT_POLL_MS) return CHECKOUT_POLL_MS;
  return Math.min(CHECKOUT_POLL_MAX_MS, Math.round(previousMs * CHECKOUT_POLL_BACKOFF));
}

/**
 * True when an unpaid ticket hold has run out but the expiry sweep (cron, or the next
 * reservation) has not yet marked it EXPIRED. Reads use this so the buyer sees "expired"
 * at once without the read path having to write.
 */
export function isLapsedUnpaidBooking(
  b: { status: string; paymentSubmittedAt?: string | null; paymentExpiresAt?: string | null },
  nowMs: number = Date.now()
): boolean {
  if (b.status !== "AWAITING_PAYMENT_VERIFICATION" || b.paymentSubmittedAt || !b.paymentExpiresAt) return false;
  const t = Date.parse(b.paymentExpiresAt);
  return Number.isFinite(t) && t <= nowMs;
}

/** Same for an Exclusive Access pass request (held from created_at for CHECKOUT_HOLD_MS). */
export function isLapsedUnpaidPassRequest(
  m: { status: string; revokedAt?: string | null; createdAt: string },
  nowMs: number = Date.now()
): boolean {
  if (m.status !== "PENDING_PAYMENT" || m.revokedAt) return false;
  const t = Date.parse(m.createdAt);
  return Number.isFinite(t) && t + CHECKOUT_HOLD_MS <= nowMs;
}

/** "Name on your UPI account": what the organiser sees next to the credit in their bank. */
export const payerNameSchema = z
  .string({ message: "Enter the name on your UPI account." })
  .trim()
  .min(2, "Enter the name on your UPI account.")
  .max(80, "Keep the name under 80 characters.");

/** Body of "I've paid" for event tickets and Exclusive Access passes. */
export const checkoutPaidClaimSchema = z.object({
  payerName: payerNameSchema,
  /** Optional UTR. Blank means "not given". Format is checked by `normalizeUtr` on the server. */
  utr: z.string().trim().max(64).optional().nullable()
});
export type CheckoutPaidClaimInput = z.infer<typeof checkoutPaidClaimSchema>;

export const UTR_SOFT_HINT = "UPI transaction IDs are usually 12 digits. Check your UPI app's payment details.";

/**
 * Client-side check of the optional UTR. Blank is fine. A 12-digit number is the norm;
 * anything else that is still a valid reference only gets a soft hint, never a block.
 * Only a value the server would refuse (symbols, too short/long) is an error.
 */
export function checkOptionalUtr(raw: string | null | undefined): { utr: string | null; hint: string | null; error: string | null } {
  const v = String(raw ?? "").replace(/\s+/g, "").toUpperCase();
  if (!v) return { utr: null, hint: null, error: null };
  if (!UTR_FORMAT_REGEX.test(v)) return { utr: null, hint: null, error: "That doesn't look like a UPI transaction ID. Leave it blank if unsure." };
  return { utr: v, hint: /^\d{12}$/.test(v) ? null : UTR_SOFT_HINT, error: null };
}

/** Buyer-facing state of one checkout (a booking or a pass request). */
export type CheckoutState = "PAY" | "WAITING" | "CONFIRMED" | "REJECTED" | "EXPIRED" | "CANCELLED";

export type CheckoutKind = "ticket" | "pass";

export interface CheckoutTicketView {
  code: string;
  label: string;
  qrToken: string;
  status: string;
}

export interface CheckoutOrganiserInfo {
  name: string;
  slug?: string | null;
  logoUrl?: string | null;
  contactEmail?: string | null;
  contactPhone?: string | null;
}

export interface CheckoutVenueInfo {
  name: string;
  address?: string | null;
  slug?: string | null;
}

export interface CheckoutDetails {
  artworkUrl?: string | null;
  category?: string | null;
  organiser?: CheckoutOrganiserInfo | null;
  venue?: CheckoutVenueInfo | null;
  dateLabel?: string | null;
  startsAt?: string | null;
  endsAt?: string | null;
  durationLabel?: string | null;
  eventHref?: string | null;
  quantity?: number;
  attendeeCount?: number;
  paymentStatusLabel?: string | null;
  paymentVerifiedAt?: string | null;
  policies?: string[];
  durationDays?: number | null;
  expiresAt?: string | null;
  perks?: string[];
}

export type P2mIntentIneligibleReason =
  | "FEATURE_DISABLED"
  | "ALLOWLIST_RESTRICTED"
  | "ANDROID_MANUAL_WIZARD"
  | "UNSUPPORTED_DEVICE"
  | "UNSUPPORTED_BROWSER"
  | "MISSING_VPA"
  | "INVALID_VPA"
  | "MISSING_PAYEE_NAME"
  | "INVALID_AMOUNT"
  | "AMOUNT_EXCEEDS_UPI_LIMIT"
  | "INVALID_REFERENCE"
  | "INVALID_MCC"
  | "HOLD_EXPIRED"
  | "BOOKING_NOT_PAYABLE";

export type UpiIntentMode = "P2M_MERCHANT" | "STANDARD_UPI";

export type UpiIntentVariant =
  | "P2M_MERCHANT"
  | "STANDARD_UPI_BASELINE"
  | "STANDARD_UPI_NO_TN"
  | "STANDARD_UPI_PAYEE_ONLY";

export type UpiIntentBookingCategory =
  | "EVENT_TICKET"
  | "EXCLUSIVE_ACCESS"
  | "TRIP_ADVANCE"
  | "PAYMENT_ORDER"
  | "UNSPECIFIED";

/** Non-sensitive diagnostic metadata for a generated UPI intent URI (never contains PII, VPA, or credentials). */
export interface UpiIntentDiagnostics {
  variant: UpiIntentVariant;
  amPresent?: boolean;
  tnPresent: boolean;
  trPresent: boolean;
  mcPresent: boolean;
  modePresent: boolean;
  purposePresent: boolean;
  paymentMethod: "DIRECT_UPI";
  bookingCategory: UpiIntentBookingCategory;
  correlationRef: string;
}

/** Server-evaluated one-tap UPI intent eligibility and payload. */
export interface CheckoutP2mIntentView {
  /** Server-controlled feature flag (`UPI_ONE_TAP_INTENT_ENABLED` or `UPI_P2M_INTENT_CHECKOUT_ENABLED`). */
  enabled: boolean;
  /** True only when flag is ON, session is an eligible Android mobile browser, and payee/amount/hold are valid. */
  eligible: boolean;
  ineligibleReason: P2mIntentIneligibleReason | null;
  /** Whether the emitted URI uses P2M merchant fields or standard direct UPI fields. */
  intentMode?: UpiIntentMode | null;
  /** Variant identifier distinguishing baseline vs description-free (`tn` omitted) experiments. */
  intentVariant?: UpiIntentVariant | null;
  /** Validated `upi://pay?...` intent URI (null unless `enabled && eligible`). */
  upiPayUri: string | null;
  /** 4-digit MCC emitted in P2M mode (null in standard UPI mode or when ineligible). */
  mcc: string | null;
  /** Always false in gateway-free direct-to-organiser mode (no PSP private key). */
  signed: false;
  /** Honest regulatory / capability notes (never claims bank verification or gateway signing). */
  disclosures: string[];
  /** Non-sensitive diagnostic summary for safe telemetry. */
  diagnostics?: UpiIntentDiagnostics | null;
}

/** What the pay / waiting screens render. Every amount here comes from the server record. */
export interface CheckoutView {
  kind: CheckoutKind;
  id: string;
  referenceCode: string;
  title: string;
  subtitle: string;
  lines: Array<{ label: string; amountInr: number }>;
  amountInr: number;
  state: CheckoutState;
  /** Hold deadline (unpaid only). Null once the buyer has said "I've paid". */
  holdExpiresAt: string | null;
  payee: { upiId: string; payeeName: string; qrPayload: string } | null;
  /** Present when server evaluates UPI P2M intent feature flag. */
  p2mIntent?: CheckoutP2mIntentView;
  rejectionReason: string | null;
  /** Issued tickets or the active pass, once the organiser confirmed. */
  tickets: CheckoutTicketView[];
  /** Pass only: private invite links once active. */
  accessLinks: Array<{ label: string; url: string }>;
  /** Where "Try again" goes. */
  retryHref: string;
  /** Rich event/organiser/venue/pass metadata for the digital ticket & confirmation. */
  details?: CheckoutDetails;
}

/**
 * Event booking status → buyer state. "AWAITING_PAYMENT_VERIFICATION" is PAY until the
 * buyer says "I've paid" (payment_submitted_at set), then WAITING.
 */
export function eventCheckoutState(b: { status: string; paymentSubmittedAt?: string | null }): CheckoutState {
  switch (b.status) {
    case "AWAITING_PAYMENT_VERIFICATION":
      return b.paymentSubmittedAt ? "WAITING" : "PAY";
    case "CONFIRMED":
      return "CONFIRMED";
    case "REJECTED":
      return "REJECTED";
    case "EXPIRED":
      return "EXPIRED";
    default:
      return "CANCELLED";
  }
}

export function passCheckoutState(m: { status: string; revokedAt?: string | null; startsAt?: string | null }): CheckoutState {
  if (m.status === "REJECTED") return "REJECTED";
  if (m.revokedAt) return m.startsAt ? "CANCELLED" : "REJECTED";
  switch (m.status) {
    case "PENDING_PAYMENT":
      return "PAY";
    case "AWAITING_VERIFICATION":
      return "WAITING";
    case "ACTIVE":
      return "CONFIRMED";
    case "EXPIRED":
      return m.startsAt ? "CONFIRMED" : "EXPIRED";
    default:
      return "CANCELLED";
  }
}
