import assert from "node:assert/strict";
import test from "node:test";
import {
  CHECKOUT_HOLD_MINUTES,
  CHECKOUT_HOLD_MS,
  findNearestLocation,
  INDIA_LOCATIONS_CATALOG,
  queryLocationDirectory
} from "@nightlifez/shared";
import { getCheckoutView, submitCheckoutPaid } from "../src/lib/checkoutService.ts";
import {
  createMembershipRequest,
  expireStalePassRequests,
  getPassSpotsLeft,
  listUserMemberships
} from "../src/lib/communityModulesService.ts";
import { derivePromoterPortalAccess } from "../src/lib/creatorService.ts";
import { createHostHandoffRedirect, HostHandoffError, redeemHostHandoffToken } from "../src/lib/hostHandoffService.ts";
import { getMemoryStore } from "../src/lib/memoryStore.ts";
import { upsertOrganiserPaymentProfile } from "../src/lib/organiserPaymentService.ts";
import { resolveWorkspaces } from "../src/lib/otpService.ts";
import { createDemoBooking, listCitiesAndEvents } from "../src/lib/repository.ts";

test("checkout hold is strictly 5 minutes and stale-tab submissions after expiry fail closed", async () => {
  assert.equal(CHECKOUT_HOLD_MINUTES, 5);
  assert.equal(CHECKOUT_HOLD_MS, 5 * 60 * 1000);

  const store = getMemoryStore();
  await upsertOrganiserPaymentProfile(
    "org-nightlifez-originals",
    { upiEnabled: true, upiId: "nlz.test@ybl", payeeDisplayName: "Nightlifez" },
    { id: "usr-organiser-owner", email: "organiser@nightlifez.test", role: "organiser_owner" }
  );

  const event = store.events.find((e) => e.slug === "solstice-soundwave-bengaluru-2026")!;
  const tier = event.tiers[0]!;
  const beforeQuota = tier.remainingQuota;

  const booking = await createDemoBooking(
    {
      eventSlug: event.slug,
      attendeeName: "Riya Sen",
      attendeeEmail: "riya@example.com",
      attendeePhone: "+919876500099",
      paymentChannel: "ORGANISER_UPI",
      items: [{ tierId: tier.id, quantity: 1 }]
    },
    { userId: "usr-surgical-1" }
  );

  assert.ok(booking.paymentExpiresAt);
  const deltaMs = Date.parse(booking.paymentExpiresAt!) - Date.now();
  assert.ok(deltaMs > 4 * 60 * 1000 && deltaMs <= 5 * 60 * 1000 + 2000, "New hold must be 5 minutes");
  assert.equal(tier.remainingQuota, beforeQuota - 1);

  // Simulate an older recorded expiry (existing holds keep their recorded expiry, no artificial extension)
  const recordedPast = new Date(Date.now() - 1000).toISOString();
  store.bookings.find((b) => b.id === booking.id)!.paymentExpiresAt = recordedPast;

  // Stale browser tab trying to submit "I've paid" after expiry must be rejected and stock returned
  await assert.rejects(
    () => submitCheckoutPaid("ticket", booking.id, { payerName: "Riya Sen" }, { userId: "usr-surgical-1", phone: "+919876500099" }),
    /expired|no longer be paid/i
  );
  const viewAfter = await getCheckoutView("ticket", booking.id, { userId: "usr-surgical-1", phone: "+919876500099" });
  assert.equal(viewAfter?.view.state, "EXPIRED");
  assert.equal(tier.remainingQuota, beforeQuota, "Expired hold must restore tier quota");
});

