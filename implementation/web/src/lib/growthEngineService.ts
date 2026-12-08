import crypto from "node:crypto";
import type { PoolClient } from "pg";
import {
  commissionNetInr,
  commissionReversedInr,
  computeCommissionReversal,
  computeCreatorCommissionInr,
  computeCreatorPayableAt,
  BUYER_MANY_CODES_THRESHOLD,
  normalizeIndianPhoneDigits,
  CREATOR_ATTRIBUTION_WINDOW_DAYS,
  resolveCreatorCommissionTerms,
  createCampaignAssetSchema,
  createReferralLinkSchema,
  normalizePhoneNumber,
  promoterPayoutSchema,
  trackTouchpointSchema,
  upsertCampaignSchema,
  upsertPromoterSchema,
  type AttributionModel,
  type AttributionSource,
  type BookingRecord,
  type CampaignAsset,
  type CommissionStatus,
  type MarketingCampaign,
  type Promoter,
  type PromoterBonusRule,
  type PromoterCommissionRecord,
  type PromoterPayout,
  type PromoterTierRate,
  type PulseEvent,
  type ReferralAttributionRecord,
  type ReferralLink,
  type ReferralTouchpoint,
  type UserAccount
} from "@nightlifez/shared";
import { recordAuditLog } from "./authStore.ts";
import { recordCommissionFlagsTx } from "./creatorFlags.ts";
import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import { getPool } from "./db.ts";
import { getMemoryStore } from "./memoryStore.ts";

function getTrackingSalt(): string {
  return process.env.NIGHTLIFEZ_SESSION_SECRET || "nightlifez-local-tracking-salt";
}

export function hashTrackingIdentifier(value: string): string {
  return crypto.createHmac("sha256", getTrackingSalt()).update(value.trim()).digest("hex");
}

function makeCodeSuffix(len = 2): string {
  return crypto.randomBytes(len).toString("hex").toUpperCase();
}

function mapCampaignRow(r: Record<string, unknown>): MarketingCampaign {
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    name: String(r.name),
    description: r.description ? String(r.description) : null,
    eventIds: (r.event_ids_json as string[]) ?? [],
    attributionModel: (r.attribution_model as AttributionModel) ?? "LAST_CLICK",
    attributionWindowDays: Number(r.attribution_window_days ?? CREATOR_ATTRIBUTION_WINDOW_DAYS),
    budgetInr: r.budget_inr !== null && r.budget_inr !== undefined ? Number(r.budget_inr) : null,
    salesTargetInr: r.sales_target_inr !== null && r.sales_target_inr !== undefined ? Number(r.sales_target_inr) : null,
    status: (r.status as MarketingCampaign["status"]) ?? "ACTIVE",
    startsAt: new Date(String(r.starts_at)).toISOString(),
    endsAt: new Date(String(r.ends_at)).toISOString(),
    createdBy: r.created_by ? String(r.created_by) : null,
    createdAt: new Date(String(r.created_at)).toISOString(),
    slug: r.slug ? String(r.slug) : null,
    commissionMode: r.commission_mode === "FLAT" || r.commission_mode === "PERCENTAGE" ? r.commission_mode : null,
    commissionValue: r.commission_value !== null && r.commission_value !== undefined ? Number(r.commission_value) : null,
    discountMode: r.discount_mode === "FLAT" || r.discount_mode === "PERCENT" ? r.discount_mode : "NONE",
    discountValue: Number(r.discount_value ?? 0),
    refundHoldHours: r.refund_hold_hours !== null && r.refund_hold_hours !== undefined ? Number(r.refund_hold_hours) : 48,
    briefText: r.brief_text ? String(r.brief_text) : null
  };
}

function mapPromoterRow(r: Record<string, unknown>): Promoter {
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    eventId: r.event_id ? String(r.event_id) : null,
    userId: r.user_id ? String(r.user_id) : null,
    promoterType: (r.promoter_type as Promoter["promoterType"]) ?? "INDEPENDENT",
    name: String(r.name),
    email: String(r.email),
    phone: r.phone ? String(r.phone) : null,
    handle: r.handle ? String(r.handle) : null,
    referralCode: String(r.referral_code),
    commissionMode: (r.commission_mode as Promoter["commissionMode"]) ?? "PERCENTAGE",
    commissionPercent: Number(r.commission_percent ?? 0),
    commissionFlatInr: Number(r.commission_flat_inr ?? 0),
    tierRates: (r.tier_rates_json as PromoterTierRate[]) ?? [],
    bonusRules: (r.bonus_rules_json as PromoterBonusRule[]) ?? [],
    minSalesTarget: r.min_sales_target !== null && r.min_sales_target !== undefined ? Number(r.min_sales_target) : null,
    commissionCapInr:
      r.commission_cap_inr !== null && r.commission_cap_inr !== undefined ? Number(r.commission_cap_inr) : null,
    holdDays: Number(r.hold_days ?? 7),
    status: (r.status as Promoter["status"]) ?? (Boolean(r.is_active) ? "ACTIVE" : "SUSPENDED"),
    agreementSummary: r.agreement_summary ? String(r.agreement_summary) : null,
    notes: r.notes ? String(r.notes) : null,
    isActive: Boolean(r.is_active),
    createdAt: new Date(String(r.created_at)).toISOString(),
    creatorHandle: r.creator_handle ? String(r.creator_handle) : null,
    invitedAt: r.invited_at ? new Date(String(r.invited_at)).toISOString() : null,
    onboardedAt: r.onboarded_at ? new Date(String(r.onboarded_at)).toISOString() : null
  };
}

function mapCommissionRow(r: Record<string, unknown>): PromoterCommissionRecord {
  return {
    id: String(r.id),
    bookingId: String(r.booking_id),
    attributionId: r.attribution_id ? String(r.attribution_id) : null,
    organizationId: String(r.organization_id),
    campaignId: r.campaign_id ? String(r.campaign_id) : null,
    promoterId: String(r.promoter_id),
    grossBookingInr: Number(r.gross_booking_inr),
    discountInr: Number(r.discount_inr),
    netEligibleInr: Number(r.net_eligible_inr),
    ruleSnapshot: r.rule_snapshot_json as PromoterCommissionRecord["ruleSnapshot"],
    baseCommissionInr: Number(r.base_commission_inr),
    bonusCommissionInr: Number(r.bonus_commission_inr ?? 0),
    totalCommissionInr: Number(r.total_commission_inr),
    reversedCommissionInr: Number(r.reversed_commission_inr ?? 0),
    refundedInr: Number(r.refunded_inr ?? 0),
    status: r.status as CommissionStatus,
    eligibleAt: r.eligible_at ? new Date(String(r.eligible_at)).toISOString() : null,
    approvedBy: r.approved_by ? String(r.approved_by) : null,
    approvedAt: r.approved_at ? new Date(String(r.approved_at)).toISOString() : null,
    payoutId: r.payout_id ? String(r.payout_id) : null,
    reversedReason: r.reversed_reason ? String(r.reversed_reason) : null,
    reversedAt: r.reversed_at ? new Date(String(r.reversed_at)).toISOString() : null,
    createdAt: new Date(String(r.created_at)).toISOString()
  };
}

function mapLinkRow(r: Record<string, unknown>): ReferralLink {
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    campaignId: r.campaign_id ? String(r.campaign_id) : null,
    promoterId: String(r.promoter_id),
    eventId: r.event_id ? String(r.event_id) : null,
    code: String(r.code),
    vanitySlug: r.vanity_slug ? String(r.vanity_slug) : null,
    destinationPath: String(r.destination_path),
    placementId: r.placement_id ? String(r.placement_id) : null,
    utmSource: r.utm_source ? String(r.utm_source) : null,
    utmMedium: r.utm_medium ? String(r.utm_medium) : null,
    utmCampaign: r.utm_campaign ? String(r.utm_campaign) : null,
    isActive: Boolean(r.is_active),
    createdAt: new Date(String(r.created_at)).toISOString()
  };
}

function mapAssetRow(r: Record<string, unknown>): CampaignAsset {
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    campaignId: r.campaign_id ? String(r.campaign_id) : null,
    eventId: r.event_id ? String(r.event_id) : null,
    title: String(r.title),
    assetType: r.asset_type as CampaignAsset["assetType"],
    url: r.url ? String(r.url) : null,
    copyText: r.copy_text ? String(r.copy_text) : null,
    dimensions: r.dimensions ? String(r.dimensions) : null,
    createdBy: r.created_by ? String(r.created_by) : null,
    createdAt: new Date(String(r.created_at)).toISOString()
  };
}

function mapAttributionRow(r: Record<string, unknown>): ReferralAttributionRecord {
  return {
    id: String(r.id),
    bookingId: String(r.booking_id),
    organizationId: String(r.organization_id),
    campaignId: r.campaign_id ? String(r.campaign_id) : null,
    promoterId: String(r.promoter_id),
    linkId: r.link_id ? String(r.link_id) : null,
    couponCode: r.coupon_code ? String(r.coupon_code) : null,
    attributionModel: (r.attribution_model as AttributionModel) ?? "LAST_CLICK",
    attributionSource: (r.attribution_source as AttributionSource) ?? "REFERRAL_LINK",
    placementId: r.placement_id ? String(r.placement_id) : null,
    touchpointHistory: (r.touchpoint_history_json as ReferralAttributionRecord["touchpointHistory"]) ?? [],
    isSuspicious: Boolean(r.is_suspicious),
    fraudReasons: (r.fraud_reasons_json as string[]) ?? [],
    createdAt: new Date(String(r.created_at)).toISOString()
  };
}

export function isEligibleRealPaidBooking(b: Pick<BookingRecord, "status" | "paymentStatus" | "paymentChannel">): boolean {
  return (
    (b.status === "CONFIRMED" || b.status === "CONFIRMED_DEMO") &&
    b.paymentStatus === "CONFIRMED" &&
    (b.paymentChannel === "ORGANISER_UPI" || b.paymentChannel === "ORGANISER_CASH")
  );
}

export function computeCommissionAmountForBooking(params: {
  booking: Pick<BookingRecord, "subtotalInr" | "discountInr" | "items" | "paymentChannel" | "paymentStatus" | "status">;
  rule: {
    commissionMode: "PERCENTAGE" | "FLAT" | "HYBRID";
    commissionPercent: number;
    commissionFlatInr: number;
    tierRates: PromoterTierRate[];
    commissionCapInr: number | null;
    holdDays: number;
  };
  accruedBeforeInr?: number;
}): {
  netEligibleInr: number;
  baseCommissionInr: number;
  payable: boolean;
} {
  const netEligibleInr = Math.max(0, params.booking.subtotalInr - params.booking.discountInr);
  if (!isEligibleRealPaidBooking(params.booking)) {
    return { netEligibleInr, baseCommissionInr: 0, payable: false };
  }

  const tierMap = new Map(params.rule.tierRates.map((tr) => [tr.tierId, tr]));
  const totalGrossBeforeDiscount = Math.max(
    1,
    params.booking.items.reduce((sum, item) => sum + item.unitPriceInr * item.quantity, 0)
  );

  let calculated = 0;
  let usedTierOverride = false;
  for (const item of params.booking.items) {
    const tr = tierMap.get(item.tierId);
    if (!tr) continue;
    usedTierOverride = true;
    const itemGross = item.unitPriceInr * item.quantity;
    const itemShareNet = Math.round((netEligibleInr * itemGross) / totalGrossBeforeDiscount);
    const pct = tr.commissionPercent ?? (params.rule.commissionMode !== "FLAT" ? params.rule.commissionPercent : 0);
    const flat = tr.commissionFlatInr ?? 0;
    calculated += Math.round((itemShareNet * pct) / 100) + flat * item.quantity;
  }

  if (!usedTierOverride) {
    if (params.rule.commissionMode === "PERCENTAGE") {
      calculated = Math.round((netEligibleInr * params.rule.commissionPercent) / 100);
    } else if (params.rule.commissionMode === "FLAT") {
      calculated = params.rule.commissionFlatInr;
    } else {
      calculated = params.rule.commissionFlatInr + Math.round((netEligibleInr * params.rule.commissionPercent) / 100);
    }
  } else if (params.rule.commissionMode === "HYBRID" || params.rule.commissionMode === "FLAT") {
    const anyTierHadFlat = params.booking.items.some((i) => tierMap.get(i.tierId)?.commissionFlatInr !== undefined);
    if (!anyTierHadFlat) {
      calculated += params.rule.commissionFlatInr;
    }
  }

  if (params.rule.commissionCapInr !== null && params.rule.commissionCapInr >= 0) {
    const remainingCap = Math.max(0, params.rule.commissionCapInr - (params.accruedBeforeInr ?? 0));
    calculated = Math.min(calculated, remainingCap);
  }

  return {
    netEligibleInr,
    baseCommissionInr: Math.max(0, calculated),
    payable: true
  };
}

export async function listCampaigns(organizationId: string, eventId?: string): Promise<MarketingCampaign[]> {
  const pool = getPool();
  if (!pool) {
    return getMemoryStore().campaigns.filter(
      (c) => c.organizationId === organizationId && (!eventId || c.eventIds.includes(eventId))
    );
  }
  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    "SELECT * FROM marketing_campaigns WHERE organization_id = $1 ORDER BY created_at DESC",
    [organizationId]
  );
  const rows = res.rows.map(mapCampaignRow);
  return eventId ? rows.filter((c) => c.eventIds.includes(eventId)) : rows;
}

