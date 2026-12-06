/**
 * Phase 1: Direct Organiser UPI (manual pay-to-UPI-ID) payment model.
 *
 * Shared by every paid checkout surface (event tickets, Exclusive Access
 * memberships/passes, trip advances, payment orders) and by the organiser
 * payment inbox.
 *
 * Principles enforced here:
 *  - The server builds `DirectUpiPaymentInstructions` from the organiser's saved
 *    profile and the server-calculated amount. The browser only renders it.
 *  - The primary payment method is manual: copy the organiser's UPI ID and the exact
 *    amount into any UPI app ("Pay to UPI ID"). The QR (static P2P payload from
 *    `buildUpiPaymentRequest`) is optional, for scanning. No intent link is part of
 *    the instructions.
 *  - Nothing in this module can confirm a payment. Only an organiser decision
 *    (`paymentDecisionSchema`, with explicit bank-credit confirmation) can.
 */
import { z } from "zod";
import { buildUpiPaymentRequest, sanitizeUpiPayeeName } from "./upi.ts";

export interface DirectUpiPaymentInstructions {
  method: "DIRECT_UPI_MANUAL";
  /** Organiser VPA exactly as the customer must enter it under "Pay to UPI ID". */
  upiId: string;
  /** Saved organiser payee name (as carried in the QR `pn`), for the customer to check. */
  payeeName: string;
  /** Exact server-calculated amount in rupees. Never rounded or modified. */
  amountInr: number;
  /** Amount exactly as it must be typed into the UPI app, e.g. "1200.00". */
  amountText: string;
  /** Unique booking / payment reference. */
  referenceCode: string;
  /** Suggested UPI note ("NIGHTLIFEZ <REF>"), identical to the QR `tn`. */
  note: string;
  /** Static P2P `upi://pay` payload for the optional QR (same params as PR #9 builder). */
  qrPayload: string;
  /** Organiser's own extra instructions, if any. */
  organiserInstructions: string | null;
  /** ISO time after which an unpaid, unclaimed booking expires (if the module expires). */
  payByIso: string | null;
}

export interface BuildDirectUpiInstructionsInput {
  upiId: string;
  payeeName: string;
  amountInr: number;
  referenceCode: string;
  organiserInstructions?: string | null;
  payByIso?: string | null;
}

/**
 * Builds the single validated instruction set for one payment. Throws
 * `UpiPaymentRequestError` (invalid VPA, missing payee name, zero/negative/
 * fractional-paise/over-limit amount, bad reference) rather than ever returning
 * instructions that could send money to the wrong place or for the wrong amount.
 */
export function buildDirectUpiPaymentInstructions(
  input: BuildDirectUpiInstructionsInput
): DirectUpiPaymentInstructions {
  const request = buildUpiPaymentRequest({
    upiId: input.upiId,
    payeeName: input.payeeName,
    amountInr: input.amountInr,
    referenceCode: input.referenceCode
  });
  return {
    method: "DIRECT_UPI_MANUAL",
    upiId: request.params.pa,
    payeeName: request.params.pn,
    amountInr: request.amountInr,
    amountText: request.params.am,
    referenceCode: request.referenceCode,
    note: request.params.tn,
    qrPayload: request.uri,
    organiserInstructions: input.organiserInstructions?.trim() || null,
    payByIso: input.payByIso ?? null
  };
}

/**
 * Human-readable INR amount with paise, e.g. "₹1,200.00". Display only: it never
 * validates a payment (₹0 totals render as "₹0.00"). Payable amounts are validated
 * by `buildDirectUpiPaymentInstructions`. Paise are shown exactly, never rounded to rupees.
 */
export function formatExactInr(amountInr: number): string {
  if (typeof amountInr !== "number" || !Number.isFinite(amountInr)) return "₹—";
  const negative = amountInr < 0;
  const [rupees, paise] = Math.abs(amountInr).toFixed(2).split(".");
  return `${negative ? "-" : ""}₹${Number(rupees).toLocaleString("en-IN")}.${paise}`;
}

/** Display-only check that a payee name survives UPI sanitisation intact. */
export function isPayeeNameUpiSafe(raw: string | null | undefined): boolean {
  const cleaned = sanitizeUpiPayeeName(raw);
  return cleaned.replace(/[^A-Za-z0-9]/g, "").length >= 2;
}