test("workspace resolution and host handoff enforce multi-role access, suspension, and role revocation", async () => {
  const store = getMemoryStore();
  const orgMap = new Map(store.organizations.map((o) => [o.id, o.name]));

  // Multi-role: organiser_owner + venue_manager gets organiser, venue-portal, and attendee wallet (/bookings)
  const multi = resolveWorkspaces(
    [
      {
        id: "ra-1",
        userId: "u-multi",
        role: "organiser_owner",
        organizationId: "org-nightlifez-originals",
        venueSlug: null,
        eventId: null,
        grantedBy: null,
        createdAt: new Date().toISOString()
      },
      {
        id: "ra-2",
        userId: "u-multi",
        role: "venue_manager",
        organizationId: "org-nightlifez-originals",
        venueSlug: "skyline-amphitheatre-bengaluru",
        eventId: null,
        grantedBy: null,
        createdAt: new Date().toISOString()
      }
    ],
    orgMap
  );
  assert.ok(multi.workspaces.some((w) => w.path === "/organiser"));
  assert.ok(multi.workspaces.some((w) => w.path === "/venue-portal"));
  assert.ok(multi.workspaces.some((w) => w.path === "/bookings"));

  // Empty roles or attendee-only cannot mint partner/admin handoff
  assert.throws(
    () =>
      createHostHandoffRedirect({
        session: {
          user: {
            id: "u-att",
            email: null,
            fullName: "Att",
            phone: "+919876500001",
            phoneVerifiedAt: new Date().toISOString(),
            preferredCitySlug: "bengaluru",
            favoriteCategories: [],
            status: "ACTIVE",
            createdAt: new Date().toISOString()
          },
          assignments: [],
          roles: [],
          workspaces: []
        },
        targetSurface: "partner",
        targetPath: "/organiser",
        requestHostHeader: "nightlifez.com",
        protocol: "https:"
      }),
    (err: unknown) => err instanceof HostHandoffError && err.status === 403
  );

  // Suspended user cannot mint handoff
  assert.throws(
    () =>
      createHostHandoffRedirect({
        session: {
          user: {
            id: "usr-organiser-owner",
            email: "org@test",
            fullName: "Org",
            phone: "+919876500005",
            phoneVerifiedAt: new Date().toISOString(),
            preferredCitySlug: "bengaluru",
            favoriteCategories: [],
            status: "SUSPENDED",
            createdAt: new Date().toISOString()
          },
          assignments: [],
          roles: ["organiser_owner"],
          workspaces: []
        },
        targetSurface: "partner",
        targetPath: "/organiser",
        requestHostHeader: "nightlifez.com",
        protocol: "https:"
      }),
    (err: unknown) => err instanceof HostHandoffError && err.status === 403
  );

  // Revoked role between token mint and redemption fails closed
  const orgUser = store.users.find((u) => u.id === "usr-organiser-owner")!;
  const prevStatus = orgUser.status;
  orgUser.status = "ACTIVE";
  const handoff = createHostHandoffRedirect({
    session: {
      user: orgUser,
      assignments: store.roleAssignments.filter((r) => r.userId === orgUser.id),
      roles: ["organiser_owner"],
      workspaces: []
    },
    targetSurface: "partner",
    targetPath: "/organiser",
    requestHostHeader: "localhost:3100",
    protocol: "http:"
  });
  const token = new URL(handoff.redirectUrl).searchParams.get("token")!;

  // Revoke all partner roles for orgUser temporarily before redeeming
  const savedRoles = store.roleAssignments.filter((r) => r.userId === orgUser.id);
  store.roleAssignments = store.roleAssignments.filter((r) => r.userId !== orgUser.id);
  try {
    await assert.rejects(
      () => redeemHostHandoffToken({ token, requestHostHeader: "partner.localhost:3100" }),
      (err: unknown) => err instanceof HostHandoffError && err.status === 403
    );
  } finally {
    store.roleAssignments.push(...savedRoles);
    orgUser.status = prevStatus;
  }
});