export async function upsertCampaign(
  rawInput: unknown,
  actor: { id: string; email: string | null; role: string }
): Promise<MarketingCampaign> {
  const input = upsertCampaignSchema.parse(rawInput);
  if (new Date(input.endsAt).getTime() <= new Date(input.startsAt).getTime()) {
    throw new Error("Campaign end date must be after start date.");
  }
  const nowIso = new Date().toISOString();
  const id = input.id || `cmp_${crypto.randomUUID().slice(0, 10)}`;
  const pool = getPool();

  if (!pool) {
    const store = getMemoryStore();
    for (const eid of input.eventIds) {
      const evt = store.events.find((e) => e.id === eid);
      if (!evt || evt.organizationId !== input.organizationId) {
        throw new Error(`Event ${eid} does not belong to organization ${input.organizationId}.`);
      }
    }
    const existing = input.id ? store.campaigns.find((c) => c.id === input.id) : undefined;
    if (existing && existing.organizationId !== input.organizationId) {
      throw new Error("Forbidden: campaign belongs to another organization.");
    }
    const record: MarketingCampaign = {
      id,
      organizationId: input.organizationId,
      name: input.name,
      description: input.description ?? null,
      eventIds: [...new Set(input.eventIds)],
      attributionModel: input.attributionModel,
      attributionWindowDays: input.attributionWindowDays,
      budgetInr: input.budgetInr ?? null,
      salesTargetInr: input.salesTargetInr ?? null,
      status: input.status,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      createdBy: existing?.createdBy ?? actor.id,
      createdAt: existing?.createdAt ?? nowIso,
      slug: input.slug ?? null,
      commissionMode: input.commissionMode ?? null,
      commissionValue: input.commissionMode ? input.commissionValue ?? null : null,
      discountMode: input.discountMode,
      discountValue: input.discountMode === "NONE" ? 0 : input.discountValue,
      refundHoldHours: input.refundHoldHours,
      briefText: input.briefText ?? null
    };
    if (existing) {
      Object.assign(existing, record);
    } else {
      store.campaigns.unshift(record);
    }
    await recordAuditLog({
      actorUserId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: existing ? "CAMPAIGN_UPDATED" : "CAMPAIGN_CREATED",
      targetType: "campaign",
      targetId: record.id,
      afterJson: record
    });
    return record;
  }

  await ensureSchemaBootstrapped(pool);
  const evtRes = await pool.query(
    "SELECT id, organization_id FROM events WHERE id = ANY($1::text[])",
    [input.eventIds]
  );
  if ((evtRes.rowCount ?? 0) !== new Set(input.eventIds).size) {
    throw new Error("One or more selected events were not found.");
  }
  for (const row of evtRes.rows) {
    if (String(row.organization_id ?? "") !== input.organizationId) {
      throw new Error(`Event ${String(row.id)} does not belong to organization ${input.organizationId}.`);
    }
  }

  if (input.id) {
    const existingRes = await pool.query("SELECT organization_id FROM marketing_campaigns WHERE id = $1", [input.id]);
    if ((existingRes.rowCount ?? 0) > 0 && String(existingRes.rows[0].organization_id) !== input.organizationId) {
      throw new Error("Forbidden: campaign belongs to another organization.");
    }
  }

  const upsertRes = await pool.query(
    `INSERT INTO marketing_campaigns
      (id, organization_id, name, description, event_ids_json, attribution_model, attribution_window_days, budget_inr, sales_target_inr, status, starts_at, ends_at, created_by,
       slug, commission_mode, commission_value, discount_mode, discount_value, refund_hold_hours, brief_text)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
     ON CONFLICT (id) DO UPDATE SET
       slug = EXCLUDED.slug,
       commission_mode = EXCLUDED.commission_mode,
       commission_value = EXCLUDED.commission_value,
       discount_mode = EXCLUDED.discount_mode,
       discount_value = EXCLUDED.discount_value,
       refund_hold_hours = EXCLUDED.refund_hold_hours,
       brief_text = EXCLUDED.brief_text,
       name = EXCLUDED.name,
       description = EXCLUDED.description,
       event_ids_json = EXCLUDED.event_ids_json,
       attribution_model = EXCLUDED.attribution_model,
       attribution_window_days = EXCLUDED.attribution_window_days,
       budget_inr = EXCLUDED.budget_inr,
       sales_target_inr = EXCLUDED.sales_target_inr,
       status = EXCLUDED.status,
       starts_at = EXCLUDED.starts_at,
       ends_at = EXCLUDED.ends_at
     RETURNING *`,
    [
      id,
      input.organizationId,
      input.name,
      input.description ?? null,
      JSON.stringify([...new Set(input.eventIds)]),
      input.attributionModel,
      input.attributionWindowDays,
      input.budgetInr ?? null,
      input.salesTargetInr ?? null,
      input.status,
      input.startsAt,
      input.endsAt,
      actor.id,
      input.slug ?? null,
      input.commissionMode ?? null,
      input.commissionMode ? input.commissionValue ?? null : null,
      input.discountMode,
      input.discountMode === "NONE" ? 0 : input.discountValue,
      input.refundHoldHours,
      input.briefText ?? null
    ]
  );
  const record = mapCampaignRow(upsertRes.rows[0]);
  await recordAuditLog({
    actorUserId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: input.id ? "CAMPAIGN_UPDATED" : "CAMPAIGN_CREATED",
    targetType: "campaign",
    targetId: record.id,
    afterJson: record
  });
  return record;
}

/**
 * A campaign is live when ACTIVE and startsAt <= at < endsAt, compared as
 * absolute instants on the SERVER clock (timestamps are timestamptz / ISO UTC,
 * so IST boundaries are exact). Client clocks are never consulted.
 */
export function isCampaignLiveAt(
  c: { status: string; startsAt: string; endsAt: string },
  atIso: string
): boolean {
  if (c.status !== "ACTIVE") return false;
  const t = Date.parse(atIso);
  return Date.parse(c.startsAt) <= t && t < Date.parse(c.endsAt);
}

export function campaignCoversEvent(c: { eventIds: string[] }, eventId: string | null | undefined): boolean {
  if (!c.eventIds || c.eventIds.length === 0) return true;
  return Boolean(eventId) && c.eventIds.includes(eventId!);
}

function groupByKey<T>(rows: T[], key: (r: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const k = key(r);
    const arr = m.get(k);
    if (arr) arr.push(r);
    else m.set(k, [r]);
  }
  return m;
}

/** Promoter usable for links, attribution, payouts-to-earn and the portal. */
export function isPromoterActive(p: { isActive: boolean; status?: string | null }): boolean {
  return p.isActive && (!p.status || p.status === "ACTIVE");
}

export async function listOrganiserPromoters(
  organizationId: string,
  eventId?: string,
  /** Restrict every query to these promoters (promoter portal). Omit for the organiser view. */
  scope?: { promoterIds?: string[] }
): Promise<{
  promoters: Promoter[];
  payouts: PromoterPayout[];
  commissions: PromoterCommissionRecord[];
  attributions: ReferralAttributionRecord[];
  links: ReferralLink[];
  assets: CampaignAsset[];
  campaigns: MarketingCampaign[];
}> {
  const pool = getPool();
  const nowMs = Date.now();

  if (!pool) {
    const store = getMemoryStore();
    const inScope = (promoterId: string) => !scope?.promoterIds || scope.promoterIds.includes(promoterId);
    const rawPromoters = store.promoters.filter(
      (p) => p.organizationId === organizationId && inScope(p.id) && (!eventId || !p.eventId || p.eventId === eventId)
    );
    const payouts = store.promoterPayouts.filter((pay) => pay.organizationId === organizationId && inScope(pay.promoterId));
    const commissions = store.promoterCommissions.filter((c) => c.organizationId === organizationId && inScope(c.promoterId));
    const attributions = store.referralAttributions.filter((a) => a.organizationId === organizationId && inScope(a.promoterId));
    const links = store.referralLinks.filter((l) => l.organizationId === organizationId && inScope(l.promoterId));
    const assets = store.campaignAssets.filter((a) => a.organizationId === organizationId);
    const campaigns = scope?.promoterIds ? [] : store.campaigns.filter((c) => c.organizationId === organizationId);
    const touchpoints = store.referralTouchpoints.filter((t) => t.organizationId === organizationId && inScope(t.promoterId));
    const touchesByPromoter = groupByKey(touchpoints, (t) => t.promoterId);
    const commsByPromoter = groupByKey(commissions, (c) => c.promoterId);
    const attrsByPromoter = groupByKey(attributions, (a) => a.promoterId);
    const bookingsById = new Map(store.bookings.map((b) => [b.id, b]));
    const ticketsByBooking = new Map<string, typeof store.tickets>();
    for (const t of store.tickets) {
      const arr = ticketsByBooking.get(t.bookingId) ?? [];
      arr.push(t);
      ticketsByBooking.set(t.bookingId, arr);
    }

    const promoters = rawPromoters.map((p) => {
      const pTouches = (touchesByPromoter.get(p.id) ?? []).filter((t) => !eventId || t.eventId === eventId);
      const clicks = pTouches.filter((t) => t.touchType === "CLICK").length;
      const uniqueVisitors = new Set(pTouches.map((t) => t.visitorTokenHash)).size;
      const checkoutStarts = pTouches.filter((t) => t.touchType === "CHECKOUT_START").length;

      const pComms = (commsByPromoter.get(p.id) ?? []).filter((c) => {
        if (!eventId) return true;
        return bookingsById.get(c.bookingId)?.eventId === eventId;
      });
      const referredBookingsSet = new Set(
        (attrsByPromoter.get(p.id) ?? [])
          .filter((a) => {
            const b = bookingsById.get(a.bookingId);
            return b && isEligibleRealPaidBooking(b) && (!eventId || b.eventId === eventId);
          })
          .map((a) => a.bookingId)
      );

      let referredTickets = 0;
      let checkedInTickets = 0;
      let referredRevenueInr = 0;
      for (const bid of referredBookingsSet) {
        const b = bookingsById.get(bid);
        if (!b) continue;
        referredRevenueInr += Math.max(0, b.subtotalInr - b.discountInr);
        referredTickets += b.items.reduce((s, i) => s + i.quantity, 0);
        checkedInTickets += (ticketsByBooking.get(bid) ?? []).filter((t) => t.status === "USED").length;
      }

      const activeComms = pComms.filter((c) => c.status !== "REVERSED" && c.status !== "NON_PAYABLE_DEMO");
      const earnedCommissionInr = activeComms
        .filter((c) => ["ON_HOLD", "ELIGIBLE", "PAID", "HELD_REVIEW"].includes(c.status))
        .reduce((s, c) => s + commissionNetInr(c), 0);
      const pendingCommissionInr = activeComms
        .filter(
          (c) =>
            c.status === "HELD_REVIEW" ||
            c.status === "PENDING_PAYMENT" ||
            (c.status === "ON_HOLD" && (!c.eligibleAt || new Date(c.eligibleAt).getTime() > nowMs))
        )
        .reduce((s, c) => s + commissionNetInr(c), 0);
      const matureOrApproved = activeComms
        .filter(
          (c) =>
            c.status === "ELIGIBLE" ||
            c.status === "PAID" ||
            (c.status === "ON_HOLD" && c.eligibleAt && new Date(c.eligibleAt).getTime() <= nowMs)
        )
        .reduce((s, c) => s + commissionNetInr(c), 0);
      const reversedCommissionInr = pComms
        .filter((c) => c.status !== "NON_PAYABLE_DEMO")
        .reduce((s, c) => s + commissionReversedInr(c), 0);
      // Reported only: reversals on already-paid commissions. Not subtracted again
      // below, because a reversed/partially reversed paid commission already drops
      // out of (or shrinks within) matureOrApproved while its payout stays in paid.
      const reversedPaidClawback = pComms
        .filter((c) => Boolean(c.payoutId))
        .reduce((s, c) => s + commissionReversedInr(c), 0);
      const paidCommissionInr = payouts
        .filter((pay) => pay.promoterId === p.id && pay.status !== "REVERSED")
        .reduce((s, pay) => s + pay.amountInr, 0);
      const availableCommissionInr = Math.max(0, matureOrApproved - paidCommissionInr);

      return {
        ...p,
        clicks,
        uniqueVisitors,
        checkoutStarts,
        referredBookings: referredBookingsSet.size,
        referredTickets,
        checkedInTickets,
        referredRevenueInr,
        earnedCommissionInr,
        pendingCommissionInr,
        availableCommissionInr,
        reversedCommissionInr,
        paidCommissionInr
      };
    });

    return { promoters, payouts, commissions, attributions, links, assets, campaigns };
  }

  await ensureSchemaBootstrapped(pool);
  // $2 = promoter scope (NULL = whole organisation, the organiser view). Every
  // query is filtered by organisation and, for the portal, by promoter, using
  // the (organization_id, promoter_id) indexes: no other promoter's rows load.
  const scopeIds = scope?.promoterIds ?? null;
  const [promRes, payRes, commRes, attrRes, linkRes, assetRes, cmpRes, touchRes, bookRes, tktRes] =
    await Promise.all([
      pool.query(
        "SELECT * FROM promoters WHERE organization_id = $1 AND ($2::text[] IS NULL OR id = ANY($2)) ORDER BY created_at DESC",
        [organizationId, scopeIds]
      ),
      pool.query(
        "SELECT * FROM promoter_payouts WHERE organization_id = $1 AND ($2::text[] IS NULL OR promoter_id = ANY($2)) ORDER BY paid_at DESC",
        [organizationId, scopeIds]
      ),
      pool.query(
        "SELECT * FROM promoter_commissions WHERE organization_id = $1 AND ($2::text[] IS NULL OR promoter_id = ANY($2)) ORDER BY created_at DESC",
        [organizationId, scopeIds]
      ),
      pool.query(
        "SELECT * FROM referral_attributions WHERE organization_id = $1 AND ($2::text[] IS NULL OR promoter_id = ANY($2)) ORDER BY created_at DESC",
        [organizationId, scopeIds]
      ),
      pool.query(
        "SELECT * FROM referral_links WHERE organization_id = $1 AND ($2::text[] IS NULL OR promoter_id = ANY($2)) ORDER BY created_at DESC",
        [organizationId, scopeIds]
      ),
      pool.query("SELECT * FROM campaign_assets WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 200", [organizationId]),
      pool.query(
        "SELECT * FROM marketing_campaigns WHERE organization_id = $1 AND $2::text[] IS NULL ORDER BY created_at DESC",
        [organizationId, scopeIds]
      ),
      pool.query(
        `SELECT promoter_id, event_id, visitor_token_hash, touch_type FROM referral_touchpoints
         WHERE organization_id = $1 AND ($2::text[] IS NULL OR promoter_id = ANY($2))`,
        [organizationId, scopeIds]
      ),
      pool.query(
        `SELECT id, event_id, subtotal_inr, discount_inr, status, payment_status, payment_channel
         FROM bookings
         WHERE organization_id = $1
           AND ($2::text[] IS NULL OR id IN (
             SELECT booking_id FROM referral_attributions WHERE organization_id = $1 AND promoter_id = ANY($2)))`,
        [organizationId, scopeIds]
      ),
      pool.query(
        `SELECT t.booking_id, t.status FROM tickets t
         JOIN bookings b ON b.id = t.booking_id
         WHERE b.organization_id = $1
           AND ($2::text[] IS NULL OR b.id IN (
             SELECT booking_id FROM referral_attributions WHERE organization_id = $1 AND promoter_id = ANY($2)))`,
        [organizationId, scopeIds]
      )
    ]);

  const payouts: PromoterPayout[] = payRes.rows.map((r) => ({
    id: String(r.id),
    promoterId: String(r.promoter_id),
    organizationId: String(r.organization_id),
    amountInr: Number(r.amount_inr),
    paymentRef: String(r.payment_ref),
    idempotencyKey: r.idempotency_key ? String(r.idempotency_key) : null,
    status: (r.status as PromoterPayout["status"]) ?? "COMPLETED",
    note: r.note ? String(r.note) : null,
    paidBy: String(r.paid_by),
    paidAt: new Date(String(r.paid_at)).toISOString()
  }));
  const commissions = commRes.rows.map(mapCommissionRow);
  const attributions = attrRes.rows.map(mapAttributionRow);
  const links = linkRes.rows.map(mapLinkRow);
  const assets = assetRes.rows.map(mapAssetRow);
  const campaigns = cmpRes.rows.map(mapCampaignRow);

  const bookMap = new Map(
    bookRes.rows.map((r) => [
      String(r.id),
      {
        id: String(r.id),
        eventId: String(r.event_id),
        subtotalInr: Number(r.subtotal_inr),
        discountInr: Number(r.discount_inr),
        status: String(r.status) as BookingRecord["status"],
        paymentStatus: String(r.payment_status) as BookingRecord["paymentStatus"],
        paymentChannel: String(r.payment_channel) as BookingRecord["paymentChannel"]
      }
    ])
  );

  const ticketCountByBooking = new Map<string, { total: number; used: number }>();
  for (const t of tktRes.rows) {
    const bid = String(t.booking_id);
    const cur = ticketCountByBooking.get(bid) ?? { total: 0, used: 0 };
    cur.total += 1;
    if (String(t.status) === "USED") cur.used += 1;
    ticketCountByBooking.set(bid, cur);
  }

  const touchesByPromoter = groupByKey(touchRes.rows, (t) => String(t.promoter_id));
  const commsByPromoter = groupByKey(commissions, (c) => c.promoterId);
  const attrsByPromoter = groupByKey(attributions, (a) => a.promoterId);
  const promoters = promRes.rows
    .map(mapPromoterRow)
    .filter((p) => !eventId || !p.eventId || p.eventId === eventId)
    .map((p) => {
      const pTouches = (touchesByPromoter.get(p.id) ?? []).filter(
        (t) => !eventId || String(t.event_id ?? "") === eventId
      );
      const clicks = pTouches.filter((t) => String(t.touch_type) === "CLICK").length;
      const uniqueVisitors = new Set(pTouches.map((t) => String(t.visitor_token_hash))).size;
      const checkoutStarts = pTouches.filter((t) => String(t.touch_type) === "CHECKOUT_START").length;

      const pComms = (commsByPromoter.get(p.id) ?? []).filter((c) => {
        if (!eventId) return true;
        return bookMap.get(c.bookingId)?.eventId === eventId;
      });
      const paidBookingIds = new Set(
        (attrsByPromoter.get(p.id) ?? [])
          .filter((a) => {
            const b = bookMap.get(a.bookingId);
            return b && isEligibleRealPaidBooking(b) && (!eventId || b.eventId === eventId);
          })
          .map((a) => a.bookingId)
      );

      let referredTickets = 0;
      let checkedInTickets = 0;
      let referredRevenueInr = 0;
      for (const bid of paidBookingIds) {
        const b = bookMap.get(bid);
        if (!b) continue;
        referredRevenueInr += Math.max(0, b.subtotalInr - b.discountInr);
        const tCounts = ticketCountByBooking.get(bid);
        referredTickets += tCounts?.total ?? 0;
        checkedInTickets += tCounts?.used ?? 0;
      }

      const activeComms = pComms.filter((c) => c.status !== "REVERSED" && c.status !== "NON_PAYABLE_DEMO");
      const earnedCommissionInr = activeComms
        .filter((c) => ["ON_HOLD", "ELIGIBLE", "PAID", "HELD_REVIEW"].includes(c.status))
        .reduce((s, c) => s + commissionNetInr(c), 0);
      const pendingCommissionInr = activeComms
        .filter(
          (c) =>
            c.status === "HELD_REVIEW" ||
            c.status === "PENDING_PAYMENT" ||
            (c.status === "ON_HOLD" && (!c.eligibleAt || new Date(c.eligibleAt).getTime() > nowMs))
        )
        .reduce((s, c) => s + commissionNetInr(c), 0);
      const matureOrApproved = activeComms
        .filter(
          (c) =>
            c.status === "ELIGIBLE" ||
            c.status === "PAID" ||
            (c.status === "ON_HOLD" && c.eligibleAt && new Date(c.eligibleAt).getTime() <= nowMs)
        )
        .reduce((s, c) => s + commissionNetInr(c), 0);
      const reversedCommissionInr = pComms
        .filter((c) => c.status !== "NON_PAYABLE_DEMO")
        .reduce((s, c) => s + commissionReversedInr(c), 0);
      // Reported only: reversals on already-paid commissions. Not subtracted again
      // below, because a reversed/partially reversed paid commission already drops
      // out of (or shrinks within) matureOrApproved while its payout stays in paid.
      const reversedPaidClawback = pComms
        .filter((c) => Boolean(c.payoutId))
        .reduce((s, c) => s + commissionReversedInr(c), 0);
      const paidCommissionInr = payouts
        .filter((pay) => pay.promoterId === p.id && pay.status !== "REVERSED")
        .reduce((s, pay) => s + pay.amountInr, 0);
      const availableCommissionInr = Math.max(0, matureOrApproved - paidCommissionInr);

      return {
        ...p,
        clicks,
        uniqueVisitors,
        checkoutStarts,
        referredBookings: paidBookingIds.size,
        referredTickets,
        checkedInTickets,
        referredRevenueInr,
        earnedCommissionInr,
        pendingCommissionInr,
        availableCommissionInr,
        reversedCommissionInr,
        paidCommissionInr
      };
    });

  return { promoters, payouts, commissions, attributions, links, assets, campaigns };
}

