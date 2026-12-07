import { commissionNetInr, commissionReversedInr, type BookingRecord, type Promoter, type PulseEvent, type TicketPass } from "@nightlifez/shared";
import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import { getPool } from "./db.ts";
import { listOrganiserMemberships } from "./communityModulesService.ts";
import { getOrganizerCrmProfiles } from "./crmCommsService.ts";
import { isEligibleRealPaidBooking, listOrganiserPromoters } from "./growthEngineService.ts";
import { getMemoryStore } from "./memoryStore.ts";
import { listTickets } from "./repository.ts";
import { listEventRsvps } from "./rsvpService.ts";
import { isProductionRuntime } from "./smsProvider.ts";

export interface OperationalAlert {
  severity: "HIGH" | "MEDIUM" | "INFO";
  title: string;
  detail: string;
  targetSection: "events" | "ticket-ops" | "promoters" | "campaigns";
}

export interface OrganizerCommandCenterReport {
  kpis: {
    totalGrossTicketSalesInr: number;
    netTicketRevenueInr: number;
    discountsTotalInr: number;
    platformFeesTotalInr: number;
    gstTotalInr: number;
    refundedTotalInr: number;
    paidBookingsCount: number;
    ticketsSoldCount: number;
    remainingInventoryCount: number;
    averageOrderValueInr: number;
    bookingConversionRatePct: number;
    promoterAttributedRevenueInr: number;
    influencerAttributedRevenueInr: number;
    couponGeneratedSalesInr: number;
    eventAttendanceRatePct: number;
    checkInCount: number;
    noShowRatePct: number;
    refundRatePct: number;
    pendingPaymentVerificationCount: number;
    outstandingPromoterCommissionsInr: number;
    upcomingEventsCount: number;
  };
  alerts: OperationalAlert[];
  eventReports: {
    eventId: string;
    title: string;
    lifecycleStatus: string;
    startsAt: string;
    venueName: string;
    totalCapacity: number;
    remainingQuota: number;
    ticketsSold: number;
    sellThroughPct: number;
    paidBookings: number;
    grossInr: number;
    netProceedsInr: number;
    pendingUpiCount: number;
    refundedCount: number;
    checkedInCount: number;
    issuedTicketsCount: number;
    attendancePct: number;
    tierBreakdown: {
      tierId: string;
      name: string;
      priceInr: number;
      sold: number;
      remaining: number;
      totalQuota: number;
      revenueInr: number;
    }[];
  }[];
  salesByDay: { date: string; paidBookings: number; revenueInr: number; tickets: number }[];
  salesByHour: { hour: number; paidBookings: number; revenueInr: number }[];
  promoterReports: {
    promoterId: string;
    name: string;
    promoterType: Promoter["promoterType"];
    referralCode: string;
    clicks: number;
    uniqueVisitors: number;
    paidBookings: number;
    ticketsSold: number;
    checkedInTickets: number;
    attendanceConversionPct: number;
    refundAdjustedRevenueInr: number;
    earnedCommissionInr: number;
    pendingCommissionInr: number;
    availableCommissionInr: number;
    paidCommissionInr: number;
    roiMultiple: number;
  }[];
  campaignReports: {
    campaignId: string;
    name: string;
    status: string;
    attributionModel: string;
    clicks: number;
    uniqueVisitors: number;
    checkoutStarts: number;
    paidBookings: number;
    couponRedemptions: number;
    conversionRatePct: number;
    grossRevenueInr: number;
    refundAdjustedRevenueInr: number;
    commissionCostInr: number;
    discountCostInr: number;
    romsPct: number;
  }[];
  customerReports: {
    totalProfiles: number;
    newCustomers: number;
    returningCustomers: number;
    repeatPurchaseRatePct: number;
    averageClvInr: number;
    categoryBreakdown: { category: string; count: number }[];
  };
  funnel: { stage: string; count: number }[];
  rsvpSummary: {
    confirmedCount: number;
    waitlistedCount: number;
    cancelledCount: number;
    checkedInCount: number;
    paidTicketsCount: number;
    paidCheckedInCount: number;
  };
  venueReports: {
    venueSlug: string;
    venueName: string;
    eventsCount: number;
    paidTickets: number;
    checkedIn: number;
    revenueInr: number;
  }[];
  exclusiveAccessSummary: {
    activeMemberships: number;
    pendingMemberships: number;
    expiredMemberships: number;
    plansCount: number;
    revenueInr: number;
  };
  commissionBreakdown: {
    pendingInr: number;
    heldReviewInr: number;
    approvedInr: number;
    paidInr: number;
    reversedInr: number;
  };
  refundTrendsByDay: { date: string; refundedCount: number; refundedInr: number; cancelledCount: number }[];
  salesByTierCategory: { category: string; revenueInr: number; ticketsSold: number }[];
  filterOptions: {
    venues: { slug: string; name: string }[];
    promoters: { id: string; name: string; referralCode: string }[];
    campaigns: { id: string; name: string }[];
    coupons: string[];
    tierCategories: string[];
  };
}

