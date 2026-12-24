import crypto from "node:crypto";
import { isMarketplaceMode } from "./marketplace/config.ts";
import {
  commsConsentSchema,
  maskPhoneNumber,
  normalizePhoneNumber,
  scheduleCommsSchema,
  upsertCommsTemplateSchema,
  type AttendeeCrmProfile,
  type AttendeeSegmentKey,
  type CommunicationConsentRecord,
  type CommunicationOutboxRecord,
  type CommunicationTemplateRecord,
  type UserAccount
} from "@nightlifez/shared";
import { recordAuditLog } from "./authStore.ts";
import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import { getPool } from "./db.ts";
import { onPassDeliveryOutcome } from "./waCommerce/checkoutSync.ts";
import { reconcileFromStatusWebhook } from "./outboxRecovery.ts";
import { isEligibleRealPaidBooking } from "./growthEngineService.ts";
import { getMemoryStore } from "./memoryStore.ts";
import { isProductionRuntime } from "./smsProvider.ts";

export function maskEmailAddress(email: string): string {
  const [local, domain] = email.split("@");
  if (!local || !domain) return "***";
  const prefix = local.slice(0, 2);
  return `${prefix}***@${domain}`;
}

export function getWhatsAppMessagingConfig() {
  const enabled = process.env.WHATSAPP_ENABLED === "true";
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim() ?? "";
  const accessToken =
    process.env.WHATSAPP_ACCESS_TOKEN?.trim() || process.env.nightlifezapiadmin?.trim() || "";
  const apiVersion = process.env.WHATSAPP_API_VERSION?.trim() || "v27.0";
  const appSecret = process.env.WHATSAPP_APP_SECRET?.trim() ?? "";
  const verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim() ?? "";
  const configured = enabled && Boolean(phoneNumberId && accessToken);
  return { enabled, configured, phoneNumberId, accessToken, apiVersion, appSecret, verifyToken };
}

export function verifyMetaWebhookSignature(rawBody: string, signatureHeader: string | null): boolean {
  const { appSecret } = getWhatsAppMessagingConfig();
  if (!appSecret || !signatureHeader || !signatureHeader.startsWith("sha256=")) {
    return false;
  }
  const provided = signatureHeader.slice("sha256=".length).trim();
  const expected = crypto.createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function defaultTemplatesForOrg(organizationId: string): CommunicationTemplateRecord[] {
  const nowIso = new Date().toISOString();
  return [
    {
      id: `tpl_booking_${organizationId.slice(-8)}`,
      organizationId,
      name: "Booking & Ticket Confirmation",
      category: "UTILITY",
      language: "en_US",
      bodyTemplate: "Hi {{1}}, your booking {{2}} for {{3}} is confirmed. Access your QR passes in /bookings.",
      variables: ["attendeeName", "referenceCode", "eventTitle"],
      approvalStatus: "APPROVED",
      metaTemplateName: "nightlifez_booking_confirmed",
      createdAt: nowIso
    },
    {
      id: `tpl_reminder_${organizationId.slice(-8)}`,
      organizationId,
      name: "Event Entry Reminder",
      category: "UTILITY",
      language: "en_US",
      bodyTemplate: "Reminder: {{1}} doors open on {{2}} at {{3}}. Keep your QR ticket ready.",
      variables: ["eventTitle", "dateLabel", "venueName"],
      approvalStatus: "APPROVED",
      metaTemplateName: "nightlifez_event_reminder",
      createdAt: nowIso
    },
    {
      id: `tpl_promo_${organizationId.slice(-8)}`,
      organizationId,
      name: "VIP Early Access Broadcast",
      category: "MARKETING",
      language: "en_US",
      bodyTemplate: "Hey {{1}}, early access is open for {{2}}! Use code {{3}} before allocation closes. Reply STOP to opt out.",
      variables: ["attendeeName", "eventTitle", "promoCode"],
      approvalStatus: "DRAFT",
      metaTemplateName: "nightlifez_vip_promo_drop",
      createdAt: nowIso
    }
  ];
}

export async function listCommunicationConsents(organizationId: string): Promise<CommunicationConsentRecord[]> {
  const pool = getPool();
  if (!pool) {
    return getMemoryStore().communicationConsents.filter((c) => c.organizationId === organizationId);
  }
  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    "SELECT * FROM communication_consents WHERE organization_id = $1 ORDER BY updated_at DESC",
    [organizationId]
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    organizationId: String(r.organization_id),
    userId: r.user_id ? String(r.user_id) : null,
    phone: String(r.phone),
    email: r.email ? String(r.email) : null,
    channel: "WHATSAPP",
    purpose: r.purpose as CommunicationConsentRecord["purpose"],
    status: r.status as CommunicationConsentRecord["status"],
    source: String(r.source),
    noticeVersion: String(r.notice_version ?? "DPDP-2026-v1"),
    consentedAt: new Date(String(r.consented_at)).toISOString(),
    withdrawnAt: r.withdrawn_at ? new Date(String(r.withdrawn_at)).toISOString() : null,
    updatedAt: new Date(String(r.updated_at)).toISOString()
  }));
}

