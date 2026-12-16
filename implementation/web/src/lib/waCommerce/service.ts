/**
 * WhatsApp Catalog checkout: catalog cart -> age, gender, city -> organiser UPI payment ->
 * organiser verification (existing) -> PDF pass on WhatsApp (existing, PR #39).
 *
 * Shape of the pipeline:
 *   1. ingestCommerceWebhook   signed webhook -> whatsapp_inbound_messages (deduped by wamid).
 *                              Fast; the route acknowledges Meta right after this.
 *   2. processContactInbox     per customer, in one transaction under an advisory lock:
 *                              runs the state machine over that customer's pending messages in
 *                              order and queues replies in communication_outbox (SESSION_TEXT).
 *   3. dispatchSessionMessage  sends queued replies after commit, inside the 24-hour customer
 *                              service window only, respecting opt-outs and the test allowlist.
 *   4. runCommerceSweep        cron safety net: stuck inbox rows, failed replies, idle checkouts.
 *
 * Payment and pass state never change from anything a customer writes. A UTR only becomes a
 * claim on the existing direct-UPI booking (submitAttendeeUpiClaim); tickets are issued only by
 * the organiser's verification (verifyOrganiserUpiPaymentDetailed), which then marks the checkout
 * PAYMENT_VERIFIED and queues the PDF pass (checkoutSync.ts, passDeliveryService.ts).
 *
 * Requires PostgreSQL; without DATABASE_URL the automation does nothing.
 */
import crypto from "node:crypto";
import type { PoolClient } from "pg";
import {
  CHECKOUT_HOLD_MINUTES,
  calculatePriceBreakdown,
  findLocationBySlug,
  type BookingRecord,
  type PulseEvent,
  type Venue
} from "@nightlifez/shared";
import { ensureSchemaBootstrapped } from "../bootstrapDb.ts";
import { getWhatsAppMessagingConfig } from "../crmCommsService.ts";
import { getPool } from "../db.ts";
import { recordOpsEvent } from "../opsService.ts";
import { createUpiClaimToken, getPublicOrganiserPaymentInfo, submitAttendeeUpiClaim } from "../organiserPaymentService.ts";
import { classifyProviderResponse, markProviderAttempt, outboxCallbackData, UNCERTAIN_REASON } from "../outboxRecovery.ts";
import { loadBookingForPasses } from "../passPdfService.ts";
import { formatPassDateTime } from "../pdf/passDocument.ts";
import { cancelDemoBooking, createDemoBooking, getEventDetail } from "../repository.ts";
import { isProductionRuntime } from "../runtimeEnv.ts";
import * as copy from "./copy.ts";
import {
  describeCartProblems,
  detectFaq,
  extractInboundMessages,
  extractUtr,
  genderLabel,
  looksLikePaymentClaimWithoutUtr,
  minimumAgeFromLimit,
  parseAge,
  parseCity,
  parseCommand,
  parseGender,
  validateCartLines,
  type CartLine,
  type FaqIntent,
  type InboundWaMessage
} from "./parse.ts";
import {
  commerceCatalogUrl,
  commerceDefaultOrganizationId,
  consentKeyFor,
  isCommerceAutomationEnabled,
  isCommerceContactAllowed
} from "./policy.ts";

export const OPEN_STATES = [
  "CART_RECEIVED",
  "COLLECTING_AGE",
  "COLLECTING_GENDER",
  "COLLECTING_CITY",
  "READY_FOR_PAYMENT",
  "AWAITING_PAYMENT"
] as const;
export const SESSION_TEXT_KIND = "SESSION_TEXT";
const SESSION_TEXT_MAX_ATTEMPTS = 2;
const INBOX_MAX_ATTEMPTS = 3;
const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;
const IGNORED_TYPES = new Set(["reaction", "system", "unsupported", "ephemeral", "request_welcome", "unknown"]);
const MEDIA_TYPES = new Set(["image", "document", "video", "audio", "sticker", "location", "contacts"]);

export interface StoredLine {
  retailerId: string;
  tierId: string;
  tierName: string;
  quantity: number;
  unitPriceInr: number;
}

interface CheckoutRow {
  id: string;
  contact_key: string;
  wa_user_id: string | null;
  wa_phone: string | null;
  profile_name: string | null;
  organization_id: string | null;
  event_id: string | null;
  booking_id: string | null;
  state: string;
  items_json: StoredLine[];
  total_inr: number;
  age: number | null;
  gender: string | null;
  city: string | null;
  pending_cart_message_id: string | null;
  payment_claimed_at: Date | null;
}

interface StoredMessage {
  type: string;
  text: string | null;
  order: InboundWaMessage["order"];
}

interface Contact {
  key: string;
  userId: string | null;
  phone: string | null;
  profileName: string | null;
}

interface Reply {
  text: string;
  /** Idempotency key override (used for once-a-day hints). */
  key?: string;
}

/** Everything one inbound message produced, written in the caller's transaction. */
interface Ctx {
  client: PoolClient;
  messageId: string;
  contact: Contact;
  replies: Reply[];
  outcome: string;
  needsHuman: boolean;
  checkout: CheckoutRow | null;
}

// ---------------------------------------------------------------------------
// 1. Intake
// ---------------------------------------------------------------------------

export interface IngestResult {
  accepted: number;
  duplicates: number;
  skipped: number;
  contactKeys: string[];
}

/** Store the customer messages of a signature-verified webhook. Idempotent per WhatsApp message ID. */
export async function ingestCommerceWebhook(payload: unknown): Promise<IngestResult> {
  const result: IngestResult = { accepted: 0, duplicates: 0, skipped: 0, contactKeys: [] };
  if (!isCommerceAutomationEnabled()) return result;
  const pool = getPool();
  if (!pool) return result;
  const messages = extractInboundMessages(payload);
  if (messages.length === 0) return result;
  await ensureSchemaBootstrapped(pool);
  const keys = new Set<string>();
  for (const m of messages) {
    if (IGNORED_TYPES.has(m.type) || !isCommerceContactAllowed({ userId: m.fromUserId, phone: m.fromPhone })) {
      result.skipped += 1;
      continue;
    }
    const stored: StoredMessage = { type: m.type, text: m.text, order: m.order };
    const res = await pool.query(
      `INSERT INTO whatsapp_inbound_messages
         (wa_message_id, contact_key, from_user_id, from_phone, profile_name, phone_number_id, message_type, wa_timestamp, message_json)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
       ON CONFLICT (wa_message_id) DO NOTHING
       RETURNING wa_message_id`,
      [m.id, m.contactKey, m.fromUserId, m.fromPhone, m.profileName, m.phoneNumberId, m.type, m.timestamp.toISOString(), JSON.stringify(stored)]
    );
    if ((res.rowCount ?? 0) > 0) {
      result.accepted += 1;
      keys.add(m.contactKey);
    } else {
      result.duplicates += 1;
    }
  }
  result.contactKeys = [...keys];
  return result;
}

/** Process the pending messages of the given customers (called right after the webhook is acknowledged). */
export async function processInboundForContacts(contactKeys: string[]): Promise<{ processed: number; failed: number }> {
  let processed = 0;
  let failed = 0;
  for (const key of contactKeys) {
    try {
      const r = await processContactInbox(key);
      processed += r.processed;
      failed += r.failed;
    } catch (err) {
      failed += 1;
      await recordOpsEvent({
        category: "WEBHOOK_BACKLOG",
        severity: "ERROR",
        message: "WhatsApp checkout inbox processing failed",
        metadata: { error: err instanceof Error ? err.message.slice(0, 200) : "unknown" }
      }).catch(() => {});
    }
  }
  return { processed, failed };
}

