import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { hasPermission } from "../../shared/src/roles.ts";
import { calculatePriceBreakdown } from "../../shared/src/pricing.ts";
import { SYNTHETIC_QA_IDENTITIES } from "../../shared/src/qa-directory.ts";
import { listUsersWithRoles } from "../src/lib/authStore.ts";
import {
  approvePromoterCommission,
  createReferralLink,
  getPromoterPortalData,
  listOrganiserPromoters,
  recordPromoterPayout,
  recordReferralTouchpoint,
  resolveReferralDestination,
  upsertCampaign,
  upsertPromoter
} from "../src/lib/growthEngineService.ts";
import {
  getOrganizerCrmProfiles,
  listCommunicationConsents,
  listCommunicationOutbox,
  processDueCommsOutbox,
  processWhatsAppWebhookPayload,
  queueOrScheduleComms,
  recordCommunicationConsent,
  upsertCommunicationTemplate,
  verifyMetaWebhookSignature
} from "../src/lib/crmCommsService.ts";
import { buildOrganizerAnalyticsReport } from "../src/lib/organizerAnalyticsService.ts";
import {
  createOrganization,
  listOrganizations,
  upsertEventOffer,
  upsertOrganiserEvent,
  verifyAndCheckInTicket
} from "../src/lib/operationsStore.ts";
import {
  createUpiClaimToken,
  submitAttendeeUpiClaim,
  upsertOrganiserPaymentProfile,
  verifyOrganiserUpiPayment
} from "../src/lib/organiserPaymentService.ts";
import {
  cancelDemoBooking,
  createDemoBooking,
  createRefundRequest,
  decideRefundRequest,
  listBookings,
  listCitiesAndEvents,
  listTickets
} from "../src/lib/repository.ts";

const ORG_ID = "org-nightlifez-originals";
const OWNER = { id: "usr-organiser-owner", email: "organiser@nightlifez.test", role: "organiser_owner" };
const FINANCE = { id: "usr-finance-ops", email: "finance@nightlifez.test", role: "finance_ops" };
const EVENT_MGR = { id: "usr-event-mgr", email: "eventmgr@nightlifez.test", role: "event_manager" };
const OTHER_ORG_OWNER = { id: "usr-other-org", email: "other@venue.test", role: "organiser_owner" };
const SUPER_ADMIN = { id: "usr-super-admin", email: "admin@nightlifez.test", role: "platform_super_admin" };

async function withDirectUpiEnabled(fn: () => Promise<void>) {
  await upsertOrganiserPaymentProfile(
    ORG_ID,
    {
      upiEnabled: true,
      upiId: "nightlifez@okaxis",
      payeeDisplayName: "Nightlifez Originals",
      paymentInstructions: "Pay via UPI and enter UTR."
    },
    OWNER
  );
  try {
    await fn();
  } finally {
    await upsertOrganiserPaymentProfile(
      ORG_ID,
      {
        upiEnabled: false,
        upiId: null,
        payeeDisplayName: null,
        paymentInstructions: null
      },
      OWNER
    );
  }
}

async function createAndVerifyUpiBooking(
  params: Parameters<typeof createDemoBooking>[0],
  options: Parameters<typeof createDemoBooking>[1] = {}
) {
  const booking = await createDemoBooking({ ...params, paymentChannel: "ORGANISER_UPI" }, options);
  await submitAttendeeUpiClaim(
    booking.id,
    {
      claimedPaid: true,
      transactionRef: `UTR${crypto.randomBytes(5).toString("hex").toUpperCase()}`,
      claimToken: createUpiClaimToken(booking.id, booking.referenceCode)
    },
    options.userId ?? null
  );
  return verifyOrganiserUpiPayment(
    booking.id,
    { decision: "APPROVE", expectedAmountInr: booking.totalInr },
    OWNER
  );
}