export async function upsertPromoter(
  rawInput: unknown,
  actor: { id: string; email: string | null; role: string }
): Promise<Promoter> {
  const promoter = await upsertPromoterRecord(rawInput, actor);
  if (!isPromoterActive(promoter)) {
    // Suspension/deactivation takes portal access away immediately (server-side).
    await revokePromoterPortalRoleIfInactive(promoter.id, actor);
  }
  return promoter;
}

async function upsertPromoterRecord(
  rawInput: unknown,
  actor: { id: string; email: string | null; role: string }
): Promise<Promoter> {
  const input = upsertPromoterSchema.parse(rawInput);
  const code = input.referralCode.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  if (code.length < 3) throw new Error("Referral code must be at least 3 alphanumeric characters.");

  let cleanPhone: string | null = null;
  if (input.phone && input.phone.trim()) {
    cleanPhone = normalizePhoneNumber(input.phone.trim());
  }

  const nowIso = new Date().toISOString();
  const promoter: Promoter = {
    id: input.id || `prm_${crypto.randomUUID().slice(0, 10)}`,
    organizationId: input.organizationId,
    eventId: input.eventId ?? null,
    userId: input.userId ?? null,
    promoterType: input.promoterType,
    name: input.name,
    email: input.email.toLowerCase(),
    phone: cleanPhone,
    handle: input.handle ?? null,
    referralCode: code,
    commissionMode: input.commissionMode,
    commissionPercent: input.commissionPercent,
    commissionFlatInr: input.commissionFlatInr,
    tierRates: input.tierRates ?? [],
    bonusRules: input.bonusRules ?? [],
    minSalesTarget: input.minSalesTarget ?? null,
    commissionCapInr: input.commissionCapInr ?? null,
    holdDays: input.holdDays,
    status: input.status,
    agreementSummary: input.agreementSummary ?? null,
    notes: input.notes ?? null,
    isActive: input.status === "ACTIVE",
    createdAt: nowIso
  };

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    if (promoter.eventId) {
      const evt = store.events.find((e) => e.id === promoter.eventId);
      if (!evt || evt.organizationId !== promoter.organizationId) {
        throw new Error("Assigned event does not belong to the specified organization.");
      }
    }
    const dup = store.promoters.find((p) => p.referralCode === code && p.id !== promoter.id);
    if (dup) throw new Error("Referral code already exists.");

    const existing = input.id ? store.promoters.find((p) => p.id === input.id) : undefined;
    if (existing) {
      if (existing.organizationId !== promoter.organizationId) {
        throw new Error("Forbidden: promoter belongs to another organization.");
      }
      Object.assign(existing, { ...promoter, createdAt: existing.createdAt });
    } else {
      store.promoters.unshift(promoter);
    }
    await recordAuditLog({
      actorUserId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: existing ? "PROMOTER_UPDATED" : "PROMOTER_CREATED",
      targetType: "promoter",
      targetId: promoter.id,
      afterJson: {
        referralCode: promoter.referralCode,
        promoterType: promoter.promoterType,
        commissionMode: promoter.commissionMode,
        commissionPercent: promoter.commissionPercent,
        commissionFlatInr: promoter.commissionFlatInr,
        status: promoter.status
      }
    });
    return promoter;
  }

  await ensureSchemaBootstrapped(pool);
  if (promoter.eventId) {
    const evtRes = await pool.query("SELECT organization_id FROM events WHERE id = $1 LIMIT 1", [promoter.eventId]);
    if (evtRes.rowCount === 0 || String(evtRes.rows[0].organization_id ?? "") !== promoter.organizationId) {
      throw new Error("Assigned event does not belong to the specified organization.");
    }
  }
  if (input.id) {
    const exRes = await pool.query("SELECT organization_id FROM promoters WHERE id = $1 LIMIT 1", [input.id]);
    if ((exRes.rowCount ?? 0) > 0 && String(exRes.rows[0].organization_id) !== promoter.organizationId) {
      throw new Error("Forbidden: promoter belongs to another organization.");
    }
  }

  try {
    await pool.query(
      `INSERT INTO promoters (
         id, organization_id, event_id, user_id, promoter_type, name, email, phone, handle,
         referral_code, commission_mode, commission_percent, commission_flat_inr,
         tier_rates_json, bonus_rules_json, min_sales_target, commission_cap_inr,
         hold_days, status, agreement_summary, notes, is_active, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14::jsonb,$15::jsonb,$16,$17,$18,$19,$20,$21,$22,$23)
       ON CONFLICT (id) DO UPDATE SET
         event_id = EXCLUDED.event_id,
         user_id = COALESCE(EXCLUDED.user_id, promoters.user_id),
         promoter_type = EXCLUDED.promoter_type,
         name = EXCLUDED.name,
         email = EXCLUDED.email,
         phone = EXCLUDED.phone,
         handle = EXCLUDED.handle,
         commission_mode = EXCLUDED.commission_mode,
         commission_percent = EXCLUDED.commission_percent,
         commission_flat_inr = EXCLUDED.commission_flat_inr,
         tier_rates_json = EXCLUDED.tier_rates_json,
         bonus_rules_json = EXCLUDED.bonus_rules_json,
         min_sales_target = EXCLUDED.min_sales_target,
         commission_cap_inr = EXCLUDED.commission_cap_inr,
         hold_days = EXCLUDED.hold_days,
         status = EXCLUDED.status,
         agreement_summary = EXCLUDED.agreement_summary,
         notes = EXCLUDED.notes,
         is_active = EXCLUDED.is_active`,
      [
        promoter.id,
        promoter.organizationId,
        promoter.eventId,
        promoter.userId,
        promoter.promoterType,
        promoter.name,
        promoter.email,
        promoter.phone,
        promoter.handle,
        promoter.referralCode,
        promoter.commissionMode,
        promoter.commissionPercent,
        promoter.commissionFlatInr,
        JSON.stringify(promoter.tierRates ?? []),
        JSON.stringify(promoter.bonusRules ?? []),
        promoter.minSalesTarget,
        promoter.commissionCapInr,
        promoter.holdDays,
        promoter.status,
        promoter.agreementSummary,
        promoter.notes,
        promoter.isActive,
        promoter.createdAt
      ]
    );
  } catch (err) {
    const codeErr = (err as { code?: string })?.code;
    if (codeErr === "23505") {
      throw new Error("Referral code already exists.");
    }
    throw err;
  }

  await recordAuditLog({
    actorUserId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: input.id ? "PROMOTER_UPDATED" : "PROMOTER_CREATED",
    targetType: "promoter",
    targetId: promoter.id,
    afterJson: {
      referralCode: promoter.referralCode,
      promoterType: promoter.promoterType,
      commissionMode: promoter.commissionMode,
      commissionPercent: promoter.commissionPercent,
      status: promoter.status
    }
  });
  return promoter;
}

export async function createPromoter(
  rawInput: unknown,
  actor: { id: string; email: string | null; role: string }
): Promise<Promoter> {
  return upsertPromoter(rawInput, actor);
}

export const PROMOTER_INACTIVE_ERROR = "Promoter is suspended or inactive. Reactivate the promoter first.";

/** Links may be created ahead of a campaign, never for an ended/foreign/mismatched one. */
function assertCampaignAcceptsNewLinks(
  campaign: MarketingCampaign | undefined,
  organizationId: string,
  eventId: string,
  nowIso: string
): void {
  if (!campaign || campaign.organizationId !== organizationId) {
    throw new Error("Campaign not found in organization.");
  }
  if (campaign.status === "ENDED" || Date.parse(campaign.endsAt) <= Date.parse(nowIso)) {
    throw new Error("Campaign has ended; referral links can no longer be attached to it.");
  }
  if (!campaignCoversEvent(campaign, eventId)) {
    throw new Error("Event is not part of this campaign.");
  }
}

export async function createReferralLink(
  rawInput: unknown,
  actor: { id: string; email: string | null; role: string }
): Promise<ReferralLink> {
  const input = createReferralLinkSchema.parse(rawInput);
  const nowIso = new Date().toISOString();
  const id = `rlnk_${crypto.randomUUID().slice(0, 10)}`;
  const pool = getPool();

  if (!pool) {
    const store = getMemoryStore();
    const promoter = store.promoters.find((p) => p.id === input.promoterId);
    if (!promoter || promoter.organizationId !== input.organizationId) {
      throw new Error("Promoter not found in organization.");
    }
    if (!isPromoterActive(promoter)) throw new Error(PROMOTER_INACTIVE_ERROR);
    const event = store.events.find((e) => e.id === input.eventId);
    if (!event || event.organizationId !== input.organizationId) {
      throw new Error("Event not found in organization.");
    }
    if (input.campaignId) {
      assertCampaignAcceptsNewLinks(store.campaigns.find((c) => c.id === input.campaignId), input.organizationId, event.id, nowIso);
    }
    if (input.vanitySlug && store.referralLinks.some((l) => l.vanitySlug?.toLowerCase() === input.vanitySlug!.toLowerCase())) {
      throw new Error("Vanity slug already exists.");
    }
    const link: ReferralLink = {
      id,
      organizationId: input.organizationId,
      campaignId: input.campaignId ?? null,
      promoterId: promoter.id,
      eventId: event.id,
      code: `${promoter.referralCode}-${makeCodeSuffix(2)}`,
      vanitySlug: input.vanitySlug ?? null,
      destinationPath: `/events/${event.slug}`,
      placementId: input.placementId ?? null,
      utmSource: input.utmSource ?? "partner",
      utmMedium: input.utmMedium ?? "referral",
      utmCampaign: input.utmCampaign ?? null,
      isActive: true,
      createdAt: nowIso
    };
    store.referralLinks.unshift(link);
    return link;
  }

  await ensureSchemaBootstrapped(pool);
  const [prmRes, evtRes, cmpRes] = await Promise.all([
    pool.query("SELECT id, referral_code, organization_id, is_active, status FROM promoters WHERE id = $1 LIMIT 1", [input.promoterId]),
    pool.query("SELECT id, slug, organization_id FROM events WHERE id = $1 LIMIT 1", [input.eventId]),
    input.campaignId
      ? pool.query("SELECT * FROM marketing_campaigns WHERE id = $1 LIMIT 1", [input.campaignId])
      : Promise.resolve({ rows: [] as Record<string, unknown>[], rowCount: 0 })
  ]);
  if (prmRes.rowCount === 0 || String(prmRes.rows[0].organization_id) !== input.organizationId) {
    throw new Error("Promoter not found in organization.");
  }
  if (!isPromoterActive({ isActive: Boolean(prmRes.rows[0].is_active), status: prmRes.rows[0].status ? String(prmRes.rows[0].status) : null })) {
    throw new Error(PROMOTER_INACTIVE_ERROR);
  }
  if (evtRes.rowCount === 0 || String(evtRes.rows[0].organization_id ?? "") !== input.organizationId) {
    throw new Error("Event not found in organization.");
  }
  if (input.campaignId) {
    assertCampaignAcceptsNewLinks(
      cmpRes.rowCount ? mapCampaignRow(cmpRes.rows[0]) : undefined,
      input.organizationId,
      String(evtRes.rows[0].id),
      nowIso
    );
  }
  const code = `${String(prmRes.rows[0].referral_code)}-${makeCodeSuffix(2)}`;
  const dest = `/events/${String(evtRes.rows[0].slug)}`;
  try {
    const ins = await pool.query(
      `INSERT INTO referral_links
        (id, organization_id, campaign_id, promoter_id, event_id, code, vanity_slug, destination_path, placement_id, utm_source, utm_medium, utm_campaign)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       RETURNING *`,
      [
        id,
        input.organizationId,
        input.campaignId ?? null,
        input.promoterId,
        input.eventId,
        code,
        input.vanitySlug ?? null,
        dest,
        input.placementId ?? null,
        input.utmSource ?? "partner",
        input.utmMedium ?? "referral",
        input.utmCampaign ?? null
      ]
    );
    await recordAuditLog({
      actorUserId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: "REFERRAL_LINK_CREATED",
      targetType: "referral_link",
      targetId: id,
      afterJson: { code, vanitySlug: input.vanitySlug ?? null, eventId: input.eventId }
    });
    return mapLinkRow(ins.rows[0]);
  } catch (err) {
    if ((err as { code?: string })?.code === "23505") {
      throw new Error("Vanity slug already exists.");
    }
    throw err;
  }
}

