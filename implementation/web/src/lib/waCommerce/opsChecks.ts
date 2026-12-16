/**
 * Operational checks for WhatsApp checkout and PDF pass delivery: what needs a person now.
 * Read-only. Shown platform-wide on the admin ops panel and per organisation in the comms panel.
 *
 *   DOCUMENT_TEMPLATE         pass template not configured, or sends refused for the template
 *   UNMAPPED_PRODUCT          carts refused because a catalog product has no tier mapping
 *   PAYMENT_VERIFICATION      organiser rejected a payment, a UTR could not be recorded, or
 *                             a submitted UTR has waited for verification for over 2 hours
 *   STUCK_PDF_DELIVERY        verified payment but the pass is queued/in flight too long,
 *                             UNCERTAIN, or never queued
 *   FAILED_DOCUMENT_DELIVERY  pass send failed or was suppressed (opt-out, allowlist)
 *   INBOUND_BACKLOG           customer messages not processed (pending > 2 min, failed, stale)
 */
import { ensureSchemaBootstrapped } from "../bootstrapDb.ts";
import { getPool } from "../db.ts";
import { OUTBOX_STALE_SENDING_MS } from "../outboxRecovery.ts";
import { getPassTemplateConfig, isPassDeliveryEnabled, PASS_DELIVERY_MAX_ATTEMPTS, PASS_TEMPLATE_MISSING_REASON } from "../passDeliveryService.ts";
import { isCommerceAutomationEnabled } from "./policy.ts";

export type CheckStatus = "OK" | "WARN" | "CRITICAL";

export interface OperationalCheck {
  key: "DOCUMENT_TEMPLATE" | "UNMAPPED_PRODUCT" | "PAYMENT_VERIFICATION" | "STUCK_PDF_DELIVERY" | "FAILED_DOCUMENT_DELIVERY" | "INBOUND_BACKLOG";
  label: string;
  status: CheckStatus;
  count: number;
  detail: string;
  /** Up to 5 identifiers or reasons to start from. */
  samples: string[];
}

export interface OperationalChecks {
  status: CheckStatus;
  generatedAt: string;
  flags: { checkoutAutomation: boolean; passDelivery: boolean };
  checks: OperationalCheck[];
}

const WINDOW = "INTERVAL '7 days'";
const worst = (a: CheckStatus, b: CheckStatus): CheckStatus =>
  a === "CRITICAL" || b === "CRITICAL" ? "CRITICAL" : a === "WARN" || b === "WARN" ? "WARN" : "OK";