export async function recordCommunicationConsent(
  rawInput: unknown,
  actor?: { id: string; email: string | null; role: string }
): Promise<CommunicationConsentRecord> {
  const input = commsConsentSchema.parse(rawInput);
  const phone = normalizePhoneNumber(input.phone);
  const nowIso = new Date().toISOString();
  const id = `cns_${crypto.randomUUID().slice(0, 10)}`;
  const pool = getPool();

  if (!pool) {
    const store = getMemoryStore();
    const existing = store.communicationConsents.find(
      (c) => c.organizationId === input.organizationId && c.phone === phone && c.purpose === input.purpose
    );
    if (existing) {
      existing.status = input.status;
      existing.source = input.source;
      existing.noticeVersion = input.noticeVersion;
      existing.email = input.email ?? existing.email;
      existing.updatedAt = nowIso;
      if (input.status === "OPTED_OUT") existing.withdrawnAt = nowIso;
      else {
        existing.withdrawnAt = null;
        existing.consentedAt = nowIso;
      }
      return existing;
    }
    const created: CommunicationConsentRecord = {
      id,
      organizationId: input.organizationId,
      userId: null,
      phone,
      email: input.email ?? null,
      channel: "WHATSAPP",
      purpose: input.purpose,
      status: input.status,
      source: input.source,
      noticeVersion: input.noticeVersion,
      consentedAt: nowIso,
      withdrawnAt: input.status === "OPTED_OUT" ? nowIso : null,
      updatedAt: nowIso
    };
    store.communicationConsents.unshift(created);
    return created;
  }

  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    `INSERT INTO communication_consents
      (id, organization_id, phone, email, channel, purpose, status, source, notice_version, consented_at, withdrawn_at, updated_at)
     VALUES ($1,$2,$3,$4,'WHATSAPP',$5,$6,$7,$8,$9,$10,$9)
     ON CONFLICT (organization_id, phone, channel, purpose) DO UPDATE SET
       status = EXCLUDED.status,
       source = EXCLUDED.source,
       notice_version = EXCLUDED.notice_version,
       email = COALESCE(EXCLUDED.email, communication_consents.email),
       withdrawn_at = CASE WHEN EXCLUDED.status = 'OPTED_OUT' THEN EXCLUDED.updated_at ELSE NULL END,
       consented_at = CASE WHEN EXCLUDED.status = 'OPTED_IN' THEN EXCLUDED.updated_at ELSE communication_consents.consented_at END,
       updated_at = EXCLUDED.updated_at
     RETURNING *`,
    [
      id,
      input.organizationId,
      phone,
      input.email ?? null,
      input.purpose,
      input.status,
      input.source,
      input.noticeVersion,
      nowIso,
      input.status === "OPTED_OUT" ? nowIso : null
    ]
  );
  if (actor) {
    await recordAuditLog({
      actorUserId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: `COMMS_CONSENT_${input.status}`,
      targetType: "communication_consent",
      targetId: String(res.rows[0].id),
      afterJson: { purpose: input.purpose, status: input.status, source: input.source }
    });
  }
  const r = res.rows[0];
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    userId: r.user_id ? String(r.user_id) : null,
    phone: String(r.phone),
    email: r.email ? String(r.email) : null,
    channel: "WHATSAPP",
    purpose: r.purpose as CommunicationConsentRecord["purpose"],
    status: r.status as CommunicationConsentRecord["status"],
    source: String(r.source),
    noticeVersion: String(r.notice_version ?? "DPDP-2026-v1"),
    consentedAt: new Date(String(r.consented_at)).toISOString(),
    withdrawnAt: r.withdrawn_at ? new Date(String(r.withdrawn_at)).toISOString() : null,
    updatedAt: new Date(String(r.updated_at)).toISOString()
  };
}

export async function listCommunicationTemplates(organizationId: string): Promise<CommunicationTemplateRecord[]> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const existing = store.communicationTemplates.filter((t) => t.organizationId === organizationId);
    if (existing.length > 0) return existing;
    const seeded = defaultTemplatesForOrg(organizationId);
    store.communicationTemplates.push(...seeded);
    return seeded;
  }
  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    "SELECT * FROM communication_templates WHERE organization_id = $1 ORDER BY created_at DESC",
    [organizationId]
  );
  if ((res.rowCount ?? 0) === 0) {
    const seeded = defaultTemplatesForOrg(organizationId);
    for (const t of seeded) {
      await pool.query(
        `INSERT INTO communication_templates
          (id, organization_id, name, category, language, body_template, variables_json, approval_status, meta_template_name)
         VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)
         ON CONFLICT (id) DO NOTHING`,
        [
          t.id,
          t.organizationId,
          t.name,
          t.category,
          t.language,
          t.bodyTemplate,
          JSON.stringify(t.variables),
          t.approvalStatus,
          t.metaTemplateName
        ]
      );
    }
    return seeded;
  }
  return res.rows.map((r) => ({
    id: String(r.id),
    organizationId: String(r.organization_id),
    name: String(r.name),
    category: r.category as CommunicationTemplateRecord["category"],
    language: String(r.language),
    bodyTemplate: String(r.body_template),
    variables: (r.variables_json as string[]) ?? [],
    approvalStatus: r.approval_status as CommunicationTemplateRecord["approvalStatus"],
    metaTemplateName: String(r.meta_template_name),
    createdAt: new Date(String(r.created_at)).toISOString()
  }));
}

