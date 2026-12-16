import crypto from "node:crypto";
import { normalizePhoneNumber, type BookingRecord, type CommunicationOutboxRecord } from "@nightlifez/shared";
import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import { getWhatsAppMessagingConfig } from "./crmCommsService.ts";
import { getPool } from "./db.ts";
import { getMemoryStore } from "./memoryStore.ts";
import { recordOpsEvent } from "./opsService.ts";
import { loadBookingForPasses, passPdfFileName, renderBookingPassesPdf } from "./passPdfService.ts";
import {
  classifyProviderResponse,
  markProviderAttempt,
  outboxCallbackData,
  recoverStaleOutboxSends,
  UNCERTAIN_REASON,
  type StaleRecoveryResult
} from "./outboxRecovery.ts";
import { isProductionRuntime } from "./runtimeEnv.ts";
import { checkoutRecipientForBooking, onPassDeliveryOutcome } from "./waCommerce/checkoutSync.ts";
import { isCommerceContactAllowed } from "./waCommerce/policy.ts";

/** Test seam: replace the PDF renderer (e.g. to simulate a rendering failure). Null restores it. */
let renderPasses: typeof renderBookingPassesPdf = renderBookingPassesPdf;
export function setPassRendererForTests(fn: typeof renderBookingPassesPdf | null): void {
  renderPasses = fn ?? renderBookingPassesPdf;
}

/**
 * WhatsApp delivery of the PDF pass, as a row in the existing
 * communication_outbox (message_kind = 'PASS_DOCUMENT').
 *
 * - Enqueued only after the organiser's payment verification committed
 *   (verifyOrganiserUpiPaymentDetailed -> APPROVED). Never from a UTR,
 *   screenshot, chat message or payment redirect.
 * - One row per booking: idempotency_key 'pass-delivery:<booking id>' is
 *   UNIQUE, so repeated approvals, webhooks or retries cannot queue a second send.
 * - A dispatcher must claim the row (QUEUED/FAILED -> SENDING) in one guarded
 *   UPDATE before calling Meta, so two workers can never send the same pass.
 *   provider_attempted_at is written before the request to Meta. A definite
 *   rejection (4xx) is FAILED and retried; anything that may have been accepted
 *   (timeout, 5xx, crash after the call) is UNCERTAIN and never resent
 *   automatically (outboxRecovery.ts): at most once, and always visible.
 * - Always an approved UTILITY template with a DOCUMENT header. Never a
 *   free-form document, which Meta rejects outside the 24-hour window.
 */

export const PASS_DOCUMENT_KIND = "PASS_DOCUMENT";
export const PASS_DELIVERY_MAX_ATTEMPTS = 3;

export function isPassDeliveryEnabled(): boolean {
  return process.env.WHATSAPP_PASS_DELIVERY_ENABLED?.trim().toLowerCase() === "true";
}

export function passDeliveryIdempotencyKey(bookingId: string): string {
  return `pass-delivery:${bookingId}`;
}

export function getPassTemplateConfig(): { name: string | null; language: string } {
  return {
    name: process.env.WHATSAPP_PASS_TEMPLATE_NAME?.trim() || null,
    language: process.env.WHATSAPP_PASS_TEMPLATE_LANGUAGE?.trim() || "en"
  };
}

export const PASS_TEMPLATE_MISSING_REASON =
  "Launch blocker: WHATSAPP_PASS_TEMPLATE_NAME is not set. Pass delivery needs a Meta-approved UTILITY template with a DOCUMENT header.";

type DeliveryStatus = CommunicationOutboxRecord["status"] | "SKIPPED";

export interface PassDeliveryResult {
  outboxId: string | null;
  status: DeliveryStatus;
  reason: string | null;
}

function firstName(name: string): string {
  return name.trim().split(/\s+/)[0]?.slice(0, 40) || "there";
}

function retryAt(attempt: number): string {
  return new Date(Date.now() + attempt * 5 * 60 * 1000).toISOString();
}

/** Never echo provider payloads verbatim: keep the code and title only. */
function metaErrorSummary(status: number, body: unknown): string {
  const err = (body as { error?: { code?: number; error_subcode?: number; message?: string } } | null)?.error;
  const parts = [`Meta HTTP ${status}`];
  if (err?.code) parts.push(`code ${err.code}${err.error_subcode ? `/${err.error_subcode}` : ""}`);
  if (err?.message) parts.push(String(err.message).replace(/[A-Za-z0-9_-]{40,}/g, "[redacted]").slice(0, 140));
  return parts.join(": ");
}