// ---------------------------------------------------------------------------
// 2. Per-customer state machine
// ---------------------------------------------------------------------------

export async function processContactInbox(contactKey: string): Promise<{ processed: number; failed: number }> {
  const pool = getPool();
  // Switched off mid-flight: stored messages stay PENDING (the sweep marks them STALE after an hour).
  if (!pool || !isCommerceAutomationEnabled()) return { processed: 0, failed: 0 };
  await ensureSchemaBootstrapped(pool);
  const client = await pool.connect();
  const toDispatch: string[] = [];
  let processed = 0;
  let failed = 0;
  try {
    await client.query("BEGIN");
    // Serialises every message of one customer, across requests and instances.
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`wa-commerce:${contactKey}`]);
    const pending = (
      await client.query(
        `SELECT * FROM whatsapp_inbound_messages
          WHERE contact_key = $1 AND status = 'PENDING'
          ORDER BY wa_timestamp ASC, received_at ASC
          LIMIT 20`,
        [contactKey]
      )
    ).rows;
    for (const row of pending) {
      await client.query("SAVEPOINT wa_msg");
      try {
        const ctx = await handleMessage(client, row);
        const ids = await queueReplies(ctx);
        toDispatch.push(...ids);
        await client.query(
          `UPDATE whatsapp_inbound_messages
              SET status = 'PROCESSED', processed_at = NOW(), attempt_count = attempt_count + 1,
                  checkout_id = $2, outcome = $3, needs_human = $4
            WHERE wa_message_id = $1`,
          [row.wa_message_id, ctx.checkout?.id ?? null, ctx.outcome, ctx.needsHuman]
        );
        await client.query("RELEASE SAVEPOINT wa_msg");
        processed += 1;
        if (ctx.needsHuman) {
          await recordOpsEvent({
            category: "BOOKING_FAILURE",
            severity: "WARN",
            message: "WhatsApp checkout needs a team member",
            metadata: { inboundMessageId: row.wa_message_id, checkoutId: ctx.checkout?.id ?? null, outcome: ctx.outcome }
          }).catch(() => {});
        }
      } catch (err) {
        await client.query("ROLLBACK TO SAVEPOINT wa_msg");
        const reason = err instanceof Error ? err.message.slice(0, 200) : "unknown";
        const upd = await client.query(
          `UPDATE whatsapp_inbound_messages
              SET attempt_count = attempt_count + 1,
                  status = CASE WHEN attempt_count + 1 >= $2 THEN 'FAILED' ELSE 'PENDING' END,
                  outcome = $3
            WHERE wa_message_id = $1
            RETURNING status`,
          [row.wa_message_id, INBOX_MAX_ATTEMPTS, `ERROR: ${reason}`]
        );
        failed += 1;
        if (upd.rows[0]?.status === "FAILED") {
          await recordOpsEvent({
            category: "WEBHOOK_BACKLOG",
            severity: "ERROR",
            message: "WhatsApp checkout message failed permanently",
            metadata: { inboundMessageId: row.wa_message_id, reason }
          }).catch(() => {});
        }
        // Keep this customer's later messages for the retry, so they are handled in order.
        break;
      }
    }
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
  for (const id of toDispatch) await dispatchSessionMessage(id);
  return { processed, failed };
}

async function handleMessage(client: PoolClient, row: Record<string, unknown>): Promise<Ctx> {
  const msg = row.message_json as StoredMessage;
  const ctx: Ctx = {
    client,
    messageId: String(row.wa_message_id),
    contact: {
      key: String(row.contact_key),
      userId: row.from_user_id ? String(row.from_user_id) : null,
      phone: row.from_phone ? String(row.from_phone) : null,
      profileName: row.profile_name ? String(row.profile_name) : null
    },
    replies: [],
    outcome: "NO_ACTION",
    needsHuman: false,
    checkout: null
  };
  const receivedAt = new Date(String(row.wa_timestamp));

  ctx.checkout = await loadOpenCheckout(ctx);
  if (ctx.checkout) await touchContact(ctx, receivedAt);

  const command = msg.type === "order" ? null : parseCommand(msg.text);
  if (command === "STOP") {
    await setTransactionalOptOut(ctx, true);
    ctx.outcome = "OPTED_OUT";
    return ctx;
  }
  if (command === "START") {
    await setTransactionalOptOut(ctx, false);
    ctx.replies.push({ text: copy.resumed() });
    if (ctx.checkout) ctx.replies.push({ text: resumePrompt(ctx.checkout) });
    ctx.outcome = "OPTED_IN";
    return ctx;
  }
  if (await isOptedOut(ctx)) {
    ctx.outcome = "SUPPRESSED_OPTED_OUT";
    return ctx;
  }

  if (msg.type === "order" && msg.order) {
    await handleCart(ctx, msg.order);
  } else if (MEDIA_TYPES.has(msg.type)) {
    handleMedia(ctx);
  } else if (msg.text) {
    await handleText(ctx, msg.text, command);
  }
  return ctx;
}

const OPEN_STATE_LIST = [...OPEN_STATES];

async function loadOpenCheckout(ctx: Ctx): Promise<CheckoutRow | null> {
  const res = await ctx.client.query(
    "SELECT * FROM whatsapp_checkouts WHERE contact_key = $1 AND state = ANY($2::text[]) FOR UPDATE",
    [ctx.contact.key, OPEN_STATE_LIST]
  );
  const row = res.rows[0] as CheckoutRow | undefined;
  if (!row || !row.booking_id) return row ?? null;

  // The booking is the source of truth for payment: follow it if it moved without us.
  const booking = await loadBookingForPasses(row.booking_id);
  if (!booking) return row;
  if (booking.status === "CONFIRMED" || booking.status === "CONFIRMED_DEMO") {
    await setState(ctx, row, "PAYMENT_VERIFIED", { stage: "PAYMENT_VERIFIED" });
    return null;
  }
  if (booking.status === "REJECTED" || booking.status === "CANCELLED" || booking.status === "REFUNDED") {
    await setState(ctx, row, "CANCELLED", { closeReason: `BOOKING_${booking.status}` });
    if (booking.status === "REJECTED") {
      ctx.replies.push({ text: "The organiser couldn't verify your payment for this order. A NIGHTLIFEZ team member will contact you here." });
      ctx.needsHuman = true;
    }
    return null;
  }
  return row;
}

async function touchContact(ctx: Ctx, at: Date): Promise<void> {
  const c = ctx.checkout!;
  await ctx.client.query(
    `UPDATE whatsapp_checkouts
        SET wa_phone = COALESCE(wa_phone, $2), wa_user_id = COALESCE(wa_user_id, $3),
            last_inbound_at = GREATEST(COALESCE(last_inbound_at, $4), $4), updated_at = NOW()
      WHERE id = $1`,
    [c.id, ctx.contact.phone, ctx.contact.userId, at.toISOString()]
  );
  c.wa_phone = c.wa_phone ?? ctx.contact.phone;
  c.wa_user_id = c.wa_user_id ?? ctx.contact.userId;
}

async function setState(
  ctx: Ctx,
  row: CheckoutRow,
  state: string,
  extra: { stage?: string; closeReason?: string } = {}
): Promise<void> {
  await ctx.client.query(
    `UPDATE whatsapp_checkouts
        SET state = $2, last_completed_stage = COALESCE($3, last_completed_stage),
            close_reason = COALESCE($4, close_reason), updated_at = NOW()
      WHERE id = $1`,
    [row.id, state, extra.stage ?? null, extra.closeReason ?? null]
  );
  row.state = state;
}

// --- opt-out -----------------------------------------------------------------