export async function upsertCommunicationTemplate(
  rawInput: unknown,
  actor: { id: string; email: string | null; role: string }
): Promise<CommunicationTemplateRecord> {
  const input = upsertCommsTemplateSchema.parse(rawInput);
  const tpl: CommunicationTemplateRecord = {
    id: `tpl_${crypto.randomUUID().slice(0, 10)}`,
    organizationId: input.organizationId,
    name: input.name,
    category: input.category,
    language: input.language,
    bodyTemplate: input.bodyTemplate,
    variables: input.variables,
    approvalStatus: input.approvalStatus,
    metaTemplateName: input.metaTemplateName,
    createdAt: new Date().toISOString()
  };

  const pool = getPool();
  if (!pool) {
    getMemoryStore().communicationTemplates.unshift(tpl);
    return tpl;
  }
  await ensureSchemaBootstrapped(pool);
  await pool.query(
    `INSERT INTO communication_templates
      (id, organization_id, name, category, language, body_template, variables_json, approval_status, meta_template_name, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10)`,
    [
      tpl.id,
      tpl.organizationId,
      tpl.name,
      tpl.category,
      tpl.language,
      tpl.bodyTemplate,
      JSON.stringify(tpl.variables),
      tpl.approvalStatus,
      tpl.metaTemplateName,
      tpl.createdAt
    ]
  );
  await recordAuditLog({
    actorUserId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: "COMMS_TEMPLATE_CREATED",
    targetType: "communication_template",
    targetId: tpl.id,
    afterJson: { metaTemplateName: tpl.metaTemplateName, category: tpl.category, approvalStatus: tpl.approvalStatus }
  });
  return tpl;
}

export async function listCommunicationOutbox(organizationId: string): Promise<CommunicationOutboxRecord[]> {
  const pool = getPool();
  if (!pool) {
    return getMemoryStore().communicationOutbox.filter((m) => m.organizationId === organizationId);
  }
  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    "SELECT * FROM communication_outbox WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 250",
    [organizationId]
  );
  return res.rows.map(mapOutboxRow);
}

function mapOutboxRow(r: Record<string, unknown>): CommunicationOutboxRecord {
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    eventId: r.event_id ? String(r.event_id) : null,
    campaignId: r.campaign_id ? String(r.campaign_id) : null,
    templateId: r.template_id ? String(r.template_id) : null,
    recipientPhone: String(r.recipient_phone),
    recipientName: String(r.recipient_name),
    purpose: r.purpose as CommunicationOutboxRecord["purpose"],
    renderedBody: String(r.rendered_body),
    variables: (r.variables_json as Record<string, string>) ?? {},
    idempotencyKey: String(r.idempotency_key),
    status: r.status as CommunicationOutboxRecord["status"],
    provider: String(r.provider),
    providerMessageId: r.provider_message_id ? String(r.provider_message_id) : null,
    attemptCount: Number(r.attempt_count ?? 0),
    nextRetryAt: r.next_retry_at ? new Date(String(r.next_retry_at)).toISOString() : null,
    scheduledFor: r.scheduled_for ? new Date(String(r.scheduled_for)).toISOString() : null,
    timezone: String(r.timezone ?? "Asia/Kolkata"),
    failureReason: r.failure_reason ? String(r.failure_reason) : null,
    sentAt: r.sent_at ? new Date(String(r.sent_at)).toISOString() : null,
    deliveredAt: r.delivered_at ? new Date(String(r.delivered_at)).toISOString() : null,
    createdBy: r.created_by ? String(r.created_by) : null,
    createdAt: new Date(String(r.created_at)).toISOString(),
    bookingId: r.booking_id ? String(r.booking_id) : null,
    messageKind:
      r.message_kind === "PASS_DOCUMENT" || r.message_kind === "SESSION_TEXT" ? r.message_kind : "TEMPLATE_TEXT",
    recipientUserId: r.recipient_user_id ? String(r.recipient_user_id) : null
  };
}