// ---------------------------------------------------------------------------
// UTR (UPI transaction reference) normalisation — one rule for every module.
// ---------------------------------------------------------------------------

export const UTR_FORMAT_REGEX = /^[A-Z0-9_-]{6,64}$/;

export class InvalidUtrError extends Error {
  constructor() {
    super("Enter a valid 6–64 character alphanumeric UPI transaction reference / UTR.");
    this.name = "InvalidUtrError";
  }
}

/** Trims, removes inner whitespace and upper-cases. Throws `InvalidUtrError` when malformed. */
export function normalizeUtr(raw: string | null | undefined): string {
  const normalized = String(raw ?? "").trim().replace(/\s+/g, "").toUpperCase();
  if (!UTR_FORMAT_REGEX.test(normalized)) throw new InvalidUtrError();
  return normalized;
}

// ---------------------------------------------------------------------------
// Unified payment lifecycle across modules.
//
//   PENDING_PAYMENT ──(buyer submits UTR)──▶ AWAITING_ORGANISER_VERIFICATION
//        │                                     │            │
//        │ (30 min, events only, no claim)     │ approve    │ reject
//        ▼                                     ▼            ▼
//     EXPIRED                              CONFIRMED     REJECTED
//
// "PAYMENT_SUBMITTED" is not a separate stored state. Submitting a claim moves
// the row straight to AWAITING_ORGANISER_VERIFICATION inside one transaction.
// Module-native state names stay in the database. This mapping is the view.
// ---------------------------------------------------------------------------

export const DIRECT_UPI_PAYMENT_STATUSES = [
  "PENDING_PAYMENT",
  "AWAITING_ORGANISER_VERIFICATION",
  "CONFIRMED",
  "REJECTED",
  "EXPIRED",
  "CANCELLED"
] as const;
export type DirectUpiPaymentStatus = (typeof DIRECT_UPI_PAYMENT_STATUSES)[number];

export const PAYMENT_CLAIM_KINDS = ["EVENT_TICKET", "EXCLUSIVE_ACCESS", "TRIP_ADVANCE"] as const;
export type PaymentClaimKind = (typeof PAYMENT_CLAIM_KINDS)[number];

export function normalizeEventBookingPaymentStatus(row: {
  status: string;
  paymentSubmittedAt?: string | null;
}): DirectUpiPaymentStatus {
  switch (row.status) {
    case "AWAITING_PAYMENT_VERIFICATION":
      return row.paymentSubmittedAt ? "AWAITING_ORGANISER_VERIFICATION" : "PENDING_PAYMENT";
    case "CONFIRMED":
    case "CONFIRMED_DEMO":
      return "CONFIRMED";
    case "REJECTED":
      return "REJECTED";
    case "EXPIRED":
      return "EXPIRED";
    default:
      // PENDING_APPROVAL / APPROVED_AWAITING_PAYMENT never reach direct UPI;
      // CANCELLED / REFUND_PENDING / REFUNDED are post-payment cancellations.
      return row.status === "PENDING_APPROVAL" || row.status === "APPROVED_AWAITING_PAYMENT"
        ? "PENDING_PAYMENT"
        : "CANCELLED";
  }
}

export function normalizeMembershipPaymentStatus(row: {
  status: string;
  startsAt?: string | null;
}): DirectUpiPaymentStatus {
  switch (row.status) {
    case "PENDING_PAYMENT":
      return "PENDING_PAYMENT";
    case "AWAITING_VERIFICATION":
      return "AWAITING_ORGANISER_VERIFICATION";
    case "ACTIVE":
      return "CONFIRMED";
    case "EXPIRED":
      // A membership that ran its paid term is a confirmed payment; one that never started is not.
      return row.startsAt ? "CONFIRMED" : "EXPIRED";
    case "REJECTED":
      return row.startsAt ? "CANCELLED" : "REJECTED";
    default:
      return "CANCELLED";
  }
}

export function normalizeTripPaymentStatus(row: {
  paymentStatus: string;
  approvalStatus: string;
}): DirectUpiPaymentStatus {
  if (row.paymentStatus === "ADVANCE_PAID" || row.paymentStatus === "FULLY_PAID") return "CONFIRMED";
  if (row.approvalStatus === "REJECTED") return "CANCELLED";
  if (row.paymentStatus === "AWAITING_VERIFICATION") return "AWAITING_ORGANISER_VERIFICATION";
  if (row.paymentStatus === "REJECTED") return "REJECTED";
  return "PENDING_PAYMENT";
}