test("attribution honors FIRST_CLICK vs LAST_CLICK, vanity /r/ links, and coupon-over-link precedence", async () => {
  await withDirectUpiEnabled(async () => {
    const firstCampaign = await upsertCampaign(
      {
        organizationId: ORG_ID,
        name: "First Click Launch Wave",
        eventIds: ["evt-solstice-2026"],
        attributionModel: "FIRST_CLICK",
        attributionWindowDays: 14,
        budgetInr: 50000,
        salesTargetInr: 500000,
        status: "ACTIVE",
        startsAt: "2026-01-01T00:00:00.000Z",
        endsAt: "2028-01-01T00:00:00.000Z"
      },
      OWNER
    );

    const pA = await upsertPromoter(
      {
        organizationId: ORG_ID,
        promoterType: "INFLUENCER",
        name: "Riya Sen",
        email: "riya.fc@promoter.test",
        referralCode: "RIYAFC1",
        commissionMode: "FLAT",
        commissionPercent: 0,
        commissionFlatInr: 200,
        holdDays: 0
      },
      OWNER
    );
    const pB = await upsertPromoter(
      {
        organizationId: ORG_ID,
        promoterType: "AFFILIATE",
        name: "Kabir Verma",
        email: "kabir.lc@promoter.test",
        referralCode: "KABIRLC2",
        commissionMode: "HYBRID",
        commissionPercent: 10,
        commissionFlatInr: 50,
        holdDays: 0
      },
      OWNER
    );

    const linkA = await createReferralLink(
      {
        organizationId: ORG_ID,
        campaignId: firstCampaign.id,
        promoterId: pA.id,
        eventId: "evt-solstice-2026",
        vanitySlug: "riya-solstice-fc",
        placement: "instagram_story"
      },
      OWNER
    );
    const resolved = await resolveReferralDestination("riya-solstice-fc");
    assert.ok(resolved.destinationUrl?.includes("solstice-soundwave-bengaluru-2026"));
    assert.equal(resolved.link?.id, linkA.id);

    const visitorToken = `vis_${crypto.randomBytes(6).toString("hex")}`;
    // First click hits Riya (FIRST_CLICK campaign)
    await recordReferralTouchpoint(
      { code: "riya-solstice-fc", eventId: "evt-solstice-2026", touchType: "CLICK", placementId: "ig_bio" },
      { visitorToken, clientIp: "10.0.1.10" }
    );
    // Second click hits Kabir
    await recordReferralTouchpoint(
      { code: "KABIRLC2", eventId: "evt-solstice-2026", touchType: "CLICK", placementId: "wa_share" },
      { visitorToken, clientIp: "10.0.1.10" }
    );

    // Without coupon override -> FIRST_CLICK campaign credits Riya (flat ₹200)
    const bookingFirstClick = await createAndVerifyUpiBooking(
      {
        eventSlug: "solstice-soundwave-bengaluru-2026",
        attendeeName: "Clean Visitor",
        attendeeEmail: "cleanvisitor@nightlifez.test",
        items: [{ tierId: "tier-solstice-ga", quantity: 1 }]
      },
      { visitorToken, clientIp: "10.0.2.20" }
    );

    const promoListAfterFc = await listOrganiserPromoters(ORG_ID);
    const commFc = promoListAfterFc.commissions.find((c) => c.bookingId === bookingFirstClick.id);
    assert.ok(commFc, "commission must be accrued on verified UPI booking");
    assert.equal(commFc.promoterId, pA.id, "FIRST_CLICK must attribute to Riya");
    assert.equal(commFc.totalCommissionInr, 200, "FLAT rule must pay ₹200");

    // Add promoter-bound coupon for Kabir
    await upsertEventOffer({
      eventId: "evt-solstice-2026",
      code: "KABIRVIP",
      title: "Kabir VIP 100 Off",
      description: "₹100 off GA",
      kind: "FLAT",
      discountValue: 100,
      minOrderInr: 500,
      minQty: 1,
      maxDiscountInr: 100,
      tierIds: ["tier-solstice-ga"],
      maxRedemptions: 2,
      perUserLimit: 1,
      expiresAt: "2028-01-01T00:00:00.000Z",
      promoterId: pB.id
    });

    // Coupon override must win over Riya's link cookie/first-click
    const bookingCoupon = await createAndVerifyUpiBooking(
      {
        eventSlug: "solstice-soundwave-bengaluru-2026",
        attendeeName: "Coupon Visitor",
        attendeeEmail: "couponvisitor@nightlifez.test",
        offerCode: "KABIRVIP",
        items: [{ tierId: "tier-solstice-ga", quantity: 1 }]
      },
      { visitorToken, clientIp: "10.0.3.30" }
    );
    assert.equal(bookingCoupon.discountInr, 100);

    const promoListAfterCoupon = await listOrganiserPromoters(ORG_ID);
    const commCoupon = promoListAfterCoupon.commissions.find((c) => c.bookingId === bookingCoupon.id);
    assert.ok(commCoupon);
    assert.equal(commCoupon.promoterId, pB.id, "Coupon must take priority over prior referral link");
    // Hybrid commission: 10% of netEligible (1499 - 100 = 1399 -> 140) + 50 flat = 190
    assert.equal(commCoupon.baseCommissionInr, Math.round((bookingCoupon.subtotalInr - 100) * 0.1) + 50);

    // Tier-restricted coupon rejects disallowed tier
    const { events } = await listCitiesAndEvents({}, { includeNonPublished: true });
    const solstice = events.find((e) => e.id === "evt-solstice-2026")!;
    const badTierPricing = calculatePriceBreakdown({
      tiers: solstice.tiers,
      selections: [{ tierId: "tier-solstice-vip", quantity: 1 }],
      offers: solstice.offers,
      offerCode: "KABIRVIP"
    });
    assert.equal(badTierPricing.discountInr, 0);
    assert.match(badTierPricing.offerRejectionReason ?? "", /selected ticket tiers/i);
  });
});