export async function getOrganizerCrmProfiles(params: {
  organizationId: string;
  eventId?: string;
  segment?: AttendeeSegmentKey;
  includeRawPii?: boolean;
}): Promise<{ profiles: AttendeeCrmProfile[]; segmentCounts: Record<AttendeeSegmentKey, number> }> {
  const nowMs = Date.now();
  const inactiveCutoffMs = nowMs - 60 * 24 * 60 * 60 * 1000;
  const pool = getPool();

  interface RawBookingJoin {
    id: string;
    userId: string | null;
    eventId: string;
    eventTitle: string;
    venueName: string;
    attendeeName: string;
    attendeeEmail: string;
    attendeePhone: string | null;
    subtotalInr: number;
    discountInr: number;
    status: string;
    paymentStatus: string;
    paymentChannel: string;
    createdAt: string;
    ticketQty: number;
    usedTickets: number;
    vipTierCount: number;
    category: string;
    citySlug: string;
    eventStartsAt: string;
  }

  let rows: RawBookingJoin[] = [];
  const userPhoneById = new Map<string, string>();

  if (!pool) {
    const store = getMemoryStore();
    const orgUserIds = new Set(
      store.bookings.filter((b) => b.organizationId === params.organizationId && b.userId).map((b) => b.userId as string)
    );
    for (const u of store.users) {
      if (u.phone && orgUserIds.has(u.id)) userPhoneById.set(u.id, u.phone);
    }
    const eventsById = new Map(store.events.map((e) => [e.id, e]));
    rows = store.bookings
      .filter((b) => b.organizationId === params.organizationId && (!params.eventId || b.eventId === params.eventId))
      .map((b) => {
        const evt = eventsById.get(b.eventId);
        const tkts = store.tickets.filter((t) => t.bookingId === b.id);
        return {
          id: b.id,
          userId: b.userId ?? null,
          eventId: b.eventId,
          eventTitle: b.eventTitle,
          venueName: b.venueName,
          attendeeName: b.attendeeName,
          attendeeEmail: b.attendeeEmail.toLowerCase(),
          attendeePhone: b.attendeePhone ?? null,
          subtotalInr: b.subtotalInr,
          discountInr: b.discountInr,
          status: b.status,
          paymentStatus: b.paymentStatus ?? "CONFIRMED",
          paymentChannel: b.paymentChannel ?? "DEMO_SANDBOX",
          createdAt: b.createdAt,
          ticketQty: b.items.reduce((s, i) => s + i.quantity, 0),
          usedTickets: tkts.filter((t) => t.status === "USED").length,
          vipTierCount: b.items.filter((i) => /vip|table|lounge/i.test(i.tierName)).reduce((s, i) => s + i.quantity, 0),
          category: evt?.category ?? "events",
          citySlug: evt?.citySlug ?? "bengaluru",
          eventStartsAt: evt?.startsAt ?? b.createdAt
        };
      });
  } else {
    await ensureSchemaBootstrapped(pool);
    const [bRes, uRes, tRes, iRes] = await Promise.all([
      pool.query(
        `SELECT b.*, e.category, e.city_slug, e.starts_at AS event_starts_at
         FROM bookings b
         LEFT JOIN events e ON e.id = b.event_id
         WHERE b.organization_id = $1 ${params.eventId ? "AND b.event_id = $2" : ""}
         ORDER BY b.created_at DESC`,
        params.eventId ? [params.organizationId, params.eventId] : [params.organizationId]
      ),
      // Only this organisation's own linked customers. A platform-wide users read here once
      // mapped any account's phone onto a guest booking that merely typed the same email
      // (cross-tenant PII disclosure; R2 security finding S1).
      pool.query(
        `SELECT id, phone FROM users
         WHERE phone IS NOT NULL
           AND id IN (SELECT user_id FROM bookings WHERE organization_id = $1 AND user_id IS NOT NULL)`,
        [params.organizationId]
      ),
      pool.query(
        `SELECT t.booking_id, t.status FROM tickets t
         JOIN bookings b ON b.id = t.booking_id
         WHERE b.organization_id = $1`,
        [params.organizationId]
      ),
      pool.query(
        `SELECT bi.booking_id, bi.quantity, bi.tier_name FROM booking_items bi
         JOIN bookings b ON b.id = bi.booking_id
         WHERE b.organization_id = $1`,
        [params.organizationId]
      )
    ]);

    for (const u of uRes.rows) {
      if (u.phone) {
        userPhoneById.set(String(u.id), String(u.phone));
      }
    }
    const tktsByB = new Map<string, { used: number }>();
    for (const t of tRes.rows) {
      if (String(t.status) === "USED") {
        const cur = tktsByB.get(String(t.booking_id)) ?? { used: 0 };
        cur.used += 1;
        tktsByB.set(String(t.booking_id), cur);
      }
    }
    const itemsByB = new Map<string, { qty: number; vipQty: number }>();
    for (const i of iRes.rows) {
      const cur = itemsByB.get(String(i.booking_id)) ?? { qty: 0, vipQty: 0 };
      const q = Number(i.quantity);
      cur.qty += q;
      if (/vip|table|lounge/i.test(String(i.tier_name))) cur.vipQty += q;
      itemsByB.set(String(i.booking_id), cur);
    }

    rows = bRes.rows.map((r) => {
      const bid = String(r.id);
      return {
        id: bid,
        userId: r.user_id ? String(r.user_id) : null,
        eventId: String(r.event_id),
        eventTitle: String(r.event_title),
        venueName: String(r.venue_name),
        attendeeName: String(r.attendee_name),
        attendeeEmail: String(r.attendee_email).toLowerCase(),
        attendeePhone: r.attendee_phone ? String(r.attendee_phone) : null,
        subtotalInr: Number(r.subtotal_inr),
        discountInr: Number(r.discount_inr),
        status: String(r.status),
        paymentStatus: String(r.payment_status ?? "CONFIRMED"),
        paymentChannel: String(r.payment_channel ?? "DEMO_SANDBOX"),
        createdAt: new Date(String(r.created_at)).toISOString(),
        ticketQty: itemsByB.get(bid)?.qty ?? 0,
        usedTickets: tktsByB.get(bid)?.used ?? 0,
        vipTierCount: itemsByB.get(bid)?.vipQty ?? 0,
        category: r.category ? String(r.category) : "events",
        citySlug: r.city_slug ? String(r.city_slug) : "bengaluru",
        eventStartsAt: r.event_starts_at ? new Date(String(r.event_starts_at)).toISOString() : new Date(String(r.created_at)).toISOString()
      };
    });
  }

  const consents = await listCommunicationConsents(params.organizationId);
  const consentByPhonePurpose = new Map<string, CommunicationConsentRecord>();
  for (const c of consents) {
    consentByPhonePurpose.set(`${c.phone}:${c.purpose}`, c);
  }

  const byEmail = new Map<string, RawBookingJoin[]>();
  for (const r of rows) {
    const arr = byEmail.get(r.attendeeEmail) ?? [];
    arr.push(r);
    byEmail.set(r.attendeeEmail, arr);
  }

  const segmentCounts: Record<AttendeeSegmentKey, number> = {
    FIRST_TIME: 0,
    REPEAT: 0,
    VIP: 0,
    HIGH_VALUE: 0,
    INACTIVE: 0,
    CATEGORY: 0,
    UPCOMING: 0
  };

  let profiles: AttendeeCrmProfile[] = [];
  for (const [email, list] of byEmail.entries()) {
    list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    const latest = list[0]!;
    const userId = latest.userId;
    // The account phone for linked bookings, else the phone typed on this org's own booking.
    // Never another account's phone looked up by a typed email.
    const rawPhone =
      (userId && userPhoneById.get(userId)) || list.find((b) => b.attendeePhone)?.attendeePhone || null;
    const paidList = list.filter(
      (b) =>
        isEligibleRealPaidBooking({
          status: b.status as never,
          paymentStatus: b.paymentStatus as never,
          paymentChannel: b.paymentChannel as never
        }) ||
        (!isProductionRuntime() && (b.status === "CONFIRMED" || b.status === "CONFIRMED_DEMO") && b.paymentStatus === "CONFIRMED")
    );
    const lifetimeSpendInr = paidList.reduce((s, b) => s + Math.max(0, b.subtotalInr - b.discountInr), 0);
    const paidBookings = paidList.length;
    const totalTickets = paidList.reduce((s, b) => s + b.ticketQty, 0);
    const attendedTickets = paidList.reduce((s, b) => s + b.usedTickets, 0);
    const averageSpendInr = paidBookings > 0 ? Math.round(lifetimeSpendInr / paidBookings) : 0;
    const distinctEvents = new Set(paidList.map((b) => b.eventId));
    const hasUpcomingBooking = paidList.some((b) => new Date(b.eventStartsAt).getTime() >= nowMs);
    const hasVipTier = paidList.some((b) => b.vipTierCount > 0);
    const lastTs = new Date(latest.createdAt).getTime();

    const segments: AttendeeSegmentKey[] = [];
    if (distinctEvents.size <= 1) segments.push("FIRST_TIME");
    if (distinctEvents.size >= 2 || paidBookings >= 2) segments.push("REPEAT");
    if (hasVipTier || lifetimeSpendInr >= 5000) segments.push("VIP");
    if (lifetimeSpendInr >= 4000 || totalTickets >= 4) segments.push("HIGH_VALUE");
    if (!hasUpcomingBooking && lastTs < inactiveCutoffMs) segments.push("INACTIVE");
    if (new Set(list.map((b) => b.category)).size >= 1) segments.push("CATEGORY");
    if (hasUpcomingBooking) segments.push("UPCOMING");

    for (const seg of segments) {
      segmentCounts[seg] += 1;
    }

    const txConsent = rawPhone ? consentByPhonePurpose.get(`${rawPhone}:TRANSACTIONAL`)?.status ?? "UNKNOWN" : "UNKNOWN";
    const mktConsent = rawPhone ? consentByPhonePurpose.get(`${rawPhone}:MARKETING`)?.status ?? "UNKNOWN" : "UNKNOWN";

    profiles.push({
      profileKey: `crm_${crypto.createHash("sha256").update(email).digest("hex").slice(0, 12)}`,
      userId,
      fullName: latest.attendeeName,
      maskedEmail: maskEmailAddress(email),
      maskedPhone: rawPhone ? maskPhoneNumber(rawPhone) : null,
      ...(params.includeRawPii ? { rawEmail: email, rawPhone } : {}),
      totalBookings: list.length,
      paidBookings,
      totalTickets,
      attendedTickets,
      lifetimeSpendInr,
      averageSpendInr,
      preferredCategories: [...new Set(list.map((b) => b.category))],
      preferredCities: [...new Set(list.map((b) => b.citySlug))],
      preferredVenues: [...new Set(list.map((b) => b.venueName))],
      lastEventTitle: latest.eventTitle,
      lastEventAt: latest.createdAt,
      hasUpcomingBooking,
      segments,
      transactionalConsent: txConsent,
      marketingConsent: mktConsent
    });
  }

  if (params.segment) {
    profiles = profiles.filter((p) => p.segments.includes(params.segment!));
  }

  return { profiles, segmentCounts };
}

