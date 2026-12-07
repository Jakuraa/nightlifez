/**
 * Commission reversal arithmetic shared by services, reports and the portal UI.
 *
 * A commission is reversed in proportion to the share of the buyer's payment
 * that has been refunded (cumulatively), applied to the commission total:
 *
 *   reversed = floor(total * cumulativeRefunded / paid)   (partial)
 *   reversed = total                                       (refund >= paid, or a full reversal)
 *
 * Computing from the cumulative refund (not per refund) keeps rounding
 * deterministic across any number of partial refunds: the promoter keeps the
 * rounding remainder until the payment is fully refunded, the reversed amount
 * never decreases, never exceeds the total, and is never negative.
 */
export interface CommissionReversalInput {
  totalCommissionInr: number;
  previousReversedInr: number;
  previousRefundedInr: number;
  /** Amount the buyer paid (denominator). */
  paidInr: number;
  /** Amount refunded in this refund. Omit for a full reversal (cancel, reject, full refund). */
  refundedInr?: number;
}

export interface CommissionReversalResult {
  cumulativeRefundedInr: number;
  targetReversedInr: number;
  deltaInr: number;
  fullyReversed: boolean;
}

export function computeCommissionReversal(input: CommissionReversalInput): CommissionReversalResult {
  const total = Math.max(0, Math.trunc(input.totalCommissionInr));
  const prevReversed = Math.min(total, Math.max(0, Math.trunc(input.previousReversedInr)));
  const paid = Math.max(0, Math.trunc(input.paidInr));
  const full = input.refundedInr === undefined || paid === 0;
  const prevRefunded = Math.min(paid, Math.max(0, Math.trunc(input.previousRefundedInr)));
  const cumulative = full ? paid : Math.min(paid, prevRefunded + Math.max(0, Math.trunc(input.refundedInr ?? 0)));
  const fullyReversed = full || cumulative >= paid;
  const proportional = fullyReversed ? total : Math.floor((total * cumulative) / paid);
  const target = Math.max(prevReversed, Math.min(total, proportional));
  return { cumulativeRefundedInr: cumulative, targetReversedInr: target, deltaInr: target - prevReversed, fullyReversed };
}

/** Amount of a commission that has been reversed. Legacy REVERSED rows count in full. */
export function commissionReversedInr(c: { status: string; totalCommissionInr: number; reversedCommissionInr?: number }): number {
  if (c.status === "REVERSED") return c.totalCommissionInr;
  return Math.min(c.totalCommissionInr, Math.max(0, c.reversedCommissionInr ?? 0));
}

/** Amount of a commission still owed to (or kept by) the promoter after reversals. */
export function commissionNetInr(c: { status: string; totalCommissionInr: number; reversedCommissionInr?: number }): number {
  return c.totalCommissionInr - commissionReversedInr(c);
}