export async function resolveReferralDestination(codeOrVanity: string): Promise<{
  link: ReferralLink | null;
  promoter: Promoter | null;
  destinationUrl: string | null;
}> {
  const clean = codeOrVanity.trim();
  if (!clean) return { link: null, promoter: null, destinationUrl: null };
  const pool = getPool();

  if (!pool) {
    const store = getMemoryStore();
    const link = store.referralLinks.find(
      (l) =>
        l.isActive &&
        (l.code.toLowerCase() === clean.toLowerCase() || l.vanitySlug?.toLowerCase() === clean.toLowerCase())
    );
    if (link) {
      const promoter = store.promoters.find((p) => p.id === link.promoterId && p.isActive) ?? null;
      if (!promoter) return { link: null, promoter: null, destinationUrl: null };
      const qs = new URLSearchParams({ ref: promoter.referralCode });
      if (link.campaignId) qs.set("campaignId", link.campaignId);
      if (link.placementId) qs.set("placementId", link.placementId);
      if (link.utmSource) qs.set("utm_source", link.utmSource);
      if (link.utmMedium) qs.set("utm_medium", link.utmMedium);
      if (link.utmCampaign) qs.set("utm_campaign", link.utmCampaign);
      return { link, promoter, destinationUrl: `${link.destinationPath}?${qs.toString()}` };
    }
    const promoter = store.promoters.find((p) => p.isActive && p.referralCode.toLowerCase() === clean.toLowerCase()) ?? null;
    if (!promoter) return { link: null, promoter: null, destinationUrl: null };
    const evt = promoter.eventId ? store.events.find((e) => e.id === promoter.eventId) : store.events.find((e) => e.organizationId === promoter.organizationId);
    const basePath = evt ? `/events/${evt.slug}` : "/events";
    return { link: null, promoter, destinationUrl: `${basePath}?ref=${encodeURIComponent(promoter.referralCode)}` };
  }

  await ensureSchemaBootstrapped(pool);
  const linkRes = await pool.query(
    `SELECT * FROM referral_links
     WHERE is_active = TRUE AND (LOWER(code) = LOWER($1) OR LOWER(vanity_slug) = LOWER($1))
     LIMIT 1`,
    [clean]
  );
  if ((linkRes.rowCount ?? 0) > 0) {
    const link = mapLinkRow(linkRes.rows[0]);
    const pRes = await pool.query("SELECT * FROM promoters WHERE id = $1 AND is_active = TRUE LIMIT 1", [link.promoterId]);
    if (pRes.rowCount === 0) return { link: null, promoter: null, destinationUrl: null };
    const promoter = mapPromoterRow(pRes.rows[0]);
    const qs = new URLSearchParams({ ref: promoter.referralCode });
    if (link.campaignId) qs.set("campaignId", link.campaignId);
    if (link.placementId) qs.set("placementId", link.placementId);
    if (link.utmSource) qs.set("utm_source", link.utmSource);
    if (link.utmMedium) qs.set("utm_medium", link.utmMedium);
    if (link.utmCampaign) qs.set("utm_campaign", link.utmCampaign);
    return { link, promoter, destinationUrl: `${link.destinationPath}?${qs.toString()}` };
  }

  const pRes = await pool.query("SELECT * FROM promoters WHERE is_active = TRUE AND LOWER(referral_code) = LOWER($1) LIMIT 1", [clean]);
  if (pRes.rowCount === 0) return { link: null, promoter: null, destinationUrl: null };
  const promoter = mapPromoterRow(pRes.rows[0]);
  const eRes = promoter.eventId
    ? await pool.query("SELECT slug FROM events WHERE id = $1 LIMIT 1", [promoter.eventId])
    : await pool.query("SELECT slug FROM events WHERE organization_id = $1 AND lifecycle_status = 'PUBLISHED' LIMIT 1", [
        promoter.organizationId
      ]);
  const basePath = (eRes.rowCount ?? 0) > 0 ? `/events/${String(eRes.rows[0].slug)}` : "/events";
  return { link: null, promoter, destinationUrl: `${basePath}?ref=${encodeURIComponent(promoter.referralCode)}` };
}

const LINK_PREVIEW_OR_BOT_UA =
  /(?<!cu)bot\b|bot\/|crawler|spider|preview|facebookexternalhit|facebookcatalog|whatsapp\/|twitterbot|slackbot|telegrambot|discordbot|linkedinbot|pinterestbot|embedly|skypeuripreview|googleother|headlesschrome|curl\/|wget\/|python-requests|go-http-client/i;

/** True for link-preview fetchers and automated clients that must not count as clicks. */
export function isLinkPreviewOrBot(userAgent: string | null | undefined): boolean {
  if (!userAgent || !userAgent.trim()) return true;
  return LINK_PREVIEW_OR_BOT_UA.test(userAgent);
}

/** A repeat click by the same visitor for the same promoter within this window is not re-counted. */
export const CLICK_DEDUPE_WINDOW_MS = 30 * 60 * 1000;

/** The link's campaign id if that campaign is live now (server clock) and covers the event; else null. */
async function liveCampaignIdAt(
  campaignId: string | null,
  organizationId: string,
  eventId: string | null,
  atIso: string
): Promise<string | null> {
  if (!campaignId) return null;
  const pool = getPool();
  let campaign: MarketingCampaign | undefined;
  if (!pool) {
    campaign = getMemoryStore().campaigns.find((c) => c.id === campaignId);
  } else {
    const r = await pool.query("SELECT * FROM marketing_campaigns WHERE id = $1 LIMIT 1", [campaignId]);
    campaign = r.rowCount ? mapCampaignRow(r.rows[0]) : undefined;
  }
  if (!campaign || campaign.organizationId !== organizationId) return null;
  return isCampaignLiveAt(campaign, atIso) && campaignCoversEvent(campaign, eventId) ? campaign.id : null;
}