export async function deliverViaMetaWhatsApp(params: {
  phone: string;
  templateName: string;
  language: string;
  variables: Record<string, string>;
}): Promise<{ ok: boolean; provider: string; providerMessageId: string | null; error: string | null }> {
  const cfg = getWhatsAppMessagingConfig();
  if (!cfg.configured) {
    if (isProductionRuntime()) {
      return {
        ok: false,
        provider: "whatsapp",
        providerMessageId: null,
        error: "WhatsApp Cloud API is not configured (set WHATSAPP_ENABLED=true, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_ACCESS_TOKEN)."
      };
    }
    return {
      ok: true,
      provider: "sandbox_mock",
      providerMessageId: `mock_wa_${crypto.randomUUID().slice(0, 10)}`,
      error: null
    };
  }

  const varValues = Object.values(params.variables);
  const payload = {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: params.phone.replace(/^\+/, ""),
    type: "template",
    template: {
      name: params.templateName,
      language: { code: params.language },
      ...(varValues.length > 0
        ? {
            components: [
              {
                type: "body",
                parameters: varValues.map((v) => ({ type: "text", text: v }))
              }
            ]
          }
        : {})
    }
  };

  try {
    const res = await fetch(`https://graph.facebook.com/${cfg.apiVersion}/${cfg.phoneNumberId}/messages`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => "Meta API failure");
      return {
        ok: false,
        provider: "whatsapp",
        providerMessageId: null,
        error: `Meta HTTP ${res.status}: ${errText.slice(0, 160)}`
      };
    }
    const json = (await res.json()) as { messages?: Array<{ id?: string }> };
    return {
      ok: true,
      provider: "whatsapp",
      providerMessageId: json.messages?.[0]?.id ?? null,
      error: null
    };
  } catch (err) {
    return {
      ok: false,
      provider: "whatsapp",
      providerMessageId: null,
      error: err instanceof Error ? err.message : "Network error sending WhatsApp template."
    };
  }
}