/**
 * Queue the pass for WhatsApp delivery. Idempotent per booking. Returns the
 * existing row when the booking was already queued.
 */
export async function enqueuePassDelivery(booking: BookingRecord): Promise<PassDeliveryResult> {
  if (!booking.organizationId) {
    return { outboxId: null, status: "SKIPPED", reason: "Booking has no organisation; pass delivery is organisation-scoped." };
  }
  // Catalog checkouts may only know the customer's business-scoped user ID (WhatsApp username users).
  const checkoutRecipient = await checkoutRecipientForBooking(booking.id);
  let phone: string | null = null;
  try {
    phone = normalizePhoneNumber(booking.attendeePhone || checkoutRecipient?.phone || "");
  } catch {
    phone = null;
  }
  const recipientUserId = checkoutRecipient?.userId ?? null;
  if (!phone && !recipientUserId) {
    return { outboxId: null, status: "SKIPPED", reason: "Booking has no valid WhatsApp number." };
  }
  const contactKeys = [phone, recipientUserId].filter(Boolean) as string[];

  const idempotencyKey = passDeliveryIdempotencyKey(booking.id);
  const pool = getPool();
  const nowIso = new Date().toISOString();

  const optedOut = pool
    ? ((
        await pool.query(
          "SELECT 1 FROM communication_consents WHERE organization_id = $1 AND phone = ANY($2::text[]) AND purpose = 'TRANSACTIONAL' AND status = 'OPTED_OUT' LIMIT 1",
          [booking.organizationId, contactKeys]
        )
      ).rowCount ?? 0) > 0
    : getMemoryStore().communicationConsents.some(
        (c) => c.organizationId === booking.organizationId && contactKeys.includes(c.phone) && c.purpose === "TRANSACTIONAL" && c.status === "OPTED_OUT"
      );
  // Preview/test runs of the catalog checkout never message anyone off the allowlist.
  const allowlistBlocked = Boolean(checkoutRecipient) && !isCommerceContactAllowed({ userId: recipientUserId, phone });
  const suppressedReason = optedOut
    ? "Suppressed: recipient opted out of transactional WhatsApp messages."
    : allowlistBlocked
      ? "Suppressed: recipient is not on WHATSAPP_COMMERCE_TEST_ALLOWLIST."
      : null;

  const item: CommunicationOutboxRecord = {
    id: `out_${crypto.randomUUID().slice(0, 10)}`,
    organizationId: booking.organizationId,
    eventId: booking.eventId,
    campaignId: null,
    templateId: null,
    recipientPhone: phone ?? "",
    recipientUserId,
    recipientName: booking.attendeeName,
    purpose: "TRANSACTIONAL",
    renderedBody: `PDF pass for booking ${booking.referenceCode}`,
    variables: {
      "1": firstName(booking.attendeeName),
      "2": booking.eventTitle.slice(0, 60),
      "3": booking.referenceCode
    },
    idempotencyKey,
    status: suppressedReason ? "SUPPRESSED" : "QUEUED",
    provider: getWhatsAppMessagingConfig().configured ? "whatsapp" : "sandbox_mock",
    providerMessageId: null,
    attemptCount: 0,
    nextRetryAt: null,
    scheduledFor: null,
    timezone: "Asia/Kolkata",
    failureReason: suppressedReason,
    sentAt: null,
    deliveredAt: null,
    createdBy: "system:pass-delivery",
    createdAt: nowIso,
    bookingId: booking.id,
    messageKind: PASS_DOCUMENT_KIND
  };

  if (!pool) {
    const store = getMemoryStore();
    const existing = store.communicationOutbox.find((m) => m.idempotencyKey === idempotencyKey);
    if (existing) return { outboxId: existing.id, status: existing.status, reason: existing.failureReason };
    store.communicationOutbox.unshift(item);
    return { outboxId: item.id, status: item.status, reason: item.failureReason };
  }

  await ensureSchemaBootstrapped(pool);
  const inserted = await pool.query(
    `INSERT INTO communication_outbox
       (id, organization_id, event_id, recipient_phone, recipient_name, purpose, rendered_body, variables_json,
        idempotency_key, status, provider, timezone, failure_reason, created_by, created_at, booking_id, message_kind, recipient_user_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     ON CONFLICT (idempotency_key) DO NOTHING
     RETURNING id, status, failure_reason`,
    [
      item.id,
      item.organizationId,
      item.eventId,
      item.recipientPhone,
      item.recipientName,
      item.purpose,
      item.renderedBody,
      JSON.stringify(item.variables),
      item.idempotencyKey,
      item.status,
      item.provider,
      item.timezone,
      item.failureReason,
      item.createdBy,
      item.createdAt,
      item.bookingId,
      PASS_DOCUMENT_KIND,
      recipientUserId
    ]
  );
  const row =
    inserted.rows[0] ??
    (await pool.query("SELECT id, status, failure_reason FROM communication_outbox WHERE idempotency_key = $1", [idempotencyKey]))
      .rows[0];
  return {
    outboxId: row ? String(row.id) : null,
    status: (row?.status as DeliveryStatus) ?? "SKIPPED",
    reason: row?.failure_reason ? String(row.failure_reason) : null
  };
}

