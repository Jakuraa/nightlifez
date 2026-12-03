import crypto from "node:crypto";
import { buildUpiPaymentUri, type PaymentOrderRecord, type TicketPass } from "@nightlifez/shared";
import { signQrPayload } from "./auth.ts";
import { recordAuditLog } from "./authStore.ts";
import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import { getPool } from "./db.ts";
import { evaluateCommissionForBookingTx, reverseCommissionForBookingTx } from "./growthEngineService.ts";
import { getMemoryStore } from "./memoryStore.ts";
import { recordOpsEvent } from "./opsService.ts";
import { getPublicOrganiserPaymentInfo } from "./organiserPaymentService.ts";
import { listBookings } from "./repository.ts";
import { isDemoMode, isProductionRuntime } from "./runtimeEnv.ts";

function mapPaymentOrderRow(r: Record<string, unknown>): PaymentOrderRecord {
  return {
    id: String(r.id),
    bookingId: r.booking_id ? String(r.booking_id) : null,
    membershipId: r.membership_id ? String(r.membership_id) : null,
    orderRef: String(r.order_ref),
    provider: String(r.provider) as PaymentOrderRecord["provider"],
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

export function isRazorpayConfigured(): boolean {
  if (isDemoMode()) return false;
  return Boolean(process.env.RAZORPAY_KEY_ID?.trim() && process.env.RAZORPAY_KEY_SECRET?.trim());
}

export function getWebhookSecret(): string | null {
  const secret = (process.env.RAZORPAY_WEBHOOK_SECRET || process.env.PAYMENT_WEBHOOK_SECRET || "").trim();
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
  gatewayProvider: "RAZORPAY" | "DEMO_SANDBOX" | "NONE";
  gatewayConfigured: boolean;
  webhookSecretConfigured: boolean;
  directUpiConfigured: boolean;
  directUpiValidVpa: boolean;
  verificationModel: "GATEWAY_VERIFIED" | "MANUAL_UTR_REVIEW" | "DEMO_SANDBOX" | "UNAVAILABLE";
  checkoutAvailable: boolean;
  warnings: string[];
}

export async function getPaymentReadinessStatus(organizationId?: string): Promise<PaymentReadinessReport> {
  const demo = isDemoMode();
  const prod = isProductionRuntime();
  const gatewayConfigured = isRazorpayConfigured();
  const webhookSecretConfigured = Boolean(getWebhookSecret());
  const warnings: string[] = [];

  let directUpiConfigured = false;
  let directUpiValidVpa = false;
  if (organizationId) {
    const info = await getPublicOrganiserPaymentInfo(organizationId);
    directUpiConfigured = Boolean(info.upiEnabled && info.upiId && info.payeeDisplayName);
    directUpiValidVpa = Boolean(
      info.upiEnabled && info.upiId && /^[a-z0-9.\-_]{2,256}@[a-z]{2,64}$/i.test(info.upiId.trim())
    );
  }

  if (demo) {
    return {
      environment: "demo",
      gatewayProvider: "DEMO_SANDBOX",
      gatewayConfigured: false,
      webhookSecretConfigured,
      directUpiConfigured,
      directUpiValidVpa,
      verificationModel: "DEMO_SANDBOX",
      checkoutAvailable: true,
      warnings
    };
  }

  if (!gatewayConfigured) {
    warnings.push("Online gateway (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) is not configured.");
  }
  if (gatewayConfigured && !webhookSecretConfigured) {
    warnings.push("Payment webhook signing secret (RAZORPAY_WEBHOOK_SECRET / PAYMENT_WEBHOOK_SECRET) is missing.");
  }
  if (organizationId && !directUpiConfigured) {
    warnings.push("Organiser direct UPI collection is not enabled for this organization.");
  }
  if (directUpiConfigured && !directUpiValidVpa) {
    warnings.push("Organiser UPI VPA format failed strict validation.");
  }

  const gatewayReady = gatewayConfigured && webhookSecretConfigured;
  const directUpiReady = directUpiConfigured && directUpiValidVpa;
  const verificationModel: PaymentReadinessReport["verificationModel"] = gatewayReady
    ? "GATEWAY_VERIFIED"
    : directUpiReady
      ? "MANUAL_UTR_REVIEW"
      : "UNAVAILABLE";

  return {
    environment: prod ? "production" : "preview",
    gatewayProvider: gatewayReady ? "RAZORPAY" : "NONE",
    gatewayConfigured,
    webhookSecretConfigured,
    directUpiConfigured,
    directUpiValidVpa,
    verificationModel,
    checkoutAvailable: gatewayReady || directUpiReady,
    warnings
  };
}

export async function createServerPaymentOrder(params: {
  bookingId?: string | null;
  membershipId?: string | null;
  organizationId: string;
  referenceCode: string;
  amountInr: number;
  preferredProvider?: "RAZORPAY" | "DIRECT_UPI" | "DEMO_SANDBOX";
}): Promise<PaymentOrderRecord> {
  if (params.amountInr < 0) throw new Error("Invalid negative payment amount.");

  let provider: PaymentOrderRecord["provider"] = params.preferredProvider ?? "DIRECT_UPI";
  if (isDemoMode()) {
    provider = "DEMO_SANDBOX";
  } else if (provider === "DEMO_SANDBOX") {
    throw new Error("DEMO_SANDBOX payment orders are strictly forbidden outside isolated DEMO mode.");
  } else if (provider === "RAZORPAY" && !isRazorpayConfigured()) {
    throw new Error("Razorpay is not configured on this server.");
  }

  const orderId = `ord_${crypto.randomUUID().slice(0, 12)}`;
  const orderRef = `NLZ-ORD-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  const nowIso = new Date().toISOString();
  const expiresAtIso = new Date(Date.now() + 30 * 60 * 1000).toISOString();

  let providerOrderId: string | null = null;
  let upiIntentUri: string | null = null;

  if (provider === "RAZORPAY") {
    const keyId = process.env.RAZORPAY_KEY_ID!.trim();
    const keySecret = process.env.RAZORPAY_KEY_SECRET!.trim();
    const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
    const res = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        amount: Math.round(params.amountInr * 100),
        currency: "INR",
        receipt: params.referenceCode,
        notes: {
          bookingId: params.bookingId ?? "",
          membershipId: params.membershipId ?? "",
          orderRef
        }
      }),
      signal: AbortSignal.timeout(10_000)
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => "");
      await recordOpsEvent({
        category: "PAYMENT_FAILURE",
        severity: "ERROR",
        message: `Razorpay order creation failed (${res.status})`,
        metadata: { referenceCode: params.referenceCode, detail: txt.slice(0, 160) }
      });
      throw new Error(`Payment gateway order creation failed (${res.status}).`);
    }
    const rzp = (await res.json()) as { id: string };
    providerOrderId = rzp.id;
  } else if (provider === "DIRECT_UPI") {
    const upiInfo = await getPublicOrganiserPaymentInfo(params.organizationId);
    if (isProductionRuntime() && (!upiInfo.upiEnabled || !upiInfo.upiId || !upiInfo.payeeDisplayName)) {
      throw new Error("Organiser direct UPI is not configured on this organization.");
    }
    if (upiInfo.upiEnabled && upiInfo.upiId && upiInfo.payeeDisplayName) {
      upiIntentUri = buildUpiPaymentUri({
        upiId: upiInfo.upiId,
        payeeName: upiInfo.payeeDisplayName,
        amountInr: params.amountInr,
        referenceCode: params.referenceCode,
        note: `nightlifez ${params.referenceCode}`
      });
    }
  } else {
    providerOrderId = `demo_ord_${crypto.randomBytes(6).toString("hex")}`;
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
    if (booking.status === "CONFIRMED_DEMO" && booking.paymentStatus === "CONFIRMED") {
      return; // Idempotent already confirmed
    }
    if (booking.status === "CANCELLED" || booking.status === "REFUNDED" || booking.status === "EXPIRED") {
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
    booking.status = "CONFIRMED_DEMO";
    booking.paymentStatus = "CONFIRMED";
    booking.paymentRef = params.providerPaymentId;
    booking.paymentVerifiedAt = nowIso;
    booking.paymentVerifiedBy = params.verifiedBy;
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
    if (currentStatus === "CONFIRMED_DEMO" && String(bRow.payment_status) === "CONFIRMED") {
      await client.query("COMMIT");
      return; // Idempotent
    }
    if (currentStatus === "CANCELLED" || currentStatus === "REFUNDED" || currentStatus === "EXPIRED") {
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

    await client.query(
      `UPDATE bookings
       SET status = 'CONFIRMED_DEMO', payment_status = 'CONFIRMED',
           payment_ref = $2, payment_verified_at = $3, payment_verified_by = $4
       WHERE id = $1`,
      [params.bookingId, params.providerPaymentId, nowIso, params.verifiedBy]
    );
    await client.query(
      `INSERT INTO payment_records (id, booking_id, provider, mode, amount_inr, state, transaction_ref, created_at)
       VALUES ($1,$2,$3,$4,$5,'CONFIRMED',$6,$7)`,
      [
        `pay_${crypto.randomUUID().slice(0, 10)}`,
        params.bookingId,
        params.providerLabel,
        isDemoMode() ? "DEMO_NO_CHARGE" : "VERIFIED_GATEWAY",
        Number(bRow.total_inr),
        params.providerPaymentId,
        nowIso
      ]
    );
    await client.query("COMMIT");

    const refreshed = (await listBookings({ eventId: String(bRow.event_id) })).find((b) => b.id === params.bookingId);
    if (refreshed) {
      await evaluateCommissionForBookingTx(refreshed);
    }
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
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
  provider: "RAZORPAY" | "DIRECT_UPI";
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
  const amountInr =
    typeof entity?.amount === "number"
      ? Math.round(entity.amount / 100)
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
        order.status = "CAPTURED";
        order.providerPaymentId = providerPaymentId;
        order.signatureVerified = true;
        order.updatedAt = new Date().toISOString();
        if (order.bookingId) {
          await confirmBookingFromVerifiedPayment({
            bookingId: order.bookingId,
            providerPaymentId,
            providerLabel: params.provider,
            verifiedBy: `webhook:${params.provider}`
          });
        }
        if (order.membershipId) {
          await confirmMembershipFromVerifiedPayment({
            membershipId: order.membershipId,
            providerPaymentId
          });
        }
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
        await client.query(
          `UPDATE payment_orders
           SET status = 'CAPTURED', provider_payment_id = $2, signature_verified = TRUE, updated_at = NOW()
           WHERE id = $1`,
          [String(ord.id), providerPaymentId]
        );
        await client.query("COMMIT");
        if (ord.booking_id) {
          await confirmBookingFromVerifiedPayment({
            bookingId: String(ord.booking_id),
            providerPaymentId,
            providerLabel: params.provider,
            verifiedBy: `webhook:${params.provider}`
          });
        }
        if (ord.membership_id) {
          await confirmMembershipFromVerifiedPayment({
            membershipId: String(ord.membership_id),
            providerPaymentId
          });
        }
        await recordAuditLog({
          actorUserId: null,
          actorEmail: `webhook:${params.provider}`,
          actorRole: "system",
          action: "PAYMENT_WEBHOOK_CAPTURED",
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