/** organizationId null = platform-wide (admins). */
export async function getWhatsAppOperationalChecks(organizationId: string | null): Promise<OperationalChecks> {
  const flags = { checkoutAutomation: isCommerceAutomationEnabled(), passDelivery: isPassDeliveryEnabled() };
  const template = getPassTemplateConfig();
  const pool = getPool();
  if (pool) await ensureSchemaBootstrapped(pool);
  const checks: OperationalCheck[] = [];
  const org = organizationId;
  // $1 = organisation or NULL (all organisations).
  const q = async (sql: string, extra: unknown[] = []) => (pool ? (await pool.query(sql, [org, ...extra])).rows : []);

  // 1. Document template
  const templateRefused = await q(
    `SELECT id, failure_reason FROM communication_outbox
      WHERE message_kind = 'PASS_DOCUMENT' AND ($1::text IS NULL OR organization_id = $1)
        AND created_at > NOW() - ${WINDOW}
        AND (failure_reason = $2 OR (status = 'FAILED' AND failure_reason ILIKE '%template%'))
      ORDER BY created_at DESC LIMIT 50`,
    [PASS_TEMPLATE_MISSING_REASON]
  );
  checks.push({
    key: "DOCUMENT_TEMPLATE",
    label: "Pass document template",
    status: !template.name ? (flags.passDelivery ? "CRITICAL" : "WARN") : templateRefused.length > 0 ? "CRITICAL" : "OK",
    count: templateRefused.length,
    detail: !template.name
      ? "WHATSAPP_PASS_TEMPLATE_NAME is not set: no PDF pass can be sent. An approved UTILITY template with a DOCUMENT header is required."
      : templateRefused.length > 0
        ? `Template "${template.name}" (${template.language}) is configured, but WhatsApp refused ${templateRefused.length} send(s) in 7 days. Check its approval in WhatsApp Manager.`
        : `Template "${template.name}" (${template.language}) is configured. Its Meta approval is not checked here.`,
    samples: templateRefused.slice(0, 5).map((r) => String(r.id))
  });

  // 2. Unmapped catalog products (an organisation sees carts for catalogs it maps products in)
  const unmapped = await q(
    `SELECT DISTINCT close_reason FROM whatsapp_checkouts c
      WHERE c.close_reason LIKE 'MAPPING_MISSING%' AND c.created_at > NOW() - ${WINDOW}
        AND ($1::text IS NULL OR c.catalog_id IN (SELECT catalog_id FROM whatsapp_catalog_products WHERE organization_id = $1))
      LIMIT 50`
  ).catch(() => []);
  checks.push({
    key: "UNMAPPED_PRODUCT",
    label: "Unmapped catalog products",
    status: unmapped.length > 0 ? "CRITICAL" : "OK",
    count: unmapped.length,
    detail:
      unmapped.length > 0
        ? "Customers sent carts with catalog products that map to no ticket tier; those carts were refused. Map them with POST /api/organiser/whatsapp-catalog."
        : "No refused carts for unmapped products in 7 days.",
    samples: unmapped.slice(0, 5).map((r) => String(r.close_reason).replace(/^MAPPING_MISSING: /, ""))
  });

  // 3. Payment verification problems
  const payment = await q(
    `SELECT 'REJECTED ' || b.reference_code AS item FROM whatsapp_checkouts c JOIN bookings b ON b.id = c.booking_id
      WHERE b.status = 'REJECTED' AND c.updated_at > NOW() - ${WINDOW} AND ($1::text IS NULL OR c.organization_id = $1)
     UNION ALL
     SELECT 'WAITING ' || b.reference_code FROM whatsapp_checkouts c JOIN bookings b ON b.id = c.booking_id
      WHERE b.status = 'AWAITING_PAYMENT_VERIFICATION' AND b.payment_submitted_at < NOW() - INTERVAL '2 hours'
        AND ($1::text IS NULL OR c.organization_id = $1)
     UNION ALL
     SELECT m.outcome || ' ' || COALESCE(m.checkout_id, m.wa_message_id) FROM whatsapp_inbound_messages m
       LEFT JOIN whatsapp_checkouts c ON c.id = m.checkout_id
      WHERE m.outcome IN ('CLAIM_REJECTED','HOLD_LOST_AFTER_PAYMENT') AND m.received_at > NOW() - ${WINDOW}
        AND ($1::text IS NULL OR c.organization_id = $1)
     LIMIT 50`
  ).catch(() => []);
  const rejected = payment.filter((r) => !String(r.item).startsWith("WAITING")).length;
  checks.push({
    key: "PAYMENT_VERIFICATION",
    label: "Payment verification",
    status: rejected > 0 ? "CRITICAL" : payment.length > 0 ? "WARN" : "OK",
    count: payment.length,
    detail:
      payment.length > 0
        ? "Rejected payments, UTRs that could not be recorded, or claims waiting over 2 hours for the organiser's verification. Only the organiser's payment inbox can confirm a payment."
        : "No payment verification problems.",
    samples: payment.slice(0, 5).map((r) => String(r.item))
  });

  // 4. Stuck PDF delivery
  const staleCutoff = new Date(Date.now() - OUTBOX_STALE_SENDING_MS).toISOString();
  const stuck = await q(
    `SELECT status || ' ' || id AS item FROM communication_outbox
      WHERE message_kind = 'PASS_DOCUMENT' AND ($1::text IS NULL OR organization_id = $1)
        AND (status = 'UNCERTAIN'
             OR (status = 'QUEUED' AND created_at < NOW() - INTERVAL '15 minutes')
             OR (status = 'SENDING' AND COALESCE(provider_attempted_at, send_started_at, created_at) < $2))
     UNION ALL
     SELECT 'NOT_QUEUED ' || b.reference_code FROM whatsapp_checkouts c JOIN bookings b ON b.id = c.booking_id
      WHERE c.state = 'PAYMENT_VERIFIED' AND c.updated_at < NOW() - INTERVAL '15 minutes'
        AND ($1::text IS NULL OR c.organization_id = $1)
        AND NOT EXISTS (SELECT 1 FROM communication_outbox o WHERE o.booking_id = b.id AND o.message_kind = 'PASS_DOCUMENT')
     LIMIT 50`,
    [staleCutoff]
  ).catch(() => []);
  checks.push({
    key: "STUCK_PDF_DELIVERY",
    label: "Stuck PDF pass delivery",
    status: stuck.length > 0 ? "CRITICAL" : "OK",
    count: stuck.length,
    detail:
      stuck.length > 0
        ? "Paid passes not delivered: queued or in flight too long, outcome unknown (UNCERTAIN: check with the customer, then resolve in the comms panel), or never queued (pass delivery switched off?)."
        : "No stuck pass deliveries.",
    samples: stuck.slice(0, 5).map((r) => String(r.item))
  });

  // 5. Failed document delivery
  const failed = await q(
    `SELECT id, status, attempt_count, failure_reason FROM communication_outbox
      WHERE message_kind = 'PASS_DOCUMENT' AND status IN ('FAILED','SUPPRESSED')
        AND ($1::text IS NULL OR organization_id = $1) AND created_at > NOW() - ${WINDOW}
      ORDER BY created_at DESC LIMIT 50`
  );
  const exhausted = failed.filter((r) => r.status === "SUPPRESSED" || Number(r.attempt_count) >= PASS_DELIVERY_MAX_ATTEMPTS).length;
  checks.push({
    key: "FAILED_DOCUMENT_DELIVERY",
    label: "Failed WhatsApp pass delivery",
    status: exhausted > 0 ? "CRITICAL" : failed.length > 0 ? "WARN" : "OK",
    count: failed.length,
    detail:
      failed.length > 0
        ? `${exhausted} pass(es) will not be retried automatically (out of attempts or suppressed); the rest are retried every 5 minutes. Customers can always download their pass from their booking.`
        : "No failed pass deliveries in 7 days.",
    samples: failed.slice(0, 5).map((r) => `${r.status} ${r.id}: ${String(r.failure_reason ?? "").slice(0, 80)}`)
  });

  // 6. Inbound webhook backlog (platform-wide; customer messages aren't tied to one organisation)
  const backlog = pool
    ? (
        await pool
          .query(
            `SELECT status || ' ' || wa_message_id AS item FROM whatsapp_inbound_messages
              WHERE (status = 'PENDING' AND received_at < NOW() - INTERVAL '2 minutes')
                 OR (status IN ('FAILED','STALE') AND received_at > NOW() - ${WINDOW})
              ORDER BY received_at DESC LIMIT 50`
          )
          .catch(() => ({ rows: [] as Array<{ item: string }> }))
      ).rows
    : [];
  checks.push({
    key: "INBOUND_BACKLOG",
    label: "Inbound WhatsApp backlog",
    status: backlog.some((r) => !String(r.item).startsWith("PENDING")) ? "CRITICAL" : backlog.length > 0 ? "WARN" : "OK",
    count: backlog.length,
    detail:
      backlog.length > 0
        ? "Customer messages waiting over 2 minutes, failed after retries, or too old to answer automatically (STALE). Reply to these customers directly."
        : "No inbound backlog.",
    samples: backlog.slice(0, 5).map((r) => String(r.item))
  });

  return {
    status: checks.reduce<CheckStatus>((acc, c) => worst(acc, c.status), "OK"),
    generatedAt: new Date().toISOString(),
    flags,
    checks
  };
}