interface ClaimedRow {
  id: string;
  bookingId: string;
  recipientPhone: string;
  recipientUserId: string | null;
  variables: Record<string, string>;
  attemptCount: number;
}

/** QUEUED/FAILED -> SENDING in one guarded write: exactly one dispatcher wins. */
async function claimForSend(outboxId: string): Promise<ClaimedRow | null> {
  const pool = getPool();
  if (!pool) {
    const m = getMemoryStore().communicationOutbox.find((x) => x.id === outboxId);
    if (!m || m.messageKind !== PASS_DOCUMENT_KIND || !m.bookingId) return null;
    if (!(m.status === "QUEUED" || (m.status === "FAILED" && m.attemptCount < PASS_DELIVERY_MAX_ATTEMPTS))) return null;
    m.status = "SENDING";
    m.attemptCount += 1;
    return {
      id: m.id,
      bookingId: m.bookingId,
      recipientPhone: m.recipientPhone,
      recipientUserId: m.recipientUserId ?? null,
      variables: m.variables,
      attemptCount: m.attemptCount
    };
  }
  const res = await pool.query(
    `UPDATE communication_outbox
        SET status = 'SENDING', attempt_count = attempt_count + 1, failure_reason = NULL,
            send_started_at = NOW(), provider_attempted_at = NULL
      WHERE id = $1
        AND message_kind = 'PASS_DOCUMENT'
        AND booking_id IS NOT NULL
        AND (status = 'QUEUED' OR (status = 'FAILED' AND attempt_count < $2))
      RETURNING id, booking_id, recipient_phone, recipient_user_id, variables_json, attempt_count`,
    [outboxId, PASS_DELIVERY_MAX_ATTEMPTS]
  );
  const r = res.rows[0];
  if (!r) return null;
  return {
    id: String(r.id),
    bookingId: String(r.booking_id),
    recipientPhone: String(r.recipient_phone ?? ""),
    recipientUserId: r.recipient_user_id ? String(r.recipient_user_id) : null,
    variables: (r.variables_json as Record<string, string>) ?? {},
    attemptCount: Number(r.attempt_count)
  };
}

async function finish(
  claimed: ClaimedRow,
  outcome: { status: CommunicationOutboxRecord["status"]; provider: string; providerMessageId: string | null; reason: string | null }
): Promise<void> {
  const sentAt = outcome.status === "SENT" || outcome.status === "SIMULATED_SANDBOX" ? new Date().toISOString() : null;
  const nextRetryAt =
    outcome.status === "FAILED" && claimed.attemptCount < PASS_DELIVERY_MAX_ATTEMPTS ? retryAt(claimed.attemptCount) : null;
  const pool = getPool();
  if (!pool) {
    const m = getMemoryStore().communicationOutbox.find((x) => x.id === claimed.id);
    if (!m) return;
    m.status = outcome.status;
    m.provider = outcome.provider;
    m.providerMessageId = outcome.providerMessageId;
    m.failureReason = outcome.reason;
    m.nextRetryAt = nextRetryAt;
    if (sentAt) m.sentAt = sentAt;
    return;
  }
  // A provider-accepted send must be recorded: retry the write a few times before giving up
  // (the row then stays SENDING and becomes UNCERTAIN, reconciled by Meta's status webhook).
  const attempts = outcome.status === "SENT" ? 3 : 1;
  for (let i = 1; ; i++) {
    try {
      await pool.query(
        `UPDATE communication_outbox
            SET status = $2, provider = $3, provider_message_id = $4, failure_reason = $5,
                next_retry_at = $6, sent_at = COALESCE($7, sent_at)
          WHERE id = $1 AND status = 'SENDING'`,
        [claimed.id, outcome.status, outcome.provider, outcome.providerMessageId, outcome.reason, nextRetryAt, sentAt]
      );
      return;
    } catch (err) {
      if (i >= attempts) throw err;
      await new Promise((r) => setTimeout(r, 100 * i));
    }
  }
}