/** Messages leave from the NIGHTLIFEZ number: only our staff, or (outside marketplace mode) an approved organiser. */
async function assertMaySendFromBrandNumber(organizationId: string, role: string): Promise<void> {
  if (role.startsWith("platform_")) return;
  if (isMarketplaceMode()) throw new Error("Only NIGHTLIFEZ can send from this WhatsApp number.");
  const pool = getPool();
  if (!pool || !isProductionRuntime()) return;
  const r = await pool.query("SELECT approval_status FROM organizations WHERE id = $1", [organizationId]);
  if (r.rows[0]?.approval_status !== "APPROVED") throw new Error("This organiser is waiting for approval.");
}

export async function queueOrScheduleComms(
  rawInput: unknown,
  actor: { id: string; email: string | null; role: string }
): Promise<{ queued: CommunicationOutboxRecord[]; suppressedCount: number }> {
  const input = scheduleCommsSchema.parse(rawInput);
  await assertMaySendFromBrandNumber(input.organizationId, actor.role);
  const nowIso = new Date().toISOString();
  const isScheduled = input.scheduledFor && new Date(input.scheduledFor).getTime() > Date.now();
  const consents = await listCommunicationConsents(input.organizationId);
  const consentMap = new Map(consents.map((c) => [`${c.phone}:${c.purpose}`, c]));

  let targets = input.recipients ?? [];
  if (targets.length === 0 && input.segment && input.segment !== "CUSTOM") {
    const crm = await getOrganizerCrmProfiles({
      organizationId: input.organizationId,
      eventId: input.eventId ?? undefined,
      segment: input.segment,
      includeRawPii: true
    });
    targets = crm.profiles
      .filter((p) => Boolean(p.rawPhone))
      .map((p) => ({
        phone: p.rawPhone!,
        name: p.fullName,
        variables: { "1": p.fullName }
      }));
  }
  if (targets.length === 0) {
    throw new Error("No recipients with verified phone numbers matched this selection.");
  }

  const queued: CommunicationOutboxRecord[] = [];
  let suppressedCount = 0;
  const pool = getPool();

  for (let idx = 0; idx < targets.length; idx++) {
    const rec = targets[idx]!;
    const phone = normalizePhoneNumber(rec.phone);
    const baseKey = input.idempotencyKey ? `${input.idempotencyKey}:${phone}` : `msg_${crypto.randomUUID().slice(0, 12)}:${phone}`;
    const consent = consentMap.get(`${phone}:${input.purpose}`);

    const blockedByConsent =
      (input.purpose === "MARKETING" && consent?.status !== "OPTED_IN") ||
      (input.purpose === "TRANSACTIONAL" && consent?.status === "OPTED_OUT");

    const item: CommunicationOutboxRecord = {
      id: `out_${crypto.randomUUID().slice(0, 10)}`,
      organizationId: input.organizationId,
      eventId: input.eventId ?? null,
      campaignId: input.campaignId ?? null,
      templateId: input.templateId ?? null,
      recipientPhone: phone,
      recipientName: rec.name,
      purpose: input.purpose,
      renderedBody: input.renderedBody,
      variables: rec.variables ?? {},
      idempotencyKey: baseKey,
      status: blockedByConsent ? "SUPPRESSED" : isScheduled ? "SCHEDULED" : "QUEUED",
      provider: getWhatsAppMessagingConfig().configured ? "whatsapp" : "sandbox_mock",
      providerMessageId: null,
      attemptCount: 0,
      nextRetryAt: null,
      scheduledFor: input.scheduledFor ?? null,
      timezone: input.timezone,
      failureReason: blockedByConsent
        ? `Suppressed: recipient has ${consent?.status ?? "NO_OPT_IN"} for ${input.purpose}`
        : null,
      sentAt: null,
      deliveredAt: null,
      createdBy: actor.id,
      createdAt: nowIso
    };
    if (blockedByConsent) suppressedCount += 1;

    if (!pool) {
      const store = getMemoryStore();
      const dup = store.communicationOutbox.find((x) => x.idempotencyKey === item.idempotencyKey);
      if (dup) {
        queued.push(dup);
        continue;
      }
      store.communicationOutbox.unshift(item);
      queued.push(item);
    } else {
      await ensureSchemaBootstrapped(pool);
      const res = await pool.query(
        `INSERT INTO communication_outbox
          (id, organization_id, event_id, campaign_id, template_id, recipient_phone, recipient_name, purpose,
           rendered_body, variables_json, idempotency_key, status, provider, scheduled_for, timezone, failure_reason, created_by, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16,$17,$18)
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING *`,
        [
          item.id,
          item.organizationId,
          item.eventId,
          item.campaignId,
          item.templateId,
          item.recipientPhone,
          item.recipientName,
          item.purpose,
          item.renderedBody,
          JSON.stringify(item.variables),
          item.idempotencyKey,
          item.status,
          item.provider,
          item.scheduledFor,
          item.timezone,
          item.failureReason,
          item.createdBy,
          item.createdAt
        ]
      );
      queued.push((res.rowCount ?? 0) > 0 ? mapOutboxRow(res.rows[0]) : item);
    }
  }

  await recordAuditLog({
    actorUserId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: "COMMS_OUTBOX_QUEUED",
    targetType: "organization",
    targetId: input.organizationId,
    afterJson: { count: queued.length, suppressedCount, purpose: input.purpose }
  });
  return { queued, suppressedCount };
}

