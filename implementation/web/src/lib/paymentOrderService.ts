import crypto from "node:crypto";
import {
  buildUpiPaymentUri,
  canTransitionBookingStatus,
  isBookingConfirmedStatus,
  isValidUpiVpa,
  type PaymentOrderRecord,
  type TicketPass
} from "@nightlifez/shared";
import { signQrPayload } from "./auth.ts";
import { recordAuditLog } from "./authStore.ts";
import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import { getPool } from "./db.ts";
import { evaluateCommissionForBookingTx, reverseCommissionForBookingTx } from "./growthEngineService.ts";
import { getMemoryStore } from "./memoryStore.ts";
import { recordOpsEvent } from "./opsService.ts";
import { buildOrgDirectUpiInstructions, getPublicOrganiserPaymentInfo } from "./organiserPaymentService.ts";
import { listBookings } from "./repository.ts";
import { isDemoMode, isProductionRuntime } from "./runtimeEnv.ts";

function mapPaymentOrderRow(r: Record<string, unknown>): PaymentOrderRecord {
  const rawProvider = String(r.provider || "DIRECT_UPI");
  const provider: PaymentOrderRecord["provider"] =
    rawProvider === "DEMO_SANDBOX" ? "DEMO_SANDBOX" : "DIRECT_UPI";
  return {
    id: String(r.id),
    bookingId: r.booking_id ? String(r.booking_id) : null,
    membershipId: r.membership_id ? String(r.membership_id) : null,
    orderRef: String(r.order_ref),
    provider,
    providerOrderId: r.provider_order_id ? String(r.provider_order_id) : null,
    providerPaymentId: r.provider_payment_id ? String(r.provider_payment_id) : null,
    amountInr: Number(r.amount_inr),
    currency: String(r.currency || "INR"),
    status: String(r.status) as PaymentOrderRecord["status"],
    upiIntentUri: r.upi_intent_uri ? String(r.upi_intent_uri) : null,
    signatureVerified: Boolean(r.signature_verified),
    expiresAt: r.expires_at ? new Date(String(r.expires_at)).toISOString() : null,
    createdAt: new Date(String(r.created_at)).toISOString(),
    updatedAt: new Date(String(r.updated_at)).toISOString()
  };
}

export function getWebhookSecret(): string | null {
  const secret = (process.env.PAYMENT_WEBHOOK_SECRET || "").trim();
  if (secret) return secret;
  if (!isProductionRuntime() && process.env.NIGHTLIFEZ_TEST_WEBHOOK_SECRET) {
    return process.env.NIGHTLIFEZ_TEST_WEBHOOK_SECRET;
  }
  return null;
}