type SendOutcome =
  | { outcome: "ACCEPTED"; providerMessageId: string }
  | { outcome: "REJECTED" | "UNCERTAIN"; reason: string; providerCalled: boolean };

async function sendPassDocument(
  claimed: ClaimedRow,
  pdf: Uint8Array,
  fileName: string,
  template: { name: string; language: string }
): Promise<SendOutcome> {
  const cfg = getWhatsAppMessagingConfig();
  const graph = `https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}`;

  // Uploading media sends nothing to the customer, so any failure here is safe to retry.
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", "application/pdf");
  form.append("file", new Blob([new Uint8Array(pdf)], { type: "application/pdf" }), fileName);
  let mediaId: string | undefined;
  try {
    const upload = await fetch(`${graph}/media`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.accessToken}` },
      body: form
    });
    const uploaded = (await upload.json().catch(() => null)) as { id?: string } | null;
    mediaId = uploaded?.id;
    if (!upload.ok || !mediaId) {
      return { outcome: "REJECTED", providerCalled: false, reason: `Media upload failed (${metaErrorSummary(upload.status, uploaded)})` };
    }
  } catch (err) {
    return { outcome: "REJECTED", providerCalled: false, reason: `Media upload error: ${err instanceof Error ? err.message.slice(0, 120) : "unknown"}` };
  }

  // From here on Meta may deliver the message: record the attempt first, or don't send at all.
  await markProviderAttempt(claimed.id);
  const bodyParams = ["1", "2", "3"].map((k) => ({ type: "text", text: claimed.variables[k] ?? "" }));
  let httpStatus: number | null = null;
  let sent: unknown = null;
  try {
    const send = await fetch(`${graph}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        ...(claimed.recipientPhone
          ? { to: claimed.recipientPhone.replace(/^\+/, "") }
          : { recipient: claimed.recipientUserId }),
        type: "template",
        biz_opaque_callback_data: outboxCallbackData(claimed.id),
        template: {
          name: template.name,
          language: { code: template.language },
          components: [
            { type: "header", parameters: [{ type: "document", document: { id: mediaId, filename: fileName } }] },
            { type: "body", parameters: bodyParams }
          ]
        }
      })
    });
    httpStatus = send.status;
    sent = await send.json().catch(() => null);
  } catch (err) {
    return { outcome: "UNCERTAIN", providerCalled: true, reason: `No answer from WhatsApp (${err instanceof Error ? err.message.slice(0, 120) : "unknown"}). ${UNCERTAIN_REASON}` };
  }
  const outcome = classifyProviderResponse(httpStatus, sent);
  if (outcome === "ACCEPTED") {
    return { outcome, providerMessageId: String((sent as { messages: Array<{ id: string }> }).messages[0]!.id) };
  }
  const summary = metaErrorSummary(httpStatus ?? 0, sent);
  return outcome === "REJECTED"
    ? { outcome, providerCalled: true, reason: `Template send failed (${summary})` }
    : { outcome, providerCalled: true, reason: `Template send outcome unknown (${summary}). ${UNCERTAIN_REASON}` };
}

/**
 * Send one queued pass delivery. Safe to call repeatedly and concurrently:
 * only the caller that claims the row sends; everyone else gets SKIPPED.
 */