test("authoritative India city inventory supports broad search and GPS nearest-city lookup", async () => {
  const kochi = queryLocationDirectory(INDIA_LOCATIONS_CATALOG, { q: "Kochi", countryCode: "IN" });
  assert.ok(kochi.items.some((c) => c.name === "Kochi" && c.state === "Kerala"));

  const jaipur = queryLocationDirectory(INDIA_LOCATIONS_CATALOG, { q: "Jaipur", countryCode: "IN" });
  assert.ok(jaipur.items.some((c) => c.name === "Jaipur" && c.state === "Rajasthan"));

  const nearestBlr = findNearestLocation(12.9716, 77.5946, INDIA_LOCATIONS_CATALOG);
  assert.ok(nearestBlr);
  assert.equal(nearestBlr.location.state, "Karnataka");

  assert.equal(findNearestLocation(Number.NaN, 77.5946, INDIA_LOCATIONS_CATALOG), null);

  // Pagination + state-aware search + discovery filtering
  const page1 = queryLocationDirectory(INDIA_LOCATIONS_CATALOG, { countryCode: "IN", limit: 25, offset: 0 });
  const page2 = queryLocationDirectory(INDIA_LOCATIONS_CATALOG, { countryCode: "IN", limit: 25, offset: 25 });
  assert.ok(page1.totalCount > 4000);
  assert.equal(page1.items.length, 25);
  assert.equal(page2.items.length, 25);
  assert.ok(page1.items.every((p1) => !page2.items.some((p2) => p2.slug === p1.slug)));

  const tamilNadu = queryLocationDirectory(INDIA_LOCATIONS_CATALOG, { q: "Tamil Nadu", countryCode: "IN", limit: 50 });
  assert.ok(tamilNadu.items.some((loc) => loc.state === "Tamil Nadu"));

  const blrDiscovery = await listCitiesAndEvents({ city: "bengaluru" });
  assert.ok(blrDiscovery.events.length > 0);
  assert.ok(blrDiscovery.events.every((e) => e.citySlug === "bengaluru"));
});

test("existing ticket holds retain recorded expiry, duplicate submission is idempotent, and expired pass holds restore capacity", async () => {
  const store = getMemoryStore();
  const viewer = { userId: "usr-hold-compat", phone: "+919876511122" };
  await upsertOrganiserPaymentProfile(
    "org-nightlifez-originals",
    { upiEnabled: true, upiId: "nlz.test@ybl", payeeDisplayName: "Nightlifez" },
    { id: "usr-organiser-owner", email: "organiser@nightlifez.test", role: "organiser_owner" }
  );

  // Older hold created under 30-min rule (~22 mins left) must retain its actual recorded expiry
  const event = store.events.find((e) => e.slug === "solstice-soundwave-bengaluru-2026")!;
  const legacyBooking = await createDemoBooking(
    {
      eventSlug: event.slug,
      attendeeName: "Kabir Rao",
      attendeeEmail: "kabir@example.com",
      attendeePhone: viewer.phone,
      paymentChannel: "ORGANISER_UPI",
      items: [{ tierId: event.tiers[0]!.id, quantity: 1 }]
    },
    { userId: viewer.userId }
  );
  const legacyExpiry = new Date(Date.now() + 22 * 60 * 1000).toISOString();
  store.bookings.find((b) => b.id === legacyBooking.id)!.paymentExpiresAt = legacyExpiry;
  const legacyView = await getCheckoutView("ticket", legacyBooking.id, viewer);
  assert.equal(legacyView?.view.state, "PAY");
  assert.equal(legacyView?.view.holdExpiresAt, legacyExpiry);

  // Idempotent duplicate submission after transitioning to WAITING
  const utrRef = `UTRCOMPAT${Date.now().toString().slice(-6)}`;
  const paid1 = await submitCheckoutPaid("ticket", legacyBooking.id, { payerName: "Kabir Rao", utr: utrRef }, viewer);
  assert.equal(paid1.state, "WAITING");
  const paid2 = await submitCheckoutPaid("ticket", legacyBooking.id, { payerName: "Kabir Rao", utr: utrRef }, viewer);
  assert.equal(paid2.state, "WAITING");

  // Exclusive Access pass 5-minute hold expiry + capacity restoration
  const planId = `pln_cap_${Date.now()}`;
  store.membershipPlans.push({
    id: planId,
    organizationId: "org-nightlifez-originals",
    slug: `cap-test-${Date.now()}`,
    name: "Backstage Circle",
    description: "Limited backstage pass",
    priceInr: 1499,
    durationDays: 30,
    category: "Nightlife",
    colourTag: "violet",
    perks: ["Backstage"],
    capacity: 1,
    isActive: true,
    status: "PUBLISHED",
    privateInviteUrl: "https://chat.whatsapp.com/backstage-secret",
    createdAt: new Date().toISOString()
  });

  const spotsBefore = await getPassSpotsLeft(planId);
  assert.equal(spotsBefore?.spotsLeft, 1);

  const req = await createMembershipRequest({
    planId,
    userId: viewer.userId,
    memberName: "Kabir Rao",
    memberEmail: "kabir@example.com",
    memberPhone: viewer.phone
  });
  const passView = await getCheckoutView("pass", req.membership.id, viewer);
  assert.equal(passView?.view.state, "PAY");
  assert.ok(passView?.view.holdExpiresAt);
  const passDelta = Date.parse(passView!.view.holdExpiresAt!) - Date.now();
  assert.ok(passDelta > 4 * 60 * 1000 && passDelta <= 5 * 60 * 1000 + 2000, "New pass hold must be 5 minutes");
  assert.equal((await getPassSpotsLeft(planId))?.spotsLeft, 0);

  // Backdate pass creation past 5-minute hold
  store.memberships.find((m) => m.id === req.membership.id)!.createdAt = new Date(
    Date.now() - CHECKOUT_HOLD_MS - 5000
  ).toISOString();
  await assert.rejects(
    () => submitCheckoutPaid("pass", req.membership.id, { payerName: "Kabir Rao" }, viewer),
    /expired|no longer be paid/i
  );
  assert.equal((await getPassSpotsLeft(planId))?.spotsLeft, 1, "Expired pass hold must restore spot capacity");
  assert.equal(await expireStalePassRequests(), 0, "Already expired by cleanup");
});

