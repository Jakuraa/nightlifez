/**
 * Moves a WhatsApp checkout forward when backend events happen elsewhere: the organiser's
 * payment approval and the pass delivery outcome. Only these backend paths change payment or
 * pass state; nothing a customer writes in chat can.
 *
 * All functions are no-ops for bookings that did not come from a WhatsApp checkout.
 */
import { getPool } from "../db.ts";

export interface CheckoutRecipient {
  checkoutId: string;
  userId: string | null;
  phone: string | null;
}

/** The WhatsApp customer behind a booking, if the booking came from a catalog checkout. */
export async function checkoutRecipientForBooking(bookingId: string): Promise<CheckoutRecipient | null> {
  const pool = getPool();
  if (!pool) return null;
  const res = await pool
    .query("SELECT id, wa_user_id, wa_phone FROM whatsapp_checkouts WHERE booking_id = $1 LIMIT 1", [bookingId])
    .catch(() => null);
  const r = res?.rows[0];
  return r ? { checkoutId: String(r.id), userId: r.wa_user_id ? String(r.wa_user_id) : null, phone: r.wa_phone ? String(r.wa_phone) : null } : null;
}

/** After the organiser's verification committed (fresh APPROVE). */
export async function markCheckoutPaymentVerified(bookingId: string): Promise<void> {
  const pool = getPool();
  if (!pool) return;
  await pool
    .query(
      `UPDATE whatsapp_checkouts
          SET state = 'PAYMENT_VERIFIED', last_completed_stage = 'PAYMENT_VERIFIED', updated_at = NOW()
        WHERE booking_id = $1 AND state IN ('READY_FOR_PAYMENT','AWAITING_PAYMENT')`,
      [bookingId]
    )
    .catch((err) => console.error("[wa-checkout] could not mark checkout payment-verified", err instanceof Error ? err.message : err));
}

/**
 * Pass delivery outcome for a booking. Never moves a delivered pass backwards, and a later
 * successful retry moves DELIVERY_FAILED forward to PASS_SENT.
 */
export async function onPassDeliveryOutcome(
  bookingId: string,
  outboxId: string | null,
  status: string,
  options: { fromStatusWebhook?: boolean } = {}
): Promise<void> {
  const pool = getPool();
  if (!pool) return;
  const next =
    status === "QUEUED"
      ? "PASS_QUEUED"
      : status === "SENT" || status === "SIMULATED_SANDBOX" || status === "DELIVERED" || status === "READ"
        ? "PASS_SENT"
        : status === "FAILED" || status === "SUPPRESSED"
          ? "DELIVERY_FAILED"
          : null;
  if (!next) return;
  const from =
    next === "PASS_QUEUED"
      ? ["PAYMENT_VERIFIED"]
      : next === "PASS_SENT"
        ? ["PAYMENT_VERIFIED", "PASS_QUEUED", "DELIVERY_FAILED"]
        : // Meta can report "failed" after accepting a message: only that may undo PASS_SENT.
          ["PAYMENT_VERIFIED", "PASS_QUEUED", ...(options.fromStatusWebhook ? ["PASS_SENT"] : [])];
  await pool
    .query(
      `UPDATE whatsapp_checkouts
          SET state = $2, last_completed_stage = $2, pass_outbox_id = COALESCE($3, pass_outbox_id), updated_at = NOW()
        WHERE booking_id = $1 AND state = ANY($4::text[])`,
      [bookingId, next, outboxId, from]
    )
    .catch((err) => console.error("[wa-checkout] could not record pass delivery outcome", err instanceof Error ? err.message : err));
}