async function isOptedOut(ctx: Ctx): Promise<boolean> {
  const keys = [ctx.contact.phone, ctx.contact.userId].filter(Boolean);
  if (keys.length === 0) return false;
  const res = await ctx.client.query(
    "SELECT 1 FROM communication_consents WHERE phone = ANY($1::text[]) AND purpose = 'TRANSACTIONAL' AND status = 'OPTED_OUT' LIMIT 1",
    [keys]
  );
  return (res.rowCount ?? 0) > 0;
}

async function setTransactionalOptOut(ctx: Ctx, optOut: boolean): Promise<void> {
  const key = consentKeyFor(ctx.contact);
  if (!key) return;
  const orgs = new Set([commerceDefaultOrganizationId(), ctx.checkout?.organization_id].filter(Boolean) as string[]);
  for (const org of orgs) {
    await ctx.client.query(
      `INSERT INTO communication_consents (id, organization_id, phone, channel, purpose, status, source, consented_at, withdrawn_at, updated_at)
       VALUES ($1,$2,$3,'WHATSAPP','TRANSACTIONAL',$4,$5,NOW(),$6,NOW())
       ON CONFLICT (organization_id, phone, channel, purpose) DO UPDATE
         SET status = EXCLUDED.status, source = EXCLUDED.source, withdrawn_at = EXCLUDED.withdrawn_at,
             consented_at = CASE WHEN EXCLUDED.status = 'OPTED_IN' THEN NOW() ELSE communication_consents.consented_at END,
             updated_at = NOW()`,
      [
        `cns_${crypto.randomUUID().slice(0, 12)}`,
        org,
        key,
        optOut ? "OPTED_OUT" : "OPTED_IN",
        optOut ? "whatsapp_stop_reply" : "whatsapp_start_reply",
        optOut ? new Date().toISOString() : null
      ]
    );
  }
  if (!optOut) {
    // START also lifts opt-outs recorded under other organisations for this customer.
    await ctx.client.query(
      `UPDATE communication_consents SET status = 'OPTED_IN', withdrawn_at = NULL, source = 'whatsapp_start_reply', updated_at = NOW()
        WHERE phone = ANY($1::text[]) AND purpose = 'TRANSACTIONAL' AND status = 'OPTED_OUT'`,
      [[ctx.contact.phone, ctx.contact.userId].filter(Boolean)]
    );
  }
}

// --- cart --------------------------------------------------------------------

interface CartOk {
  ok: true;
  organizationId: string;
  event: PulseEvent;
  lines: StoredLine[];
  subtotalInr: number;
  totalInr: number;
}
interface CartRejected {
  ok: false;
  code: "MALFORMED_CART" | "MAPPING_MISSING" | "EVENT_UNAVAILABLE" | "TIER_UNAVAILABLE" | "PRICE_MISMATCH" | "MIXED_EVENTS" | "QUANTITY" | "SOLD_OUT" | "CURRENCY" | "EMPTY_CART" | "PAYMENT_UNAVAILABLE";
  /** Exact, staff-facing explanation (ops events, checkout close_reason). */
  detail: string;
  customer: Parameters<typeof copy.cartRejected>[0];
  customerDetail?: string;
  needsHuman: boolean;
}

async function eventBySlugOrId(eventId: string): Promise<{ event: PulseEvent; venue: Venue | null } | null> {
  const pool = getPool()!;
  const slug = (await pool.query("SELECT slug FROM events WHERE id = $1", [eventId])).rows[0]?.slug;
  return slug ? getEventDetail(String(slug)) : null;
}

/**
 * Validate a catalog cart against the server: mapping, event, tier, quantity, stock, currency
 * and price. The cart's item_price is only compared, never charged: the total comes from the
 * tier prices and the platform's own price breakdown.
 */
export async function validateCart(order: NonNullable<InboundWaMessage["order"]>): Promise<CartOk | CartRejected> {
  const reject = (
    code: CartRejected["code"],
    detail: string,
    customer: CartRejected["customer"],
    needsHuman: boolean,
    customerDetail?: string
  ): CartRejected => ({ ok: false, code, detail, customer, needsHuman, customerDetail });

  const items = order.items;
  if (items.length === 0) return reject("EMPTY_CART", "Cart has no products.", "UNAVAILABLE", false);
  // Every line must be well formed, or the whole cart is refused: no line is dropped or defaulted.
  const problems = validateCartLines(items);
  if (problems.length > 0) {
    const onlyCurrency = problems.every((p) => p.problem === "CURRENCY_NOT_INR");
    return reject(
      onlyCurrency ? "CURRENCY" : "MALFORMED_CART",
      `Cart refused, ${problems.length} problem(s): ${describeCartProblems(problems)}. Only explicit INR prices are accepted.`,
      onlyCurrency ? "CURRENCY" : "MALFORMED",
      true
    );
  }
  if (!order.catalogId) return reject("MAPPING_MISSING", "Cart has no catalog_id.", "UNAVAILABLE", true);

  const pool = getPool()!;
  const retailerIds = [...new Set(items.map((i) => i.retailerId))];
  const mapped = (
    await pool.query(
      `SELECT product_retailer_id, organization_id, event_id, tier_id FROM whatsapp_catalog_products
        WHERE catalog_id = $1 AND product_retailer_id = ANY($2::text[]) AND active = TRUE`,
      [order.catalogId, retailerIds]
    )
  ).rows;
  const byRetailer = new Map(mapped.map((r) => [String(r.product_retailer_id), r]));
  const missing = retailerIds.filter((id) => !byRetailer.has(id));
  if (missing.length > 0) {
    return reject(
      "MAPPING_MISSING",
      `No active NIGHTLIFEZ mapping for catalog ${order.catalogId}, product_retailer_id ${missing.join(", ")}.`,
      "UNAVAILABLE",
      true
    );
  }
  const eventIds = new Set(mapped.map((r) => String(r.event_id)));
  if (eventIds.size > 1) return reject("MIXED_EVENTS", `Cart spans events ${[...eventIds].join(", ")}.`, "MIXED_EVENTS", false);

  const eventId = [...eventIds][0]!;
  const detail = await eventBySlugOrId(eventId);
  const event = detail?.event;
  const now = Date.now();
  if (!event || (event.lifecycleStatus ?? "PUBLISHED") !== "PUBLISHED" || Date.parse(event.startsAt) <= now) {
    return reject("EVENT_UNAVAILABLE", `Event ${eventId} is not published or has already started.`, "UNAVAILABLE", true);
  }
  if (event.approvalRequired) {
    return reject("EVENT_UNAVAILABLE", `Event ${eventId} requires organiser approval before payment; not sold on WhatsApp.`, "UNAVAILABLE", true);
  }

  // Merge lines that resolve to the same tier.
  const qtyByTier = new Map<string, { quantity: number; retailerIds: string[]; lines: CartLine[] }>();
  for (const item of items) {
    const tierId = String(byRetailer.get(item.retailerId)!.tier_id);
    const agg = qtyByTier.get(tierId) ?? { quantity: 0, retailerIds: [], lines: [] };
    agg.quantity += item.quantity;
    agg.retailerIds.push(item.retailerId);
    agg.lines.push(item);
    qtyByTier.set(tierId, agg);
  }

  const lines: StoredLine[] = [];
  let totalQty = 0;
  for (const [tierId, agg] of qtyByTier) {
    const tier = event.tiers.find((t) => t.id === tierId);
    if (!tier || tier.isActive === false || tier.salesPhase === "UPCOMING") {
      return reject("TIER_UNAVAILABLE", `Tier ${tierId} (${agg.retailerIds.join(", ")}) is missing, inactive or not on sale.`, "UNAVAILABLE", true);
    }
    for (const l of agg.lines) {
      if (l.itemPrice === null || Math.abs(l.itemPrice - tier.priceInr) > 0.001) {
        return reject(
          "PRICE_MISMATCH",
          `Catalog price ${l.itemPrice ?? "missing"} for ${l.retailerId} does not match tier ${tier.id} price ${tier.priceInr}.`,
          "PRICE_CHANGED",
          true
        );
      }
    }
    if (agg.quantity > tier.maxPerOrder) {
      return reject("QUANTITY", `Quantity ${agg.quantity} exceeds max ${tier.maxPerOrder} for tier ${tier.id}.`, "QUANTITY", false, `max ${tier.maxPerOrder} per order`);
    }
    if (tier.salesPhase === "SOLD_OUT" || tier.remainingQuota < agg.quantity) {
      return reject("SOLD_OUT", `Tier ${tier.id} has ${tier.remainingQuota} left; cart wants ${agg.quantity}.`, "SOLD_OUT", false, tier.name);
    }
    totalQty += agg.quantity;
    lines.push({ retailerId: agg.retailerIds[0]!, tierId, tierName: tier.name, quantity: agg.quantity, unitPriceInr: tier.priceInr });
  }
  if (totalQty > 10) return reject("QUANTITY", `Total quantity ${totalQty} exceeds 10 per order.`, "QUANTITY", false, "max 10 per order");

  const organizationId = event.organizationId ?? String(mapped[0]!.organization_id);
  const upi = await getPublicOrganiserPaymentInfo(organizationId);
  if (!upi.upiEnabled || !upi.upiId || !upi.payeeDisplayName) {
    return reject("PAYMENT_UNAVAILABLE", `Organisation ${organizationId} has no enabled direct UPI profile.`, "PAYMENT_UNAVAILABLE", true);
  }

  const breakdown = calculatePriceBreakdown({
    tiers: event.tiers,
    selections: lines.map((l) => ({ tierId: l.tierId, quantity: l.quantity })),
    offers: []
  });
  return { ok: true, organizationId, event, lines, subtotalInr: breakdown.subtotalInr, totalInr: breakdown.totalInr };
}