test("commission caps, milestone bonuses, self-referral HELD_REVIEW fraud gate, and refund reversal", async () => {
  await withDirectUpiEnabled(async () => {
    const promoter = await upsertPromoter(
      {
        organizationId: ORG_ID,
        promoterType: "INFLUENCER",
        name: "Meera Fraudcheck",
        email: "meera@promoter.test",
        referralCode: "MEERA200",
        commissionMode: "FLAT",
        commissionPercent: 0,
        commissionFlatInr: 200,
        commissionCapInr: 350,
        holdDays: 0,
        bonusRules: [{ id: "bon-2nd", label: "2nd booking bonus", minBookings: 2, bonusInr: 100 }]
      },
      OWNER
    );

    // 1. Self-referral (attendee email === promoter email) must land in HELD_REVIEW, not payable
    const selfRefVisitor = `vis_self_${crypto.randomBytes(4).toString("hex")}`;
    const selfBooking = await createAndVerifyUpiBooking(
      {
        eventSlug: "solstice-soundwave-bengaluru-2026",
        attendeeName: "Meera Herself",
        attendeeEmail: "meera@promoter.test",
        referralCode: "MEERA200",
        items: [{ tierId: "tier-solstice-ga", quantity: 1 }]
      },
      { visitorToken: selfRefVisitor, clientIp: "192.168.9.9" }
    );
    let data = await listOrganiserPromoters(ORG_ID);
    const selfComm = data.commissions.find((c) => c.bookingId === selfBooking.id);
    assert.ok(selfComm);
    assert.equal(selfComm.status, "HELD_REVIEW");

    // Cannot pay while HELD_REVIEW (available balance is 0)
    await assert.rejects(
      () =>
        recordPromoterPayout(
          { promoterId: promoter.id, organizationId: ORG_ID, amountInr: 50, paymentRef: "UTR_HELD_BLOCKED" },
          OWNER
        ),
      /exceeds|available/i
    );

    // Explicitly approve suspicious commission -> unlocks balance
    const approved = await approvePromoterCommission(ORG_ID, selfComm.id, OWNER);
    assert.equal(approved.status, "ELIGIBLE");

    // 2. Second qualified booking triggers milestone bonus (+100) AND commissionCapInr (350 cap!)
    const legitBooking = await createAndVerifyUpiBooking(
      {
        eventSlug: "solstice-soundwave-bengaluru-2026",
        attendeeName: "Legit Buyer",
        attendeeEmail: "legitbuyer1@nightlifez.test",
        referralCode: "MEERA200",
        items: [{ tierId: "tier-solstice-ga", quantity: 1 }]
      },
      { visitorToken: `vis_${crypto.randomBytes(4).toString("hex")}`, clientIp: "198.51.100.7" }
    );
    data = await listOrganiserPromoters(ORG_ID);
    const legitComm = data.commissions.find((c) => c.bookingId === legitBooking.id);
    assert.ok(legitComm);
    assert.equal(legitComm.baseCommissionInr, 150, "Cap 350 after 200 prior caps base at 150");
    assert.equal(legitComm.bonusCommissionInr, 100, "2nd booking triggers milestone bonus ₹100");

    // 3. Cancellation / Refund reverses commission automatically
    await cancelDemoBooking(legitBooking.id, "Cancelled for QA refund test");
    data = await listOrganiserPromoters(ORG_ID);
    const reversedAfterCancel = data.commissions.find((c) => c.id === legitComm.id);
    assert.equal(reversedAfterCancel?.status, "REVERSED");

    // Test refund path reversal on a fresh booking
    const refundTarget = await createAndVerifyUpiBooking(
      {
        eventSlug: "solstice-soundwave-bengaluru-2026",
        attendeeName: "Refund Buyer",
        attendeeEmail: "refundbuyer@nightlifez.test",
        referralCode: "KABIRLC2",
        items: [{ tierId: "tier-solstice-ga", quantity: 1 }]
      },
      { clientIp: "198.51.100.8" }
    );
    const rr = await createRefundRequest(
      {
        bookingId: refundTarget.id,
        requesterEmail: "refundbuyer@nightlifez.test",
        reason: "Cannot make it"
      },
      null
    );
    await decideRefundRequest(rr.id, { status: "APPROVED", resolutionNote: "Approved by org" }, OWNER);
    await decideRefundRequest(rr.id, { status: "PROCESSED", resolutionNote: "Refund remitted" }, OWNER);

    data = await listOrganiserPromoters(ORG_ID);
    const revRefund = data.commissions.find((c) => c.bookingId === refundTarget.id);
    assert.equal(revRefund?.status, "REVERSED");
  });
});

