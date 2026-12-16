/**
 * Crash-safe delivery bookkeeping for WhatsApp messages sent from communication_outbox.
 *
 * A send goes QUEUED -> SENDING (claimed; send_started_at) -> provider call
 * (provider_attempted_at is written BEFORE the request to Meta) -> SENT | FAILED | UNCERTAIN.
 *
 * - FAILED    Meta definitely did not take the message (no call was made, or Meta answered with
 *             a 4xx error). Safe to retry automatically.
 * - UNCERTAIN Meta may have accepted it: timeout, network error, 5xx, a 2xx without a message ID,
 *             or a dispatcher that stopped after calling Meta. Never resent automatically, because
 *             that could deliver a second message. It is resolved by Meta's status webhook (every
 *             send carries biz_opaque_callback_data = "nlz-outbox:<id>", which Meta echoes back) or
 *             by an organiser who checks with the customer (resolveUncertainDelivery).
 *
 * recoverStaleOutboxSends() is run by the 5-minute cron so a crashed dispatcher can't leave a
 * row in SENDING: no provider call yet -> FAILED (retried); provider call made -> UNCERTAIN.
 */
import { getPool } from "./db.ts";
import { recordOpsEvent } from "./opsService.ts";

export const OUTBOX_CALLBACK_PREFIX = "nlz-outbox:";
/** A claim older than this is considered abandoned. Renders and sends take seconds. */
export const OUTBOX_STALE_SENDING_MS = 10 * 60 * 1000;
export const UNCERTAIN_REASON =
  "WhatsApp may have accepted this message, but the result was not recorded. Not resent automatically: check with the recipient, then mark it delivered or approve a resend.";

export function outboxCallbackData(outboxId: string): string {
  return `${OUTBOX_CALLBACK_PREFIX}${outboxId}`;
}

export function outboxIdFromCallbackData(data: unknown): string | null {
  return typeof data === "string" && data.startsWith(OUTBOX_CALLBACK_PREFIX) ? data.slice(OUTBOX_CALLBACK_PREFIX.length) || null : null;
}

export type ProviderOutcome = "ACCEPTED" | "REJECTED" | "UNCERTAIN";

/**
 * Meta's answer to POST /messages. httpStatus null means no response (network error, timeout).
 * Only an explicit 4xx error is a definite rejection; anything else unclear is UNCERTAIN.
 */
export function classifyProviderResponse(httpStatus: number | null, body: unknown): ProviderOutcome {
  const id = (body as { messages?: Array<{ id?: string }> } | null)?.messages?.[0]?.id;
  if (httpStatus !== null && httpStatus >= 200 && httpStatus < 300) return id ? "ACCEPTED" : "UNCERTAIN";
  const hasError = Boolean((body as { error?: unknown } | null)?.error);
  if (httpStatus !== null && httpStatus >= 400 && httpStatus < 500 && httpStatus !== 408 && hasError) return "REJECTED";
  return "UNCERTAIN";
}

/** Recorded before the request to Meta. If this write fails, the caller must not send. */
export async function markProviderAttempt(outboxId: string): Promise<void> {
  const pool = getPool();
  if (!pool) return;
  const res = await pool.query(
    "UPDATE communication_outbox SET provider_attempted_at = NOW() WHERE id = $1 AND status = 'SENDING'",
    [outboxId]
  );
  if ((res.rowCount ?? 0) !== 1) throw new Error("Outbox row is no longer claimed; not sending.");
}

export interface StaleRecoveryResult {
  requeued: number;
  uncertain: number;
}