function eventWhen(event: PulseEvent): string {
  return formatPassDateTime(event.startsAt, event.dateLabel);
}

function summaryFor(event: PulseEvent, lines: StoredLine[], totalInr: number): string {
  return copy.cartSummary(event.title, eventWhen(event), lines, totalInr);
}

async function handleCart(ctx: Ctx, order: NonNullable<InboundWaMessage["order"]>): Promise<void> {
  const open = ctx.checkout;
  if (open) {
    if (open.payment_claimed_at) {
      const ref = open.booking_id ? (await loadBookingForPasses(open.booking_id))?.referenceCode ?? "" : "";
      ctx.replies.push({ text: copy.orderLockedAwaitingVerification(ref) });
      ctx.outcome = "CART_IGNORED_ORDER_LOCKED";
      return;
    }
    await ctx.client.query("UPDATE whatsapp_checkouts SET pending_cart_message_id = $2, updated_at = NOW() WHERE id = $1", [open.id, ctx.messageId]);
    const ev = open.event_id ? await eventBySlugOrId(open.event_id) : null;
    const summary = ev ? summaryFor(ev.event, open.items_json, open.total_inr) : "";
    ctx.replies.push({ text: copy.openOrderExists(summary) });
    ctx.outcome = "CART_PENDING_REPLACEMENT";
    return;
  }
  await startCheckoutFromCart(ctx, ctx.messageId, order);
}

async function startCheckoutFromCart(ctx: Ctx, cartMessageId: string, order: NonNullable<InboundWaMessage["order"]>): Promise<void> {
  const v = await validateCart(order);
  const id = `wck_${crypto.randomUUID().slice(0, 12)}`;
  const base = [id, ctx.contact.key, ctx.contact.userId, ctx.contact.phone, ctx.contact.profileName, cartMessageId, order.catalogId];
  if (!v.ok) {
    const rejected = await ctx.client.query(
      `INSERT INTO whatsapp_checkouts
         (id, contact_key, wa_user_id, wa_phone, profile_name, cart_message_id, catalog_id, items_json, state, close_reason, last_inbound_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,'CANCELLED',$9,NOW())
       ON CONFLICT (cart_message_id) DO NOTHING
       RETURNING *`,
      [...base, JSON.stringify(order.items), `${v.code}: ${v.detail}`]
    );
    // Linked so the inbox row points at the refused cart (it is closed, so it never takes replies).
    ctx.checkout = (rejected.rows[0] as CheckoutRow | undefined) ?? null;
    ctx.replies.push({ text: copy.cartRejected(v.customer, v.customerDetail) });
    ctx.needsHuman = v.needsHuman;
    ctx.outcome = `CART_REJECTED_${v.code}`;
    await recordOpsEvent({
      category: "BOOKING_FAILURE",
      severity: v.needsHuman ? "WARN" : "INFO",
      message: `WhatsApp catalog cart rejected: ${v.code}`,
      metadata: { checkoutId: id, detail: v.detail }
    }).catch(() => {});
    return;
  }
  const inserted = await ctx.client.query(
    `INSERT INTO whatsapp_checkouts
       (id, contact_key, wa_user_id, wa_phone, profile_name, cart_message_id, catalog_id, items_json,
        organization_id, event_id, subtotal_inr, total_inr, state, last_completed_stage, last_inbound_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,'COLLECTING_AGE','CART_RECEIVED',NOW())
     ON CONFLICT (cart_message_id) DO NOTHING
     RETURNING *`,
    [...base, JSON.stringify(v.lines), v.organizationId, v.event.id, v.subtotalInr, v.totalInr]
  );
  ctx.checkout = (inserted.rows[0] as CheckoutRow | undefined) ?? null;
  ctx.replies.push({ text: copy.cartAccepted(summaryFor(v.event, v.lines, v.totalInr)) });
  ctx.outcome = "CART_ACCEPTED";
}

// --- text replies ------------------------------------------------------------

function resumePrompt(c: CheckoutRow): string {
  switch (c.state) {
    case "COLLECTING_AGE":
      return copy.askAge();
    case "COLLECTING_GENDER":
      return copy.askGender();
    case "COLLECTING_CITY":
      return copy.askCity();
    case "AWAITING_PAYMENT":
      return c.payment_claimed_at ? copy.claimAlreadyReceived() : copy.needUtr();
    default:
      return "";
  }
}

