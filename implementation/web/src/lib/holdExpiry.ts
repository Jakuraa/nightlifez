/**
 * Unpaid-hold expiry, split into a write side and a read side.
 *
 * Write side: `runHoldExpirySweep` releases lapsed holds and returns their stock. It runs from
 * the Vercel Cron route (`/api/cron/expire-holds`, every 5 minutes) and still runs before
 * every reservation (createInventoryHold, createDemoBooking, pass requests, organiser
 * decisions), so stock is always correct at the moment someone tries to take it.
 *
 * Read side: polling endpoints (checkout waiting screen, picker quote, pass spots, my
 * bookings) no longer write. They present a lapsed-but-unswept hold as expired, and the
 * quote adds its quantity back to "remaining", so what the buyer sees does not depend on
 * when the sweep last ran.
 */
import { isLapsedUnpaidBooking, type BookingRecord } from "@nightlifez/shared";
import { getPool } from "./db.ts";
import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import { getMemoryStore } from "./memoryStore.ts";
import { expireStalePassRequests } from "./communityModulesService.ts";
import { expireStaleUpiBookings } from "./organiserPaymentService.ts";
import { expireStaleHolds } from "./repository.ts";

export interface HoldExpirySweepResult {
  inventoryHolds: number;
  upiBookings: number;
  passRequests: number;
}

/**
 * Sequential on purpose: the first two both restock ticket_tiers, and running them
 * concurrently could deadlock (same reasoning as the organiser overview).
 */
export async function runHoldExpirySweep(): Promise<HoldExpirySweepResult> {
  const inventoryHolds = await expireStaleHolds();
  const upiBookings = await expireStaleUpiBookings();
  const passRequests = await expireStalePassRequests();
  return { inventoryHolds, upiBookings, passRequests };
}

/** A booking whose unpaid hold ran out, presented as the sweep would leave it. Pure. */
export function presentLapsedHold<T extends Pick<BookingRecord, "status" | "paymentStatus" | "paymentSubmittedAt" | "paymentExpiresAt">>(
  b: T,
  nowMs: number = Date.now()
): T {
  return isLapsedUnpaidBooking(b, nowMs) ? { ...b, status: "EXPIRED", paymentStatus: "CANCELLED" } : b;
}

/**
 * Per-tier quantity still deducted from `remaining_quota` by holds that have lapsed but
 * not been swept yet, for one event (slug or id). Read-only; one round trip, covered by the
 * R1 partial expiry indexes.
 */
export async function getLapsedHeldQuantities(eventSlugOrId: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const evt = store.events.find((e) => e.slug === eventSlugOrId || e.id === eventSlugOrId);
    if (!evt) return out;
    const nowMs = Date.now();
    for (const b of store.bookings) {
      if (b.eventId !== evt.id || !isLapsedUnpaidBooking(b, nowMs)) continue;
      for (const it of b.items) out.set(it.tierId, (out.get(it.tierId) ?? 0) + it.quantity);
    }
    for (const h of store.holds) {
      if (h.eventId === evt.id && h.status === "ACTIVE" && Date.parse(h.expiresAt) <= nowMs) {
        out.set(h.tierId, (out.get(h.tierId) ?? 0) + h.quantity);
      }
    }
    return out;
  }
  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    `WITH evt AS (
       SELECT id FROM events WHERE slug = $1 OR id = $1 ORDER BY (slug = $1) DESC, id LIMIT 1
     )
     SELECT tier_id, SUM(qty)::int AS qty FROM (
       SELECT bi.tier_id, bi.quantity AS qty
         FROM bookings b JOIN booking_items bi ON bi.booking_id = b.id
        WHERE b.event_id = (SELECT id FROM evt)
          AND b.status = 'AWAITING_PAYMENT_VERIFICATION'
          AND b.payment_submitted_at IS NULL
          AND b.payment_expires_at IS NOT NULL
          AND b.payment_expires_at <= NOW()
       UNION ALL
       SELECT h.tier_id, h.quantity AS qty
         FROM inventory_holds h
        WHERE h.event_id = (SELECT id FROM evt) AND h.status = 'ACTIVE' AND h.expires_at <= NOW()
     ) lapsed
     GROUP BY tier_id`,
    [eventSlugOrId]
  );
  for (const row of res.rows) out.set(String(row.tier_id), Number(row.qty));
  return out;
}
