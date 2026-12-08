import crypto from "node:crypto";
import type { PoolClient } from "pg";
import type { CreatorFraudKind } from "@nightlifez/shared";

/** Maps the attribution screen's reason codes to R2.5 flag kinds. */
export function fraudReasonToKind(reason: string): CreatorFraudKind | null {
  if (reason.startsWith("SELF_REFERRAL")) return "SELF_REFERRAL";
  switch (reason) {
    case "BUYER_MANY_CODES":
    case "DUPLICATE_UTR":
    case "MATCHING_PROMOTER_SESSION_IP":
    case "HIGH_VELOCITY_SAME_ATTENDEE":
    case "CLICK_SPIKE_NO_CHECKOUT":
      return reason;
    default:
      return null;
  }
}

/**
 * Records one OPEN flag per kind for a commission, inside the caller's transaction.
 * Idempotent: the dedupe key is (booking, kind), so a re-verify never duplicates a flag.
 */
export async function recordCommissionFlagsTx(
  client: PoolClient,
  params: {
    organizationId: string;
    promoterId: string;
    commissionId: string;
    bookingId: string;
    reasons: string[];
  }
): Promise<number> {
  const kinds = [...new Set(params.reasons.map(fraudReasonToKind).filter((k): k is CreatorFraudKind => Boolean(k)))];
  let inserted = 0;
  for (const kind of kinds) {
    const detail = params.reasons.filter((r) => fraudReasonToKind(r) === kind).join(", ");
    const res = await client.query(
      `INSERT INTO creator_fraud_flags (id, organization_id, promoter_id, commission_id, booking_id, kind, detail, dedupe_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (organization_id, dedupe_key) DO NOTHING`,
      [
        `cff_${crypto.randomUUID().slice(0, 12)}`,
        params.organizationId,
        params.promoterId,
        params.commissionId,
        params.bookingId,
        kind,
        detail,
        `booking:${params.bookingId}:${kind}`
      ]
    );
    inserted += res.rowCount ?? 0;
  }
  return inserted;
}