async function handleText(ctx: Ctx, text: string, command: ReturnType<typeof parseCommand>): Promise<void> {
  const open = ctx.checkout;
  if (command === "HUMAN") {
    ctx.needsHuman = true;
    ctx.replies.push({ text: copy.humanWillReply() });
    if (open) ctx.replies.push({ text: resumePrompt(open) });
    ctx.outcome = "HUMAN_REQUESTED";
    return;
  }
  if (command === "STATUS") {
    await replyStatus(ctx);
    return;
  }
  if (command === "CANCEL") {
    await cancelOpen(ctx, "CUSTOMER_CANCELLED", true);
    return;
  }
  if (command === "NEW") {
    await replaceWithPendingCart(ctx);
    return;
  }

  if (!open) {
    const faq = detectFaq(text);
    if (faq) {
      ctx.needsHuman = true;
      ctx.replies.push({ text: copy.humanWillReply() });
      ctx.outcome = "QUESTION_WITHOUT_ORDER";
    } else {
      // One catalog hint per customer per day, never a repeated greeting.
      const day = new Date().toISOString().slice(0, 10);
      ctx.replies.push({ text: copy.catalogHint(commerceCatalogUrl()), key: `wa-catalog-hint:${ctx.contact.key}:${day}` });
      ctx.outcome = "CATALOG_HINT";
    }
    return;
  }

  switch (open.state) {
    case "COLLECTING_AGE": {
      const age = parseAge(text);
      if (age !== null) return acceptAge(ctx, open, age);
      return answerOrReprompt(ctx, open, text, copy.askAge());
    }
    case "COLLECTING_GENDER": {
      const gender = parseGender(text);
      if (gender) {
        await ctx.client.query("UPDATE whatsapp_checkouts SET gender = $2, last_completed_stage = 'GENDER', updated_at = NOW() WHERE id = $1", [open.id, gender]);
        open.gender = gender;
        ctx.outcome = "GENDER_RECORDED";
        return advance(ctx, open);
      }
      return answerOrReprompt(ctx, open, text, copy.askGender());
    }
    case "COLLECTING_CITY": {
      // Questions first: "where is the venue" must not become a city.
      const faq = detectFaq(text);
      const city = faq ? null : parseCity(text);
      if (city) {
        await ctx.client.query("UPDATE whatsapp_checkouts SET city = $2, last_completed_stage = 'CITY', updated_at = NOW() WHERE id = $1", [open.id, city]);
        open.city = city;
        ctx.outcome = "CITY_RECORDED";
        return advance(ctx, open);
      }
      return answerOrReprompt(ctx, open, text, copy.askCity());
    }
    case "READY_FOR_PAYMENT":
      return toPayment(ctx, open);
    case "AWAITING_PAYMENT": {
      const utr = extractUtr(text);
      if (utr) return submitClaim(ctx, open, utr);
      if (open.payment_claimed_at) return answerOrReprompt(ctx, open, text, copy.claimAlreadyReceived());
      if (looksLikePaymentClaimWithoutUtr(text) && !detectFaq(text)) {
        ctx.replies.push({ text: copy.needUtr() });
        ctx.outcome = "UTR_REQUESTED";
        return;
      }
      const booking = open.booking_id ? await loadBookingForPasses(open.booking_id) : null;
      return answerOrReprompt(ctx, open, text, booking ? copy.payReminder(open.total_inr, booking.referenceCode) : copy.needUtr());
    }
    default:
      return;
  }
}

function handleMedia(ctx: Ctx): void {
  const open = ctx.checkout;
  if (!open) return;
  ctx.replies.push({ text: open.state === "AWAITING_PAYMENT" && !open.payment_claimed_at ? copy.needUtrNotScreenshot() : resumePrompt(open) });
  ctx.outcome = "MEDIA_REDIRECTED";
}

async function acceptAge(ctx: Ctx, open: CheckoutRow, age: number): Promise<void> {
  const ev = open.event_id ? await eventBySlugOrId(open.event_id) : null;
  const minAge = minimumAgeFromLimit(ev?.event.ageLimit);
  if (minAge !== null && age < minAge) {
    await setState(ctx, open, "CANCELLED", { closeReason: `AGE_RESTRICTED: event requires ${minAge}+` });
    ctx.replies.push({ text: copy.underAge(minAge) });
    ctx.outcome = "AGE_RESTRICTED";
    return;
  }
  // Replying with the age right after the notice is the recorded consent for these three details.
  await ctx.client.query(
    `UPDATE whatsapp_checkouts
        SET age = $2, consent_at = NOW(), consent_notice_version = $3, last_completed_stage = 'AGE', updated_at = NOW()
      WHERE id = $1`,
    [open.id, age, copy.CHECKOUT_NOTICE_VERSION]
  );
  const key = consentKeyFor(ctx.contact);
  if (key && open.organization_id) {
    await ctx.client.query(
      `INSERT INTO communication_consents (id, organization_id, phone, channel, purpose, status, source, notice_version)
       VALUES ($1,$2,$3,'WHATSAPP','BOOKING_DETAILS','OPTED_IN','whatsapp_checkout_age_reply',$4)
       ON CONFLICT (organization_id, phone, channel, purpose) DO UPDATE
         SET status = 'OPTED_IN', notice_version = EXCLUDED.notice_version, consented_at = NOW(), withdrawn_at = NULL, updated_at = NOW()`,
      [`cns_${crypto.randomUUID().slice(0, 12)}`, open.organization_id, key, copy.CHECKOUT_NOTICE_VERSION]
    );
  }
  open.age = age;
  ctx.outcome = "AGE_RECORDED";
  await advance(ctx, open);
}

/** Ask only for what is still missing; with all three details, go straight to payment. */
async function advance(ctx: Ctx, open: CheckoutRow): Promise<void> {
  const next = open.age === null ? "COLLECTING_AGE" : !open.gender ? "COLLECTING_GENDER" : !open.city ? "COLLECTING_CITY" : null;
  if (next) {
    if (next !== open.state) await setState(ctx, open, next);
    ctx.replies.push({ text: resumePrompt(open) });
    return;
  }
  await toPayment(ctx, open);
}

function holderName(profileName: string | null): string {
  const clean = (profileName ?? "").replace(/[\p{C}<>]/gu, "").trim().slice(0, 60);
  return /\p{L}/u.test(clean) ? clean : "WhatsApp Guest";
}

async function createBookingFor(open: CheckoutRow, idempotencyKey: string): Promise<BookingRecord> {
  const pool = getPool()!;
  const slug = (await pool.query("SELECT slug FROM events WHERE id = $1", [open.event_id])).rows[0]?.slug;
  if (!slug) throw new Error("Event not found.");
  const qty = new Map<string, number>();
  for (const l of open.items_json) qty.set(l.tierId, (qty.get(l.tierId) ?? 0) + l.quantity);
  return createDemoBooking(
    {
      eventSlug: String(slug),
      attendeeName: holderName(open.profile_name),
      attendeeEmail: "",
      attendeePhone: open.wa_phone,
      items: [...qty].map(([tierId, quantity]) => ({ tierId, quantity })),
      paymentChannel: "ORGANISER_UPI",
      idempotencyKey: idempotencyKey.slice(0, 80)
    } as Parameters<typeof createDemoBooking>[0],
    { userId: null }
  );
}

async function toPayment(ctx: Ctx, open: CheckoutRow): Promise<void> {
  await setState(ctx, open, "READY_FOR_PAYMENT", { stage: "DETAILS_COMPLETE" });
  let booking: BookingRecord;
  try {
    booking = await createBookingFor(open, `wa-checkout:${open.id}`);
  } catch (err) {
    const reason = err instanceof Error ? err.message.slice(0, 160) : "unknown";
    await setState(ctx, open, "CANCELLED", { closeReason: `BOOKING_FAILED: ${reason}` });
    ctx.replies.push({ text: `Sorry, we couldn't reserve your passes (${reason}). A NIGHTLIFEZ team member will reply here.` });
    ctx.needsHuman = true;
    ctx.outcome = "BOOKING_FAILED";
    return;
  }
  const upi = await getPublicOrganiserPaymentInfo(booking.organizationId ?? open.organization_id ?? "");
  if (!upi.upiEnabled || !upi.upiId || !upi.payeeDisplayName) {
    await cancelDemoBooking(booking.id, "WhatsApp checkout: organiser UPI disabled").catch(() => {});
    await setState(ctx, open, "CANCELLED", { closeReason: "PAYMENT_UNAVAILABLE" });
    ctx.replies.push({ text: copy.cartRejected("PAYMENT_UNAVAILABLE") });
    ctx.needsHuman = true;
    ctx.outcome = "PAYMENT_UNAVAILABLE";
    return;
  }
  await ctx.client.query(
    `UPDATE whatsapp_checkouts
        SET booking_id = $2, total_inr = $3, state = 'AWAITING_PAYMENT', last_completed_stage = 'PAYMENT_INSTRUCTIONS_SENT', updated_at = NOW()
      WHERE id = $1`,
    [open.id, booking.id, booking.totalInr]
  );
  open.booking_id = booking.id;
  open.total_inr = booking.totalInr;
  open.state = "AWAITING_PAYMENT";
  ctx.replies.push({
    text: copy.paymentInstructions({
      totalInr: booking.totalInr,
      payeeName: upi.payeeDisplayName,
      upiId: upi.upiId,
      referenceCode: booking.referenceCode,
      holdMinutes: CHECKOUT_HOLD_MINUTES,
      organiserNote: upi.paymentInstructions ? upi.paymentInstructions.replace(/\s+/g, " ").slice(0, 300) : null
    })
  });
  ctx.outcome = "PAYMENT_INSTRUCTIONS_SENT";
}