export async function recordReferralTouchpoint(
  rawInput: unknown,
  context: { visitorToken: string; userId?: string | null; clientIp?: string | null; campaignId?: string | null }
): Promise<ReferralTouchpoint | null> {
  const input = trackTouchpointSchema.parse(rawInput);
  const resolved = await resolveReferralDestination(input.code);
  const promoter = resolved.promoter;
  if (!promoter) return null;

  const visitorTokenHash = hashTrackingIdentifier(context.visitorToken);
  const ipHash = context.clientIp ? hashTrackingIdentifier(context.clientIp) : null;
  const nowIso = new Date().toISOString();
  const touchEventId = input.eventId ?? resolved.link?.eventId ?? promoter.eventId ?? null;
  const touch: ReferralTouchpoint = {
    id: `tch_${crypto.randomUUID().slice(0, 10)}`,
    organizationId: promoter.organizationId,
    campaignId: await liveCampaignIdAt(
      resolved.link?.campaignId ?? context.campaignId ?? null,
      promoter.organizationId,
      touchEventId,
      nowIso
    ),
    promoterId: promoter.id,
    linkId: resolved.link?.id ?? null,
    eventId: input.eventId ?? resolved.link?.eventId ?? promoter.eventId ?? null,
    visitorTokenHash,
    userId: context.userId ?? null,
    placementId: input.placementId ?? resolved.link?.placementId ?? null,
    utmSource: input.utmSource ?? resolved.link?.utmSource ?? null,
    utmCampaign: input.utmCampaign ?? resolved.link?.utmCampaign ?? null,
    touchType: input.touchType,
    ipHash,
    createdAt: nowIso
  };

  const pool = getPool();
  const dedupeSinceIso = new Date(Date.now() - CLICK_DEDUPE_WINDOW_MS).toISOString();
  if (!pool) {
    const store = getMemoryStore();
    if (touch.touchType === "CLICK") {
      const dup = store.referralTouchpoints.find(
        (t) =>
          t.touchType === "CLICK" &&
          t.visitorTokenHash === visitorTokenHash &&
          t.promoterId === promoter.id &&
          (t.linkId ?? null) === (touch.linkId ?? null) &&
          (t.eventId ?? null) === (touch.eventId ?? null) &&
          t.createdAt >= dedupeSinceIso
      );
      if (dup) return dup;
    }
    store.referralTouchpoints.unshift(touch);
    return touch;
  }
  await ensureSchemaBootstrapped(pool);
  if (touch.touchType === "CLICK") {
    const dup = await pool.query(
      `SELECT id FROM referral_touchpoints
       WHERE touch_type = 'CLICK' AND visitor_token_hash = $1 AND promoter_id = $2 AND created_at >= $3
         AND link_id IS NOT DISTINCT FROM $4 AND event_id IS NOT DISTINCT FROM $5
       LIMIT 1`,
      [visitorTokenHash, promoter.id, dedupeSinceIso, touch.linkId, touch.eventId]
    );
    if ((dup.rowCount ?? 0) > 0) return { ...touch, id: String(dup.rows[0].id) };
  }
  await pool.query(
    `INSERT INTO referral_touchpoints
      (id, organization_id, campaign_id, promoter_id, link_id, event_id, visitor_token_hash, user_id, placement_id, utm_source, utm_campaign, touch_type, ip_hash, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [
      touch.id,
      touch.organizationId,
      touch.campaignId,
      touch.promoterId,
      touch.linkId,
      touch.eventId,
      touch.visitorTokenHash,
      touch.userId,
      touch.placementId,
      touch.utmSource,
      touch.utmCampaign,
      touch.touchType,
      touch.ipHash,
      touch.createdAt
    ]
  );
  return touch;
}

export async function createCampaignAsset(
  rawInput: unknown,
  actor: { id: string; email: string | null; role: string }
): Promise<CampaignAsset> {
  const input = createCampaignAssetSchema.parse(rawInput);
  const asset: CampaignAsset = {
    id: `ast_${crypto.randomUUID().slice(0, 10)}`,
    organizationId: input.organizationId,
    campaignId: input.campaignId ?? null,
    eventId: input.eventId ?? null,
    title: input.title,
    assetType: input.assetType,
    url: input.url ?? null,
    copyText: input.copyText ?? null,
    dimensions: input.dimensions ?? null,
    createdBy: actor.id,
    createdAt: new Date().toISOString()
  };

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    // Tenant isolation: a campaign or event of another organisation is refused.
    if (asset.campaignId && !store.campaigns.some((c) => c.id === asset.campaignId && c.organizationId === asset.organizationId)) {
      throw new Error("Forbidden: campaign belongs to another organization.");
    }
    if (asset.eventId && !store.events.some((e) => e.id === asset.eventId && e.organizationId === asset.organizationId)) {
      throw new Error("Forbidden: event belongs to another organization.");
    }
    store.campaignAssets.unshift(asset);
    return asset;
  }
  await ensureSchemaBootstrapped(pool);
  const ownRes = await pool.query(
    `SELECT ($1::text IS NULL OR EXISTS (SELECT 1 FROM marketing_campaigns WHERE id = $1 AND organization_id = $3)) AS campaign_ok,
            ($2::text IS NULL OR EXISTS (SELECT 1 FROM events WHERE id = $2 AND organization_id = $3)) AS event_ok`,
    [asset.campaignId, asset.eventId, asset.organizationId]
  );
  if (!ownRes.rows[0]?.campaign_ok || !ownRes.rows[0]?.event_ok) {
    throw new Error("Forbidden: campaign or event belongs to another organization.");
  }
  await pool.query(
    `INSERT INTO campaign_assets (id, organization_id, campaign_id, event_id, title, asset_type, url, copy_text, dimensions, created_by, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [
      asset.id,
      asset.organizationId,
      asset.campaignId,
      asset.eventId,
      asset.title,
      asset.assetType,
      asset.url,
      asset.copyText,
      asset.dimensions,
      asset.createdBy,
      asset.createdAt
    ]
  );
  return asset;
}

/**
 * Resolves deterministic attribution for a new booking inside the booking transaction.
 * Precedence:
 *   1. Coupon code linked to an active promoter (cookie-independent)
 *   2. Explicit active link / vanity / ?ref= parameter
 *   3. First-party visitor touchpoint history within campaign attributionWindowDays
 *      respecting FIRST_CLICK vs LAST_CLICK on the active campaign.
 */
export async function resolveAndRecordBookingAttributionTx(
  params: {
    booking: BookingRecord;
    event: PulseEvent;
    explicitReferralCode?: string | null;
    appliedOfferCode?: string | null;
    visitorToken?: string | null;
    campaignIdHint?: string | null;
    placementId?: string | null;
    utmSource?: string | null;
    utmMedium?: string | null;
    utmCampaign?: string | null;
    clientIp?: string | null;
  },
  client?: PoolClient
): Promise<ReferralAttributionRecord | null> {
  const orgId = params.event.organizationId ?? params.booking.organizationId ?? "org-nightlifez-originals";
  const visitorHash = params.visitorToken ? hashTrackingIdentifier(params.visitorToken) : null;
  const bookingIpHash = params.clientIp ? hashTrackingIdentifier(params.clientIp) : null;
  const explicitCode = params.explicitReferralCode?.trim() || null;

  let promoters: Promoter[] = [];
  let campaigns: MarketingCampaign[] = [];
  let links: ReferralLink[] = [];
  let recentTouches: ReferralTouchpoint[] = [];
  let offerPromoterId: string | null = null;
  let offerCampaignId: string | null = null;
  let recentConversionsByAttendee = 0;

  if (!client) {
    const store = getMemoryStore();
    promoters = store.promoters.filter(
      (p) =>
        p.organizationId === orgId &&
        p.isActive &&
        p.status !== "SUSPENDED" &&
        p.status !== "DEACTIVATED" &&
        (!p.eventId ||
          p.eventId === params.event.id ||
          // Organiser "Assign to event" (promoter_event_assignments) must also attribute.
          store.promoterEventAssignments.some(
            (a) => a.promoterId === p.id && a.eventId === params.event.id && a.status === "ACTIVE"
          ))
    );
    campaigns = store.campaigns.filter((c) => c.organizationId === orgId && c.status === "ACTIVE" && c.eventIds.includes(params.event.id));
    links = store.referralLinks.filter((l) => l.organizationId === orgId && l.isActive);
    if (visitorHash) {
      recentTouches = store.referralTouchpoints
        .filter((t) => t.organizationId === orgId && t.visitorTokenHash === visitorHash && (!t.eventId || t.eventId === params.event.id))
        .reverse()
        .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    }
    if (params.appliedOfferCode) {
      const matchedOffer = params.event.offers.find((o) => o.code.toLowerCase() === params.appliedOfferCode!.toLowerCase());
      offerPromoterId = matchedOffer?.promoterId ?? null;
      offerCampaignId = matchedOffer?.campaignId ?? null;
    }
    const fifteenMinAgo = Date.now() - 15 * 60 * 1000;
    const buyerUserId = params.booking.userId ?? null;
    const buyerEmail = params.booking.attendeeEmail?.trim().toLowerCase() || "";
    recentConversionsByAttendee =
      !buyerUserId && !buyerEmail
        ? 0
        : store.bookings.filter(
            (b) =>
              b.id !== params.booking.id &&
              b.eventId === params.event.id &&
              (buyerUserId ? b.userId === buyerUserId : (b.attendeeEmail ?? "").trim().toLowerCase() === buyerEmail) &&
              new Date(b.createdAt).getTime() >= fifteenMinAgo
          ).length;
  } else {
    // One pg client = one connection: queries on it must run one at a time.
    // Concurrent client.query() calls inside a transaction are deprecated in pg and
    // can interleave with the booking transaction's own statements.
    const pRes = await client.query(
      `SELECT * FROM promoters
       WHERE organization_id = $1 AND is_active = TRUE AND status = 'ACTIVE'
         AND (
           event_id IS NULL OR event_id = $2
           -- Organiser "Assign to event" (promoter_event_assignments) must also attribute.
           OR EXISTS (
             SELECT 1 FROM promoter_event_assignments a
             WHERE a.promoter_id = promoters.id AND a.organization_id = $1
               AND a.event_id = $2 AND a.status = 'ACTIVE'
           )
         )`,
      [orgId, params.event.id]
    );
    const cRes = await client.query(
      `SELECT * FROM marketing_campaigns WHERE organization_id = $1 AND status = 'ACTIVE'`,
      [orgId]
    );
    const lRes = await client.query("SELECT * FROM referral_links WHERE organization_id = $1 AND is_active = TRUE", [
      orgId
    ]);
    // Velocity is keyed on the buyer's identity. Most bookings carry an empty
    // attendee_email (OTP accounts have no email), so matching on email alone
    // counted every recent buyer of the event and held real commissions for review.
    const buyerUserId = params.booking.userId ?? null;
    const buyerEmail = params.booking.attendeeEmail?.trim() || "";
    const recRes =
      !buyerUserId && !buyerEmail
        ? { rows: [{ cnt: 0 }] }
        : await client.query(
            `SELECT COUNT(*)::int AS cnt FROM bookings
             WHERE id <> $1 AND event_id = $2
               AND CASE WHEN $3::text IS NOT NULL THEN user_id = $3
                        ELSE LOWER(attendee_email) = LOWER($4) END
               AND created_at >= NOW() - INTERVAL '15 minutes'`,
            [params.booking.id, params.event.id, buyerUserId, buyerEmail]
          );
    promoters = pRes.rows.map(mapPromoterRow);
    campaigns = cRes.rows.map(mapCampaignRow).filter((c) => c.eventIds.includes(params.event.id));
    links = lRes.rows.map(mapLinkRow);
    recentConversionsByAttendee = Number(recRes.rows[0]?.cnt ?? 0);

    if (params.appliedOfferCode) {
      const oRes = await client.query(
        "SELECT promoter_id, campaign_id FROM offers WHERE event_id = $1 AND LOWER(code) = LOWER($2) LIMIT 1",
        [params.event.id, params.appliedOfferCode]
      );
      if ((oRes.rowCount ?? 0) > 0) {
        offerPromoterId = oRes.rows[0].promoter_id ? String(oRes.rows[0].promoter_id) : null;
        offerCampaignId = oRes.rows[0].campaign_id ? String(oRes.rows[0].campaign_id) : null;
      }
    }
    if (visitorHash) {
      const tRes = await client.query(
        `SELECT * FROM referral_touchpoints
         WHERE organization_id = $1 AND visitor_token_hash = $2 AND (event_id IS NULL OR event_id = $3)
         ORDER BY created_at ASC, ctid ASC`,
        [orgId, visitorHash, params.event.id]
      );
      recentTouches = tRes.rows.map((r) => ({
        id: String(r.id),
        organizationId: String(r.organization_id),
        campaignId: r.campaign_id ? String(r.campaign_id) : null,
        promoterId: String(r.promoter_id),
        linkId: r.link_id ? String(r.link_id) : null,
        eventId: r.event_id ? String(r.event_id) : null,
        visitorTokenHash: String(r.visitor_token_hash),
        userId: r.user_id ? String(r.user_id) : null,
        placementId: r.placement_id ? String(r.placement_id) : null,
        utmSource: r.utm_source ? String(r.utm_source) : null,
        utmCampaign: r.utm_campaign ? String(r.utm_campaign) : null,
        touchType: r.touch_type as ReferralTouchpoint["touchType"],
        ipHash: r.ip_hash ? String(r.ip_hash) : null,
        createdAt: new Date(String(r.created_at)).toISOString()
      }));
    }
  }

  // Campaign credit (server clock only): a touch earns its campaign only if the
  // campaign was live and covered this event at the moment of the touch (so a
  // click during the campaign still converts inside the attribution window after
  // the campaign ends); a client hint, coupon or link campaign only if live now.
  // The fallback is the event's live campaign, never "first campaign in the org".
  const attributionNowIso = new Date().toISOString();
  campaigns = campaigns.filter((c) => campaignCoversEvent(c, params.event.id));
  const promoterById = new Map(promoters.map((p) => [p.id, p]));
  const campaignById = new Map(campaigns.map((c) => [c.id, c]));
  const liveNow = (c: MarketingCampaign | undefined) => (c && isCampaignLiveAt(c, attributionNowIso) ? c : undefined);
  // The event's own campaign (live now, covering this event; event-specific before
  // organisation-wide, then latest start) sets the attribution rules when no touch
  // carries one. Never an ended, future, paused or other-event campaign.
  const eventCampaign = campaigns
    .filter((c) => isCampaignLiveAt(c, attributionNowIso))
    .sort(
      (x, y) =>
        Number(y.eventIds.includes(params.event.id)) - Number(x.eventIds.includes(params.event.id)) ||
        Date.parse(y.startsAt) - Date.parse(x.startsAt) ||
        x.id.localeCompare(y.id)
    )[0];
  const touchCampaign =
    recentTouches
      .map((t) => {
        const c = t.campaignId ? campaignById.get(t.campaignId) : undefined;
        return c && isCampaignLiveAt(c, t.createdAt) ? c : undefined;
      })
      .find((c): c is MarketingCampaign => Boolean(c)) ?? eventCampaign;
  let chosenPromoter: Promoter | undefined;
  let chosenLink: ReferralLink | undefined;
  let chosenCampaign: MarketingCampaign | undefined =
    (params.campaignIdHint ? liveNow(campaignById.get(params.campaignIdHint)) : undefined) ?? touchCampaign;
  let attributionSource: AttributionSource = "REFERRAL_LINK";

  // 1. Coupon linked directly to active promoter overrides click links
  if (offerPromoterId && promoterById.has(offerPromoterId)) {
    chosenPromoter = promoterById.get(offerPromoterId);
    attributionSource = "COUPON";
    if (offerCampaignId) {
      chosenCampaign = liveNow(campaigns.find((c) => c.id === offerCampaignId)) ?? chosenCampaign;
    }
  }

  // 2. Explicit code / vanity / link - only when the visitor has no tracked touch
  //    inside the attribution window. The /r/<code> redirect appends ?ref= and sets
  //    a 14-day nlz_ref_code cookie, so an explicit code is present on almost every
  //    referred checkout; letting it win turned every campaign into "last cookie
  //    wins" and ignored FIRST_CLICK and the window. Touch history (step 3) decides.
  const preWindowCutoffMs = Date.now() - (chosenCampaign?.attributionWindowDays ?? CREATOR_ATTRIBUTION_WINDOW_DAYS) * 24 * 60 * 60 * 1000;
  const hasInWindowTouches = recentTouches.some(
    (t) => promoterById.has(t.promoterId) && new Date(t.createdAt).getTime() >= preWindowCutoffMs
  );
  if (!chosenPromoter && explicitCode && !hasInWindowTouches) {
    chosenLink = links.find(
      (l) => l.code.toLowerCase() === explicitCode.toLowerCase() || l.vanitySlug?.toLowerCase() === explicitCode.toLowerCase()
    );
    if (chosenLink && promoterById.has(chosenLink.promoterId)) {
      chosenPromoter = promoterById.get(chosenLink.promoterId);
      attributionSource = chosenLink.vanitySlug
        ? "DIRECT_VANITY"
        : params.placementId?.toLowerCase().includes("qr")
        ? "QR_LINK"
        : "REFERRAL_LINK";
      if (chosenLink.campaignId) {
        chosenCampaign = liveNow(campaigns.find((c) => c.id === chosenLink!.campaignId)) ?? chosenCampaign;
      }
    } else {
      chosenPromoter = promoters.find((p) => p.referralCode.toLowerCase() === explicitCode.toLowerCase());
      if (chosenPromoter) {
        attributionSource = params.placementId?.toLowerCase().includes("qr") ? "QR_LINK" : "REFERRAL_LINK";
      }
    }
  }

  // 3. First-party visitor touchpoint history (FIRST_CLICK vs LAST_CLICK)
  const model: AttributionModel = chosenCampaign?.attributionModel ?? "LAST_CLICK";
  const windowDays = chosenCampaign?.attributionWindowDays ?? CREATOR_ATTRIBUTION_WINDOW_DAYS;
  const windowCutoffMs = Date.now() - windowDays * 24 * 60 * 60 * 1000;
  const eligibleTouches = recentTouches.filter(
    (t) => promoterById.has(t.promoterId) && new Date(t.createdAt).getTime() >= windowCutoffMs
  );

  if (!chosenPromoter && eligibleTouches.length > 0) {
    const pickedTouch = model === "FIRST_CLICK" ? eligibleTouches[0]! : eligibleTouches[eligibleTouches.length - 1]!;
    chosenPromoter = promoterById.get(pickedTouch.promoterId);
    if (pickedTouch.linkId) {
      chosenLink = links.find((l) => l.id === pickedTouch.linkId);
    }
    attributionSource = pickedTouch.placementId?.toLowerCase().includes("qr") ? "QR_LINK" : "REFERRAL_LINK";
  }

  if (!chosenPromoter) {
    return null;
  }

  // Fraud & self-referral screening
  const fraudReasons: string[] = [];
  const creatorEmail = chosenPromoter.email.trim().toLowerCase();
  if (creatorEmail && creatorEmail === (params.booking.attendeeEmail ?? "").trim().toLowerCase()) {
    fraudReasons.push("SELF_REFERRAL_EMAIL");
  }
  if (chosenPromoter.userId && params.booking.userId && chosenPromoter.userId === params.booking.userId) {
    fraudReasons.push("SELF_REFERRAL_ACCOUNT");
  }
  // R2.5: the buyer's phone is the creator's phone.
  const creatorPhone = normalizeIndianPhoneDigits(chosenPromoter.phone);
  const buyerPhone = normalizeIndianPhoneDigits(params.booking.attendeePhone);
  if (creatorPhone && buyerPhone && creatorPhone === buyerPhone) {
    fraudReasons.push("SELF_REFERRAL_PHONE");
  }
  // R2.5: the same buyer attributed to many different creators within 30 days.
  if (client && (params.booking.userId || buyerPhone)) {
    const manyRes = await client.query(
      `SELECT COUNT(DISTINCT ra.promoter_id)::int AS n
         FROM referral_attributions ra
         JOIN bookings b ON b.id = ra.booking_id
        WHERE ra.organization_id = $1 AND ra.promoter_id <> $2 AND b.id <> $3
          AND ra.created_at >= NOW() - INTERVAL '30 days'
          AND (($4::text IS NOT NULL AND b.user_id = $4)
               OR ($5::text IS NOT NULL AND RIGHT(regexp_replace(COALESCE(b.attendee_phone, ''), '\D', '', 'g'), 10) = $5))`,
      [orgId, chosenPromoter.id, params.booking.id, params.booking.userId ?? null, buyerPhone]
    );
    if (Number(manyRes.rows[0]?.n ?? 0) + 1 >= BUYER_MANY_CODES_THRESHOLD) {
      fraudReasons.push("BUYER_MANY_CODES");
    }
  }
  // Flag IP overlap ONLY when a touchpoint was explicitly recorded by the promoter's own authenticated session
  // (a buyer's own click -> purchase naturally shares the buyer's IP and must not be penalized).
  if (
    bookingIpHash &&
    chosenPromoter.userId &&
    eligibleTouches.some((t) => t.userId === chosenPromoter!.userId && t.ipHash === bookingIpHash)
  ) {
    fraudReasons.push("MATCHING_PROMOTER_SESSION_IP");
  }
  if (recentConversionsByAttendee >= 3) {
    fraudReasons.push("HIGH_VELOCITY_SAME_ATTENDEE");
  }

  const touchpointHistory = eligibleTouches.map((t) => ({
    promoterId: t.promoterId,
    linkId: t.linkId,
    source: t.utmSource ?? "referral",
    placementId: t.placementId,
    touchedAt: t.createdAt
  }));
  if (explicitCode) {
    touchpointHistory.push({
      promoterId: chosenPromoter.id,
      linkId: chosenLink?.id ?? null,
      source: attributionSource,
      placementId: params.placementId ?? chosenLink?.placementId ?? null,
      touchedAt: new Date().toISOString()
    });
  }

  const attr: ReferralAttributionRecord = {
    id: `atr_${crypto.randomUUID().slice(0, 10)}`,
    bookingId: params.booking.id,
    organizationId: orgId,
    campaignId: chosenCampaign?.id ?? null,
    promoterId: chosenPromoter.id,
    linkId: chosenLink?.id ?? null,
    couponCode: params.appliedOfferCode ?? null,
    attributionModel: model,
    attributionSource,
    placementId: params.placementId ?? chosenLink?.placementId ?? null,
    touchpointHistory,
    isSuspicious: fraudReasons.length > 0,
    fraudReasons,
    createdAt: new Date().toISOString()
  };

  if (!client) {
    const store = getMemoryStore();
    store.referralAttributions.unshift(attr);
    const b = store.bookings.find((x) => x.id === params.booking.id);
    if (b) {
      b.referralCode = chosenPromoter.referralCode;
      b.campaignId = attr.campaignId;
      b.promoterId = attr.promoterId;
      b.attributionId = attr.id;
      b.placementId = attr.placementId;
      b.utmSource = params.utmSource ?? chosenLink?.utmSource ?? null;
      b.utmMedium = params.utmMedium ?? chosenLink?.utmMedium ?? null;
      b.utmCampaign = params.utmCampaign ?? chosenLink?.utmCampaign ?? null;
    }
    return attr;
  }

  await client.query(
    `INSERT INTO referral_attributions
      (id, booking_id, organization_id, campaign_id, promoter_id, link_id, coupon_code, attribution_model, attribution_source, placement_id, touchpoint_history_json, is_suspicious, fraud_reasons_json)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13::jsonb)
     ON CONFLICT (booking_id) DO NOTHING`,
    [
      attr.id,
      attr.bookingId,
      attr.organizationId,
      attr.campaignId,
      attr.promoterId,
      attr.linkId,
      attr.couponCode,
      attr.attributionModel,
      attr.attributionSource,
      attr.placementId,
      JSON.stringify(attr.touchpointHistory),
      attr.isSuspicious,
      JSON.stringify(attr.fraudReasons)
    ]
  );

  await client.query(
    `UPDATE bookings SET
       referral_code = $2, campaign_id = $3, promoter_id = $4, attribution_id = $5,
       placement_id = $6, utm_source = $7, utm_medium = $8, utm_campaign = $9
     WHERE id = $1`,
    [
      params.booking.id,
      chosenPromoter.referralCode,
      attr.campaignId,
      attr.promoterId,
      attr.id,
      attr.placementId,
      params.utmSource ?? chosenLink?.utmSource ?? null,
      params.utmMedium ?? chosenLink?.utmMedium ?? null,
      params.utmCampaign ?? chosenLink?.utmCampaign ?? null
    ]
  );

  return attr;
}

/**
 * Evaluates and stores an immutable commission snapshot when a booking is verified/paid.
 * Demo sandbox and unverified bookings NEVER receive payable commission.
 */
export async function evaluateCommissionForBookingTx(
  booking: Pick<
    BookingRecord,
    "id" | "referenceCode" | "organizationId" | "eventId" | "subtotalInr" | "discountInr" | "items" | "status" | "paymentStatus" | "paymentChannel"
  > &
    Partial<Pick<BookingRecord, "paymentRef" | "paymentSubmittedRef">>,
  client?: PoolClient
): Promise<PromoterCommissionRecord | null> {
  const now = new Date();
  const nowIso = now.toISOString();

  if (!client) {
    const store = getMemoryStore();
    const attr = store.referralAttributions.find((a) => a.bookingId === booking.id);
    if (!attr) return null;
    const existing = store.promoterCommissions.find((c) => c.bookingId === booking.id);
    if (existing) return existing;
    const promoter = store.promoters.find((p) => p.id === attr.promoterId);
    if (!promoter) return null;

    const accruedBefore = store.promoterCommissions
      .filter((c) => c.promoterId === promoter.id && c.status !== "REVERSED" && c.status !== "NON_PAYABLE_DEMO")
      .reduce((s, c) => s + c.totalCommissionInr, 0);

    const rule = {
      commissionMode: promoter.commissionMode ?? "PERCENTAGE",
      commissionPercent: promoter.commissionPercent,
      commissionFlatInr: promoter.commissionFlatInr,
      tierRates: promoter.tierRates ?? [],
      commissionCapInr: promoter.commissionCapInr ?? null,
      holdDays: promoter.holdDays ?? 7
    };
    const calc = computeCommissionAmountForBooking({ booking, rule, accruedBeforeInr: accruedBefore });

    // Milestone booking bonus evaluation
    let bonusCommissionInr = 0;
    if (calc.payable && (promoter.bonusRules?.length ?? 0) > 0) {
      const priorQualifiedCount = store.promoterCommissions.filter(
        (c) => c.promoterId === promoter.id && c.status !== "REVERSED" && c.status !== "NON_PAYABLE_DEMO"
      ).length;
      const newCount = priorQualifiedCount + 1;
      for (const br of promoter.bonusRules ?? []) {
        if (!br.minCheckedInTickets && priorQualifiedCount < br.minBookings && newCount >= br.minBookings) {
          bonusCommissionInr += br.bonusInr;
        }
      }
    }

    const totalCommissionInr = calc.payable ? calc.baseCommissionInr + bonusCommissionInr : 0;
    const eligibleAt = new Date(now.getTime() + rule.holdDays * 24 * 60 * 60 * 1000).toISOString();
    // A promoter suspended between attribution and organiser verification does
    // not earn automatically: the commission is held for the organiser to decide.
    const status: CommissionStatus = !calc.payable
      ? "NON_PAYABLE_DEMO"
      : attr.isSuspicious || !isPromoterActive(promoter)
      ? "HELD_REVIEW"
      : rule.holdDays === 0
      ? "ELIGIBLE"
      : "ON_HOLD";

    const comm: PromoterCommissionRecord = {
      id: `pcom_${crypto.randomUUID().slice(0, 10)}`,
      bookingId: booking.id,
      attributionId: attr.id,
      organizationId: attr.organizationId,
      campaignId: attr.campaignId,
      promoterId: promoter.id,
      grossBookingInr: booking.subtotalInr,
      discountInr: booking.discountInr,
      netEligibleInr: calc.netEligibleInr,
      ruleSnapshot: rule,
      baseCommissionInr: calc.baseCommissionInr,
      bonusCommissionInr,
      totalCommissionInr,
      status,
      eligibleAt: calc.payable ? eligibleAt : null,
      approvedBy: status === "ELIGIBLE" ? "system" : null,
      approvedAt: status === "ELIGIBLE" ? nowIso : null,
      payoutId: null,
      reversedReason: null,
      reversedAt: null,
      createdAt: nowIso
    };
    store.promoterCommissions.unshift(comm);
    if (calc.payable && totalCommissionInr > 0) {
      store.ledger.unshift({
        id: `led_${crypto.randomUUID().slice(0, 10)}`,
        organizationId: attr.organizationId,
        bookingId: booking.id,
        refundId: null,
        settlementId: null,
        entryType: "PROMOTER_COMMISSION",
        amountInr: -totalCommissionInr,
        currency: "INR",
        mode: "DEMO_LEDGER",
        note: `Promoter commission accrued (${promoter.referralCode}) for ${booking.referenceCode}`,
        createdAt: nowIso
      });
    }
    return comm;
  }

  const attrRes = await client.query("SELECT * FROM referral_attributions WHERE booking_id = $1 LIMIT 1", [booking.id]);
  if (attrRes.rowCount === 0) return null;
  const attr = mapAttributionRow(attrRes.rows[0]);

  const existingRes = await client.query("SELECT * FROM promoter_commissions WHERE booking_id = $1 LIMIT 1", [booking.id]);
  if ((existingRes.rowCount ?? 0) > 0) return mapCommissionRow(existingRes.rows[0]);

  const promRes = await client.query("SELECT * FROM promoters WHERE id = $1 FOR UPDATE", [attr.promoterId]);
  if (promRes.rowCount === 0) return null;
  const promoter = mapPromoterRow(promRes.rows[0]);

  const accruedRes = await client.query(
    `SELECT COALESCE(SUM(total_commission_inr), 0)::int AS accrued,
            COUNT(*)::int AS cnt
     FROM promoter_commissions
     WHERE promoter_id = $1 AND status NOT IN ('REVERSED', 'NON_PAYABLE_DEMO')`,
    [promoter.id]
  );
  const accruedBefore = Number(accruedRes.rows[0]?.accrued ?? 0);
  const priorQualifiedCount = Number(accruedRes.rows[0]?.cnt ?? 0);

  // R2.5: the campaign's rate (or this creator's override for the campaign) wins; otherwise
  // the promoter's own rule (unchanged). Per-event assignment rates stay unapplied: every
  // assignment row carries a default 10% the organiser never chose, so honouring it would
  // silently change live commission amounts. Campaign terms supersede it (ledger, R2.5).
  const campaignTermsRes = attr.campaignId
    ? await client.query(
        `SELECT c.commission_mode, c.commission_value, c.refund_hold_hours,
                cc.commission_mode AS o_mode, cc.commission_value AS o_value
           FROM marketing_campaigns c
           LEFT JOIN campaign_creators cc
             ON cc.campaign_id = c.id AND cc.promoter_id = $2 AND cc.status = 'ACTIVE'
          WHERE c.id = $1 AND c.organization_id = $3
          LIMIT 1`,
        [attr.campaignId, promoter.id, attr.organizationId]
      )
    : null;
  const ct = campaignTermsRes?.rows[0];
  const creatorTerms = ct
    ? resolveCreatorCommissionTerms({
        campaign: { commissionMode: ct.commission_mode ?? null, commissionValue: ct.commission_value ?? null },
        creatorOverride: { commissionMode: ct.o_mode ?? null, commissionValue: ct.o_value ?? null }
      })
    : null;
  const rule = {
    commissionMode: promoter.commissionMode ?? "PERCENTAGE",
    commissionPercent: promoter.commissionPercent,
    commissionFlatInr: promoter.commissionFlatInr,
    tierRates: promoter.tierRates ?? [],
    commissionCapInr: promoter.commissionCapInr ?? null,
    holdDays: promoter.holdDays ?? 7,
    ...(creatorTerms
      ? { source: creatorTerms.source, creatorTerms: { mode: creatorTerms.mode, value: creatorTerms.value } }
      : { source: "PROMOTER" })
  };
  const legacyCalc = computeCommissionAmountForBooking({ booking, rule, accruedBeforeInr: accruedBefore });
  const calc = creatorTerms
    ? {
        ...legacyCalc,
        baseCommissionInr: legacyCalc.payable ? computeCreatorCommissionInr(creatorTerms, legacyCalc.netEligibleInr) : 0
      }
    : legacyCalc;

  // Duplicate UTR: the same payment reference already used on another ticket booking, pass or trip
  // payment (any organisation; the per-org unique index already blocks reuse inside one org's
  // bookings). A yes/no probe only: nothing about the other payment is read.
  const utr = (booking.paymentSubmittedRef ?? booking.paymentRef ?? "").trim();
  const dupUtrRes = utr
    ? await client.query(
        `SELECT 1 FROM bookings
          WHERE id <> $1 AND (LOWER(BTRIM(payment_submitted_ref)) = LOWER($2) OR LOWER(BTRIM(payment_ref)) = LOWER($2))
         UNION ALL
         SELECT 1 FROM memberships WHERE LOWER(BTRIM(upi_tx_ref)) = LOWER($2)
         UNION ALL
         SELECT 1 FROM trip_bookings WHERE LOWER(BTRIM(upi_tx_ref)) = LOWER($2)
         LIMIT 1`,
        [booking.id, utr]
      )
    : null;
  const fraudReasons = [...attr.fraudReasons, ...((dupUtrRes?.rowCount ?? 0) > 0 ? ["DUPLICATE_UTR"] : [])];

  // R2.5 hold: payable `refund_hold_hours` (default 48) after the event ends.
  let holdAnchorIso: string | null = null;
  let creatorEligibleAtIso: string | null = null;
  if (creatorTerms) {
    const evRes = booking.eventId
      ? await client.query("SELECT ends_at FROM events WHERE id = $1 LIMIT 1", [booking.eventId])
      : null;
    const endsAt = evRes?.rows[0]?.ends_at ? new Date(String(evRes.rows[0].ends_at)) : null;
    holdAnchorIso = (endsAt && endsAt.getTime() > now.getTime() ? endsAt : now).toISOString();
    creatorEligibleAtIso = computeCreatorPayableAt({
      verifiedAt: now,
      eventEndsAt: endsAt,
      holdHours: ct?.refund_hold_hours !== null && ct?.refund_hold_hours !== undefined ? Number(ct.refund_hold_hours) : undefined
    }).toISOString();
  }

  let bonusCommissionInr = 0;
  if (!creatorTerms && calc.payable && (promoter.bonusRules?.length ?? 0) > 0) {
    const newCount = priorQualifiedCount + 1;
    for (const br of promoter.bonusRules ?? []) {
      if (!br.minCheckedInTickets && priorQualifiedCount < br.minBookings && newCount >= br.minBookings) {
        bonusCommissionInr += br.bonusInr;
      }
    }
  }

  const totalCommissionInr = calc.payable ? calc.baseCommissionInr + bonusCommissionInr : 0;
  const eligibleAt =
    creatorEligibleAtIso ?? new Date(now.getTime() + rule.holdDays * 24 * 60 * 60 * 1000).toISOString();
  const status: CommissionStatus = !calc.payable
    ? "NON_PAYABLE_DEMO"
    : fraudReasons.length > 0 || !promoter || !isPromoterActive(promoter)
    ? "HELD_REVIEW"
    : !creatorTerms && rule.holdDays === 0
    ? "ELIGIBLE"
    : "ON_HOLD";

  const id = `pcom_${crypto.randomUUID().slice(0, 10)}`;
  const insRes = await client.query(
    `INSERT INTO promoter_commissions (
       id, booking_id, attribution_id, organization_id, campaign_id, promoter_id,
       gross_booking_inr, discount_inr, net_eligible_inr, rule_snapshot_json,
       base_commission_inr, bonus_commission_inr, total_commission_inr,
       status, eligible_at, approved_by, approved_at, hold_anchor_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16,$17,$18)
     ON CONFLICT (booking_id) DO NOTHING
     RETURNING *`,
    [
      id,
      booking.id,
      attr.id,
      attr.organizationId,
      attr.campaignId,
      promoter.id,
      booking.subtotalInr,
      booking.discountInr,
      calc.netEligibleInr,
      JSON.stringify(rule),
      calc.baseCommissionInr,
      bonusCommissionInr,
      totalCommissionInr,
      status,
      calc.payable ? eligibleAt : null,
      status === "ELIGIBLE" ? "system" : null,
      status === "ELIGIBLE" ? nowIso : null,
      holdAnchorIso
    ]
  );

  if ((insRes.rowCount ?? 0) > 0 && status === "HELD_REVIEW" && fraudReasons.length > 0) {
    await recordCommissionFlagsTx(client, {
      organizationId: attr.organizationId,
      promoterId: promoter.id,
      commissionId: String(insRes.rows[0].id),
      bookingId: booking.id,
      reasons: fraudReasons
    });
  }

  if ((insRes.rowCount ?? 0) > 0 && calc.payable && totalCommissionInr > 0) {
    await client.query(
      `INSERT INTO ledger_entries (id, organization_id, booking_id, entry_type, amount_inr, note)
       VALUES ($1,$2,$3,'PROMOTER_COMMISSION',$4,$5)`,
      [
        `led_${crypto.randomUUID().slice(0, 10)}`,
        attr.organizationId,
        booking.id,
        -totalCommissionInr,
        `Promoter commission accrued (${promoter.referralCode}) for ${booking.referenceCode}`
      ]
    );
  }
  return (insRes.rowCount ?? 0) > 0 ? mapCommissionRow(insRes.rows[0]) : null;
}

export interface CommissionReversalOptions {
  /** Amount refunded to the buyer by this refund. Omit for a full reversal. */
  refundedInr?: number;
  /** Amount the buyer paid: the denominator for a proportional reversal. */
  paidInr?: number;
  /** Idempotency key (refund id / provider refund event). Replays of the same key are no-ops. */
  refundKey?: string;
}

/**
 * Reverse a booking's promoter commission, fully (cancel, reject, full refund) or
 * in proportion to a partial refund (see computeCommissionReversal). Idempotent
 * per (commission, refundKey); the original commission row is preserved and each
 * reversal writes its own reversal record and PROMOTER_REVERSAL ledger entry for
 * the delta only.
 *
 * Without a client it opens its own transaction when a database is configured;
 * it only falls back to the in-memory store when no database exists.
 */
export async function reverseCommissionForBookingTx(
  bookingId: string,
  reason: string,
  client?: PoolClient,
  options: CommissionReversalOptions = {}
): Promise<{ reversedInr: number; fullyReversed: boolean }> {
  const nowIso = new Date().toISOString();
  const partial = options.refundedInr !== undefined && (options.paidInr ?? 0) > 0;
  const refundKey = options.refundKey ?? "full";

  if (!client) {
    const pool = getPool();
    if (pool) {
      await ensureSchemaBootstrapped(pool);
      const own = await pool.connect();
      try {
        await own.query("BEGIN");
        const out = await reverseCommissionForBookingTx(bookingId, reason, own, options);
        await own.query("COMMIT");
        return out;
      } catch (err) {
        await own.query("ROLLBACK").catch(() => {});
        throw err;
      } finally {
        own.release();
      }
    }
    const store = getMemoryStore();
    let reversedInr = 0;
    let fullyReversed = false;
    for (const c of store.promoterCommissions) {
      if (c.bookingId !== bookingId || c.status === "REVERSED" || c.status === "NON_PAYABLE_DEMO") continue;
      if (store.promoterCommissionReversals.some((r) => r.commissionId === c.id && r.refundKey === refundKey)) continue;
      const calc = computeCommissionReversal({
        totalCommissionInr: c.totalCommissionInr,
        previousReversedInr: c.reversedCommissionInr ?? 0,
        previousRefundedInr: c.refundedInr ?? 0,
        paidInr: partial ? options.paidInr! : 0,
        refundedInr: partial ? options.refundedInr : undefined
      });
      store.promoterCommissionReversals.push({ commissionId: c.id, refundKey, deltaInr: calc.deltaInr, createdAt: nowIso });
      c.reversedCommissionInr = calc.targetReversedInr;
      c.refundedInr = calc.cumulativeRefundedInr;
      if (calc.fullyReversed) {
        c.status = "REVERSED";
        c.reversedReason = reason;
        c.reversedAt = nowIso;
      }
      if (calc.deltaInr > 0) {
        store.ledger.unshift({
          id: `led_${crypto.randomUUID().slice(0, 10)}`,
          organizationId: c.organizationId,
          bookingId,
          refundId: null,
          settlementId: null,
          entryType: "PROMOTER_REVERSAL",
          amountInr: calc.deltaInr,
          currency: "INR",
          mode: "DEMO_LEDGER",
          note: `Promoter commission ${calc.fullyReversed ? "reversed" : "partially reversed"} (${reason})`,
          createdAt: nowIso
        });
      }
      reversedInr += calc.deltaInr;
      fullyReversed = calc.fullyReversed;
    }
    return { reversedInr, fullyReversed };
  }

  const res = await client.query(
    `SELECT * FROM promoter_commissions
     WHERE booking_id = $1 AND status NOT IN ('REVERSED', 'NON_PAYABLE_DEMO')
     FOR UPDATE`,
    [bookingId]
  );
  let reversedInr = 0;
  let fullyReversed = false;
  for (const row of res.rows) {
    const calc = computeCommissionReversal({
      totalCommissionInr: Number(row.total_commission_inr ?? 0),
      previousReversedInr: Number(row.reversed_commission_inr ?? 0),
      previousRefundedInr: Number(row.refunded_inr ?? 0),
      paidInr: partial ? options.paidInr! : 0,
      refundedInr: partial ? options.refundedInr : undefined
    });
    const ins = await client.query(
      `INSERT INTO promoter_commission_reversals
         (id, commission_id, booking_id, refund_key, refunded_inr, paid_inr,
          cumulative_refunded_inr, reversed_commission_inr, delta_inr, reason)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (commission_id, refund_key) DO NOTHING
       RETURNING id`,
      [
        `pcr_${crypto.randomUUID().slice(0, 12)}`,
        String(row.id),
        bookingId,
        refundKey,
        partial ? Math.trunc(options.refundedInr!) : 0,
        partial ? Math.trunc(options.paidInr!) : 0,
        calc.cumulativeRefundedInr,
        calc.targetReversedInr,
        calc.deltaInr,
        reason
      ]
    );
    if ((ins.rowCount ?? 0) === 0) continue; // replay of an already-applied refund
    await client.query(
      `UPDATE promoter_commissions
       SET reversed_commission_inr = $2,
           refunded_inr = $3,
           status = CASE WHEN $4::boolean THEN 'REVERSED' ELSE status END,
           reversed_reason = CASE WHEN $4::boolean THEN $5 ELSE reversed_reason END,
           reversed_at = CASE WHEN $4::boolean THEN $6::timestamptz ELSE reversed_at END
       WHERE id = $1`,
      [String(row.id), calc.targetReversedInr, calc.cumulativeRefundedInr, calc.fullyReversed, reason, nowIso]
    );
    if (calc.deltaInr > 0) {
      await client.query(
        `INSERT INTO ledger_entries (id, organization_id, booking_id, entry_type, amount_inr, note)
         VALUES ($1,$2,$3,'PROMOTER_REVERSAL',$4,$5)`,
        [
          `led_${crypto.randomUUID().slice(0, 10)}`,
          String(row.organization_id),
          bookingId,
          calc.deltaInr,
          `Promoter commission ${calc.fullyReversed ? "reversed" : "partially reversed"} (${reason})`
        ]
      );
    }
    reversedInr += calc.deltaInr;
    fullyReversed = calc.fullyReversed;
  }
  return { reversedInr, fullyReversed };
}

export async function approvePromoterCommission(
  organizationId: string,
  commissionId: string,
  actor: { id: string; email: string | null; role: string }
): Promise<PromoterCommissionRecord> {
  const nowIso = new Date().toISOString();
  const pool = getPool();

  if (!pool) {
    const store = getMemoryStore();
    const comm = store.promoterCommissions.find((c) => c.id === commissionId && c.organizationId === organizationId);
    if (!comm) throw new Error("Commission record not found.");
    if (comm.status === "REVERSED" || comm.status === "PAID" || comm.status === "NON_PAYABLE_DEMO") {
      throw new Error(`Commission cannot be approved in state ${comm.status}.`);
    }
    comm.status = "ELIGIBLE";
    comm.approvedBy = actor.id;
    comm.approvedAt = nowIso;
    await recordAuditLog({
      actorUserId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: "PROMOTER_COMMISSION_APPROVED",
      targetType: "promoter_commission",
      targetId: commissionId,
      afterJson: comm
    });
    return comm;
  }

  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    `UPDATE promoter_commissions
     SET status = CASE WHEN hold_anchor_at IS NOT NULL AND eligible_at > NOW() THEN 'ON_HOLD' ELSE 'ELIGIBLE' END,
         approved_by = $3, approved_at = $4
     WHERE id = $1 AND organization_id = $2 AND status IN ('ON_HOLD', 'HELD_REVIEW', 'PENDING_PAYMENT', 'ELIGIBLE')
     RETURNING *`,
    [commissionId, organizationId, actor.id, nowIso]
  );
  if (res.rowCount === 0) {
    throw new Error("Commission not found or cannot be approved in its current state.");
  }
  const updated = mapCommissionRow(res.rows[0]);
  // Approving a flagged commission is the organiser clearing its flags (R2.5).
  await pool.query(
    `UPDATE creator_fraud_flags SET status = 'CLEARED', cleared_by = $3, cleared_at = NOW(), clear_note = 'Cleared by commission approval'
      WHERE commission_id = $1 AND organization_id = $2 AND status = 'OPEN'`,
    [commissionId, organizationId, actor.id]
  );
  await recordAuditLog({
    actorUserId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: "PROMOTER_COMMISSION_APPROVED",
    targetType: "promoter_commission",
    targetId: commissionId,
    afterJson: updated
  });
  return updated;
}

