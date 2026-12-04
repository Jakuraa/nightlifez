import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { ensureSchemaBootstrapped } from "../src/lib/bootstrapDb.ts";
import { getPool, resetPoolForTests } from "../src/lib/db.ts";
import {
  getOrganizerCrmProfiles,
  listCommunicationConsents,
  listCommunicationOutbox,
  processDueCommsOutbox,
  processWhatsAppWebhookPayload,
  queueOrScheduleComms,
  recordCommunicationConsent,
  upsertCommunicationTemplate
} from "../src/lib/crmCommsService.ts";
import {
  createReferralLink,
  getPromoterPortalData,
  listOrganiserPromoters,
  recordPromoterPayout,
  recordReferralTouchpoint,
  upsertCampaign,
  upsertPromoter
} from "../src/lib/growthEngineService.ts";
import {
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
  createDemoBooking,
  createRefundRequest,
  decideRefundRequest,
  listTickets
} from "../src/lib/repository.ts";

const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim();
if (TEST_DB_URL) {
  const host = new URL(TEST_DB_URL).hostname;
  if (!["127.0.0.1", "localhost"].includes(host)) {
    throw new Error(`Refusing to run PG integration test against non-local host: ${host}`);
  }
}

const ORG_ID = "org-nightlifez-originals";
const OWNER = { id: "usr-organiser-owner", email: "organiser@nightlifez.test", role: "organiser_owner" };