function holdLapsed(b: BookingRecord): boolean {
  return (
    b.status === "EXPIRED" ||
    (b.status === "AWAITING_PAYMENT_VERIFICATION" && !b.paymentSubmittedAt && Boolean(b.paymentExpiresAt) && Date.parse(b.paymentExpiresAt!) <= Date.now())
  );
}

/** A UTR becomes a claim on the existing booking, for the organiser to verify. Never a payment. */
async function submitClaim(ctx: Ctx, open: CheckoutRow, utr: string): Promise<void> {
  if (open.payment_claimed_at) {
    ctx.replies.push({ text: copy.claimAlreadyReceived() });
    ctx.outcome = "CLAIM_ALREADY_RECEIVED";
    return;
  }
  let booking = open.booking_id ? await loadBookingForPasses(open.booking_id) : null;
  if (!booking || holdLapsed(booking)) {
    // Paid after the hold lapsed: re-reserve the same cart if stock allows, else a person decides.
    try {
      booking = await createBookingFor(open, `wa-checkout:${open.id}:utr:${utr}`);
      await ctx.client.query("UPDATE whatsapp_checkouts SET booking_id = $2, total_inr = $3, updated_at = NOW() WHERE id = $1", [
        open.id,
        booking.id,
        booking.totalInr
      ]);
      open.booking_id = booking.id;
      ctx.replies.push({ text: copy.holdRecreated(booking.referenceCode) });
    } catch (err) {
      ctx.replies.push({ text: copy.holdLostNeedsHuman() });
      ctx.needsHuman = true;
      ctx.outcome = "HOLD_LOST_AFTER_PAYMENT";
      await recordOpsEvent({
        category: "PAYMENT_FAILURE",
        severity: "ERROR",
        message: "WhatsApp customer sent a UTR after the hold lapsed and the passes could not be re-reserved",
        metadata: { checkoutId: open.id, utrTail: utr.slice(-4), error: err instanceof Error ? err.message.slice(0, 160) : "unknown" }
      }).catch(() => {});
      return;
    }
  }
  if (booking.paymentSubmittedAt) {
    // A claim already reached the booking (a retried message after a partial failure): record it, never submit twice.
    await ctx.client.query(
      "UPDATE whatsapp_checkouts SET payment_claimed_at = COALESCE(payment_claimed_at, NOW()), updated_at = NOW() WHERE id = $1",
      [open.id]
    );
    open.payment_claimed_at = new Date();
    ctx.replies.push({ text: copy.claimAlreadyReceived() });
    ctx.outcome = "CLAIM_ALREADY_ON_BOOKING";
    return;
  }
  try {
    await submitAttendeeUpiClaim(
      booking.id,
      {
        claimedPaid: true,
        transactionRef: utr,
        expectedAmountInr: booking.totalInr,
        claimToken: createUpiClaimToken(booking.id, booking.referenceCode)
      },
      null
    );
  } catch (err) {
    ctx.replies.push({ text: copy.claimProblemNeedsHuman() });
    ctx.needsHuman = true;
    ctx.outcome = "CLAIM_REJECTED";
    await recordOpsEvent({
      category: "PAYMENT_FAILURE",
      severity: "WARN",
      message: "WhatsApp UPI claim could not be recorded",
      metadata: { checkoutId: open.id, bookingId: booking.id, utrTail: utr.slice(-4), error: err instanceof Error ? err.message.slice(0, 160) : "unknown" }
    }).catch(() => {});
    return;
  }
  await ctx.client.query(
    "UPDATE whatsapp_checkouts SET payment_claimed_at = NOW(), last_completed_stage = 'PAYMENT_CLAIM_SUBMITTED', updated_at = NOW() WHERE id = $1",
    [open.id]
  );
  open.payment_claimed_at = new Date();
  ctx.replies.push({ text: copy.claimReceived(utr.slice(-4)) });
  ctx.outcome = "CLAIM_SUBMITTED";
}

async function cancelOpen(ctx: Ctx, reason: string, reply: boolean): Promise<boolean> {
  const open = ctx.checkout;
  if (!open) {
    if (reply) ctx.replies.push({ text: copy.noOpenOrder(commerceCatalogUrl()) });
    ctx.outcome = "NO_OPEN_ORDER";
    return false;
  }
  if (open.payment_claimed_at) {
    if (reply) ctx.replies.push({ text: copy.cannotCancelAfterClaim() });
    ctx.outcome = "CANCEL_REFUSED_CLAIM_SUBMITTED";
    return false;
  }
  if (open.booking_id) {
    // Releases the held stock. An already expired hold has nothing left to release.
    await cancelDemoBooking(open.booking_id, "Cancelled by customer on WhatsApp").catch(() => {});
  }
  await setState(ctx, open, "CANCELLED", { closeReason: reason });
  if (reply) ctx.replies.push({ text: copy.cancelled() });
  ctx.outcome = reason;
  return true;
}

async function replaceWithPendingCart(ctx: Ctx): Promise<void> {
  const open = ctx.checkout;
  if (!open?.pending_cart_message_id) {
    ctx.replies.push({ text: copy.noOpenOrder(commerceCatalogUrl()) });
    ctx.outcome = "NO_PENDING_CART";
    return;
  }
  const pendingId = open.pending_cart_message_id;
  const pending = (await ctx.client.query("SELECT message_json FROM whatsapp_inbound_messages WHERE wa_message_id = $1", [pendingId])).rows[0];
  const order = (pending?.message_json as StoredMessage | undefined)?.order;
  if (!order) {
    ctx.replies.push({ text: copy.noOpenOrder(commerceCatalogUrl()) });
    ctx.outcome = "NO_PENDING_CART";
    return;
  }
  if (!(await cancelOpen(ctx, "REPLACED_BY_NEW_CART", false))) {
    ctx.replies.push({ text: copy.cannotCancelAfterClaim() });
    return;
  }
  ctx.checkout = null;
  await startCheckoutFromCart(ctx, pendingId, order);
}

async function replyStatus(ctx: Ctx): Promise<void> {
  let row: CheckoutRow | null = ctx.checkout;
  if (!row) {
    row =
      ((
        await ctx.client.query("SELECT * FROM whatsapp_checkouts WHERE contact_key = $1 ORDER BY updated_at DESC LIMIT 1", [ctx.contact.key])
      ).rows[0] as CheckoutRow | undefined) ?? null;
  }
  const ref = row?.booking_id ? (await loadBookingForPasses(row.booking_id))?.referenceCode ?? null : null;
  ctx.replies.push({ text: copy.statusLine(row?.state ?? "NONE", ref) });
  if (ctx.checkout) ctx.replies.push({ text: resumePrompt(ctx.checkout) });
  ctx.outcome = "STATUS";
}