export async function processDueCommsOutbox(
  organizationId: string,
  options?: { retryFailed?: boolean }
): Promise<{ processed: number; sent: number; simulatedSandbox: number; failed: number }> {
  const templates = await listCommunicationTemplates(organizationId);
  const tplMap = new Map(templates.map((t) => [t.id, t]));
  const nowMs = Date.now();
  const pool = getPool();
  let items = await listCommunicationOutbox(organizationId);
  // PDF pass deliveries need a claimed, document-header send; they have their own dispatcher.
  const passDispatch = items.some((m) => m.messageKind === "PASS_DOCUMENT")
    ? await (await import("./passDeliveryService.ts")).processDuePassDeliveries(organizationId)
    : { processed: 0, sent: 0, failed: 0 };
  // Pass documents have their own dispatcher; checkout replies (SESSION_TEXT) are sent by the
  // WhatsApp checkout itself, inside the customer service window. Only templates are sent here.
  items = items.filter((m) => (m.messageKind ?? "TEMPLATE_TEXT") === "TEMPLATE_TEXT");
  items = items.filter((m) => {
    if (m.status === "QUEUED") return true;
    if (m.status === "SCHEDULED" && (!m.scheduledFor || new Date(m.scheduledFor).getTime() <= nowMs)) return true;
    if (options?.retryFailed && m.status === "FAILED" && m.attemptCount < 3) return true;
    return false;
  });

  let sent = 0;
  let simulatedSandbox = 0;
  let failed = 0;

  for (const m of items) {
    const tpl = m.templateId ? tplMap.get(m.templateId) : undefined;
    if (m.purpose === "MARKETING" && tpl && tpl.approvalStatus !== "APPROVED" && getWhatsAppMessagingConfig().configured) {
      m.status = "FAILED";
      m.failureReason = "Marketing template is not Meta-approved.";
      failed += 1;
    } else {
      const del = await deliverViaMetaWhatsApp({
        phone: m.recipientPhone,
        templateName: tpl?.metaTemplateName ?? "nightlifez_booking_confirmed",
        language: tpl?.language ?? "en_US",
        variables: m.variables
      });
      m.attemptCount += 1;
      m.provider = del.provider;
      m.providerMessageId = del.providerMessageId;
      if (del.ok) {
        m.status = del.provider === "sandbox_mock" ? "SIMULATED_SANDBOX" : "SENT";
        m.sentAt = new Date().toISOString();
        m.failureReason = null;
        if (m.status === "SIMULATED_SANDBOX") simulatedSandbox += 1;
        else sent += 1;
      } else {
        m.status = "FAILED";
        m.failureReason = del.error;
        m.nextRetryAt = new Date(Date.now() + m.attemptCount * 5 * 60 * 1000).toISOString();
        failed += 1;
      }
    }

    if (pool) {
      await pool.query(
        `UPDATE communication_outbox
         SET status = $2, provider = $3, provider_message_id = $4, attempt_count = $5,
             next_retry_at = $6, failure_reason = $7, sent_at = $8
         WHERE id = $1`,
        [
          m.id,
          m.status,
          m.provider,
          m.providerMessageId,
          m.attemptCount,
          m.nextRetryAt,
          m.failureReason,
          m.sentAt
        ]
      );
    }
  }

  return {
    processed: items.length + passDispatch.processed,
    sent: sent + passDispatch.sent,
    simulatedSandbox,
    failed: failed + passDispatch.failed
  };
}