export async function recordPromoterPayout(
  rawInput: unknown,
  actor: { id: string; email: string | null; role: string }
): Promise<PromoterPayout> {
  const input = promoterPayoutSchema.parse(rawInput);
  const nowIso = new Date().toISOString();
  const payout: PromoterPayout = {
    id: `ppay_${crypto.randomUUID().slice(0, 10)}`,
    promoterId: input.promoterId,
    organizationId: input.organizationId,
    amountInr: input.amountInr,
    paymentRef: input.paymentRef.trim(),
    idempotencyKey: input.idempotencyKey ?? null,
    status: "COMPLETED",
    note: input.note?.trim() || null,
    paidBy: actor.id,
    paidAt: nowIso,
    upiId: input.upiId?.trim() || null,
    paidOn: input.paidOn ?? null
  };

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const promoter = store.promoters.find((p) => p.id === input.promoterId);
    if (!promoter || promoter.organizationId !== input.organizationId) {
      throw new Error("Promoter not found in organization.");
    }
    if (input.idempotencyKey) {
      const idem = store.promoterPayouts.find(
        (p) => p.organizationId === input.organizationId && p.idempotencyKey === input.idempotencyKey
      );
      if (idem) return idem;
    }
    if (
      store.promoterPayouts.some(
        (p) =>
          p.organizationId === input.organizationId &&
          p.paymentRef.toLowerCase() === payout.paymentRef.toLowerCase()
      )
    ) {
      throw new Error("Duplicate payout payment reference.");
    }

    const overview = await listOrganiserPromoters(input.organizationId);
    const pStats = overview.promoters.find((p) => p.id === input.promoterId);
    const available = pStats?.availableCommissionInr ?? 0;
    if (input.amountInr > available) {
      throw new Error(`Payout exceeds available payable balance (₹${available}).`);
    }

    store.promoterPayouts.unshift(payout);
    // Payout credit not yet matched to a commission (this payout + earlier partial payouts).
    const mine = <T extends { organizationId: string; promoterId: string }>(x: T) =>
      x.organizationId === input.organizationId && x.promoterId === input.promoterId;
    let rem = Math.max(
      0,
      store.promoterPayouts.filter((p) => mine(p) && p.status !== "REVERSED").reduce((s, p) => s + p.amountInr, 0) -
        store.promoterCommissions
          .filter((c) => mine(c) && c.status === "PAID")
          .reduce((s, c) => s + c.totalCommissionInr - (c.reversedCommissionInr ?? 0), 0)
    );
    const sortedElig = store.promoterCommissions
      .filter((c) => c.organizationId === input.organizationId && c.promoterId === input.promoterId && c.status === "ELIGIBLE" && !c.payoutId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    for (const c of sortedElig) {
      const net = commissionNetInr(c);
      if (net <= rem) {
        c.status = "PAID";
        c.payoutId = payout.id;
        rem -= net;
      }
    }
    store.ledger.unshift({
      id: `led_${crypto.randomUUID().slice(0, 10)}`,
      organizationId: payout.organizationId,
      bookingId: null,
      refundId: null,
      settlementId: null,
      entryType: "PROMOTER_PAYOUT",
      amountInr: -payout.amountInr,
      currency: "INR",
      mode: "DEMO_LEDGER",
      note: `Promoter payout ${payout.paymentRef} (${promoter.referralCode})`,
      createdAt: nowIso
    });
    await recordAuditLog({
      actorUserId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: "PROMOTER_PAYOUT_RECORDED",
      targetType: "promoter_payout",
      targetId: payout.id,
      afterJson: payout
    });
    return payout;
  }

  await ensureSchemaBootstrapped(pool);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`org-payout:${input.organizationId}`]);

    const promRes = await client.query(
      "SELECT * FROM promoters WHERE id = $1 AND organization_id = $2 FOR UPDATE",
      [input.promoterId, input.organizationId]
    );
    if (promRes.rowCount === 0) {
      throw new Error("Promoter not found in organization.");
    }

    if (input.idempotencyKey) {
      const idemRes = await client.query(
        "SELECT * FROM promoter_payouts WHERE organization_id = $1 AND idempotency_key = $2 LIMIT 1",
        [input.organizationId, input.idempotencyKey]
      );
      if ((idemRes.rowCount ?? 0) > 0) {
        await client.query("COMMIT");
        const r = idemRes.rows[0];
        return {
          id: String(r.id),
          promoterId: String(r.promoter_id),
          organizationId: String(r.organization_id),
          amountInr: Number(r.amount_inr),
          paymentRef: String(r.payment_ref),
          idempotencyKey: r.idempotency_key ? String(r.idempotency_key) : null,
          status: (r.status as PromoterPayout["status"]) ?? "COMPLETED",
          note: r.note ? String(r.note) : null,
          paidBy: String(r.paid_by),
          paidAt: new Date(String(r.paid_at)).toISOString()
        };
      }
    }

    const dupRef = await client.query(
      "SELECT id FROM promoter_payouts WHERE organization_id = $1 AND LOWER(payment_ref) = LOWER($2) LIMIT 1",
      [input.organizationId, payout.paymentRef]
    );
    if ((dupRef.rowCount ?? 0) > 0) {
      throw new Error("Duplicate payout payment reference.");
    }

    // Auto-release matured ON_HOLD commissions inside the same lock
    await client.query(
      `UPDATE promoter_commissions
       SET status = 'ELIGIBLE', approved_by = 'system-hold-release', approved_at = NOW()
       WHERE organization_id = $1 AND promoter_id = $2 AND status = 'ON_HOLD' AND eligible_at <= NOW()`,
      [input.organizationId, input.promoterId]
    );

    const balRes = await client.query(
      `SELECT
         COALESCE((
           SELECT SUM(total_commission_inr - reversed_commission_inr)
           FROM promoter_commissions
           WHERE organization_id = $1 AND promoter_id = $2 AND status IN ('ELIGIBLE', 'PAID')
         ), 0)::int AS eligible_total,
         COALESCE((
           SELECT SUM(amount_inr)
           FROM promoter_payouts
           WHERE organization_id = $1 AND promoter_id = $2 AND status <> 'REVERSED'
         ), 0)::int AS paid_total,
         COALESCE((
           SELECT SUM(total_commission_inr - reversed_commission_inr)
           FROM promoter_commissions
           WHERE organization_id = $1 AND promoter_id = $2 AND status = 'PAID'
         ), 0)::int AS paid_commissions_total`,
      [input.organizationId, input.promoterId]
    );
    // Net of partial reversals; a fully reversed paid commission drops out of
    // eligible_total while its payout stays in paid_total (counted once).
    const available = Math.max(0, Number(balRes.rows[0].eligible_total) - Number(balRes.rows[0].paid_total));
    if (input.amountInr > available) {
      throw new Error(`Payout exceeds available payable balance (₹${available}).`);
    }

    await client.query(
      `INSERT INTO promoter_payouts (id, promoter_id, organization_id, amount_inr, payment_ref, idempotency_key, status, note, paid_by, paid_at, upi_id, paid_on)
       VALUES ($1,$2,$3,$4,$5,$6,'COMPLETED',$7,$8,$9,$10,$11)`,
      [
        payout.id,
        payout.promoterId,
        payout.organizationId,
        payout.amountInr,
        payout.paymentRef,
        payout.idempotencyKey,
        payout.note,
        payout.paidBy,
        payout.paidAt,
        payout.upiId,
        payout.paidOn
      ]
    );

    // Mark covered ELIGIBLE commissions as PAID, oldest first, up to the payout credit not yet matched
    // to a commission: this payout plus any earlier partial payout left over. Matching on this payout
    // alone left a sale "payable" after the balance was fully paid (e.g. ₹100 earlier + ₹402 now
    // against ₹102 + ₹200 + ₹200).
    const eligComms = await client.query(
      `SELECT id, total_commission_inr - reversed_commission_inr AS total_commission_inr FROM promoter_commissions
       WHERE organization_id = $1 AND promoter_id = $2 AND status = 'ELIGIBLE' AND payout_id IS NULL
       ORDER BY created_at ASC FOR UPDATE`,
      [input.organizationId, input.promoterId]
    );
    let rem = Math.max(
      0,
      Number(balRes.rows[0].paid_total) + input.amountInr - Number(balRes.rows[0].paid_commissions_total)
    );
    for (const c of eligComms.rows) {
      const cAmt = Number(c.total_commission_inr);
      if (cAmt <= rem) {
        await client.query("UPDATE promoter_commissions SET status = 'PAID', payout_id = $2 WHERE id = $1", [
          String(c.id),
          payout.id
        ]);
        rem -= cAmt;
      }
    }

    await client.query(
      `INSERT INTO ledger_entries (id, organization_id, entry_type, amount_inr, note)
       VALUES ($1,$2,'PROMOTER_PAYOUT',$3,$4)`,
      [
        `led_${crypto.randomUUID().slice(0, 10)}`,
        payout.organizationId,
        -payout.amountInr,
        `Promoter payout ${payout.paymentRef} (${String(promRes.rows[0].referral_code)})`
      ]
    );

    await recordAuditLog(
      {
        actorUserId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: "PROMOTER_PAYOUT_RECORDED",
        targetType: "promoter_payout",
        targetId: payout.id,
        afterJson: payout
      },
      client
    );
    await client.query("COMMIT");
    return payout;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

