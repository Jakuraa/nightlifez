import type { PaymentClaimKind } from "@nightlifez/shared";
import { getMemoryStore } from "./memoryStore.ts";

/**
 * Cross-module UTR (UPI transaction reference) registry.
 *
 * One UPI credit can pay for exactly one thing. A UTR that is attached to an
 * active claim in ANY paid module of the same organisation (event booking,
 * Exclusive Access membership, trip advance) cannot be attached to another.
 * Claims that were rejected (and event bookings that expired or were cancelled)
 * release their UTR, which is the business rule the modules already had.
 *
 * Writers must hold `lockUtrForOrg` (a transaction-scoped advisory lock on the
 * same key the event-booking claim path has always used) before calling
 * `findActiveUtrClaim`, so check-then-write is race-free across modules and
 * across serverless instances.
 */

export const DUPLICATE_UTR_MESSAGE =
  "Duplicate UTR: this UPI transaction reference has already been submitted for another booking.";

export interface UtrClaimRef {
  kind: PaymentClaimKind;
  id: string;
}

interface Queryable {
  query: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

export async function lockUtrForOrg(client: Queryable, organizationId: string | null | undefined, utr: string): Promise<void> {
  await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
    `utr:${organizationId ?? ""}:${utr.toLowerCase()}`
  ]);
}

export async function findActiveUtrClaim(
  client: Queryable,
  organizationId: string | null | undefined,
  utr: string,
  exclude?: UtrClaimRef
): Promise<UtrClaimRef | null> {
  const res = await client.query(
    `SELECT kind, id FROM (
       SELECT 'EVENT_TICKET'::text AS kind, id FROM bookings
        WHERE COALESCE(organization_id, '') = $1
          AND LOWER(BTRIM(payment_submitted_ref)) = LOWER($2)
          AND status NOT IN ('REJECTED', 'EXPIRED', 'CANCELLED')
       UNION ALL
       SELECT 'EXCLUSIVE_ACCESS'::text, id FROM memberships
        WHERE organization_id = $1
          AND LOWER(BTRIM(upi_tx_ref)) = LOWER($2)
          AND status <> 'REJECTED'
       UNION ALL
       SELECT 'TRIP_ADVANCE'::text, id FROM trip_bookings
        WHERE organization_id = $1
          AND LOWER(BTRIM(upi_tx_ref)) = LOWER($2)
          AND payment_status <> 'REJECTED'
     ) claims
     WHERE NOT (kind = $3 AND id = $4)
     LIMIT 1`,
    [organizationId ?? "", utr, exclude?.kind ?? "", exclude?.id ?? ""]
  );
  if ((res.rowCount ?? 0) === 0) return null;
  return { kind: String(res.rows[0].kind) as PaymentClaimKind, id: String(res.rows[0].id) };
}

export function findActiveUtrClaimInMemory(
  organizationId: string | null | undefined,
  utr: string,
  exclude?: UtrClaimRef
): UtrClaimRef | null {
  const store = getMemoryStore();
  const org = organizationId ?? "";
  const target = utr.trim().toUpperCase();
  const same = (v: string | null | undefined) => Boolean(v) && v!.trim().toUpperCase() === target;
  const notExcluded = (kind: PaymentClaimKind, id: string) => !(exclude && exclude.kind === kind && exclude.id === id);

  const b = store.bookings.find(
    (x) =>
      (x.organizationId ?? "") === org &&
      same(x.paymentSubmittedRef) &&
      x.status !== "REJECTED" &&
      x.status !== "EXPIRED" &&
      x.status !== "CANCELLED" &&
      notExcluded("EVENT_TICKET", x.id)
  );
  if (b) return { kind: "EVENT_TICKET", id: b.id };
  const m = store.memberships.find(
    (x) => x.organizationId === org && same(x.upiTxRef) && x.status !== "REJECTED" && notExcluded("EXCLUSIVE_ACCESS", x.id)
  );
  if (m) return { kind: "EXCLUSIVE_ACCESS", id: m.id };
  const t = store.tripBookings.find(
    (x) => x.organizationId === org && same(x.upiTxRef) && x.paymentStatus !== "REJECTED" && notExcluded("TRIP_ADVANCE", x.id)
  );
  if (t) return { kind: "TRIP_ADVANCE", id: t.id };
  return null;
}