/** Turn abandoned SENDING claims into FAILED (retry) or UNCERTAIN (operator / status webhook). */
export async function recoverStaleOutboxSends(staleMs = OUTBOX_STALE_SENDING_MS): Promise<StaleRecoveryResult> {
  const pool = getPool();
  if (!pool) return { requeued: 0, uncertain: 0 };
  const cutoff = new Date(Date.now() - staleMs).toISOString();
  const requeued = await pool.query(
    `UPDATE communication_outbox
        SET status = 'FAILED', next_retry_at = NOW(),
            failure_reason = 'Delivery stopped before WhatsApp was contacted; will retry.'
      WHERE status = 'SENDING' AND provider_attempted_at IS NULL
        AND send_started_at IS NOT NULL AND send_started_at < $1
      RETURNING id, organization_id, message_kind, booking_id, attempt_count`,
    [cutoff]
  );
  // Rows claimed before send_started_at existed are treated as uncertain: we can't tell.
  const uncertain = await pool.query(
    `UPDATE communication_outbox
        SET status = 'UNCERTAIN', next_retry_at = NULL, failure_reason = $2
      WHERE status = 'SENDING'
        AND (provider_attempted_at IS NOT NULL OR send_started_at IS NULL)
        AND COALESCE(provider_attempted_at, send_started_at, created_at) < $1
      RETURNING id, organization_id, message_kind, booking_id`,
    [cutoff, UNCERTAIN_REASON]
  );
  for (const r of requeued.rows) {
    await recordOpsEvent({
      category: "WEBHOOK_BACKLOG",
      severity: "WARN",
      message: "WhatsApp delivery was abandoned before sending; requeued",
      metadata: { outboxId: r.id, organizationId: r.organization_id, kind: r.message_kind, bookingId: r.booking_id, attempt: r.attempt_count }
    }).catch(() => {});
  }
  for (const r of uncertain.rows) {
    await recordOpsEvent({
      category: "WEBHOOK_BACKLOG",
      severity: "ERROR",
      message: "WhatsApp delivery outcome unknown; needs reconciliation",
      metadata: { outboxId: r.id, organizationId: r.organization_id, kind: r.message_kind, bookingId: r.booking_id }
    }).catch(() => {});
  }
  return { requeued: requeued.rowCount ?? 0, uncertain: uncertain.rowCount ?? 0 };
}

/**
 * A status webhook for a message whose acceptance we never recorded (we have no provider_message_id).
 * Matched by biz_opaque_callback_data. Returns the outbox row it settled, if any.
 */
export async function reconcileFromStatusWebhook(
  callbackData: unknown,
  providerMessageId: string,
  nextStatus: "SENT" | "DELIVERED" | "READ" | "FAILED",
  failureReason: string | null
): Promise<{ id: string; bookingId: string | null; messageKind: string } | null> {
  const outboxId = outboxIdFromCallbackData(callbackData);
  const pool = getPool();
  if (!outboxId || !pool) return null;
  const res = await pool.query(
    `UPDATE communication_outbox
        SET status = $3, provider_message_id = COALESCE(provider_message_id, $2),
            sent_at = CASE WHEN $3 <> 'FAILED' THEN COALESCE(sent_at, NOW()) ELSE sent_at END,
            delivered_at = CASE WHEN $3 IN ('DELIVERED','READ') THEN COALESCE(delivered_at, NOW()) ELSE delivered_at END,
            failure_reason = CASE WHEN $3 = 'FAILED' THEN COALESCE($4, 'WhatsApp reported the message failed.') ELSE NULL END,
            next_retry_at = CASE WHEN $3 = 'FAILED' THEN NOW() ELSE NULL END
      WHERE id = $1 AND status IN ('SENDING','UNCERTAIN')
        AND (provider_message_id IS NULL OR provider_message_id = $2)
      RETURNING id, booking_id, message_kind`,
    [outboxId, providerMessageId, nextStatus, failureReason]
  );
  const r = res.rows[0];
  return r ? { id: String(r.id), bookingId: r.booking_id ? String(r.booking_id) : null, messageKind: String(r.message_kind) } : null;
}

export type DeliveryResolution = "MARK_DELIVERED" | "RESEND";

/**
 * Organiser decision for an UNCERTAIN (or exhausted FAILED) delivery, after checking with the
 * recipient. RESEND requeues it for the dispatcher; MARK_DELIVERED closes it. Audited in ops events.
 */