/**
 * PII-safe Promoter Self-Service Portal data loader.
 * Never exposes attendee emails, phones, names, or private booking details.
 */
export const PORTAL_COMMISSION_LIMIT = 200;
export const PORTAL_PAYOUT_LIMIT = 100;
export const PORTAL_LINK_LIMIT = 200;
export const PORTAL_EVENT_LIMIT = 200;

export interface PromoterPortalCommission {
  id: string;
  bookingId: string;
  eventId: string | null;
  totalCommissionInr: number;
  reversedCommissionInr: number;
  netCommissionInr: number;
  baseCommissionInr: number;
  bonusCommissionInr: number;
  status: CommissionStatus;
  eligibleAt: string | null;
  createdAt: string;
}

/**
 * Active promoter records owned by this account: account id, or an OTP-verified
 * phone (email is self-asserted and never proves ownership). Suspended or
 * deactivated promoter records grant nothing.
 */
export async function listOwnActivePromoters(user: { id: string; phone?: string | null; phoneVerifiedAt?: string | null }): Promise<Promoter[]> {
  const verifiedPhone = user.phoneVerifiedAt && user.phone ? user.phone : null;
  const pool = getPool();
  if (!pool) {
    return getMemoryStore().promoters.filter(
      (p) => isPromoterActive(p) && (p.userId === user.id || (verifiedPhone !== null && p.phone === verifiedPhone))
    );
  }
  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    `SELECT * FROM promoters
     WHERE is_active = TRUE AND status = 'ACTIVE'
       AND (user_id = $1 OR ($2::text IS NOT NULL AND phone = $2))`,
    [user.id, verifiedPhone]
  );
  return res.rows.map(mapPromoterRow);
}