test("promoter self-service portal hides all attendee PII and enforces strict RBAC across roles", async () => {
  const { users } = await listUsersWithRoles();
  const partnerUser = users.find((u) => u.id === "usr-promoter-partner") ?? (() => {
    const qa = SYNTHETIC_QA_IDENTITIES.find((q) => q.id === "usr-promoter-partner")!;
    return {
      id: qa.id,
      fullName: qa.fullName,
      email: qa.email,
      phone: qa.phone,
      phoneVerifiedAt: new Date().toISOString(),
      preferredCitySlug: qa.preferredCitySlug,
      favoriteCategories: qa.favoriteCategories,
      status: "ACTIVE" as const,
      createdAt: new Date().toISOString(),
      assignments: qa.roles.map((r, i) => ({
        id: `qa-r-${i}`,
        userId: qa.id,
        role: r.role,
        organizationId: r.organizationId ?? null,
        venueSlug: r.venueSlug ?? null,
        eventId: r.eventId ?? null,
        assignedBy: null,
        createdAt: new Date().toISOString()
      }))
    };
  })();
  assert.ok(partnerUser, "QA promoter partner user must exist");

  // Bind promoter record to QA promoter partner user
  const promoter = await upsertPromoter(
    {
      organizationId: ORG_ID,
      eventId: "evt-solstice-2026",
      userId: partnerUser.id,
      promoterType: "INFLUENCER",
      name: partnerUser.fullName,
      email: partnerUser.email ?? "promoter@nightlifez.test",
      phone: partnerUser.phone,
      referralCode: "PARTNER99",
      commissionMode: "PERCENTAGE",
      commissionPercent: 12,
      holdDays: 0
    },
    OWNER
  );

  await withDirectUpiEnabled(async () => {
    await createAndVerifyUpiBooking(
      {
        eventSlug: "solstice-soundwave-bengaluru-2026",
        attendeeName: "Private Secret Guest",
        attendeeEmail: "secret.attendee@private-domain.test",
        referralCode: "PARTNER99",
        items: [{ tierId: "tier-solstice-ga", quantity: 1 }]
      },
      { clientIp: "203.0.113.55" }
    );
  });

  const portal = await getPromoterPortalData(partnerUser);
  assert.ok(portal.promoters.some((p) => p.id === promoter.id));
  assert.ok(portal.commissions.length >= 1);

  const serialized = JSON.stringify(portal);
  assert.equal(serialized.includes("Private Secret Guest"), false, "Promoter portal must NOT contain attendee name");
  assert.equal(serialized.includes("secret.attendee@private-domain.test"), false, "Promoter portal must NOT contain attendee email");

  // RBAC permission checks
  const partnerAssignments = partnerUser.assignments;
  const financeAssignments = [{ role: "finance_ops" as const, organizationId: ORG_ID, venueSlug: null, eventId: null }];
  const eventMgrAssignments = [{ role: "event_manager" as const, organizationId: ORG_ID, venueSlug: null, eventId: "evt-solstice-2026" }];
  const otherOrgAssignments = [{ role: "organiser_owner" as const, organizationId: "org-other", venueSlug: null, eventId: null }];

  assert.equal(hasPermission(partnerAssignments, "promoter:portal:read"), true);
  assert.equal(hasPermission(partnerAssignments, "org:promoters:read", { organizationId: ORG_ID }), false);
  assert.equal(hasPermission(partnerAssignments, "org:crm:read", { organizationId: ORG_ID }), false);
  assert.equal(hasPermission(financeAssignments, "org:commissions:approve", { organizationId: ORG_ID }), true);
  assert.equal(hasPermission(financeAssignments, "org:commissions:pay", { organizationId: ORG_ID }), true);
  assert.equal(hasPermission(eventMgrAssignments, "org:commissions:pay", { organizationId: ORG_ID }), false);
  assert.equal(hasPermission(eventMgrAssignments, "org:crm:export", { organizationId: ORG_ID }), false);
  assert.equal(hasPermission(otherOrgAssignments, "org:promoters:read", { organizationId: ORG_ID }), false);
});