export async function dispatchPassDelivery(outboxId: string): Promise<PassDeliveryResult> {
  const claimed = await claimForSend(outboxId);
  if (!claimed) return { outboxId, status: "SKIPPED", reason: "Not claimable (already sent, in flight, suppressed or out of attempts)." };
  const result = await dispatchClaimed(outboxId, claimed);
  await onPassDeliveryOutcome(claimed.bookingId, outboxId, result.status);
  return result;
}

async function dispatchClaimed(outboxId: string, claimed: ClaimedRow): Promise<PassDeliveryResult> {
  let providerAccepted: string | null = null;
  try {
    const rendered = await renderPasses(claimed.bookingId);
    if (!rendered.ok) {
      const reason =
        rendered.reason === "GONE"
          ? "Not sent: booking was cancelled or refunded."
          : rendered.reason === "NOT_READY"
            ? "Not sent: payment is not verified."
            : "Not sent: booking not found.";
      await finish(claimed, { status: "SUPPRESSED", provider: "whatsapp", providerMessageId: null, reason });
      return { outboxId, status: "SUPPRESSED", reason };
    }

    const cfg = getWhatsAppMessagingConfig();
    const template = getPassTemplateConfig();
    if (!cfg.configured) {
      if (isProductionRuntime()) {
        const reason = "WhatsApp Cloud API is not configured (WHATSAPP_ENABLED, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_ACCESS_TOKEN).";
        await finish(claimed, { status: "FAILED", provider: "whatsapp", providerMessageId: null, reason });
        return { outboxId, status: "FAILED", reason };
      }
      // Local and preview runs without Meta credentials: record a clearly simulated send.
      const mockId = `mock_wa_${crypto.randomUUID().slice(0, 10)}`;
      await finish(claimed, { status: "SIMULATED_SANDBOX", provider: "sandbox_mock", providerMessageId: mockId, reason: null });
      return { outboxId, status: "SIMULATED_SANDBOX", reason: null };
    }
    if (!template.name) {
      await finish(claimed, { status: "FAILED", provider: "whatsapp", providerMessageId: null, reason: PASS_TEMPLATE_MISSING_REASON });
      await recordOpsEvent({ category: "WEBHOOK_BACKLOG", severity: "ERROR", message: PASS_TEMPLATE_MISSING_REASON, metadata: { outboxId } });
      return { outboxId, status: "FAILED", reason: PASS_TEMPLATE_MISSING_REASON };
    }

    const result = await sendPassDocument(
      claimed,
      rendered.bytes,
      passPdfFileName(rendered.booking),
      { name: template.name, language: template.language }
    );
    if (result.outcome !== "ACCEPTED") {
      const status = result.outcome === "UNCERTAIN" ? "UNCERTAIN" : "FAILED";
      await finish(claimed, { status, provider: "whatsapp", providerMessageId: null, reason: result.reason });
      await recordOpsEvent({
        category: "WEBHOOK_BACKLOG",
        severity: status === "UNCERTAIN" ? "ERROR" : "WARN",
        message: status === "UNCERTAIN" ? "WhatsApp PDF pass delivery outcome unknown; needs reconciliation" : "WhatsApp PDF pass delivery failed",
        metadata: { outboxId, attempt: claimed.attemptCount, reason: result.reason }
      }).catch(() => {});
      return { outboxId, status, reason: result.reason };
    }
    providerAccepted = result.providerMessageId;
    await finish(claimed, { status: "SENT", provider: "whatsapp", providerMessageId: result.providerMessageId, reason: null });
    return { outboxId, status: "SENT", reason: null };
  } catch (err) {
    const detail = err instanceof Error ? err.message.slice(0, 160) : "unknown";
    if (providerAccepted) {
      // Meta accepted the pass but recording it failed. Not FAILED (that would resend): the row stays
      // SENDING, becomes UNCERTAIN in the sweep, and the status webhook settles it via the callback data.
      console.error(`[pass-delivery] accepted by WhatsApp but not recorded: outbox=${outboxId} message=${providerAccepted}: ${detail}`);
      await recordOpsEvent({
        category: "WEBHOOK_BACKLOG",
        severity: "ERROR",
        message: "WhatsApp accepted a PDF pass but the database did not record it",
        metadata: { outboxId, providerMessageId: providerAccepted, error: detail }
      }).catch(() => {});
      return { outboxId, status: "UNCERTAIN", reason: `Accepted by WhatsApp (${providerAccepted}) but not recorded: ${detail}` };
    }
    // Thrown before Meta was called (render, media, or the attempt marker): definitely not sent.
    const reason = `Delivery error before sending: ${detail}`;
    await finish(claimed, { status: "FAILED", provider: "whatsapp", providerMessageId: null, reason }).catch(() => {});
    return { outboxId, status: "FAILED", reason };
  }
}

