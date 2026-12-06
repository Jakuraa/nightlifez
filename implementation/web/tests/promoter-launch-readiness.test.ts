/**
 * Influencer-campaign launch regressions (Dec 8). Each test pins a defect found
 * in the promoter lifecycle audit:
 *  D1 approved creators had no promoter_partner role -> 403 on the portal
 *  D2 "Assign to event" (promoter_event_assignments) never attributed bookings
 *  D3 empty attendee_email made every buyer count toward the velocity fraud flag
 *  D4 the ?ref / cookie code overrode FIRST_CLICK and the attribution window
 *  D5 link-preview crawlers and repeat taps inflated clicks
 *  D6 unclaimed applicant phone/email visible to every organiser
 *  D8 portal ownership accepted self-asserted (unverified) email
 *  F4 cross-tenant promoter-event assignment
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { hasPermission } from "../../shared/src/roles.ts";
import { getMemoryStore } from "../src/lib/memoryStore.ts";
import {
  assignPromoterToEvent,
  derivePromoterPortalAccess,
  listCreatorApplicationsForOrganiser,
  reviewCreatorApplication,
  submitCreatorApplication
} from "../src/lib/creatorService.ts";
import {
  createReferralLink,
  getPromoterPortalData,
  isLinkPreviewOrBot,
  listOrganiserPromoters,
  recordReferralTouchpoint,
  upsertCampaign,
  upsertPromoter
} from "../src/lib/growthEngineService.ts";
import {
  createUpiClaimToken,
  submitAttendeeUpiClaim,
  upsertOrganiserPaymentProfile,
  verifyOrganiserUpiPayment
} from "../src/lib/organiserPaymentService.ts";
import { createDemoBooking, listCitiesAndEvents } from "../src/lib/repository.ts";

const ORG_ID = "org-nightlifez-originals";
const OWNER = { id: "usr-organiser-owner", email: "organiser@nightlifez.test", role: "organiser_owner" };

async function orgEvents() {
  const { events } = await listCitiesAndEvents({}, { includeNonPublished: true });
  const mine = events.filter((e) => e.organizationId === ORG_ID && e.tiers.length > 0);
  assert.ok(mine.length >= 2, "seed must have two events for the org");
  const other = events.find((e) => e.organizationId && e.organizationId !== ORG_ID);
  return { a: mine[0]!, b: mine[1]!, other };
}

async function withUpi<T>(fn: () => Promise<T>): Promise<T> {
  await upsertOrganiserPaymentProfile(
    ORG_ID,
    { upiEnabled: true, upiId: "nightlifez@okaxis", payeeDisplayName: "NLZ", paymentInstructions: "Pay via UPI." },
    OWNER
  );
  try {
    return await fn();
  } finally {
    await upsertOrganiserPaymentProfile(
      ORG_ID,
      { upiEnabled: false, upiId: null, payeeDisplayName: null, paymentInstructions: null },
      OWNER
    );
  }
}

async function verifiedBooking(
  eventSlug: string,
  tierId: string,
  opts: { visitorToken?: string; referralCode?: string; userId?: string | null; email?: string } = {}
) {
  const booking = await createDemoBooking(
    {
      eventSlug,
      attendeeName: "Launch Buyer",
      attendeeEmail: opts.email ?? "",
      referralCode: opts.referralCode,
      paymentChannel: "ORGANISER_UPI",
      items: [{ tierId, quantity: 1 }]
    } as Parameters<typeof createDemoBooking>[0],
    { visitorToken: opts.visitorToken ?? null, clientIp: "10.9.0.1", userId: opts.userId ?? null }
  );
  await submitAttendeeUpiClaim(
    booking.id,
    {
      claimedPaid: true,
      transactionRef: `UTR${crypto.randomBytes(5).toString("hex").toUpperCase()}`,
      claimToken: createUpiClaimToken(booking.id, booking.referenceCode)
    },
    opts.userId ?? null
  );
  await verifyOrganiserUpiPayment(booking.id, { decision: "APPROVE", expectedAmountInr: booking.totalInr }, OWNER);
  return booking;
}

test("D1+D6: approval grants org-scoped portal access; unclaimed applicant PII is masked", async () => {
  const userId = `usr-creator-${crypto.randomBytes(3).toString("hex")}`;
  const app = await submitCreatorApplication(
    {
      displayName: "Launch Creator",
      primaryPlatform: "INSTAGRAM",
      instagramUrl: "https://instagram.com/launchcreator",
      followerCount: 50000,
      avgViews: 9000,
      termsAccepted: true
    },
    { userId, phone: "+919811122233", email: "creator@launch.test" }
  );

  const listedBefore = (await listCreatorApplicationsForOrganiser(ORG_ID)).find((a) => a.id === app.id)!;
  assert.ok(!listedBefore.phone.includes("98111222"), "unclaimed applicant phone must be masked");
  assert.ok(listedBefore.phone.endsWith("2233"));
  assert.notEqual(listedBefore.email, "creator@launch.test");

  const reviewed = await reviewCreatorApplication(
    { applicationId: app.id, organizationId: ORG_ID, decision: "APPROVED", commissionPercent: 10, eventIds: [] },
    OWNER
  );
  assert.ok(reviewed.promoterId);

  const assignments = getMemoryStore().roleAssignments.filter((r) => r.userId === userId);
  assert.ok(hasPermission(assignments, "promoter:portal:read", { organizationId: ORG_ID }), "portal must open");
  assert.ok(!hasPermission(assignments, "promoter:portal:read", { organizationId: "org-someone-else" }));
  assert.ok(!hasPermission(assignments, "org:promoters:write", { organizationId: ORG_ID }), "no organiser powers");

  // Idempotent: re-approval does not duplicate the grant.
  await reviewCreatorApplication(
    { applicationId: app.id, organizationId: ORG_ID, decision: "APPROVED", commissionPercent: 10, eventIds: [] },
    OWNER
  );
  assert.equal(
    getMemoryStore().roleAssignments.filter((r) => r.userId === userId && r.role === "promoter_partner").length,
    1
  );

  const listedAfter = (await listCreatorApplicationsForOrganiser(ORG_ID)).find((a) => a.id === app.id)!;
  assert.equal(listedAfter.phone, "+919811122233", "claiming organisation sees full contact details");
});

test("D2+F4: assignment to a second event attributes; cross-org assignment is refused", async () => {
  const { a, b, other } = await orgEvents();
  const promoter = await upsertPromoter(
    {
      organizationId: ORG_ID,
      eventId: a.id,
      promoterType: "INFLUENCER",
      name: "Pinned Creator",
      email: "pinned@promoter.test",
      referralCode: "PINNEDB1",
      commissionMode: "FLAT",
      commissionPercent: 0,
      commissionFlatInr: 75,
      holdDays: 0
    },
    OWNER
  );
  await assignPromoterToEvent({ promoterId: promoter.id, organizationId: ORG_ID, eventId: b.id });

  await withUpi(async () => {
    const booking = await verifiedBooking(b.slug, b.tiers[0]!.id, { referralCode: "PINNEDB1" });
    const comm = (await listOrganiserPromoters(ORG_ID)).commissions.find((c) => c.bookingId === booking.id);
    assert.ok(comm, "booking on the assigned (non-pinned) event must be attributed");
    assert.equal(comm.promoterId, promoter.id);
  });

  if (other) {
    await assert.rejects(
      () => assignPromoterToEvent({ promoterId: promoter.id, organizationId: ORG_ID, eventId: other.id }),
      /must belong to this organization/
    );
  }
});

test("D3: buyers without email never trip the same-attendee velocity hold", async () => {
  const { a } = await orgEvents();
  await upsertPromoter(
    {
      organizationId: ORG_ID,
      promoterType: "INFLUENCER",
      name: "Velocity Creator",
      email: "velocity@promoter.test",
      referralCode: "VELOC3",
      commissionMode: "FLAT",
      commissionPercent: 0,
      commissionFlatInr: 40,
      holdDays: 0
    },
    OWNER
  );
  await withUpi(async () => {
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      const bk = await verifiedBooking(a.slug, a.tiers[0]!.id, { referralCode: "VELOC3", userId: `usr-buyer-${i}-${crypto.randomBytes(2).toString("hex")}` });
      ids.push(bk.id);
    }
    const comms = (await listOrganiserPromoters(ORG_ID)).commissions.filter((c) => ids.includes(c.bookingId));
    assert.equal(comms.length, 4);
    for (const c of comms) assert.notEqual(c.status, "HELD_REVIEW", "distinct buyers are not velocity fraud");
  });
});

test("D4: the cookie/?ref code does not override FIRST_CLICK inside the window", async () => {
  const { a } = await orgEvents();
  await upsertCampaign(
    {
      organizationId: ORG_ID,
      name: "FC launch",
      eventIds: [a.id],
      attributionModel: "FIRST_CLICK",
      attributionWindowDays: 14,
      budgetInr: 1000,
      salesTargetInr: 10000,
      status: "ACTIVE",
      startsAt: "2026-01-01T00:00:00.000Z",
      endsAt: "2028-01-01T00:00:00.000Z"
    },
    OWNER
  );
  const first = await upsertPromoter(
    { organizationId: ORG_ID, promoterType: "INFLUENCER", name: "First", email: "first@p.test", referralCode: "FIRSTD4", commissionMode: "FLAT", commissionPercent: 0, commissionFlatInr: 10, holdDays: 0 },
    OWNER
  );
  await upsertPromoter(
    { organizationId: ORG_ID, promoterType: "INFLUENCER", name: "Last", email: "last@p.test", referralCode: "LASTD4", commissionMode: "FLAT", commissionPercent: 0, commissionFlatInr: 10, holdDays: 0 },
    OWNER
  );
  const visitorToken = `vis_${crypto.randomBytes(6).toString("hex")}`;
  await recordReferralTouchpoint({ code: "FIRSTD4", eventId: a.id, touchType: "CLICK" }, { visitorToken });
  await recordReferralTouchpoint({ code: "LASTD4", eventId: a.id, touchType: "CLICK" }, { visitorToken });

  await withUpi(async () => {
    // Checkout carries the latest cookie code (LASTD4), exactly as TicketPicker sends it.
    const booking = await verifiedBooking(a.slug, a.tiers[0]!.id, { visitorToken, referralCode: "LASTD4" });
    const comm = (await listOrganiserPromoters(ORG_ID)).commissions.find((c) => c.bookingId === booking.id);
    assert.ok(comm);
    assert.equal(comm.promoterId, first.id, "FIRST_CLICK campaign must credit the first touch");
  });
});

test("D5: crawlers are not clicks and repeat taps are deduped", async () => {
  assert.equal(isLinkPreviewOrBot("WhatsApp/2.24.1.6 A"), true);
  assert.equal(isLinkPreviewOrBot("facebookexternalhit/1.1"), true);
  assert.equal(isLinkPreviewOrBot(""), true);
  assert.equal(
    isLinkPreviewOrBot(
      "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36 Instagram 350.0.0"
    ),
    false,
    "Instagram in-app browser is a real visitor"
  );
  assert.equal(
    isLinkPreviewOrBot("Mozilla/5.0 (Linux; Android 13; CUBOT P80) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36"),
    false,
    "CUBOT phones are real visitors"
  );
  assert.equal(isLinkPreviewOrBot("Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)"), true);

  await upsertPromoter(
    { organizationId: ORG_ID, promoterType: "INFLUENCER", name: "Tap", email: "tap@p.test", referralCode: "TAPD5", commissionMode: "FLAT", commissionPercent: 0, commissionFlatInr: 10, holdDays: 0 },
    OWNER
  );
  const visitorToken = `vis_${crypto.randomBytes(6).toString("hex")}`;
  const before = getMemoryStore().referralTouchpoints.length;
  await recordReferralTouchpoint({ code: "TAPD5", touchType: "CLICK" }, { visitorToken });
  await recordReferralTouchpoint({ code: "TAPD5", touchType: "CLICK" }, { visitorToken });
  await recordReferralTouchpoint({ code: "TAPD5", touchType: "CLICK" }, { visitorToken });
  assert.equal(getMemoryStore().referralTouchpoints.length - before, 1);
});

test("D8: an unverified email matching a promoter does not open that promoter's earnings", async () => {
  await upsertPromoter(
    { organizationId: ORG_ID, promoterType: "INFLUENCER", name: "Victim", email: "victim@p.test", phone: "+919700000001", referralCode: "VICTIMD8", commissionMode: "FLAT", commissionPercent: 0, commissionFlatInr: 10, holdDays: 0 },
    OWNER
  );
  const attacker = {
    id: "usr-attacker-d8",
    email: "victim@p.test",
    fullName: "Attacker",
    phone: "+919700000001",
    phoneVerifiedAt: null,
    preferredCitySlug: "bengaluru",
    favoriteCategories: [],
    status: "ACTIVE",
    createdAt: new Date().toISOString()
  } as Parameters<typeof getPromoterPortalData>[0];
  const portal = await getPromoterPortalData(attacker);
  assert.equal(portal.promoters.length, 0);

  const owner = { ...attacker, id: "usr-victim-d8", phoneVerifiedAt: new Date().toISOString() };
  const ownPortal = await getPromoterPortalData(owner);
  assert.equal(ownPortal.promoters.length, 1, "OTP-verified phone still resolves the promoter");
});

test("D5b: dedupe is per link and event, so a second link's click still counts", async () => {
  const { a, b } = await orgEvents();
  const promoter = await upsertPromoter(
    { organizationId: ORG_ID, promoterType: "INFLUENCER", name: "TwoLinks", email: "twolinks@p.test", referralCode: "TWOLNK5", commissionMode: "FLAT", commissionPercent: 0, commissionFlatInr: 10, holdDays: 0 },
    OWNER
  );
  const linkA = await createReferralLink({ organizationId: ORG_ID, promoterId: promoter.id, eventId: a.id, vanitySlug: `twolinks-a-${crypto.randomBytes(2).toString("hex")}`, placement: "ig_story" }, OWNER);
  const linkB = await createReferralLink({ organizationId: ORG_ID, promoterId: promoter.id, eventId: b.id, vanitySlug: `twolinks-b-${crypto.randomBytes(2).toString("hex")}`, placement: "ig_bio" }, OWNER);
  const visitorToken = `vis_${crypto.randomBytes(6).toString("hex")}`;
  const before = getMemoryStore().referralTouchpoints.length;
  await recordReferralTouchpoint({ code: linkA.vanitySlug!, touchType: "CLICK" }, { visitorToken });
  await recordReferralTouchpoint({ code: linkB.vanitySlug!, touchType: "CLICK" }, { visitorToken });
  await recordReferralTouchpoint({ code: linkB.vanitySlug!, touchType: "CLICK" }, { visitorToken });
  assert.equal(getMemoryStore().referralTouchpoints.length - before, 2);
});

test("Organiser-added promoters get org-scoped portal access from their verified record only", async () => {
  await upsertPromoter(
    { organizationId: ORG_ID, promoterType: "INFLUENCER", name: "Direct Add", email: "direct@p.test", phone: "+919700000077", referralCode: "DIRECT77", commissionMode: "FLAT", commissionPercent: 0, commissionFlatInr: 10, holdDays: 0 },
    OWNER
  );
  const unverified = { id: "usr-direct-unverified", phone: "+919700000077", phoneVerifiedAt: null, status: "ACTIVE" };
  assert.deepEqual(await derivePromoterPortalAccess(unverified), [], "unverified phone proves nothing");
  const suspended = { id: "usr-direct-suspended", phone: "+919700000077", phoneVerifiedAt: new Date().toISOString(), status: "SUSPENDED" };
  assert.deepEqual(await derivePromoterPortalAccess(suspended), []);

  const verified = { id: "usr-direct-verified", phone: "+919700000077", phoneVerifiedAt: new Date().toISOString(), status: "ACTIVE" };
  assert.deepEqual(await derivePromoterPortalAccess(verified), [ORG_ID]);
  const grants = getMemoryStore().roleAssignments.filter((r) => r.userId === verified.id);
  assert.ok(hasPermission(grants, "promoter:portal:read", { organizationId: ORG_ID }));
  assert.ok(!hasPermission(grants, "promoter:portal:read", { organizationId: "org-someone-else" }));
});