function toPortalCommission(c: PromoterCommissionRecord, eventId: string | null): PromoterPortalCommission {
  return {
    id: c.id,
    bookingId: c.bookingId,
    eventId,
    totalCommissionInr: c.totalCommissionInr,
    reversedCommissionInr: commissionReversedInr(c),
    netCommissionInr: commissionNetInr(c),
    baseCommissionInr: c.baseCommissionInr,
    bonusCommissionInr: c.bonusCommissionInr,
    status: c.status,
    eligibleAt: c.eligibleAt,
    createdAt: c.createdAt
  };
}

/**
 * Promoter portal payload. Every read is scoped to the caller's ACTIVE promoter
 * records (no other promoter's rows are loaded); lists are bounded, and totals /
 * charts come from server-side aggregates over all of the promoter's rows.
 * Full history: GET /api/promoter/portal/commissions (paginated, filterable).
 */
export async function getPromoterPortalData(user: UserAccount): Promise<{
  promoters: Promoter[];
  assignedEvents: { id: string; slug: string; title: string; dateLabel: string; venueName: string; organizationId: string | null }[];
  links: ReferralLink[];
  assets: CampaignAsset[];
  coupons: { code: string; title: string; description: string; eventId?: string }[];
  payouts: PromoterPayout[];
  commissions: PromoterPortalCommission[];
  commissionSummary: {
    total: number;
    truncated: boolean;
    byStatus: { status: string; count: number; netInr: number }[];
    byDay: { day: string; netInr: number }[];
  };
}> {
  const myPromoters = await listOwnActivePromoters(user);
  const orgIds = [...new Set(myPromoters.map((p) => p.organizationId))];
  const enrichedPromoters: Promoter[] = [];
  let links: ReferralLink[] = [];
  let assets: CampaignAsset[] = [];
  let payouts: PromoterPayout[] = [];
  let comms: PromoterCommissionRecord[] = [];
  for (const orgId of orgIds) {
    const myIds = myPromoters.filter((p) => p.organizationId === orgId).map((p) => p.id);
    const ov = await listOrganiserPromoters(orgId, undefined, { promoterIds: myIds });
    // Organiser-only fields never leave the organiser workspace.
    enrichedPromoters.push(...ov.promoters.map((p) => ({ ...p, notes: null })));
    links.push(...ov.links);
    assets.push(...ov.assets);
    payouts.push(...ov.payouts);
    comms.push(...ov.commissions);
  }
  const myPromIds = myPromoters.map((p) => p.id);
  const pool = getPool();

  // Event id per commission (the UI's event filter) and the promoter's events:
  // the pinned event, organiser "Assign to event" rows, or, for an unpinned
  // promoter, the organisation's events (bounded).
  let eventIdByBooking = new Map<string, string>();
  let assignedEvents: { id: string; slug: string; title: string; dateLabel: string; venueName: string; organizationId: string | null }[] = [];
  let coupons: { code: string; title: string; description: string; eventId?: string }[] = [];
  if (!pool) {
    const store = getMemoryStore();
    eventIdByBooking = new Map(store.bookings.filter((b) => comms.some((c) => c.bookingId === b.id)).map((b) => [b.id, b.eventId]));
    const assigned = new Set(
      store.promoterEventAssignments.filter((a) => myPromIds.includes(a.promoterId) && a.status === "ACTIVE").map((a) => a.eventId)
    );
    const unpinnedOrgs = new Set(myPromoters.filter((p) => !p.eventId).map((p) => p.organizationId));
    assignedEvents = store.events
      .filter(
        (e) =>
          orgIds.includes(e.organizationId ?? "") &&
          (assigned.has(e.id) || myPromoters.some((p) => p.eventId === e.id) || unpinnedOrgs.has(e.organizationId ?? ""))
      )
      .slice(0, PORTAL_EVENT_LIMIT)
      .map((e) => ({ id: e.id, slug: e.slug, title: e.title, dateLabel: e.dateLabel, venueName: e.venueName, organizationId: e.organizationId ?? null }));
    coupons = store.events
      .filter((e) => orgIds.includes(e.organizationId ?? ""))
      .flatMap((e) =>
        e.offers
          .filter((o) => o.promoterId && myPromIds.includes(o.promoterId))
          .map((o) => ({ code: o.code, title: o.title, description: o.description, eventId: e.id }))
      );
  } else if (myPromIds.length > 0) {
    const pinned = myPromoters.map((p) => p.eventId).filter((x): x is string => Boolean(x));
    const unpinnedOrgs = [...new Set(myPromoters.filter((p) => !p.eventId).map((p) => p.organizationId))];
    const [bkRes, evtRes, offRes] = await Promise.all([
      pool.query(
        `SELECT c.booking_id, b.event_id FROM promoter_commissions c
         JOIN bookings b ON b.id = c.booking_id
         WHERE c.promoter_id = ANY($1::text[])`,
        [myPromIds]
      ),
      pool.query(
        `SELECT id, slug, title, date_label, venue_name, organization_id FROM events
         WHERE organization_id = ANY($1::text[])
           AND (id = ANY($2::text[])
                OR organization_id = ANY($3::text[])
                OR id IN (SELECT event_id FROM promoter_event_assignments
                          WHERE promoter_id = ANY($4::text[]) AND status = 'ACTIVE'))
         ORDER BY starts_at DESC NULLS LAST
         LIMIT ${PORTAL_EVENT_LIMIT}`,
        [orgIds, pinned, unpinnedOrgs, myPromIds]
      ),
      pool.query(
        "SELECT code, title, description, event_id FROM offers WHERE promoter_id = ANY($1::text[]) AND is_active = TRUE LIMIT 200",
        [myPromIds]
      )
    ]);
    eventIdByBooking = new Map(bkRes.rows.map((r) => [String(r.booking_id), String(r.event_id)]));
    assignedEvents = evtRes.rows.map((e) => ({
      id: String(e.id),
      slug: String(e.slug),
      title: String(e.title),
      dateLabel: String(e.date_label),
      venueName: String(e.venue_name),
      organizationId: e.organization_id ? String(e.organization_id) : null
    }));
    coupons = offRes.rows.map((o) => ({
      code: String(o.code),
      title: String(o.title),
      description: String(o.description),
      eventId: o.event_id ? String(o.event_id) : undefined
    }));
  }

  comms.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const byStatus = new Map<string, { status: string; count: number; netInr: number }>();
  const byDay = new Map<string, number>();
  for (const c of comms) {
    const net = commissionNetInr(c);
    const st = byStatus.get(c.status) ?? { status: c.status, count: 0, netInr: 0 };
    st.count += 1;
    st.netInr += net;
    byStatus.set(c.status, st);
    if (c.status !== "REVERSED" && c.status !== "NON_PAYABLE_DEMO") {
      const day = c.createdAt.slice(0, 10);
      byDay.set(day, (byDay.get(day) ?? 0) + net);
    }
  }
  payouts.sort((a, b) => b.paidAt.localeCompare(a.paidAt));
  links = links.slice(0, PORTAL_LINK_LIMIT);
  assets = assets.slice(0, 100);

  return {
    promoters: enrichedPromoters,
    assignedEvents,
    links,
    assets,
    coupons,
    payouts: payouts.slice(0, PORTAL_PAYOUT_LIMIT),
    commissions: comms.slice(0, PORTAL_COMMISSION_LIMIT).map((c) => toPortalCommission(c, eventIdByBooking.get(c.bookingId) ?? null)),
    commissionSummary: {
      total: comms.length,
      truncated: comms.length > PORTAL_COMMISSION_LIMIT,
      byStatus: [...byStatus.values()],
      byDay: [...byDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, netInr]) => ({ day, netInr }))
    }
  };
}

export interface PortalCommissionQuery {
  page?: number;
  pageSize?: number;
  status?: string;
  eventId?: string;
  from?: string;
  to?: string;
  sort?: "newest" | "oldest" | "amount_desc";
}

/** Server-side paginated / filtered / sorted commission history for the caller's active promoters. */
export async function listPromoterPortalCommissions(
  user: { id: string; phone?: string | null; phoneVerifiedAt?: string | null },
  q: PortalCommissionQuery
): Promise<{ items: PromoterPortalCommission[]; total: number; page: number; pageSize: number }> {
  const page = Math.max(1, Math.min(10_000, Math.trunc(q.page ?? 1)));
  const pageSize = Math.max(1, Math.min(100, Math.trunc(q.pageSize ?? 50)));
  const ids = (await listOwnActivePromoters(user)).map((p) => p.id);
  if (ids.length === 0) return { items: [], total: 0, page, pageSize };
  const from = q.from && !Number.isNaN(Date.parse(q.from)) ? new Date(q.from).toISOString() : null;
  const to = q.to && !Number.isNaN(Date.parse(q.to)) ? new Date(q.to).toISOString() : null;
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const evt = new Map(store.bookings.map((b) => [b.id, b.eventId]));
    let rows = store.promoterCommissions.filter(
      (c) =>
        ids.includes(c.promoterId) &&
        (!q.status || c.status === q.status) &&
        (!q.eventId || evt.get(c.bookingId) === q.eventId) &&
        (!from || c.createdAt >= from) &&
        (!to || c.createdAt < to)
    );
    rows = rows.sort((a, b) =>
      q.sort === "oldest"
        ? a.createdAt.localeCompare(b.createdAt)
        : q.sort === "amount_desc"
        ? commissionNetInr(b) - commissionNetInr(a)
        : b.createdAt.localeCompare(a.createdAt)
    );
    return {
      items: rows.slice((page - 1) * pageSize, page * pageSize).map((c) => toPortalCommission(c, evt.get(c.bookingId) ?? null)),
      total: rows.length,
      page,
      pageSize
    };
  }
  await ensureSchemaBootstrapped(pool);
  const order =
    q.sort === "oldest"
      ? "c.created_at ASC, c.id ASC"
      : q.sort === "amount_desc"
      ? "(c.total_commission_inr - c.reversed_commission_inr) DESC, c.id ASC"
      : "c.created_at DESC, c.id DESC";
  const where = `c.promoter_id = ANY($1::text[])
       AND ($2::text IS NULL OR c.status = $2)
       AND ($3::text IS NULL OR b.event_id = $3)
       AND ($4::timestamptz IS NULL OR c.created_at >= $4)
       AND ($5::timestamptz IS NULL OR c.created_at < $5)`;
  const args = [ids, q.status ?? null, q.eventId ?? null, from, to];
  const [rows, cnt] = await Promise.all([
    pool.query(
      `SELECT c.*, b.event_id AS booking_event_id FROM promoter_commissions c
       JOIN bookings b ON b.id = c.booking_id
       WHERE ${where}
       ORDER BY ${order}
       LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`,
      args
    ),
    pool.query(`SELECT COUNT(*)::int AS cnt FROM promoter_commissions c JOIN bookings b ON b.id = c.booking_id WHERE ${where}`, args)
  ]);
  return {
    items: rows.rows.map((r) => toPortalCommission(mapCommissionRow(r), r.booking_event_id ? String(r.booking_event_id) : null)),
    total: Number(cnt.rows[0]?.cnt ?? 0),
    page,
    pageSize
  };
}

/**
 * Keep the org-scoped promoter_partner role in step with promoter status. When a
 * promoter is suspended/deactivated, every linked account (account id or
 * OTP-verified phone) that no longer owns an ACTIVE promoter in that
 * organisation loses the role. Sessions reload assignments on every request, so
 * this takes effect immediately for already signed-in users. Reactivation
 * re-grants through creator approval or derivePromoterPortalAccess.
 */
export async function revokePromoterPortalRoleIfInactive(
  promoterId: string,
  actor: { id: string; email: string | null; role: string }
): Promise<string[]> {
  const pool = getPool();
  const revoked: string[] = [];
  if (!pool) {
    const store = getMemoryStore();
    const p = store.promoters.find((x) => x.id === promoterId);
    if (!p || isPromoterActive(p)) return [];
    const linked = new Set(
      store.users.filter((u) => p.phone && u.phoneVerifiedAt && u.phone === p.phone).map((u) => u.id)
    );
    if (p.userId) linked.add(p.userId);
    for (const uid of linked) {
      const u = store.users.find((x) => x.id === uid);
      const vp = u?.phoneVerifiedAt && u.phone ? u.phone : null;
      const stillActive = store.promoters.some(
        (o) => o.organizationId === p.organizationId && isPromoterActive(o) && (o.userId === uid || (vp !== null && o.phone === vp))
      );
      if (stillActive) continue;
      const before = store.roleAssignments.length;
      store.roleAssignments = store.roleAssignments.filter(
        (r) => !(r.userId === uid && r.role === "promoter_partner" && r.organizationId === p.organizationId)
      );
      if (store.roleAssignments.length !== before) revoked.push(uid);
    }
  } else {
    await ensureSchemaBootstrapped(pool);
    const pr = await pool.query("SELECT * FROM promoters WHERE id = $1", [promoterId]);
    if (!pr.rowCount) return [];
    const p = mapPromoterRow(pr.rows[0]);
    if (isPromoterActive(p)) return [];
    const del = await pool.query(
      `DELETE FROM role_assignments ra
       WHERE ra.role = 'promoter_partner' AND ra.organization_id = $1
         AND ra.user_id IN (
           SELECT u.id FROM users u
           WHERE u.id = $2 OR ($3::text IS NOT NULL AND u.phone = $3 AND u.phone_verified_at IS NOT NULL))
         AND NOT EXISTS (
           SELECT 1 FROM promoters o, users u2
           WHERE u2.id = ra.user_id AND o.organization_id = $1
             AND o.is_active = TRUE AND o.status = 'ACTIVE'
             AND (o.user_id = u2.id OR (u2.phone_verified_at IS NOT NULL AND o.phone = u2.phone)))
       RETURNING ra.user_id`,
      [p.organizationId, p.userId ?? null, p.phone ?? null]
    );
    revoked.push(...del.rows.map((r) => String(r.user_id)));
  }
  for (const uid of revoked) {
    await recordAuditLog({
      actorUserId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: "PROMOTER_PORTAL_ROLE_REVOKED",
      targetType: "user",
      targetId: uid,
      afterJson: { promoterId, reason: "promoter suspended or inactive" }
    });
  }
  return revoked;
}