// --- questions -----------------------------------------------------------------

const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** Answers only from verified event data; returns null for anything it can't answer. */
function faqAnswer(intent: FaqIntent, event: PulseEvent, venue: Venue | null, open: CheckoutRow): string | null {
  const onSale = event.tiers.filter((t) => t.isActive !== false && t.salesPhase !== "UPCOMING");
  switch (intent) {
    case "PRICE": {
      if (onSale.length === 0) return null;
      const prices = onSale.map((t) => `${t.name} ${inr(t.priceInr)}${t.salesPhase === "SOLD_OUT" || t.remainingQuota <= 0 ? " (sold out)" : ""}`).join(" · ");
      return `Prices: ${prices}. Your order total is ${inr(open.total_inr)} including booking fees.`;
    }
    case "VENUE": {
      const city = findLocationBySlug(event.citySlug)?.name;
      const parts = [event.venueName, venue?.address, city].filter((p) => p && String(p).trim());
      return parts.length ? `Venue: ${parts.join(", ")}.` : null;
    }
    case "DATE":
      return event.startsAt || event.dateLabel ? `Date & time: ${formatPassDateTime(event.startsAt, event.dateLabel)}.` : null;
    case "VIP": {
      const vip = event.tiers.filter((t) => /\bvip\b/i.test(t.name) && t.isActive !== false);
      if (vip.length === 0) return `This event has no VIP pass. Available: ${onSale.map((t) => t.name).join(", ")}.`;
      return vip
        .map((t) => (t.salesPhase === "SOLD_OUT" || t.remainingQuota <= 0 ? `${t.name} is sold out.` : `${t.name} is available at ${inr(t.priceInr)}.`))
        .join(" ");
    }
    case "INCLUDES": {
      const descs = open.items_json
        .map((l) => event.tiers.find((t) => t.id === l.tierId))
        .filter((t) => t && t.description?.trim())
        .map((t) => `${t!.name}: ${t!.description.trim()}`);
      return descs.length ? descs.join("\n") : null;
    }
    case "AGE_LIMIT":
      return event.ageLimit?.trim() ? `Age limit: ${event.ageLimit.trim()}.` : null;
  }
}

/** Answer a question (verified data only), then continue from the current step without resetting anything. */
async function answerOrReprompt(ctx: Ctx, open: CheckoutRow, text: string, prompt: string): Promise<void> {
  const faq = detectFaq(text);
  if (!faq) {
    ctx.replies.push({ text: prompt });
    ctx.outcome = "REPROMPTED";
    return;
  }
  const ev = open.event_id ? await eventBySlugOrId(open.event_id) : null;
  const answers: string[] = [];
  let unknown = faq.unknownQuestion || !ev;
  if (ev) {
    for (const intent of faq.intents) {
      const a = faqAnswer(intent, ev.event, ev.venue, open);
      if (a) answers.push(a);
      else unknown = true;
    }
  }
  if (unknown) {
    answers.push(copy.humanWillReply());
    ctx.needsHuman = true;
  }
  ctx.replies.push({ text: `${answers.join("\n")}\n\n${prompt}` });
  ctx.outcome = unknown ? "QUESTION_HANDED_OFF" : "QUESTION_ANSWERED";
}

// ---------------------------------------------------------------------------
// 3. Replies through communication_outbox
// ---------------------------------------------------------------------------

async function queueReplies(ctx: Ctx): Promise<string[]> {
  const texts = ctx.replies.filter((r) => r.text.trim());
  if (texts.length === 0) return [];
  const orgId = ctx.checkout?.organization_id ?? commerceDefaultOrganizationId();
  const ids: string[] = [];
  for (let i = 0; i < texts.length; i++) {
    const r = texts[i]!;
    const res = await ctx.client.query(
      `INSERT INTO communication_outbox
         (id, organization_id, event_id, recipient_phone, recipient_user_id, recipient_name, purpose, rendered_body,
          variables_json, idempotency_key, status, provider, timezone, created_by, booking_id, message_kind)
       VALUES ($1,$2,$3,$4,$5,$6,'TRANSACTIONAL',$7,'{}'::jsonb,$8,'QUEUED',$9,'Asia/Kolkata','system:wa-commerce',$10,$11)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING id`,
      [
        `out_${crypto.randomUUID().slice(0, 10)}`,
        orgId,
        ctx.checkout?.event_id ?? null,
        ctx.contact.phone ?? "",
        ctx.contact.userId,
        ctx.contact.profileName ?? "WhatsApp customer",
        r.text,
        r.key ?? `wa-reply:${ctx.messageId}:${i}`,
        getWhatsAppMessagingConfig().configured ? "whatsapp" : "sandbox_mock",
        ctx.checkout?.booking_id ?? null,
        SESSION_TEXT_KIND
      ]
    );
    if (res.rows[0]) ids.push(String(res.rows[0].id));
  }
  return ids;
}

function metaErrorSummary(status: number, body: unknown): string {
  const err = (body as { error?: { code?: number; message?: string } } | null)?.error;
  const parts = [`Meta HTTP ${status}`];
  if (err?.code) parts.push(`code ${err.code}`);
  if (err?.message) parts.push(String(err.message).replace(/[A-Za-z0-9_-]{40,}/g, "[redacted]").slice(0, 140));
  return parts.join(": ");
}

export interface SessionDispatchResult {
  status: "SENT" | "SIMULATED_SANDBOX" | "FAILED" | "SUPPRESSED" | "SKIPPED" | "UNCERTAIN";
  reason: string | null;
}

/**
 * Send one queued reply. Free-form text only inside the 24-hour customer service window,
 * never to an opted-out customer, and never outside the test allowlist.
 */