test("membership security covers all 5 statuses, invite gating, organiser accuracy, and cross-user isolation", async () => {
  const store = getMemoryStore();
  const suffix = Date.now().toString();
  const planId = `pln_sec_${suffix}`;
  const owner = { userId: `usr-mem-owner-${suffix}`, phone: "+919876543210" };
  const otherUser = { userId: `usr-mem-other-${suffix}`, phone: "+919800011122" };
  const secretInvite = "https://t.me/+exclusive-audit-invite";

  store.membershipPlans.push({
    id: planId,
    organizationId: "org-nightlifez-originals",
    slug: `sec-plan-${suffix}`,
    name: "VIP Audit Club",
    description: "Audit pass",
    priceInr: 999,
    durationDays: 30,
    category: "Music",
    colourTag: "violet",
    perks: ["Priority entry"],
    capacity: 50,
    isActive: true,
    status: "PUBLISHED",
    privateInviteUrl: secretInvite,
    createdAt: new Date().toISOString()
  });

  const now = Date.now();
  store.memberships.push(
    {
      id: `mem_act_${suffix}`,
      planId,
      organizationId: "org-nightlifez-originals",
      userId: owner.userId,
      referenceCode: `NLZ-M-ACT-${suffix}`,
      passCode: `PASS-ACT-${suffix}`,
      memberName: "Owner",
      memberEmail: "owner@example.com",
      memberPhone: owner.phone,
      status: "ACTIVE",
      upiTxRef: null,
      reminderSentAt: null,
      startsAt: new Date(now - 86_400_000).toISOString(),
      expiresAt: new Date(now + 10 * 86_400_000).toISOString(),
      createdAt: new Date(now - 86_400_000).toISOString()
    },
    {
      id: `mem_pend_${suffix}`,
      planId,
      organizationId: "org-nightlifez-originals",
      userId: owner.userId,
      referenceCode: `NLZ-M-PEND-${suffix}`,
      passCode: null,
      memberName: "Owner",
      memberEmail: "owner@example.com",
      memberPhone: owner.phone,
      status: "AWAITING_VERIFICATION",
      upiTxRef: null,
      reminderSentAt: null,
      startsAt: null,
      expiresAt: null,
      createdAt: new Date(now).toISOString()
    },
    {
      id: `mem_exp_${suffix}`,
      planId,
      organizationId: "org-nightlifez-originals",
      userId: owner.userId,
      referenceCode: `NLZ-M-EXP-${suffix}`,
      passCode: `PASS-EXP-${suffix}`,
      memberName: "Owner",
      memberEmail: "owner@example.com",
      memberPhone: owner.phone,
      status: "ACTIVE",
      upiTxRef: null,
      reminderSentAt: null,
      startsAt: new Date(now - 40 * 86_400_000).toISOString(),
      expiresAt: new Date(now - 86_400_000).toISOString(),
      createdAt: new Date(now - 40 * 86_400_000).toISOString()
    },
    {
      id: `mem_rej_${suffix}`,
      planId,
      organizationId: "org-nightlifez-originals",
      userId: owner.userId,
      referenceCode: `NLZ-M-REJ-${suffix}`,
      passCode: null,
      memberName: "Owner",
      memberEmail: "owner@example.com",
      memberPhone: owner.phone,
      status: "REJECTED",
      upiTxRef: null,
      reminderSentAt: null,
      startsAt: null,
      expiresAt: null,
      paymentRejectionReason: "UTR mismatch",
      createdAt: new Date(now - 10_000).toISOString()
    },
    {
      id: `mem_rev_${suffix}`,
      planId,
      organizationId: "org-nightlifez-originals",
      userId: owner.userId,
      referenceCode: `NLZ-M-REV-${suffix}`,
      passCode: `PASS-REV-${suffix}`,
      memberName: "Owner",
      memberEmail: "owner@example.com",
      memberPhone: owner.phone,
      status: "ACTIVE",
      upiTxRef: null,
      reminderSentAt: null,
      startsAt: null,
      expiresAt: null,
      revokedAt: new Date(now - 5_000).toISOString(),
      revokedReason: "Policy breach",
      createdAt: new Date(now - 20_000).toISOString()
    }
  );

  const ownerList = await listUserMemberships(owner);
  const byId = new Map(ownerList.map((m) => [m.id, m]));

  const active = byId.get(`mem_act_${suffix}`)!;
  assert.equal(active.status, "ACTIVE");
  assert.equal(active.privateInviteUrl, secretInvite);
  assert.equal(active.organizationName, "NIGHTLIFEZ Originals");

  const pending = byId.get(`mem_pend_${suffix}`)!;
  assert.equal(pending.status, "AWAITING_VERIFICATION");
  assert.equal(pending.privateInviteUrl, null);
  assert.deepEqual(pending.accessLinks, []);

  const expired = byId.get(`mem_exp_${suffix}`)!;
  assert.equal(expired.status, "EXPIRED");
  assert.equal(expired.privateInviteUrl, null);
  assert.deepEqual(expired.accessLinks, []);

  const rejected = byId.get(`mem_rej_${suffix}`)!;
  assert.equal(rejected.status, "REJECTED");
  assert.equal(rejected.privateInviteUrl, null);
  assert.deepEqual(rejected.accessLinks, []);

  const historicalRevoked = byId.get(`mem_rev_${suffix}`)!;
  assert.equal(historicalRevoked.status, "REJECTED");
  assert.equal(historicalRevoked.privateInviteUrl, null);
  assert.deepEqual(historicalRevoked.accessLinks, []);

  // Cross-user isolation
  const otherList = await listUserMemberships(otherUser);
  assert.equal(otherList.filter((m) => m.planId === planId).length, 0);
  assert.equal(await getCheckoutView("pass", active.id, otherUser), null);
});