test("Attendee CRM segmentation masks PII by default, WhatsApp enforces DPDP consent & webhook STOP opt-out, and Analytics reconcile", async () => {
  // Masking by default vs explicit includeRawPii
  const maskedCrm = await getOrganizerCrmProfiles({ organizationId: ORG_ID, includeRawPii: false });
  assert.ok(maskedCrm.profiles.length > 0);
  assert.ok(maskedCrm.profiles.every((p) => p.maskedEmail.includes("*") && p.rawEmail === undefined));
  assert.ok(maskedCrm.profiles.every((p) => p.rawPhone === undefined));

  // Explicit DPDP consent & unconfigured Meta simulation rule
  await recordCommunicationConsent(
    {
      organizationId: ORG_ID,
      phone: "+919888000111",
      email: "optedin@nightlifez.test",
      purpose: "MARKETING",
      status: "OPTED_IN",
      source: "checkout_checkbox"
    },
    OWNER
  );
  await recordCommunicationConsent(
    {
      organizationId: ORG_ID,
      phone: "+919888000222",
      email: "optedout@nightlifez.test",
      purpose: "MARKETING",
      status: "OPTED_OUT",
      source: "user_preference"
    },
    OWNER
  );

  const tpl = await upsertCommunicationTemplate(
    {
      organizationId: ORG_ID,
      name: "VIP Early Bird Drop",
      category: "MARKETING",
      language: "en_US",
      bodyTemplate: "Hi {{1}}, early bird access is live!",
      variables: ["name"],
      approvalStatus: "APPROVED",
      metaTemplateName: "vip_early_bird_drop"
    },
    OWNER
  );

  const scheduled = await queueOrScheduleComms(
    {
      organizationId: ORG_ID,
      eventId: "evt-solstice-2026",
      templateId: tpl.id,
      purpose: "MARKETING",
      recipients: [
        { phone: "+919888000111", name: "OptedIn User", variables: { name: "OptedIn" } },
        { phone: "+919888000222", name: "OptedOut User", variables: { name: "OptedOut" } },
        { phone: "+919888000333", name: "NoConsent User", variables: { name: "NoConsent" } }
      ],
      renderedBody: "Hi there, early bird access is live!"
    },
    OWNER
  );

  // Only opted-in user queued; both opted-out and missing-consent suppressed
  assert.equal(scheduled.suppressedCount, 2);
  const outbox = await listCommunicationOutbox(ORG_ID);
  const optedOutRow = outbox.find((o) => o.recipientPhone === "+919888000222");
  const noConsentRow = outbox.find((o) => o.recipientPhone === "+919888000333");
  assert.equal(optedOutRow?.status, "SUPPRESSED");
  assert.equal(noConsentRow?.status, "SUPPRESSED");

  // Process outbox without live Meta creds -> MUST mark SIMULATED_SANDBOX, NEVER DELIVERED
  const processed = await processDueCommsOutbox(ORG_ID);
  assert.ok(processed.simulatedSandbox >= 1);
  const afterProcess = await listCommunicationOutbox(ORG_ID);
  const sentSim = afterProcess.find((o) => o.recipientPhone === "+919888000111");
  assert.equal(sentSim?.status, "SIMULATED_SANDBOX");

  // Webhook HMAC signature & inbound STOP opt-out
  process.env.WHATSAPP_APP_SECRET = "super-secret-webhook-key-for-tests";
  const body = JSON.stringify({
    entry: [
      {
        changes: [
          {
            value: {
              messages: [{ from: "919888000111", text: { body: "STOP" } }]
            }
          }
        ]
      }
    ]
  });
  const sig = "sha256=" + crypto.createHmac("sha256", "super-secret-webhook-key-for-tests").update(body).digest("hex");
  assert.equal(verifyMetaWebhookSignature(body, sig), true);
  assert.equal(verifyMetaWebhookSignature(body, "sha256=deadbeef"), false);

  const whRes = await processWhatsAppWebhookPayload(JSON.parse(body));
  assert.equal(whRes.optOutsRecorded, 1);
  const consents = await listCommunicationConsents(ORG_ID);
  const withdrawn = consents.find((c) => c.phone === "+919888000111" && c.purpose === "MARKETING");
  assert.equal(withdrawn?.status, "OPTED_OUT");

  // Analytics reconciliation & multi-tenant org check
  const { events: allEvents } = await listCitiesAndEvents({}, { includeNonPublished: true });
  const orgEvents = allEvents.filter((e) => e.organizationId === ORG_ID);
  const orgBookings = await listBookings({ organizationId: ORG_ID });
  const report = await buildOrganizerAnalyticsReport({
    organizationId: ORG_ID,
    events: orgEvents,
    bookings: orgBookings
  });
  assert.ok(report.kpis.totalGrossTicketSalesInr >= 0);
  assert.equal(
    report.kpis.netTicketRevenueInr,
    Math.max(0, report.kpis.totalGrossTicketSalesInr - report.kpis.discountsTotalInr - report.kpis.refundedTotalInr)
  );

  // Verify scheduled event (future publishAt) stays hidden from public listCitiesAndEvents
  const futureEvent = await upsertOrganiserEvent(
    {
      organizationId: ORG_ID,
      venueSlug: "skyline-amphitheatre-bengaluru",
      title: "Scheduled Secret Drop 2027",
      category: "music",
      citySlug: "bengaluru",
      dateLabel: "Sat, 20 Mar 2027 • 9:00 PM",
      startsAt: "2027-03-20T15:30:00.000Z",
      endsAt: "2027-03-20T22:00:00.000Z",
      publishAt: "2027-03-01T00:00:00.000Z",
      lifecycleStatus: "PUBLISHED",
      summary: "Scheduled launch event hidden until publishAt.",
      tiers: [{ sectionId: "sec-vip", name: "Early Access", description: "Entry", priceInr: 999, totalQuota: 100, maxPerOrder: 4 }]
    },
    OWNER
  );
  const { events: publicEvents } = await listCitiesAndEvents({}, { includeNonPublished: false });
  assert.equal(publicEvents.some((e) => e.id === futureEvent.id), false, "Future publishAt event must remain hidden from public discovery");
  const { events: staffEvents } = await listCitiesAndEvents({}, { includeNonPublished: true });
  assert.equal(staffEvents.some((e) => e.id === futureEvent.id), true);

  // Create second org and check listOrganizations tenant scoping
  const org2 = await createOrganization(
    {
      name: "Neon Vault Collective",
      legalName: "Neon Vault Events Pvt Ltd",
      contactEmail: "hello@neonvault.test",
      citySlug: "mumbai"
    },
    SUPER_ADMIN
  );
  const scopedOrgs = await listOrganizations([ORG_ID]);
  assert.equal(scopedOrgs.some((o) => o.id === org2.id), false);
});