export async function dispatchSessionMessage(outboxId: string): Promise<SessionDispatchResult> {
  const pool = getPool();
  if (!pool) return { status: "SKIPPED", reason: "No database." };
  const claimed = (
    await pool.query(
      `UPDATE communication_outbox
          SET status = 'SENDING', attempt_count = attempt_count + 1, failure_reason = NULL,
              send_started_at = NOW(), provider_attempted_at = NULL
        WHERE id = $1 AND message_kind = $2
          AND (status = 'QUEUED' OR (status = 'FAILED' AND attempt_count < $3))
        RETURNING id, recipient_phone, recipient_user_id, rendered_body, attempt_count`,
      [outboxId, SESSION_TEXT_KIND, SESSION_TEXT_MAX_ATTEMPTS]
    )
  ).rows[0];
  if (!claimed) return { status: "SKIPPED", reason: "Not claimable." };

  const finish = async (status: SessionDispatchResult["status"], reason: string | null, providerMessageId: string | null = null, provider = "whatsapp") => {
    await pool.query(
      `UPDATE communication_outbox
          SET status = $2, failure_reason = $3, provider_message_id = $4, provider = $5,
              sent_at = CASE WHEN $2 IN ('SENT','SIMULATED_SANDBOX') THEN NOW() ELSE sent_at END
        WHERE id = $1 AND status = 'SENDING'`,
      [outboxId, status, reason, providerMessageId, provider]
    );
    return { status, reason };
  };

  // The master switch is checked again at send time: turning it off stops queued replies too.
  if (!isCommerceAutomationEnabled()) {
    return finish("SUPPRESSED", "Not sent: WhatsApp checkout automation is switched off (WHATSAPP_COMMERCE_AUTOMATION_ENABLED).");
  }
  const phone = claimed.recipient_phone ? String(claimed.recipient_phone) : null;
  const userId = claimed.recipient_user_id ? String(claimed.recipient_user_id) : null;
  if (!isCommerceContactAllowed({ userId, phone })) {
    return finish("SUPPRESSED", "Not sent: recipient is not on WHATSAPP_COMMERCE_TEST_ALLOWLIST.");
  }
  const contactKey = userId ?? phone;
  const last = (await pool.query("SELECT MAX(wa_timestamp) AS at FROM whatsapp_inbound_messages WHERE contact_key = $1", [contactKey])).rows[0]?.at;
  if (!last || Date.now() - new Date(String(last)).getTime() > SERVICE_WINDOW_MS) {
    return finish("SUPPRESSED", "Not sent: outside the 24-hour customer service window (free-form text needs a recent customer message).");
  }
  const optedOut = await pool.query(
    "SELECT 1 FROM communication_consents WHERE phone = ANY($1::text[]) AND purpose = 'TRANSACTIONAL' AND status = 'OPTED_OUT' LIMIT 1",
    [[phone, userId].filter(Boolean)]
  );
  if ((optedOut.rowCount ?? 0) > 0) return finish("SUPPRESSED", "Not sent: customer opted out (STOP).");

  const cfg = getWhatsAppMessagingConfig();
  if (!cfg.configured) {
    if (isProductionRuntime()) return finish("FAILED", "WhatsApp Cloud API is not configured.");
    return finish("SIMULATED_SANDBOX", null, `mock_wa_${crypto.randomUUID().slice(0, 10)}`, "sandbox_mock");
  }

  // From here Meta may deliver the reply: record the attempt first, or don't send.
  try {
    await markProviderAttempt(outboxId);
  } catch (err) {
    return finish("FAILED", `Not sent: could not record the send attempt (${err instanceof Error ? err.message.slice(0, 120) : "unknown"}).`).catch(
      () => ({ status: "FAILED" as const, reason: "Not sent: database unavailable." })
    );
  }
  let httpStatus: number | null = null;
  let body: unknown = null;
  try {
    const res = await fetch(`https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cfg.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        ...(phone ? { to: phone.replace(/^\+/, "") } : { recipient: userId }),
        type: "text",
        biz_opaque_callback_data: outboxCallbackData(outboxId),
        text: { preview_url: false, body: String(claimed.rendered_body).slice(0, 4096) }
      })
    });
    httpStatus = res.status;
    body = await res.json().catch(() => null);
  } catch (err) {
    return finishUncertain(`No answer from WhatsApp (${err instanceof Error ? err.message.slice(0, 120) : "unknown"}). ${UNCERTAIN_REASON}`);
  }
  const outcome = classifyProviderResponse(httpStatus, body);
  if (outcome === "REJECTED") return finish("FAILED", `Text send failed (${metaErrorSummary(httpStatus ?? 0, body)})`);
  if (outcome === "UNCERTAIN") return finishUncertain(`Text send outcome unknown (${metaErrorSummary(httpStatus ?? 0, body)}). ${UNCERTAIN_REASON}`);
  const id = String((body as { messages: Array<{ id: string }> }).messages[0]!.id);
  try {
    return await finish("SENT", null, id);
  } catch (err) {
    // Accepted but not recorded: never FAILED (that would resend). The stale sweep makes it UNCERTAIN and
    // Meta's status webhook settles it via the callback data.
    console.error(`[wa-checkout] reply accepted by WhatsApp but not recorded: outbox=${outboxId} message=${id}`);
    return { status: "UNCERTAIN", reason: `Accepted by WhatsApp (${id}) but not recorded: ${err instanceof Error ? err.message.slice(0, 120) : "unknown"}` };
  }

  async function finishUncertain(reason: string): Promise<SessionDispatchResult> {
    await recordOpsEvent({
      category: "WEBHOOK_BACKLOG",
      severity: "WARN",
      message: "WhatsApp checkout reply outcome unknown; not resent",
      metadata: { outboxId }
    }).catch(() => {});
    return finish("UNCERTAIN", reason);
  }
}

// ---------------------------------------------------------------------------
// 4. Cron safety net
// ---------------------------------------------------------------------------

export async function runCommerceSweep(): Promise<{ inboxContacts: number; replies: number; expired: number; suppressed: number; stale: number }> {
  const pool = getPool();
  if (!pool) return { inboxContacts: 0, replies: 0, expired: 0, suppressed: 0, stale: 0 };
  await ensureSchemaBootstrapped(pool);
  if (!isCommerceAutomationEnabled()) {
    // Switched off: queued checkout replies are suppressed (visible), never sent later by surprise.
    const off = await pool.query(
      `UPDATE communication_outbox
          SET status = 'SUPPRESSED', next_retry_at = NULL,
              failure_reason = 'Not sent: WhatsApp checkout automation is switched off (WHATSAPP_COMMERCE_AUTOMATION_ENABLED).'
        WHERE message_kind = $1 AND status IN ('QUEUED','FAILED')`,
      [SESSION_TEXT_KIND]
    );
    return { inboxContacts: 0, replies: 0, expired: 0, suppressed: off.rowCount ?? 0, stale: 0 };
  }
  // Messages that waited over an hour (automation was off, or processing kept failing) are not
  // answered late: they are marked STALE for a person to follow up.
  const stale = await pool.query(
    `UPDATE whatsapp_inbound_messages SET status = 'STALE', needs_human = TRUE,
            outcome = COALESCE(outcome, 'Not processed within an hour; not answered automatically.')
      WHERE status = 'PENDING' AND received_at < NOW() - INTERVAL '1 hour'`
  );
  const contacts = (
    await pool.query(
      `SELECT DISTINCT contact_key FROM whatsapp_inbound_messages
        WHERE status = 'PENDING' AND received_at < NOW() - INTERVAL '30 seconds' LIMIT 50`
    )
  ).rows.map((r) => String(r.contact_key));
  await processInboundForContacts(contacts);

  // Replies are conversational: retry briefly, then leave them visibly FAILED.
  const replyIds = (
    await pool.query(
      `SELECT id FROM communication_outbox
        WHERE message_kind = $1 AND created_at > NOW() - INTERVAL '15 minutes'
          AND ((status = 'QUEUED' AND created_at < NOW() - INTERVAL '30 seconds') OR (status = 'FAILED' AND attempt_count < $2))
        ORDER BY created_at ASC LIMIT 100`,
      [SESSION_TEXT_KIND, SESSION_TEXT_MAX_ATTEMPTS]
    )
  ).rows.map((r) => String(r.id));
  for (const id of replyIds) await dispatchSessionMessage(id);

  const expired = await pool.query(
    `UPDATE whatsapp_checkouts SET state = 'EXPIRED', close_reason = COALESCE(close_reason, 'IDLE_24H'), updated_at = NOW()
      WHERE updated_at < NOW() - INTERVAL '24 hours'
        AND (state IN ('CART_RECEIVED','COLLECTING_AGE','COLLECTING_GENDER','COLLECTING_CITY','READY_FOR_PAYMENT')
             OR (state = 'AWAITING_PAYMENT' AND payment_claimed_at IS NULL))`
  );
  return { inboxContacts: contacts.length, replies: replyIds.length, expired: expired.rowCount ?? 0, suppressed: 0, stale: stale.rowCount ?? 0 };
}

/** For staff tooling and tests: the checkout state of a WhatsApp customer. */
export async function getLatestCheckoutForContact(contactKey: string): Promise<Record<string, unknown> | null> {
  const pool = getPool();
  if (!pool) return null;
  return (await pool.query("SELECT * FROM whatsapp_checkouts WHERE contact_key = $1 ORDER BY created_at DESC LIMIT 1", [contactKey])).rows[0] ?? null;
}

export { genderLabel };