// ---------------------------------------------------------------------------
// Organiser payment inbox
// ---------------------------------------------------------------------------

export interface PaymentInboxItem {
  kind: PaymentClaimKind;
  /** Primary key in the module's own table (booking / membership / trip booking id). */
  id: string;
  organizationId: string;
  referenceCode: string;
  buyerName: string;
  buyerEmail: string | null;
  buyerPhone: string | null;
  /** Event title / plan name / trip title. */
  productTitle: string;
  /** Event id / plan id / trip id (filter key). */
  productId: string;
  /** Exact server-calculated payable amount (INR). */
  amountInr: number;
  utr: string | null;
  /** "Name on your UPI account" the buyer gave with "I've paid" (null if not given). */
  payerName: string | null;
  submittedAt: string | null;
  createdAt: string;
  status: DirectUpiPaymentStatus;
  /** Module-native status, for detail views. */
  nativeStatus: string;
  payByIso: string | null;
  verifiedAt: string | null;
  verifiedBy: string | null;
  rejectionReason: string | null;
  /** Other claims (any module, same organisation, any state) carrying the same UTR. */
  duplicateUtrCount: number;
}

export interface PaymentInboxSummary {
  awaitingCount: number;
  awaitingAmountInr: number;
  pendingPaymentCount: number;
  confirmedCount: number;
  rejectedCount: number;
  duplicateUtrCount: number;
}

export interface PaymentInboxProductFacet {
  kind: PaymentClaimKind;
  productId: string;
  productTitle: string;
  count: number;
}

export interface PaymentInboxPage {
  items: PaymentInboxItem[];
  total: number;
  page: number;
  pageSize: number;
  summary: PaymentInboxSummary;
  /** Every event / plan / trip with at least one payment row, for the product filter. */
  products: PaymentInboxProductFacet[];
}

export const PAYMENT_INBOX_MAX_PAGE_SIZE = 100;

export const paymentInboxQuerySchema = z.object({
  organizationId: z.string().trim().min(1).max(120),
  kind: z.enum(PAYMENT_CLAIM_KINDS).optional(),
  status: z.enum(DIRECT_UPI_PAYMENT_STATUSES).optional(),
  productId: z.string().trim().min(1).max(120).optional(),
  /** Matches UTR, reference code, buyer name/email/phone (case-insensitive substring). */
  q: z.string().trim().min(1).max(120).optional(),
  /** Inclusive lower bound on submission time (falls back to creation time when unsubmitted). */
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  duplicatesOnly: z.boolean().optional(),
  sort: z.enum(["submitted_desc", "submitted_asc", "amount_desc", "amount_asc"]).default("submitted_desc"),
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.number().int().min(1).max(PAYMENT_INBOX_MAX_PAGE_SIZE).default(25)
});
export type PaymentInboxQuery = z.infer<typeof paymentInboxQuerySchema>;

/**
 * Organiser decision on one payment claim.
 *
 * APPROVE requires the organiser to state they saw the credit in their own bank
 * account (`bankCreditConfirmed: true`) and to echo the exact amount and reference
 * they are approving, so a stale screen or a mis-click on the wrong row is refused.
 * When the buyer has not submitted a UTR, the organiser must type the UTR from
 * their bank statement (`organiserUtr`), which is then duplicate-checked.
 */
export const paymentDecisionSchema = z.discriminatedUnion("decision", [
  z.object({
    decision: z.literal("APPROVE"),
    bankCreditConfirmed: z.literal(true, {
      message: "Confirm that the money reached your bank account before approving."
    }),
    expectedAmountInr: z.number().int().positive(),
    expectedReferenceCode: z.string().trim().min(4).max(40),
    expectedUtr: z.string().trim().max(64).optional(),
    organiserUtr: z.string().trim().max(64).optional()
  }),
  z.object({
    decision: z.literal("REJECT"),
    reason: z.string().trim().min(3, "Give the buyer a reason (at least 3 characters).").max(400),
    expectedReferenceCode: z.string().trim().min(4).max(40)
  })
]);
export type PaymentDecisionInput = z.infer<typeof paymentDecisionSchema>;