/**
 * Called after the organiser's payment verification committed. Best effort:
 * a delivery problem must never undo or block the verified payment, so this
 * never throws; failures stay visible on the outbox row and in ops events.
 */
export async function onBookingPaymentVerified(bookingId: string): Promise<PassDeliveryResult | null> {
  if (!isPassDeliveryEnabled()) return null;
  try {
    const booking = await loadBookingForPasses(bookingId);
    if (!booking) return null;
    const queued = await enqueuePassDelivery(booking);
    await onPassDeliveryOutcome(bookingId, queued.outboxId, queued.status);
    if (!queued.outboxId || queued.status !== "QUEUED") return queued;
    return await dispatchPassDelivery(queued.outboxId);
  } catch (err) {
    await recordOpsEvent({
      category: "WEBHOOK_BACKLOG",
      severity: "ERROR",
      message: "PDF pass delivery could not be queued after payment verification",
      metadata: { bookingId, error: err instanceof Error ? err.message.slice(0, 160) : "unknown" }
    }).catch(() => {});
    return null;
  }
}

/** Retry an organisation's due pass deliveries (QUEUED, or FAILED under the attempt cap). */
export async function processDuePassDeliveries(organizationId: string): Promise<{ processed: number; sent: number; failed: number }> {
  const pool = getPool();
  const nowIso = new Date().toISOString();
  const ids: string[] = pool
    ? (
        await pool.query(
          `SELECT id FROM communication_outbox
            WHERE organization_id = $1 AND message_kind = 'PASS_DOCUMENT'
              AND (status = 'QUEUED' OR (status = 'FAILED' AND attempt_count < $2 AND (next_retry_at IS NULL OR next_retry_at <= $3)))
            ORDER BY created_at ASC LIMIT 50`,
          [organizationId, PASS_DELIVERY_MAX_ATTEMPTS, nowIso]
        )
      ).rows.map((r) => String(r.id))
    : getMemoryStore()
        .communicationOutbox.filter(
          (m) =>
            m.organizationId === organizationId &&
            m.messageKind === PASS_DOCUMENT_KIND &&
            (m.status === "QUEUED" || (m.status === "FAILED" && m.attemptCount < PASS_DELIVERY_MAX_ATTEMPTS))
        )
        .map((m) => m.id);
  let sent = 0;
  let failed = 0;
  for (const id of ids) {
    const r = await dispatchPassDelivery(id);
    if (r.status === "SENT" || r.status === "SIMULATED_SANDBOX") sent += 1;
    else if (r.status === "FAILED") failed += 1;
  }
  return { processed: ids.length, sent, failed };
}

/**
 * Cron safety net (every 5 minutes): settle abandoned sends, then retry due pass deliveries for
 * every organisation, so a paid customer's pass never waits for someone to press "dispatch".
 */
export async function runPassDeliverySweep(): Promise<StaleRecoveryResult & { retried: number; sent: number }> {
  const pool = getPool();
  if (!pool) return { requeued: 0, uncertain: 0, retried: 0, sent: 0 };
  await ensureSchemaBootstrapped(pool);
  const recovered = await recoverStaleOutboxSends();
  let retried = 0;
  let sent = 0;
  if (isPassDeliveryEnabled()) {
    const orgs = await pool.query(
      `SELECT DISTINCT organization_id FROM communication_outbox
        WHERE message_kind = 'PASS_DOCUMENT'
          AND (status = 'QUEUED' OR (status = 'FAILED' AND attempt_count < $1 AND (next_retry_at IS NULL OR next_retry_at <= NOW())))`,
      [PASS_DELIVERY_MAX_ATTEMPTS]
    );
    for (const r of orgs.rows) {
      const done = await processDuePassDeliveries(String(r.organization_id));
      retried += done.processed;
      sent += done.sent;
    }
  }
  return { ...recovered, retried, sent };
}