export async function processWhatsAppWebhookPayload(payload: {
  entry?: Array<{
    changes?: Array<{
      value?: {
        statuses?: Array<{ id?: string; status?: string; biz_opaque_callback_data?: string; errors?: Array<{ title?: string }> }>;
        messages?: Array<{ from?: string; text?: { body?: string } }>;
      };
    }>;
  }>;
}): Promise<{ updatedStatuses: number; optOutsRecorded: number }> {
  let updatedStatuses = 0;
  let optOutsRecorded = 0;
  const pool = getPool();

  for (const entry of payload.entry ?? []) {
    for (const ch of entry.changes ?? []) {
      const val = ch.value;
      if (!val) continue;

      for (const st of val.statuses ?? []) {
        if (!st.id || !st.status) continue;
        const nextStatus =
          st.status === "delivered"
            ? "DELIVERED"
            : st.status === "read"
            ? "READ"
            : st.status === "failed"
            ? "FAILED"
            : "SENT";
        const errTitle = st.errors?.[0]?.title ?? null;

        if (!pool) {
          const item = getMemoryStore().communicationOutbox.find((m) => m.providerMessageId === st.id);
          const rank = (x: string) => (x === "READ" ? 3 : x === "DELIVERED" ? 2 : x === "SENT" ? 1 : 0);
          const forward =
            item && (nextStatus === "FAILED" ? !["DELIVERED", "READ"].includes(item.status) : rank(item.status) < rank(nextStatus));
          if (item && forward) {
            item.status = nextStatus;
            if (nextStatus === "DELIVERED" || nextStatus === "READ") item.deliveredAt = new Date().toISOString();
            if (errTitle) item.failureReason = errTitle;
            updatedStatuses += 1;
          }
        } else {
          // Statuses only move forward (Meta can deliver them out of order); "failed" never
          // overrides a delivered or read message.
          const res = await pool.query(
            `UPDATE communication_outbox
             SET status = $2,
                 delivered_at = CASE WHEN $2 IN ('DELIVERED','READ') THEN COALESCE(delivered_at, NOW()) ELSE delivered_at END,
                 failure_reason = COALESCE($3, failure_reason)
             WHERE provider_message_id = $1
               AND (($2 = 'FAILED' AND status NOT IN ('DELIVERED','READ'))
                 OR ($2 <> 'FAILED' AND
                     (CASE status WHEN 'READ' THEN 3 WHEN 'DELIVERED' THEN 2 WHEN 'SENT' THEN 1 ELSE 0 END)
                   < (CASE $2 WHEN 'READ' THEN 3 WHEN 'DELIVERED' THEN 2 WHEN 'SENT' THEN 1 ELSE 0 END)))
             RETURNING id, booking_id, message_kind`,
            [st.id, nextStatus, errTitle]
          );
          updatedStatuses += res.rowCount ?? 0;
          const touched: Array<{ id: string; bookingId: string | null; messageKind: string }> = res.rows.map((r) => ({
            id: String(r.id),
            bookingId: r.booking_id ? String(r.booking_id) : null,
            messageKind: String(r.message_kind)
          }));
          if ((res.rowCount ?? 0) === 0 && st.biz_opaque_callback_data) {
            // A message whose acceptance was never recorded (crash or ambiguous response): settle it now.
            const settled = await reconcileFromStatusWebhook(st.biz_opaque_callback_data, st.id, nextStatus, errTitle);
            if (settled) {
              updatedStatuses += 1;
              touched.push(settled);
            }
          }
          for (const row of touched) {
            if (row.messageKind === "PASS_DOCUMENT" && row.bookingId) {
              await onPassDeliveryOutcome(row.bookingId, row.id, nextStatus, { fromStatusWebhook: true });
            }
          }
        }
      }

      for (const msg of val.messages ?? []) {
        const body = msg.text?.body?.trim().toUpperCase() ?? "";
        if (!msg.from || !["STOP", "UNSUBSCRIBE", "OPTOUT", "OPT OUT"].includes(body)) continue;
        const phone = msg.from.startsWith("+") ? msg.from : `+${msg.from}`;
        if (!pool) {
          for (const c of getMemoryStore().communicationConsents) {
            if (c.phone === phone && c.purpose === "MARKETING") {
              c.status = "OPTED_OUT";
              c.withdrawnAt = new Date().toISOString();
              optOutsRecorded += 1;
            }
          }
        } else {
          const res = await pool.query(
            `UPDATE communication_consents
             SET status = 'OPTED_OUT', withdrawn_at = NOW(), updated_at = NOW(), source = 'whatsapp_stop_reply'
             WHERE phone = $1 AND purpose = 'MARKETING'`,
            [phone]
          );
          optOutsRecorded += res.rowCount ?? 0;
        }
      }
    }
  }
  return { updatedStatuses, optOutsRecorded };
}