test("workspace security covers all role workspaces, host handoff domains, and expired handoff tokens", async () => {
  const store = getMemoryStore();
  const orgMap = new Map(store.organizations.map((o) => [o.id, o.name]));
  const baseAssignment = {
    userId: "u-matrix",
    organizationId: "org-nightlifez-originals",
    venueSlug: "skyline-amphitheatre-bengaluru",
    eventId: "evt_1",
    grantedBy: null,
    createdAt: new Date().toISOString()
  };

  const rolesToCheck = [
    { role: "attendee" as const, expectedPath: "/bookings" },
    { role: "organiser_owner" as const, expectedPath: "/organiser" },
    { role: "organiser_admin" as const, expectedPath: "/organiser" },
    { role: "event_manager" as const, expectedPath: "/organiser" },
    { role: "promoter_partner" as const, expectedPath: "/promoter" },
    { role: "venue_manager" as const, expectedPath: "/venue-portal" },
    { role: "checkin_staff" as const, expectedPath: "/staff" }
  ];

  for (const { role, expectedPath } of rolesToCheck) {
    const res = resolveWorkspaces(
      role === "attendee" ? [] : [{ id: `ra-${role}`, role, ...baseAssignment }],
      orgMap
    );
    assert.ok(
      res.workspaces.some((w) => w.path === expectedPath),
      `Role ${role} must include workspace ${expectedPath}`
    );
  }

  // Host handoff for authorised partner & admin domains
  const orgOwner = store.users.find((u) => u.id === "usr-organiser-owner")!;
  const orgOwnerPrev = orgOwner.status;
  orgOwner.status = "ACTIVE";
  const partnerRedirect = createHostHandoffRedirect({
    session: {
      user: orgOwner,
      assignments: store.roleAssignments.filter((r) => r.userId === orgOwner.id),
      roles: ["organiser_owner"],
      workspaces: []
    },
    targetSurface: "partner",
    targetPath: "/organiser",
    requestHostHeader: "nightlifez.com",
    protocol: "https:"
  });
  const partnerUrl = new URL(partnerRedirect.redirectUrl);
  assert.equal(partnerUrl.host, "partner.nightlifez.com");
  assert.equal(partnerUrl.pathname, "/api/auth/host-handoff");

  // Expired handoff token fails closed (TTL is 60s)
  const token = partnerUrl.searchParams.get("token")!;
  const realNow = Date.now;
  try {
    Date.now = () => realNow() + 120_000;
    await assert.rejects(
      () => redeemHostHandoffToken({ token, requestHostHeader: "partner.nightlifez.com" }),
      (err: unknown) => err instanceof HostHandoffError && (err.status === 401 || err.status === 403)
    );
  } finally {
    Date.now = realNow;
    orgOwner.status = orgOwnerPrev;
  }

  // Directly-added active promoter derives portal access on active account
  const directUser = {
    id: `usr-direct-prm-${Date.now()}`,
    phone: "+919876501234",
    phoneVerifiedAt: new Date().toISOString(),
    status: "ACTIVE"
  };
  store.promoters.push({
    id: `prm_dir_${Date.now()}`,
    organizationId: "org-nightlifez-originals",
    eventId: null,
    userId: directUser.id,
    promoterType: "INDEPENDENT",
    name: "Direct Promoter",
    email: "direct@example.com",
    phone: directUser.phone,
    handle: "@direct",
    referralCode: `DIR${Date.now().toString().slice(-5)}`,
    commissionMode: "PERCENTAGE",
    commissionPercent: 10,
    commissionFlatInr: 0,
    tierRates: [],
    bonusRules: [],
    minSalesTarget: null,
    commissionCapInr: null,
    holdDays: 7,
    status: "ACTIVE",
    agreementSummary: null,
    notes: null,
    isActive: true,
    createdAt: new Date().toISOString()
  });
  const derivedOrgs = await derivePromoterPortalAccess(directUser);
  assert.deepEqual(derivedOrgs, ["org-nightlifez-originals"]);
});