export function verifyRawWebhookSignature(rawBody: string, signatureHeader: string | null, secret: string): boolean {
  if (!signatureHeader || !secret) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(signatureHeader.trim(), "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface PaymentReadinessReport {
  environment: "demo" | "production" | "preview";
  paymentMethod: "DIRECT_UPI" | "DEMO_SANDBOX" | "UNAVAILABLE";
  directUpiConfigured: boolean;
  directUpiValidVpa: boolean;
  bankReconciliationWebhookConfigured: boolean;
  verificationModel: "BANK_WEBHOOK_RECONCILIATION" | "MANUAL_UTR_REVIEW" | "DEMO_SANDBOX" | "UNAVAILABLE";
  checkoutAvailable: boolean;
  warnings: string[];
}

export async function getPaymentReadinessStatus(organizationId?: string): Promise<PaymentReadinessReport> {
  const demo = isDemoMode();
  const prod = isProductionRuntime();
  const bankReconciliationWebhookConfigured = Boolean(getWebhookSecret());
  const warnings: string[] = [];

  let directUpiConfigured = false;
  let directUpiValidVpa = false;
  if (organizationId) {
    const info = await getPublicOrganiserPaymentInfo(organizationId);
    directUpiConfigured = Boolean(info.upiEnabled && info.upiId && info.payeeDisplayName);
    // Same validator as the canonical UPI request builder (no divergent regex).
    directUpiValidVpa = Boolean(info.upiEnabled && isValidUpiVpa(info.upiId));
  }

  if (demo) {
    return {
      environment: "demo",
      paymentMethod: "DEMO_SANDBOX",
      directUpiConfigured,
      directUpiValidVpa,
      bankReconciliationWebhookConfigured,
      verificationModel: "DEMO_SANDBOX",
      checkoutAvailable: true,
      warnings
    };
  }

  if (organizationId && !directUpiConfigured) {
    warnings.push("Organiser Direct UPI collection is not enabled for this organization.");
  }
  if (directUpiConfigured && !directUpiValidVpa) {
    warnings.push("Organiser UPI VPA format failed strict validation.");
  }

  const directUpiReady = directUpiConfigured && directUpiValidVpa;
  // Phase 1: payments to an organiser's personal UPI ID are confirmed only by the
  // organiser verifying the credit in their own bank account. A configured webhook
  // secret never changes that (see processRawPaymentWebhook).
  const verificationModel: PaymentReadinessReport["verificationModel"] = !directUpiReady
    ? "UNAVAILABLE"
    : "MANUAL_UTR_REVIEW";

  return {
    environment: prod ? "production" : "preview",
    paymentMethod: directUpiReady ? "DIRECT_UPI" : "UNAVAILABLE",
    directUpiConfigured,
    directUpiValidVpa,
    bankReconciliationWebhookConfigured,
    verificationModel,
    checkoutAvailable: directUpiReady,
    warnings
  };
}

export async function createServerPaymentOrder(params: {
  bookingId?: string | null;
  membershipId?: string | null;
  organizationId: string;
  referenceCode: string;
  amountInr: number;
  preferredProvider?: "DIRECT_UPI" | "DEMO_SANDBOX";
}): Promise<PaymentOrderRecord> {
  if (params.amountInr < 0) throw new Error("Invalid negative payment amount.");
  if (!Number.isInteger(params.amountInr)) throw new Error("Payment amount must be a whole number of rupees.");

  let provider: PaymentOrderRecord["provider"] = params.preferredProvider ?? "DIRECT_UPI";
  if (isDemoMode()) {
    provider = "DEMO_SANDBOX";
  } else if (provider === "DEMO_SANDBOX") {
    throw new Error("DEMO_SANDBOX payment orders are strictly forbidden outside isolated DEMO mode.");
  }

  const orderId = `ord_${crypto.randomUUID().slice(0, 12)}`;
  const orderRef = `NLZ-ORD-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  const nowIso = new Date().toISOString();
  const expiresAtIso = new Date(Date.now() + 30 * 60 * 1000).toISOString();

  const providerOrderId: string | null =
    provider === "DEMO_SANDBOX" ? `demo_ord_${crypto.randomBytes(6).toString("hex")}` : null;
  let upiIntentUri: string | null = null;

  if (provider === "DIRECT_UPI") {
    if (params.amountInr <= 0) throw new Error("A Direct UPI payment order needs an amount greater than ₹0.");
    const upiInfo = await getPublicOrganiserPaymentInfo(params.organizationId);
    if (isProductionRuntime() && (!upiInfo.upiEnabled || !upiInfo.upiId || !upiInfo.payeeDisplayName)) {
      throw new Error("Organiser Direct UPI is not configured on this organization.");
    }
    if (upiInfo.upiEnabled && upiInfo.upiId && upiInfo.payeeDisplayName) {
      // Stored as the QR payload for the manual instructions (static P2P request).
      upiIntentUri = buildUpiPaymentUri({
        upiId: upiInfo.upiId,
        payeeName: upiInfo.payeeDisplayName,
        amountInr: params.amountInr,
        referenceCode: params.referenceCode
      });
    }
  }

  const record: PaymentOrderRecord = {
    id: orderId,
    bookingId: params.bookingId ?? null,
    membershipId: params.membershipId ?? null,
    orderRef,
    provider,
    providerOrderId,
    providerPaymentId: null,
    amountInr: params.amountInr,
    currency: "INR",
    status: "PENDING",
    upiIntentUri,
    signatureVerified: false,
    expiresAt: expiresAtIso,
    createdAt: nowIso,
    updatedAt: nowIso
  };

  const pool = getPool();
  if (!pool) {
    getMemoryStore().paymentOrders.unshift(record);
    return record;
  }

  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    `INSERT INTO payment_orders (
       id, booking_id, membership_id, order_ref, provider, provider_order_id,
       amount_inr, currency, status, upi_intent_uri, signature_verified, expires_at, created_at, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,'INR','PENDING',$8,FALSE,$9,$10,$10)
     RETURNING *`,
    [
      record.id,
      record.bookingId,
      record.membershipId,
      record.orderRef,
      record.provider,
      record.providerOrderId,
      record.amountInr,
      record.upiIntentUri,
      record.expiresAt,
      record.createdAt
    ]
  );
  return mapPaymentOrderRow(res.rows[0]);
}

/** Server-built manual Direct UPI instructions for a payment order (null in demo or ₹0). */
export async function getPaymentOrderInstructions(order: PaymentOrderRecord, organizationId: string, referenceCode: string) {
  if (order.provider !== "DIRECT_UPI") return null;
  return buildOrgDirectUpiInstructions(organizationId, order.amountInr, referenceCode, order.expiresAt);
}

export async function confirmBookingFromVerifiedPayment(params: {
  bookingId: string;
  providerPaymentId: string;
  providerLabel: string;
  verifiedBy: string;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const booking = store.bookings.find((b) => b.id === params.bookingId);
    if (!booking) throw new Error("Booking not found.");
    if (isBookingConfirmedStatus(booking.status) && booking.paymentStatus === "CONFIRMED") {
      return; // Idempotent already confirmed
    }
    if (!canTransitionBookingStatus(booking.status, "CONFIRMED") && booking.status !== "AWAITING_PAYMENT_VERIFICATION") {
      throw new Error(`Cannot confirm booking in ${booking.status} state.`);
    }
    const existingTickets = store.tickets.filter((t) => t.bookingId === booking.id);
    if (existingTickets.length === 0) {
      const attendees = store.bookingAttendees.filter((a) => a.bookingId === booking.id);
      let attCursor = 0;
      const tickets: TicketPass[] = [];
      for (const item of booking.items) {
        for (let i = 0; i < item.quantity; i++) {
          const att = attendees[attCursor++];
          const ticketId = `tkt_${crypto.randomUUID().slice(0, 12)}`;
          const ticketCode = `NLZ-TKT-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
          const tkt: TicketPass = {
            id: ticketId,
            bookingId: booking.id,
            eventId: booking.eventId,
            eventTitle: booking.eventTitle,
            tierId: item.tierId,
            tierName: item.tierName,
            holderName: att?.fullName ?? booking.attendeeName,
            holderEmail: att?.email ?? booking.attendeeEmail,
            ticketCode,
            qrToken: signQrPayload(ticketId, booking.eventId, ticketCode),
            seatLabel: item.seatLabels?.[i] ?? null,
            status: "VALID",
            checkedInAt: null,
            checkedInBy: null
          };
          tickets.push(tkt);
          if (att) att.ticketId = ticketId;
        }
      }
      store.tickets.push(...tickets);
    }
    const isSimulatedSandbox = booking.paymentChannel === "DEMO_SANDBOX" && isDemoMode();
    booking.status = isSimulatedSandbox ? "CONFIRMED_DEMO" : "CONFIRMED";
    booking.paymentStatus = "CONFIRMED";
    booking.paymentMode = isSimulatedSandbox ? "DEMO_NO_CHARGE" : "DIRECT_ORGANISER_UPI";
    booking.paymentChannel = booking.paymentChannel ?? "ORGANISER_UPI";
    booking.paymentRef = params.providerPaymentId;
    booking.paymentVerifiedAt = nowIso;
    booking.paymentVerifiedBy = params.verifiedBy;
    const netSale = Math.max(0, booking.subtotalInr - booking.discountInr);
    if (!store.ledger.some((l) => l.bookingId === booking.id && l.entryType === "TICKET_SALE")) {
      const ledgerMode = isDemoMode() ? "DEMO_LEDGER" : "DIRECT_ORGANISER_UPI";
      store.ledger.unshift(
        {
          id: `led_${crypto.randomUUID().slice(0, 10)}`,
          organizationId: booking.organizationId ?? null,
          bookingId: booking.id,
          refundId: null,
          settlementId: null,
          entryType: "TICKET_SALE",
          amountInr: netSale,
          currency: "INR",
          mode: ledgerMode,
          note: `Direct UPI verified sale ${booking.referenceCode}`,
          createdAt: nowIso
        },
        {
          id: `led_${crypto.randomUUID().slice(0, 10)}`,
          organizationId: booking.organizationId ?? null,
          bookingId: booking.id,
          refundId: null,
          settlementId: null,
          entryType: "PLATFORM_FEE",
          amountInr: booking.convenienceFeeInr,
          currency: "INR",
          mode: ledgerMode,
          note: `Platform convenience fee ${booking.referenceCode}`,
          createdAt: nowIso
        },
        {
          id: `led_${crypto.randomUUID().slice(0, 10)}`,
          organizationId: booking.organizationId ?? null,
          bookingId: booking.id,
          refundId: null,
          settlementId: null,
          entryType: "GST",
          amountInr: booking.gstInr,
          currency: "INR",
          mode: ledgerMode,
          note: `GST on platform fee ${booking.referenceCode}`,
          createdAt: nowIso
        }
      );
    }
    await evaluateCommissionForBookingTx(booking);
    return;
  }

  await ensureSchemaBootstrapped(pool);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const bRes = await client.query("SELECT * FROM bookings WHERE id = $1 FOR UPDATE", [params.bookingId]);
    if (bRes.rowCount === 0) throw new Error("Booking not found.");
    const bRow = bRes.rows[0];
    const currentStatus = String(bRow.status);
    if (isBookingConfirmedStatus(currentStatus) && String(bRow.payment_status) === "CONFIRMED") {
      await client.query("COMMIT");
      return; // Idempotent
    }
    if (currentStatus === "CANCELLED" || currentStatus === "REFUNDED" || currentStatus === "EXPIRED" || currentStatus === "REJECTED") {
      throw new Error(`Cannot confirm booking in ${currentStatus} state.`);
    }

    const existingTickets = await client.query("SELECT id FROM tickets WHERE booking_id = $1 LIMIT 1", [params.bookingId]);
    if ((existingTickets.rowCount ?? 0) === 0) {
      const itemsRes = await client.query("SELECT * FROM booking_items WHERE booking_id = $1", [params.bookingId]);
      const attRes = await client.query(
        "SELECT * FROM booking_attendees WHERE booking_id = $1 ORDER BY attendee_index ASC",
        [params.bookingId]
      );
      let attCursor = 0;
      for (const item of itemsRes.rows) {
        const qty = Number(item.quantity);
        const seats = Array.isArray(item.seat_labels_json) ? (item.seat_labels_json as string[]) : [];
        for (let i = 0; i < qty; i++) {
          const att = attRes.rows[attCursor++];
          const ticketId = `tkt_${crypto.randomUUID().slice(0, 12)}`;
          const ticketCode = `NLZ-TKT-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
          const qrToken = signQrPayload(ticketId, String(bRow.event_id), ticketCode);
          await client.query(
            `INSERT INTO tickets (id, booking_id, event_id, tier_id, tier_name, holder_name, holder_email, ticket_code, qr_token, seat_label, status)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'VALID')`,
            [
              ticketId,
              params.bookingId,
              String(bRow.event_id),
              String(item.tier_id),
              String(item.tier_name),
              att ? String(att.full_name) : String(bRow.attendee_name),
              att ? String(att.email) : String(bRow.attendee_email),
              ticketCode,
              qrToken,
              seats[i] ?? null
            ]
          );
          if (att) {
            await client.query("UPDATE booking_attendees SET ticket_id = $1 WHERE id = $2", [ticketId, String(att.id)]);
          }
        }
      }
    }

    const isSimulatedSandbox = String(bRow.payment_channel ?? "") === "DEMO_SANDBOX" && isDemoMode();
    const targetStatus = isSimulatedSandbox ? "CONFIRMED_DEMO" : "CONFIRMED";
    const targetMode = isSimulatedSandbox ? "DEMO_NO_CHARGE" : "DIRECT_ORGANISER_UPI";
    await client.query(
      `UPDATE bookings
       SET status = $5, payment_status = 'CONFIRMED',
           payment_mode = $6, payment_channel = COALESCE(payment_channel, 'ORGANISER_UPI'),
           payment_ref = $2, payment_verified_at = $3, payment_verified_by = $4
       WHERE id = $1`,
      [params.bookingId, params.providerPaymentId, nowIso, params.verifiedBy, targetStatus, targetMode]
    );
    await client.query(
      `INSERT INTO payment_records (id, booking_id, provider, mode, amount_inr, state, transaction_ref, created_at)
       VALUES ($1,$2,$3,$4,$5,'CONFIRMED',$6,$7)`,
      [
        `pay_${crypto.randomUUID().slice(0, 10)}`,
        params.bookingId,
        params.providerLabel,
        targetMode,
        Number(bRow.total_inr),
        params.providerPaymentId,
        nowIso
      ]
    );
    const existingLedger = await client.query(
      "SELECT id FROM ledger_entries WHERE booking_id = $1 AND entry_type = 'TICKET_SALE' LIMIT 1",
      [params.bookingId]
    );
    if ((existingLedger.rowCount ?? 0) === 0) {
      const netSale = Math.max(0, Number(bRow.subtotal_inr ?? bRow.total_inr) - Number(bRow.discount_inr ?? 0));
      const pgLedgerMode = isDemoMode() ? "DEMO_LEDGER" : "DIRECT_ORGANISER_UPI";
      await client.query(
        `INSERT INTO ledger_entries (id, organization_id, booking_id, entry_type, amount_inr, mode, note)
         VALUES ($1,$2,$3,'TICKET_SALE',$4,$5,$6), ($7,$2,$3,'PLATFORM_FEE',$8,$5,$9), ($10,$2,$3,'GST',$11,$5,$12)`,
        [
          `led_${crypto.randomUUID().slice(0, 10)}`,
          bRow.organization_id ? String(bRow.organization_id) : null,
          params.bookingId,
          netSale,
          pgLedgerMode,
          `Direct UPI verified sale ${String(bRow.reference_code)}`,
          `led_${crypto.randomUUID().slice(0, 10)}`,
          Number(bRow.convenience_fee_inr ?? 0),
          `Platform convenience fee ${String(bRow.reference_code)}`,
          `led_${crypto.randomUUID().slice(0, 10)}`,
          Number(bRow.gst_inr ?? 0),
          `GST on platform fee ${String(bRow.reference_code)}`
        ]
      );
    }
    await client.query("COMMIT");

    const refreshed = (await listBookings({ eventId: String(bRow.event_id) })).find((b) => b.id === params.bookingId);
    if (refreshed) {
      await evaluateCommissionForBookingTx(refreshed);
    }
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    await recordOpsEvent({
      category: "PAYMENT_FAILURE",
      severity: "CRITICAL",
      message: err instanceof Error ? err.message : "Ticket issuance failed after payment verification",
      metadata: { bookingId: params.bookingId, providerPaymentId: params.providerPaymentId }
    });
    throw err;
  } finally {
    client.release();
  }
}

export async function confirmMembershipFromVerifiedPayment(params: {
  membershipId: string;
  providerPaymentId: string;
}): Promise<void> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const m = store.memberships.find((x) => x.id === params.membershipId);
    if (!m) throw new Error("Membership not found.");
    if (m.status === "ACTIVE") return;
    if (m.status === "REJECTED" && m.revokedReason) {
      throw new Error("Cannot activate revoked membership.");
    }
    const plan = store.membershipPlans.find((p) => p.id === m.planId);
    const now = new Date();
    const exp = new Date(now.getTime() + (plan?.durationDays ?? 30) * 86_400_000);
    m.status = "ACTIVE";
    m.startsAt = now.toISOString();
    m.expiresAt = exp.toISOString();
    m.upiTxRef = m.upiTxRef ?? params.providerPaymentId;
    m.revokedAt = null;
    m.revokedReason = null;
    return;
  }

  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    `UPDATE memberships m
     SET status = 'ACTIVE',
         starts_at = COALESCE(m.starts_at, NOW()),
         expires_at = COALESCE(m.expires_at, NOW() + (mp.duration_days || ' days')::interval),
         upi_tx_ref = COALESCE(m.upi_tx_ref, $2),
         revoked_at = NULL,
         revoked_reason = NULL
     FROM membership_plans mp
     WHERE m.id = $1 AND mp.id = m.plan_id AND m.status <> 'ACTIVE'
     RETURNING m.id`,
    [params.membershipId, params.providerPaymentId]
  );
  if ((res.rowCount ?? 0) === 0) {
    const check = await pool.query("SELECT id FROM memberships WHERE id = $1 LIMIT 1", [params.membershipId]);
    if (check.rowCount === 0) throw new Error("Membership not found.");
  }
}

export async function revokeMembershipFromRefundWebhook(membershipId: string, reason: string): Promise<void> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const m = store.memberships.find((x) => x.id === membershipId);
    if (m) {
      m.status = "REJECTED";
      m.revokedAt = new Date().toISOString();
      m.revokedReason = reason;
    }
    return;
  }
  await ensureSchemaBootstrapped(pool);
  await pool.query(
    `UPDATE memberships SET status = 'REJECTED', revoked_at = NOW(), revoked_reason = $2 WHERE id = $1`,
    [membershipId, reason]
  );
}

export async function processRawPaymentWebhook(params: {
  provider: "DIRECT_UPI";
  rawBody: string;
  signatureHeader: string | null;
  eventIdHeader?: string | null;
}): Promise<{ ok: true; status: "PROCESSED" | "DUPLICATE_IGNORED"; eventId: string }> {
  const secret = getWebhookSecret();
  if (!secret || !verifyRawWebhookSignature(params.rawBody, params.signatureHeader, secret)) {
    await recordOpsEvent({
      category: "PAYMENT_FAILURE",
      severity: "CRITICAL",
      message: `Webhook signature verification failed for ${params.provider}`,
      metadata: { hasSecret: Boolean(secret) }
    });
    throw new Error("Invalid webhook signature.");
  }

  let parsed: {
    id?: string;
    event?: string;
    payload?: {
      payment?: {
        entity?: {
          id?: string;
          order_id?: string;
          amount?: number;
          currency?: string;
          status?: string;
          notes?: Record<string, string>;
        };
      };
    };
    orderRef?: string;
    providerOrderId?: string;
    providerPaymentId?: string;
    amountInr?: number;
    currency?: string;
  };
  try {
    parsed = JSON.parse(params.rawBody);
  } catch {
    throw new Error("Malformed webhook JSON payload.");
  }

  const payloadHash = crypto.createHash("sha256").update(params.rawBody, "utf8").digest("hex");
  const eventId = params.eventIdHeader?.trim() || parsed.id?.trim() || `evt_${payloadHash.slice(0, 20)}`;
  const eventType = parsed.event?.trim() || "payment.captured";
  const entity = parsed.payload?.payment?.entity;
  const providerOrderId = entity?.order_id || parsed.providerOrderId || null;
  const providerPaymentId = entity?.id || parsed.providerPaymentId || `wh_${eventId}`;
  const currency = (entity?.currency || parsed.currency || "INR").toUpperCase();
  // Amounts are compared exactly. Paise that do not form whole rupees are a
  // mismatch against an INR-integer order, never rounded into a match.
  const amountInr =
    typeof entity?.amount === "number"
      ? entity.amount / 100
      : typeof parsed.amountInr === "number"
      ? parsed.amountInr
      : null;

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    if (store.webhookEvents.some((w) => w.provider === params.provider && w.eventId === eventId)) {
      return { ok: true, status: "DUPLICATE_IGNORED", eventId };
    }
    store.webhookEvents.unshift({
      id: `whk_${crypto.randomUUID().slice(0, 12)}`,
      provider: params.provider,
      eventId,
      eventType,
      signatureValid: true,
      payloadHash,
      status: "PROCESSED",
      createdAt: new Date().toISOString()
    });
    const order = store.paymentOrders.find(
      (o) =>
        (providerOrderId && o.providerOrderId === providerOrderId) ||
        (parsed.orderRef && o.orderRef === parsed.orderRef)
    );
    if (order) {
      if (currency !== "INR") throw new Error("Currency mismatch.");
      if (amountInr !== null && amountInr !== order.amountInr) {
        throw new Error(`Amount mismatch: expected ₹${order.amountInr}, got ₹${amountInr}.`);
      }
      if (eventType === "payment.captured") {
        // Phase 1 rule: only the organiser, after seeing the credit in their own
        // bank account, can confirm a Direct UPI payment. A webhook is recorded
        // for the organiser's inbox but never issues tickets or activates access.
        order.providerPaymentId = providerPaymentId;
        order.signatureVerified = true;
        order.updatedAt = new Date().toISOString();
        await recordOpsEvent({
          category: "WEBHOOK_BACKLOG",
          severity: "INFO",
          message: "Payment webhook capture recorded; Direct UPI requires organiser verification in the payment inbox.",
          metadata: { eventId, orderRef: order.orderRef, providerPaymentId, amountInr }
        });
      } else if (eventType === "payment.failed") {
        order.status = "FAILED";
        order.updatedAt = new Date().toISOString();
      } else if (eventType === "payment.refunded") {
        order.status = "REFUNDED";
        order.updatedAt = new Date().toISOString();
        if (order.bookingId) {
          await reverseCommissionForBookingTx(order.bookingId, "Payment gateway refund webhook");
        }
        if (order.membershipId) {
          await revokeMembershipFromRefundWebhook(order.membershipId, "Payment gateway refund webhook");
        }
      }
    }
    return { ok: true, status: "PROCESSED", eventId };
  }

  await ensureSchemaBootstrapped(pool);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const whIns = await client.query(
      `INSERT INTO webhook_events (id, provider, event_id, event_type, signature_valid, payload_hash, status, processed_at)
       VALUES ($1,$2,$3,$4,TRUE,$5,'PROCESSED',NOW())
       ON CONFLICT (provider, event_id) DO NOTHING
       RETURNING id`,
      [`whk_${crypto.randomUUID().slice(0, 12)}`, params.provider, eventId, eventType, payloadHash]
    );
    if ((whIns.rowCount ?? 0) === 0) {
      await client.query("COMMIT");
      return { ok: true, status: "DUPLICATE_IGNORED", eventId };
    }

    const orderRes = await client.query(
      `SELECT * FROM payment_orders
       WHERE ($1::text IS NOT NULL AND provider_order_id = $1)
          OR ($2::text IS NOT NULL AND order_ref = $2)
       FOR UPDATE`,
      [providerOrderId, parsed.orderRef ?? null]
    );

    if ((orderRes.rowCount ?? 0) > 0) {
      const ord = orderRes.rows[0];
      if (currency !== String(ord.currency || "INR")) {
        throw new Error(`Currency mismatch: expected ${String(ord.currency)}, got ${currency}.`);
      }
      if (amountInr !== null && amountInr !== Number(ord.amount_inr)) {
        throw new Error(`Amount mismatch: expected ₹${Number(ord.amount_inr)}, got ₹${amountInr}.`);
      }

      if (eventType === "payment.captured") {
        // Phase 1 rule: recorded for the organiser's inbox only. The order status is
        // left unchanged and no booking or membership is confirmed here.
        await client.query(
          `UPDATE payment_orders
           SET provider_payment_id = $2, signature_verified = TRUE, updated_at = NOW()
           WHERE id = $1`,
          [String(ord.id), providerPaymentId]
        );
        await client.query("COMMIT");
        await recordAuditLog({
          actorUserId: null,
          actorEmail: `webhook:${params.provider}`,
          actorRole: "system",
          action: "PAYMENT_WEBHOOK_RECORDED_REQUIRES_ORGANISER_VERIFICATION",
          targetType: "payment_order",
          targetId: String(ord.id),
          afterJson: { eventId, providerPaymentId, amountInr }
        });
        return { ok: true, status: "PROCESSED", eventId };
      } else if (eventType === "payment.failed") {
        await client.query(
          `UPDATE payment_orders SET status = 'FAILED', updated_at = NOW() WHERE id = $1`,
          [String(ord.id)]
        );
      } else if (eventType === "payment.refunded") {
        await client.query(
          `UPDATE payment_orders SET status = 'REFUNDED', updated_at = NOW() WHERE id = $1`,
          [String(ord.id)]
        );
        if (ord.booking_id) {
          await reverseCommissionForBookingTx(String(ord.booking_id), "Payment gateway refund webhook");
        }
        if (ord.membership_id) {
          await revokeMembershipFromRefundWebhook(String(ord.membership_id), "Payment gateway refund webhook");
        }
      }
    }
    await client.query("COMMIT");
    return { ok: true, status: "PROCESSED", eventId };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    await recordOpsEvent({
      category: "PAYMENT_FAILURE",
      severity: "ERROR",
      message: err instanceof Error ? err.message : "Webhook processing failed",
      metadata: { eventId, eventType }
    });
    throw err;
  } finally {
    client.release();
  }
}