test(
  "PostgreSQL Organizer OS: inventory exhaustion, coupon limits, concurrent payout locks, refund reversal, and WhatsApp DPDP",
  { skip: !TEST_DB_URL ? "Set TEST_DATABASE_URL to an isolated test Postgres DB to run" : false },
  async () => {
    const prevDb = process.env.DATABASE_URL;
    const prevAuthSecret = process.env.NIGHTLIFEZ_AUTH_SECRET;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.NIGHTLIFEZ_AUTH_SECRET = "pg-test-auth-secret-32-bytes-minimum";

    await resetPoolForTests();
    const pool = getPool();
    assert.ok(pool);

    let createdEventSlug = "";
    try {
      await ensureSchemaBootstrapped(pool);

      await upsertOrganiserPaymentProfile(
        ORG_ID,
        {
          upiEnabled: true,
          upiId: "nightlifez@okaxis",
          payeeDisplayName: "Nightlifez Originals",
          paymentInstructions: "Pay via UPI."
        },
        OWNER
      );

      // 1. Create dedicated event with tight tier quota (3) to test concurrency exhaustion
      const testEvt = await upsertOrganiserEvent(
        {
          organizationId: ORG_ID,
          venueSlug: "skyline-amphitheatre-bengaluru",
          title: `PG Concurrency Test Fest ${Date.now()}`,
          category: "music",
          citySlug: "bengaluru",
          dateLabel: "Sat, 28 Nov 2027 • 8:00 PM",
          startsAt: "2027-11-28T14:30:00.000Z",
          endsAt: "2027-11-28T21:00:00.000Z",
          lifecycleStatus: "PUBLISHED",
          summary: "Isolated PostgreSQL concurrency verification event.",
          tiers: [
            {
              sectionId: "sec-vip",
              name: "PG Scarce Tier",
              description: "Only 3 tickets available",
              priceInr: 1000,
              totalQuota: 3,
              maxPerOrder: 1
            },
            {
              sectionId: "sec-vip",
              name: "PG General Tier",
              description: "Plenty of capacity",
              priceInr: 1500,
              totalQuota: 50,
              maxPerOrder: 4
            }
          ]
        },
        OWNER
      );
      createdEventSlug = testEvt.slug;
      const scarceTier = testEvt.tiers[0]!;
      const generalTier = testEvt.tiers[1]!;

      // Concurrent oversell guard on Scarce Tier (6 parallel bookings for quota=3)
      const raceBookings = await Promise.allSettled(
        Array.from({ length: 6 }, (_, i) =>
          createDemoBooking({
            eventSlug: testEvt.slug,
            attendeeName: `Race Guest ${i}`,
            attendeeEmail: `race${i}_${Date.now()}@nightlifez.test`,
            paymentChannel: "ORGANISER_UPI",
            items: [{ tierId: scarceTier.id, quantity: 1 }]
          })
        )
      );
      const fulfilled = raceBookings.filter((r) => r.status === "fulfilled");
      assert.equal(fulfilled.length, 3, "Exactly 3 bookings may consume the 3-quota tier under concurrency");

      const tierDb = await pool.query("SELECT remaining_quota FROM ticket_tiers WHERE id = $1", [scarceTier.id]);
      assert.equal(Number(tierDb.rows[0]?.remaining_quota), 0, "Remaining quota must be 0 and never negative");

      // 2. Concurrent coupon redemption race (maxRedemptions = 2)
      const campaign = await upsertCampaign(
        {
          organizationId: ORG_ID,
          name: `PG Campaign ${Date.now()}`,
          eventIds: [testEvt.id],
          attributionModel: "LAST_CLICK",
          attributionWindowDays: 14,
          status: "ACTIVE",
          startsAt: "2026-01-01T00:00:00.000Z",
          endsAt: "2028-12-31T00:00:00.000Z"
        },
        OWNER
      );

      const codeSuffix = crypto.randomBytes(2).toString("hex").toUpperCase();
      const promoCode = `PGPRO${codeSuffix}`;
      const couponCode = `PGCAP${codeSuffix}`;
      const promoter = await upsertPromoter(
        {
          organizationId: ORG_ID,
          eventId: testEvt.id,
          promoterType: "AFFILIATE",
          name: "PG Race Promoter",
          email: `pgpromo_${codeSuffix.toLowerCase()}@promoter.test`,
          referralCode: promoCode,
          commissionMode: "FLAT",
          commissionPercent: 0,
          commissionFlatInr: 250,
          holdDays: 0
        },
        OWNER
      );

      await createReferralLink(
        {
          organizationId: ORG_ID,
          campaignId: campaign.id,
          promoterId: promoter.id,
          eventId: testEvt.id,
          vanitySlug: `pg-${codeSuffix.toLowerCase()}`,
          placement: "pg_test"
        },
        OWNER
      );

      await upsertEventOffer({
        eventId: testEvt.id,
        campaignId: campaign.id,
        promoterId: promoter.id,
        code: couponCode,
        title: "PG Scarce Coupon",
        description: "₹150 off, max 2 redemptions",
        kind: "FLAT",
        discountValue: 150,
        minOrderInr: 500,
        minQty: 1,
        maxDiscountInr: 150,
        tierIds: [generalTier.id],
        maxRedemptions: 2,
        perUserLimit: 1,
        expiresAt: "2028-12-31T00:00:00.000Z"
      });

      const couponRace = await Promise.allSettled(
        Array.from({ length: 5 }, (_, i) =>
          createDemoBooking({
            eventSlug: testEvt.slug,
            attendeeName: `Coupon Buyer ${i}`,
            attendeeEmail: `cbuyer_${i}_${codeSuffix}@nightlifez.test`,
            offerCode: couponCode,
            paymentChannel: "ORGANISER_UPI",
            items: [{ tierId: generalTier.id, quantity: 1 }]
          })
        )
      );
      const couponOk = couponRace.filter((r): r is PromiseFulfilledResult<Awaited<ReturnType<typeof createDemoBooking>>> => r.status === "fulfilled");
      assert.equal(couponOk.length, 2, "Only 2 bookings may redeem a maxRedemptions=2 coupon concurrently");

      // Concurrent touchpoints under last-click persistence
      const visitorToken = `pg_vis_${codeSuffix}`;
      await Promise.all([
        recordReferralTouchpoint({ code: promoCode, eventId: testEvt.id, touchType: "CLICK" }, { visitorToken, clientIp: "198.51.100.11" }),
        recordReferralTouchpoint({ code: promoCode, eventId: testEvt.id, touchType: "PAGE_VIEW" }, { visitorToken, clientIp: "198.51.100.11" })
      ]);

      // Approve the 2 UPI bookings -> accrues 2 * ₹250 = ₹500 commission
      for (const res of couponOk) {
        const b = res.value;
        await submitAttendeeUpiClaim(
          b.id,
          { claimedPaid: true, transactionRef: `UTR${crypto.randomBytes(5).toString("hex").toUpperCase()}`, claimToken: createUpiClaimToken(b.id, b.referenceCode) },
          null
        );
        await verifyOrganiserUpiPayment(b.id, { decision: "APPROVE", expectedAmountInr: b.totalInr }, OWNER);
      }

      const promoSummaryBeforePayout = await listOrganiserPromoters(ORG_ID);
      const pStats = promoSummaryBeforePayout.promoters.find((p) => p.id === promoter.id)!;
      assert.equal(pStats.availableCommissionInr, 500, "2 verified UPI bookings * ₹250 flat = ₹500 available");

      // 3. Concurrent payout lock race: 3 simultaneous ₹500 payouts -> EXACTLY ONE succeeds!
      const payoutRace = await Promise.allSettled(
        Array.from({ length: 3 }, (_, i) =>
          recordPromoterPayout(
            {
              promoterId: promoter.id,
              organizationId: ORG_ID,
              amountInr: 500,
              paymentRef: `UTRPGPAY_${codeSuffix}_${i}`,
              idempotencyKey: `idem_pg_${codeSuffix}_${i}`
            },
            OWNER
          )
        )
      );
      const payoutSucceeded = payoutRace.filter((r) => r.status === "fulfilled");
      const payoutRejected = payoutRace.filter((r) => r.status === "rejected");
      assert.equal(payoutSucceeded.length, 1, "PG FOR UPDATE lock must allow exactly ONE ₹500 payout out of 3 concurrent requests");
      assert.equal(payoutRejected.length, 2, "The remaining 2 concurrent payouts must be rejected without negative balance");

      // 4. Duplicate QR check-in race on approved ticket
      const booking0 = couponOk[0]!.value;
      const tickets = await listTickets({ eventId: testEvt.id });
      const targetTicket = tickets.find((t) => t.bookingId === booking0.id)!;
      assert.ok(targetTicket);
      const checkInRace = await Promise.all([
        verifyAndCheckInTicket(
          { ticketCodeOrToken: targetTicket.qrToken, eventId: testEvt.id, deviceId: "pg-gate-1", scanMode: "ONLINE" },
          OWNER
        ),
        verifyAndCheckInTicket(
          { ticketCodeOrToken: targetTicket.qrToken, eventId: testEvt.id, deviceId: "pg-gate-2", scanMode: "ONLINE" },
          OWNER
        )
      ]);
      const validScans = checkInRace.filter((r) => r.valid && r.result === "VALID");
      const usedScans = checkInRace.filter((r) => !r.valid && r.result === "ALREADY_USED");
      assert.equal(validScans.length, 1, "Concurrent check-ins must admit exactly 1 scan as VALID");
      assert.equal(usedScans.length, 1, "Second concurrent scan must fail with ALREADY_USED");

      // 5. Refund reversal on second approved booking reverses commission in PG
      const booking1 = couponOk[1]!.value;
      const rr = await createRefundRequest(
        { bookingId: booking1.id, requesterEmail: booking1.attendeeEmail, reason: "PG refund test" },
        null
      );
      await decideRefundRequest(rr.id, { status: "APPROVED", resolutionNote: "Approved" }, OWNER);
      await decideRefundRequest(rr.id, { status: "PROCESSED", resolutionNote: "Refunded" }, OWNER);

      const postRefundStats = await listOrganiserPromoters(ORG_ID);
      const reversedComm = postRefundStats.commissions.find((c) => c.bookingId === booking1.id);
      assert.equal(reversedComm?.status, "REVERSED");

      // 6. WhatsApp DPDP consent + outbox + STOP opt-out persistence in PG
      const waPhone = `+919911${crypto.randomInt(100000, 999999)}`;
      await recordCommunicationConsent(
        {
          organizationId: ORG_ID,
          phone: waPhone,
          purpose: "MARKETING",
          status: "OPTED_IN",
          source: "pg_integration_test"
        },
        OWNER
      );
      const tpl = await upsertCommunicationTemplate(
        {
          organizationId: ORG_ID,
          name: `PG WA Tpl ${codeSuffix}`,
          category: "MARKETING",
          language: "en_US",
          bodyTemplate: "Event doors open!",
          variables: [],
          approvalStatus: "APPROVED",
          metaTemplateName: `pg_wa_tpl_${codeSuffix.toLowerCase()}`
        },
        OWNER
      );
      await queueOrScheduleComms(
        {
          organizationId: ORG_ID,
          eventId: testEvt.id,
          templateId: tpl.id,
          purpose: "MARKETING",
          recipients: [{ phone: waPhone, name: "PG WA Guest", variables: {} }],
          renderedBody: "Event doors open!"
        },
        OWNER
      );
      const simRes = await processDueCommsOutbox(ORG_ID);
      assert.ok(simRes.simulatedSandbox >= 1);

      const outbox = await listCommunicationOutbox(ORG_ID);
      assert.equal(outbox.find((o) => o.recipientPhone === waPhone)?.status, "SIMULATED_SANDBOX");

      await processWhatsAppWebhookPayload({
        entry: [{ changes: [{ value: { messages: [{ from: waPhone.replace("+", ""), text: { body: "STOP" } }] } }] }]
      });
      const consents = await listCommunicationConsents(ORG_ID);
      assert.equal(consents.find((c) => c.phone === waPhone && c.purpose === "MARKETING")?.status, "OPTED_OUT");

      // 7. Promoter portal PII check + CRM masked check
      const crm = await getOrganizerCrmProfiles({ organizationId: ORG_ID, eventId: testEvt.id, includeRawPii: false });
      assert.ok(crm.profiles.length > 0);
      assert.ok(crm.profiles.every((p) => p.rawEmail === undefined && p.rawPhone === undefined));
      const portalEmpty = await getPromoterPortalData({
        id: "usr-unrelated-test",
        email: "nobody@nightlifez.test",
        phone: "+919000000000",
        phoneVerifiedAt: new Date().toISOString(),
        fullName: "No Partner",
        preferredCitySlug: "bengaluru",
        favoriteCategories: [],
        status: "ACTIVE",
        createdAt: new Date().toISOString()
      });
      assert.equal(portalEmpty.promoters.length, 0);

      // 8. PostgreSQL Direct UPI integrity: scoped unique index, concurrent duplicate UTR lock, CONFIRMED fulfillment, refund/cancel quota recovery
      const idxRes = await pool.query(
        "SELECT indexname FROM pg_indexes WHERE tablename = 'bookings' AND indexname = 'uniq_bookings_org_submitted_utr'"
      );
      assert.equal(idxRes.rowCount, 1, "Expected scoped unique UTR index uniq_bookings_org_submitted_utr in Postgres");

      const upiB1 = await createDemoBooking(
        {
          eventSlug: testEvt.slug,
          attendeeName: "",
          attendeeEmail: "",
          attendeePhone: "+919822211101",
          items: [{ tierId: generalTier.id, quantity: 1 }],
          paymentChannel: "ORGANISER_UPI",
          referralCode: promoCode,
          idempotencyKey: `pg-utr-1-${codeSuffix}`
        },
        { userId: "usr-pg-upi-1" }
      );
      const upiB2 = await createDemoBooking(
        {
          eventSlug: testEvt.slug,
          attendeeName: "",
          attendeeEmail: "",
          attendeePhone: "+919822211102",
          items: [{ tierId: generalTier.id, quantity: 1 }],
          paymentChannel: "ORGANISER_UPI",
          referralCode: promoCode,
          idempotencyKey: `pg-utr-2-${codeSuffix}`
        },
        { userId: "usr-pg-upi-2" }
      );
      assert.equal(upiB1.status, "AWAITING_PAYMENT_VERIFICATION");

      const pgClaims = await Promise.allSettled([
        submitAttendeeUpiClaim(upiB1.id, { claimedPaid: true, transactionRef: ` utr pg ${codeSuffix} ` }, "usr-pg-upi-1"),
        submitAttendeeUpiClaim(upiB2.id, { claimedPaid: true, transactionRef: `UTRPG${codeSuffix}` }, "usr-pg-upi-2")
      ]);
      assert.equal(pgClaims.filter((r) => r.status === "fulfilled").length, 1, "Concurrent duplicate UTR claims in Postgres must allow only 1");
      assert.equal(pgClaims.filter((r) => r.status === "rejected").length, 1);

      const claimedBooking = (pgClaims.find((r) => r.status === "fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<typeof submitAttendeeUpiClaim>>>).value;
      assert.equal(claimedBooking.paymentSubmittedRef, `UTRPG${codeSuffix}`);

      const auditClaimRes = await pool.query(
        "SELECT action FROM audit_logs WHERE target_id = $1 AND action = 'PAYMENT_CLAIM_SUBMITTED'",
        [claimedBooking.id]
      );
      assert.equal(auditClaimRes.rowCount, 1);

      const approvedUpi = await verifyOrganiserUpiPayment(claimedBooking.id, { decision: "APPROVE" }, OWNER);
      assert.equal(approvedUpi.status, "CONFIRMED");
      assert.equal(approvedUpi.paymentStatus, "CONFIRMED");
      assert.equal(approvedUpi.paymentChannel, "ORGANISER_UPI");
      assert.equal(approvedUpi.paymentMode, "DIRECT_ORGANISER_UPI");
      assert.equal(approvedUpi.tickets?.length, 1);

      const tktCountRes = await pool.query("SELECT COUNT(*)::int AS cnt FROM tickets WHERE booking_id = $1", [claimedBooking.id]);
      assert.equal(Number(tktCountRes.rows[0]?.cnt ?? 0), 1);

      await assert.rejects(
        () => verifyOrganiserUpiPayment(claimedBooking.id, { decision: "APPROVE" }, OWNER),
        /cannot be verified/i
      );

      // Refund rejection preserves CONFIRMED status
      const pgRef = await createRefundRequest(
        { bookingId: claimedBooking.id, reason: "PG refund rejection test" },
        claimedBooking.userId ?? "usr-pg-upi-1"
      );
      await decideRefundRequest(pgRef.id, { status: "REJECTED", resolutionNote: "Denied in PG test" }, OWNER);
      const afterPgRefReject = await pool.query("SELECT status FROM bookings WHERE id = $1", [claimedBooking.id]);
      assert.equal(String(afterPgRefReject.rows[0]?.status), "CONFIRMED");
    } finally {
      await upsertOrganiserPaymentProfile(
        ORG_ID,
        { upiEnabled: false, upiId: null, payeeDisplayName: null, paymentInstructions: null },
        OWNER
      ).catch(() => {});
      if (createdEventSlug) {
        await pool.query("DELETE FROM events WHERE slug = $1", [createdEventSlug]).catch(() => {});
      }
      await resetPoolForTests();
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
      if (prevAuthSecret === undefined) delete process.env.NIGHTLIFEZ_AUTH_SECRET;
      else process.env.NIGHTLIFEZ_AUTH_SECRET = prevAuthSecret;
    }
  }
);