export async function resolveUncertainDelivery(
  organizationId: string,
  outboxId: string,
  resolution: DeliveryResolution,
  actor: { id: string; email?: string | null },
  maxAttempts: number
): Promise<{ id: string; status: string; bookingId: string | null; messageKind: string }> {
  const pool = getPool();
  if (!pool) throw new Error("Delivery reconciliation needs the database.");
  const res =
    resolution === "MARK_DELIVERED"
      ? await pool.query(
          `UPDATE communication_outbox
              SET status = 'SENT', sent_at = COALESCE(sent_at, NOW()), next_retry_at = NULL,
                  failure_reason = $3
            WHERE id = $1 AND organization_id = $2 AND status IN ('UNCERTAIN','FAILED')
            RETURNING id, status, booking_id, message_kind`,
          [outboxId, organizationId, `Marked delivered by ${actor.email ?? actor.id} after checking with the recipient.`]
        )
      : await pool.query(
          `UPDATE communication_outbox
              SET status = 'FAILED', next_retry_at = NOW(), provider_attempted_at = NULL,
                  attempt_count = LEAST(attempt_count, $4 - 1),
                  failure_reason = $3
            WHERE id = $1 AND organization_id = $2 AND status IN ('UNCERTAIN','FAILED')
              -- Only PDF passes are resent: a late chat reply would confuse; reply to the customer instead.
              AND message_kind = 'PASS_DOCUMENT'
            RETURNING id, status, booking_id, message_kind`,
          [outboxId, organizationId, `Resend approved by ${actor.email ?? actor.id}.`, maxAttempts]
        );
  const r = res.rows[0];
  if (!r) {
    throw new Error(
      resolution === "RESEND"
        ? "Only an uncertain or failed PDF pass of this organisation can be resent (reply to chat messages directly)."
        : "Only an uncertain or failed delivery of this organisation can be resolved."
    );
  }
  await recordOpsEvent({
    category: "WEBHOOK_BACKLOG",
    severity: "INFO",
    message: `WhatsApp delivery resolved: ${resolution}`,
    metadata: { outboxId, organizationId, actorId: actor.id }
  }).catch(() => {});
  return { id: String(r.id), status: String(r.status), bookingId: r.booking_id ? String(r.booking_id) : null, messageKind: String(r.message_kind) };
}

export interface DeliveryIssue {
  id: string;
  kind: string;
  status: string;
  bookingId: string | null;
  recipientName: string;
  attemptCount: number;
  failureReason: string | null;
  createdAt: string;
  /** What the organiser can do about it. */
  action: "RESOLVE" | "WAIT_FOR_RETRY" | "FIX_CONFIGURATION" | "NONE";
}

/** WhatsApp deliveries of an organisation that need attention, most recent first. */
export async function listDeliveryIssues(organizationId: string, maxAttempts: number): Promise<DeliveryIssue[]> {
  const pool = getPool();
  if (!pool) return [];
  const staleCutoff = new Date(Date.now() - OUTBOX_STALE_SENDING_MS).toISOString();
  const res = await pool.query(
    `SELECT id, message_kind, status, booking_id, recipient_name, attempt_count, failure_reason, created_at
       FROM communication_outbox
      WHERE organization_id = $1
        AND (status IN ('UNCERTAIN','FAILED')
             OR (status = 'SENDING' AND COALESCE(provider_attempted_at, send_started_at, created_at) < $2)
             OR (status = 'SUPPRESSED' AND message_kind = 'PASS_DOCUMENT'))
      ORDER BY created_at DESC
      LIMIT 100`,
    [organizationId, staleCutoff]
  );
  return res.rows.map((r) => {
    const status = String(r.status);
    const attempts = Number(r.attempt_count);
    const reason = r.failure_reason ? String(r.failure_reason) : null;
    const action: DeliveryIssue["action"] =
      status === "UNCERTAIN" || (status === "FAILED" && attempts >= maxAttempts)
        ? "RESOLVE"
        : status === "FAILED" && reason && /template|not configured/i.test(reason)
          ? "FIX_CONFIGURATION"
          : status === "FAILED" || status === "SENDING"
            ? "WAIT_FOR_RETRY"
            : "NONE";
    return {
      id: String(r.id),
      kind: String(r.message_kind),
      status,
      bookingId: r.booking_id ? String(r.booking_id) : null,
      recipientName: String(r.recipient_name),
      attemptCount: attempts,
      failureReason: reason,
      createdAt: new Date(String(r.created_at)).toISOString(),
      action
    };
  });
}