function isPaidForReporting(b: BookingRecord): boolean {
  if (isEligibleRealPaidBooking(b)) return true;
  if (!isProductionRuntime() && (b.status === "CONFIRMED" || b.status === "CONFIRMED_DEMO") && b.paymentStatus === "CONFIRMED") return true;
  return false;
}

export async function buildOrganizerAnalyticsReport(params: {
  organizationId: string;
  events: PulseEvent[];
  bookings: BookingRecord[];
  eventId?: string;
  venueSlug?: string;
  promoterId?: string;
  campaignId?: string;
  couponCode?: string;
  ticketCategory?: string;
  paymentStatus?: string;
  fromDate?: string;
  toDate?: string;
}): Promise<OrganizerCommandCenterReport> {
  const fromMs = params.fromDate ? new Date(params.fromDate).getTime() : null;
  const toMs = params.toDate ? new Date(params.toDate).getTime() + 24 * 60 * 60 * 1000 - 1 : null;

  const orgEvents = params.events.filter((e) => e.organizationId === params.organizationId);
  const filteredEvents = orgEvents.filter(
    (e) =>
      (!params.eventId || e.id === params.eventId) &&
      (!params.venueSlug || e.venueSlug === params.venueSlug)
  );
  const filteredEventIds = new Set(filteredEvents.map((e) => e.id));

  const [growth, tickets, crm, rsvps, membershipsData] = await Promise.all([
    listOrganiserPromoters(params.organizationId, params.eventId),
    listTickets({ organizationId: params.organizationId, eventId: params.eventId }),
    getOrganizerCrmProfiles({
      organizationId: params.organizationId,
      eventId: params.eventId,
      includeRawPii: false
    }),
    listEventRsvps({ organizationId: params.organizationId, eventId: params.eventId }),
    listOrganiserMemberships(params.organizationId)
  ]);

  const attrByBookingPre = new Map(growth.attributions.map((a) => [a.bookingId, a]));

  const filteredBookings = params.bookings.filter((b) => {
    if (b.organizationId !== params.organizationId) return false;
    if (!filteredEventIds.has(b.eventId)) return false;
    if (fromMs !== null && new Date(b.createdAt).getTime() < fromMs) return false;
    if (toMs !== null && new Date(b.createdAt).getTime() > toMs) return false;
    if (params.paymentStatus && (b.paymentStatus ?? "").toUpperCase() !== params.paymentStatus.toUpperCase()) return false;
    if (params.couponCode && (b.offerCode ?? "").toUpperCase() !== params.couponCode.toUpperCase()) return false;
    if (params.ticketCategory && !b.items.some((i) => i.tierName.toLowerCase() === params.ticketCategory!.toLowerCase())) {
      return false;
    }
    if (params.promoterId) {
      const attr = attrByBookingPre.get(b.id);
      if (attr?.promoterId !== params.promoterId && b.promoterId !== params.promoterId) return false;
    }
    if (params.campaignId) {
      const attr = attrByBookingPre.get(b.id);
      if (attr?.campaignId !== params.campaignId && b.campaignId !== params.campaignId) return false;
    }
    return true;
  });

  const pool = getPool();
  let touchpointRows: { promoterId: string; campaignId: string | null; eventId: string | null; visitorTokenHash: string; touchType: string }[] = [];
  if (!pool) {
    touchpointRows = getMemoryStore()
      .referralTouchpoints.filter((t) => t.organizationId === params.organizationId && (!params.eventId || t.eventId === params.eventId))
      .map((t) => ({
        promoterId: t.promoterId,
        campaignId: t.campaignId,
        eventId: t.eventId,
        visitorTokenHash: t.visitorTokenHash,
        touchType: t.touchType
      }));
  } else {
    await ensureSchemaBootstrapped(pool);
    const tRes = await pool.query(
      `SELECT promoter_id, campaign_id, event_id, visitor_token_hash, touch_type
       FROM referral_touchpoints WHERE organization_id = $1`,
      [params.organizationId]
    );
    touchpointRows = tRes.rows
      .map((r) => ({
        promoterId: String(r.promoter_id),
        campaignId: r.campaign_id ? String(r.campaign_id) : null,
        eventId: r.event_id ? String(r.event_id) : null,
        visitorTokenHash: String(r.visitor_token_hash),
        touchType: String(r.touch_type)
      }))
      .filter((t) => !params.eventId || t.eventId === params.eventId);
  }

  const paidBookings = filteredBookings.filter(isPaidForReporting);
  const refundedBookings = filteredBookings.filter((b) => b.status === "REFUNDED" || b.status === "CANCELLED");
  const pendingUpiBookings = filteredBookings.filter((b) => b.status === "AWAITING_PAYMENT_VERIFICATION");

  const totalGrossTicketSalesInr = paidBookings.reduce((s, b) => s + b.subtotalInr, 0);
  const discountsTotalInr = paidBookings.reduce((s, b) => s + b.discountInr, 0);
  const platformFeesTotalInr = paidBookings.reduce((s, b) => s + b.convenienceFeeInr, 0);
  const gstTotalInr = paidBookings.reduce((s, b) => s + b.gstInr, 0);
  const refundedTotalInr = refundedBookings
    .filter((b) => b.status === "REFUNDED")
    .reduce((s, b) => s + Math.max(0, b.subtotalInr - b.discountInr), 0);
  const netTicketRevenueInr = Math.max(0, totalGrossTicketSalesInr - discountsTotalInr - refundedTotalInr);

  const ticketsSoldCount = paidBookings.reduce((s, b) => s + b.items.reduce((q, i) => q + i.quantity, 0), 0);
  const remainingInventoryCount = filteredEvents.reduce(
    (s, e) => s + e.tiers.reduce((q, t) => q + t.remainingQuota, 0),
    0
  );
  const averageOrderValueInr = paidBookings.length > 0 ? Math.round((totalGrossTicketSalesInr - discountsTotalInr) / paidBookings.length) : 0;

  const checkoutFunnelStarts = touchpointRows.filter((t) => t.touchType === "CHECKOUT_START").length;
  const funnelDenominator = Math.max(paidBookings.length, checkoutFunnelStarts + paidBookings.length, filteredBookings.length);
  const bookingConversionRatePct = funnelDenominator > 0 ? Math.round((paidBookings.length / funnelDenominator) * 1000) / 10 : 0;

  const promoterMap = new Map(growth.promoters.map((p) => [p.id, p]));
  const attrByBooking = new Map(growth.attributions.map((a) => [a.bookingId, a]));

  let promoterAttributedRevenueInr = 0;
  let influencerAttributedRevenueInr = 0;
  let couponGeneratedSalesInr = 0;
  for (const b of paidBookings) {
    const netSale = Math.max(0, b.subtotalInr - b.discountInr);
    if (b.offerCode) couponGeneratedSalesInr += netSale;
    const attr = attrByBooking.get(b.id);
    if (attr) {
      const p = promoterMap.get(attr.promoterId);
      if (p?.promoterType === "INFLUENCER") influencerAttributedRevenueInr += netSale;
      else promoterAttributedRevenueInr += netSale;
    }
  }

  const relevantTickets = tickets.filter((t) => filteredEventIds.has(t.eventId) && (t.status === "VALID" || t.status === "USED"));
  const checkInCount = relevantTickets.filter((t) => t.status === "USED").length;
  const eventAttendanceRatePct = relevantTickets.length > 0 ? Math.round((checkInCount / relevantTickets.length) * 1000) / 10 : 0;

  const endedEventIds = new Set(filteredEvents.filter((e) => new Date(e.endsAt).getTime() < Date.now()).map((e) => e.id));
  const endedTickets = relevantTickets.filter((t) => endedEventIds.has(t.eventId));
  const noShowBase = endedTickets.length > 0 ? endedTickets : relevantTickets;
  const noShowCount = noShowBase.filter((t) => t.status === "VALID").length;
  const noShowRatePct = noShowBase.length > 0 ? Math.round((noShowCount / noShowBase.length) * 1000) / 10 : 0;

  const refundDenom = paidBookings.length + refundedBookings.length;
  const refundRatePct = refundDenom > 0 ? Math.round((refundedBookings.filter((b) => b.status === "REFUNDED").length / refundDenom) * 1000) / 10 : 0;

  const outstandingPromoterCommissionsInr = growth.promoters.reduce(
    (s, p) => s + (p.pendingCommissionInr ?? 0) + (p.availableCommissionInr ?? 0),
    0
  );
  const upcomingEvents = filteredEvents.filter((e) => new Date(e.endsAt).getTime() >= Date.now());

  const alerts: OperationalAlert[] = [];
  if (pendingUpiBookings.length > 0) {
    alerts.push({
      severity: "HIGH",
      title: `${pendingUpiBookings.length} Direct UPI claim(s) awaiting verification`,
      detail: "Verify bank credit and approve or reject to release QR tickets.",
      targetSection: "ticket-ops"
    });
  }
  const heldReviewComms = growth.commissions.filter((c) => c.status === "HELD_REVIEW");
  if (heldReviewComms.length > 0) {
    alerts.push({
      severity: "HIGH",
      title: `${heldReviewComms.length} suspicious referral commission(s) held for review`,
      detail: "Self-referral or high-velocity booking signals flagged by anti-fraud engine.",
      targetSection: "promoters"
    });
  }
  for (const e of filteredEvents) {
    const cap = e.tiers.reduce((s, t) => s + t.totalQuota, 0);
    const rem = e.tiers.reduce((s, t) => s + t.remainingQuota, 0);
    if (cap > 0 && rem / cap <= 0.15 && (e.lifecycleStatus ?? "PUBLISHED") === "PUBLISHED") {
      alerts.push({
        severity: "MEDIUM",
        title: `Low inventory on ${e.title}`,
        detail: `${rem} of ${cap} tickets remaining (${Math.round((rem / cap) * 100)}%).`,
        targetSection: "events"
      });
    }
  }

  const eventReports = filteredEvents.map((e) => {
    const ePaid = paidBookings.filter((b) => b.eventId === e.id);
    const ePendingUpi = pendingUpiBookings.filter((b) => b.eventId === e.id);
    const eRefunded = refundedBookings.filter((b) => b.eventId === e.id);
    const eTkts = tickets.filter((t) => t.eventId === e.id && (t.status === "VALID" || t.status === "USED"));
    const eChecked = eTkts.filter((t) => t.status === "USED").length;
    const totalCapacity = e.tiers.reduce((s, t) => s + t.totalQuota, 0);
    const remainingQuota = e.tiers.reduce((s, t) => s + t.remainingQuota, 0);
    const ticketsSold = ePaid.reduce((s, b) => s + b.items.reduce((q, i) => q + i.quantity, 0), 0);
    const grossInr = ePaid.reduce((s, b) => s + b.subtotalInr, 0);
    const netProceedsInr = ePaid.reduce((s, b) => s + Math.max(0, b.subtotalInr - b.discountInr), 0);

    const tierBreakdown = e.tiers.map((tier) => {
      let sold = 0;
      let rev = 0;
      for (const b of ePaid) {
        for (const it of b.items) {
          if (it.tierId === tier.id) {
            sold += it.quantity;
            rev += it.unitPriceInr * it.quantity;
          }
        }
      }
      return {
        tierId: tier.id,
        name: tier.name,
        priceInr: tier.priceInr,
        sold,
        remaining: tier.remainingQuota,
        totalQuota: tier.totalQuota,
        revenueInr: rev
      };
    });

    return {
      eventId: e.id,
      title: e.title,
      lifecycleStatus: e.lifecycleStatus ?? "PUBLISHED",
      startsAt: e.startsAt,
      venueName: e.venueName,
      totalCapacity,
      remainingQuota,
      ticketsSold,
      sellThroughPct: totalCapacity > 0 ? Math.round(((totalCapacity - remainingQuota) / totalCapacity) * 1000) / 10 : 0,
      paidBookings: ePaid.length,
      grossInr,
      netProceedsInr,
      pendingUpiCount: ePendingUpi.length,
      refundedCount: eRefunded.length,
      checkedInCount: eChecked,
      issuedTicketsCount: eTkts.length,
      attendancePct: eTkts.length > 0 ? Math.round((eChecked / eTkts.length) * 1000) / 10 : 0,
      tierBreakdown
    };
  });

  const dayMap = new Map<string, { paidBookings: number; revenueInr: number; tickets: number }>();
  const hourMap = new Map<number, { paidBookings: number; revenueInr: number }>();
  for (const b of paidBookings) {
    const dt = new Date(b.createdAt);
    const dayKey = dt.toISOString().slice(0, 10);
    const dCur = dayMap.get(dayKey) ?? { paidBookings: 0, revenueInr: 0, tickets: 0 };
    dCur.paidBookings += 1;
    dCur.revenueInr += Math.max(0, b.subtotalInr - b.discountInr);
    dCur.tickets += b.items.reduce((q, i) => q + i.quantity, 0);
    dayMap.set(dayKey, dCur);

    const hr = dt.getUTCHours();
    const hCur = hourMap.get(hr) ?? { paidBookings: 0, revenueInr: 0 };
    hCur.paidBookings += 1;
    hCur.revenueInr += Math.max(0, b.subtotalInr - b.discountInr);
    hourMap.set(hr, hCur);
  }

  const salesByDay = [...dayMap.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([date, v]) => ({ date, ...v }));
  const salesByHour = [...hourMap.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([hour, v]) => ({ hour, ...v }));

  const promoterReports = growth.promoters
    .map((p) => {
      const sold = p.referredTickets ?? 0;
      const checked = p.checkedInTickets ?? 0;
      const rev = p.referredRevenueInr ?? 0;
      const earned = p.earnedCommissionInr ?? 0;
      return {
        promoterId: p.id,
        name: p.name,
        promoterType: p.promoterType ?? "INDEPENDENT",
        referralCode: p.referralCode,
        clicks: p.clicks ?? 0,
        uniqueVisitors: p.uniqueVisitors ?? 0,
        paidBookings: p.referredBookings ?? 0,
        ticketsSold: sold,
        checkedInTickets: checked,
        attendanceConversionPct: sold > 0 ? Math.round((checked / sold) * 1000) / 10 : 0,
        refundAdjustedRevenueInr: rev,
        earnedCommissionInr: earned,
        pendingCommissionInr: p.pendingCommissionInr ?? 0,
        availableCommissionInr: p.availableCommissionInr ?? 0,
        paidCommissionInr: p.paidCommissionInr ?? 0,
        roiMultiple: earned > 0 ? Math.round((rev / earned) * 100) / 100 : 0
      };
    })
    .sort((a, b) => b.refundAdjustedRevenueInr - a.refundAdjustedRevenueInr);

  const campaignReports = growth.campaigns.map((c) => {
    const cTouches = touchpointRows.filter((t) => t.campaignId === c.id);
    const clicks = cTouches.filter((t) => t.touchType === "CLICK").length;
    const uniqueVisitors = new Set(cTouches.map((t) => t.visitorTokenHash)).size;
    const checkoutStarts = cTouches.filter((t) => t.touchType === "CHECKOUT_START").length;
    const cAttrs = growth.attributions.filter((a) => a.campaignId === c.id);
    const cBookingIds = new Set(cAttrs.map((a) => a.bookingId));
    const cPaid = paidBookings.filter((b) => cBookingIds.has(b.id));
    const cGross = cPaid.reduce((s, b) => s + b.subtotalInr, 0);
    const cDisc = cPaid.reduce((s, b) => s + b.discountInr, 0);
    const cRefAdj = cPaid.reduce((s, b) => s + Math.max(0, b.subtotalInr - b.discountInr), 0);
    const cComm = growth.commissions
      .filter((cm) => cm.campaignId === c.id && cm.status !== "REVERSED" && cm.status !== "NON_PAYABLE_DEMO")
      .reduce((s, cm) => s + commissionNetInr(cm), 0);
    const couponRedemptions = cPaid.filter((b) => Boolean(b.offerCode)).length;
    const cost = cComm + cDisc;
    const convDenom = Math.max(1, clicks || uniqueVisitors || cPaid.length);
    return {
      campaignId: c.id,
      name: c.name,
      status: c.status,
      attributionModel: c.attributionModel,
      clicks,
      uniqueVisitors,
      checkoutStarts,
      paidBookings: cPaid.length,
      couponRedemptions,
      conversionRatePct: Math.round((cPaid.length / convDenom) * 1000) / 10,
      grossRevenueInr: cGross,
      refundAdjustedRevenueInr: cRefAdj,
      commissionCostInr: cComm,
      discountCostInr: cDisc,
      romsPct: cost > 0 ? Math.round(((cRefAdj - cost) / cost) * 1000) / 10 : 0
    };
  });

  const catCount = new Map<string, number>();
  for (const p of crm.profiles) {
    for (const c of p.preferredCategories) {
      catCount.set(c, (catCount.get(c) ?? 0) + 1);
    }
  }
  const totalClvSum = crm.profiles.reduce((s, p) => s + p.lifetimeSpendInr, 0);
  const customerReports = {
    totalProfiles: crm.profiles.length,
    newCustomers: crm.segmentCounts.FIRST_TIME,
    returningCustomers: crm.segmentCounts.REPEAT,
    repeatPurchaseRatePct:
      crm.profiles.length > 0 ? Math.round((crm.segmentCounts.REPEAT / crm.profiles.length) * 1000) / 10 : 0,
    averageClvInr: crm.profiles.length > 0 ? Math.round(totalClvSum / crm.profiles.length) : 0,
    categoryBreakdown: [...catCount.entries()].map(([category, count]) => ({ category, count }))
  };

  const filteredRsvps = rsvps.filter((r) => filteredEventIds.has(r.eventId));
  const rsvpSummary = {
    confirmedCount: filteredRsvps.filter((r) => r.status === "CONFIRMED" || r.status === "CHECKED_IN").length,
    waitlistedCount: filteredRsvps.filter((r) => r.status === "WAITLISTED").length,
    cancelledCount: filteredRsvps.filter((r) => r.status === "CANCELLED").length,
    checkedInCount: filteredRsvps.filter((r) => r.status === "CHECKED_IN").length,
    paidTicketsCount: ticketsSoldCount,
    paidCheckedInCount: checkInCount
  };

  const totalClicks = touchpointRows.filter((t) => t.touchType === "CLICK").length;
  const totalUniqueVisitors = new Set(touchpointRows.map((t) => t.visitorTokenHash)).size;
  const funnel = [
    { stage: "Link Clicks", count: totalClicks },
    { stage: "Unique Visitors", count: totalUniqueVisitors },
    { stage: "Checkout Starts", count: checkoutFunnelStarts },
    { stage: "Paid Bookings", count: paidBookings.length },
    { stage: "Checked-In Passes", count: checkInCount }
  ];

  const venueAgg = new Map<string, { venueSlug: string; venueName: string; eventsCount: number; paidTickets: number; checkedIn: number; revenueInr: number }>();
  for (const e of filteredEvents) {
    const cur = venueAgg.get(e.venueSlug) ?? { venueSlug: e.venueSlug, venueName: e.venueName, eventsCount: 0, paidTickets: 0, checkedIn: 0, revenueInr: 0 };
    cur.eventsCount += 1;
    const ePaid = paidBookings.filter((b) => b.eventId === e.id);
    cur.paidTickets += ePaid.reduce((s, b) => s + b.items.reduce((q, i) => q + i.quantity, 0), 0);
    cur.revenueInr += ePaid.reduce((s, b) => s + Math.max(0, b.subtotalInr - b.discountInr), 0);
    cur.checkedIn += tickets.filter((t) => t.eventId === e.id && t.status === "USED").length;
    venueAgg.set(e.venueSlug, cur);
  }

  const planPriceMap = new Map(membershipsData.plans.map((p) => [p.id, p.priceInr]));
  const exclusiveAccessSummary = {
    activeMemberships: membershipsData.members.filter((m) => m.status === "ACTIVE").length,
    pendingMemberships: membershipsData.members.filter((m) => m.status === "PENDING_PAYMENT" || m.status === "AWAITING_VERIFICATION").length,
    expiredMemberships: membershipsData.members.filter((m) => m.status === "EXPIRED").length,
    plansCount: membershipsData.plans.length,
    revenueInr: membershipsData.members
      .filter((m) => m.status === "ACTIVE" || m.status === "EXPIRED")
      .reduce((s, m) => s + (planPriceMap.get(m.planId) ?? 0), 0)
  };

  const commissionBreakdown = {
    pendingInr: growth.commissions.filter((c) => c.status === "PENDING_PAYMENT" || c.status === "ON_HOLD").reduce((s, c) => s + commissionNetInr(c), 0),
    heldReviewInr: growth.commissions.filter((c) => c.status === "HELD_REVIEW").reduce((s, c) => s + commissionNetInr(c), 0),
    approvedInr: growth.commissions.filter((c) => c.status === "ELIGIBLE").reduce((s, c) => s + commissionNetInr(c), 0),
    paidInr: growth.commissions.filter((c) => c.status === "PAID").reduce((s, c) => s + commissionNetInr(c), 0),
    reversedInr: growth.commissions.filter((c) => c.status !== "NON_PAYABLE_DEMO").reduce((s, c) => s + commissionReversedInr(c), 0)
  };

  const refundDayMap = new Map<string, { refundedCount: number; refundedInr: number; cancelledCount: number }>();
  for (const b of refundedBookings) {
    const dayKey = new Date(b.cancelledAt ?? b.createdAt).toISOString().slice(0, 10);
    const cur = refundDayMap.get(dayKey) ?? { refundedCount: 0, refundedInr: 0, cancelledCount: 0 };
    if (b.status === "REFUNDED") {
      cur.refundedCount += 1;
      cur.refundedInr += Math.max(0, b.subtotalInr - b.discountInr);
    } else {
      cur.cancelledCount += 1;
    }
    refundDayMap.set(dayKey, cur);
  }

  const tierCatMap = new Map<string, { revenueInr: number; ticketsSold: number }>();
  for (const b of paidBookings) {
    for (const item of b.items) {
      const cur = tierCatMap.get(item.tierName) ?? { revenueInr: 0, ticketsSold: 0 };
      cur.ticketsSold += item.quantity;
      cur.revenueInr += item.unitPriceInr * item.quantity;
      tierCatMap.set(item.tierName, cur);
    }
  }

  return {
    kpis: {
      totalGrossTicketSalesInr,
      netTicketRevenueInr,
      discountsTotalInr,
      platformFeesTotalInr,
      gstTotalInr,
      refundedTotalInr,
      paidBookingsCount: paidBookings.length,
      ticketsSoldCount,
      remainingInventoryCount,
      averageOrderValueInr,
      bookingConversionRatePct,
      promoterAttributedRevenueInr,
      influencerAttributedRevenueInr,
      couponGeneratedSalesInr,
      eventAttendanceRatePct,
      checkInCount,
      noShowRatePct,
      refundRatePct,
      pendingPaymentVerificationCount: pendingUpiBookings.length,
      outstandingPromoterCommissionsInr,
      upcomingEventsCount: upcomingEvents.length
    },
    alerts,
    eventReports,
    salesByDay,
    salesByHour,
    promoterReports,
    campaignReports,
    customerReports,
    funnel,
    rsvpSummary,
    venueReports: [...venueAgg.values()],
    exclusiveAccessSummary,
    commissionBreakdown,
    refundTrendsByDay: [...refundDayMap.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, v]) => ({ date, ...v })),
    salesByTierCategory: [...tierCatMap.entries()].map(([category, v]) => ({ category, ...v })),
    filterOptions: {
      venues: [...new Map(orgEvents.map((e) => [e.venueSlug, { slug: e.venueSlug, name: e.venueName }])).values()],
      promoters: growth.promoters.map((p) => ({ id: p.id, name: p.name, referralCode: p.referralCode })),
      campaigns: growth.campaigns.map((c) => ({ id: c.id, name: c.name })),
      coupons: [...new Set(orgEvents.flatMap((e) => e.offers.map((o) => o.code)))],
      tierCategories: [...new Set(orgEvents.flatMap((e) => e.tiers.map((t) => t.name)))]
    }
  };
}
