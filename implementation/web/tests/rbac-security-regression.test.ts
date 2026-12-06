import assert from "node:assert/strict";
import test from "node:test";
import {
  ALL_ROLES,
  assignmentMatchesScope,
  hasPermission,
  ROLE_PERMISSIONS,
  SYNTHETIC_QA_IDENTITIES
} from "../../shared/src/index.ts";
import { assertAuthorized } from "../src/lib/auth.ts";
import {
  assignRoleToUser,
  getSessionByToken,
  revokeRoleFromUser,
  signOutAllUserSessions,
  updateUserProfile
} from "../src/lib/authStore.ts";
import { getMemoryStore } from "../src/lib/memoryStore.ts";
import { inviteStaffMember, moderateTarget, upsertOrganiserEvent } from "../src/lib/operationsStore.ts";
import {
  submitAttendeeUpiClaim,
  upsertOrganiserPaymentProfile
} from "../src/lib/organiserPaymentService.ts";
import {
  matchesInitialAdminPhone,
  requestOtpChallenge,
  verifyOtpChallenge
} from "../src/lib/otpService.ts";
import { createDemoBooking, createRefundRequest, listCitiesAndEvents } from "../src/lib/repository.ts";
import { completeApprovedBookingPayment, decideBookingApproval } from "../src/lib/sellerGuestService.ts";

test("empty-string scope fields fail closed instead of bypassing tenant isolation", () => {
  const orgOwnerAssignment = {
    role: "organiser_owner" as const,
    organizationId: "org-nightlifez-originals",
    venueSlug: null,
    eventId: null
  };

  assert.equal(assignmentMatchesScope(orgOwnerAssignment, { organizationId: "" }), false);
  assert.equal(assignmentMatchesScope(orgOwnerAssignment, { venueSlug: "" }), false);
  assert.equal(assignmentMatchesScope(orgOwnerAssignment, { eventId: "" }), false);
  assert.equal(
    hasPermission([orgOwnerAssignment], "org:events:write", { organizationId: "" }),
    false
  );
});

test("event_manager with eventId scope is restricted to assigned event within same organization", () => {
  const eventMgr = SYNTHETIC_QA_IDENTITIES.find((q) => q.id === "usr-event-manager")!;
  assert.ok(eventMgr);
  const assignments = eventMgr.roles.map((r) => ({
    ...r,
    userId: eventMgr.id,
    grantedBy: "usr-super-admin",
    createdAt: new Date().toISOString()
  }));

  // Allowed on assigned event
  assert.equal(
    hasPermission(assignments, "org:guests:manage", {
      organizationId: "org-nightlifez-originals",
      eventId: "evt-solstice-2026"
    }),
    true
  );

  // Blocked on sibling event in same org
  assert.equal(
    hasPermission(assignments, "org:guests:manage", {
      organizationId: "org-nightlifez-originals",
      eventId: "evt-southern-cipher-2026"
    }),
    false
  );

  // Blocked on payment profile, staff invites, and settlements
  assert.equal(
    hasPermission(assignments, "org:payments:manage", {
      organizationId: "org-nightlifez-originals"
    }),
    false
  );
  assert.equal(
    hasPermission(assignments, "org:staff:invite", {
      organizationId: "org-nightlifez-originals"
    }),
    false
  );
  assert.equal(
    hasPermission(assignments, "org:settlements:read", {
      organizationId: "org-nightlifez-originals"
    }),
    false
  );
});

test("platform roles are strictly separated and cannot cross privilege boundaries", () => {
  for (const role of ALL_ROLES) {
    assert.ok(ROLE_PERMISSIONS[role] !== undefined, `Missing ROLE_PERMISSIONS entry for ${role}`);
  }

  const supportPerms = ROLE_PERMISSIONS.support_agent;
  assert.equal(supportPerms.includes("platform:roles:manage"), false);
  assert.equal(supportPerms.includes("platform:ledger:read"), false);
  assert.equal(supportPerms.includes("platform:settlements:operate"), false);
  assert.equal(supportPerms.includes("platform:flags:manage"), false);
  assert.equal(supportPerms.includes("platform:users:manage"), false);

  const financePerms = ROLE_PERMISSIONS.finance_ops;
  assert.equal(financePerms.includes("platform:roles:manage"), false);
  assert.equal(financePerms.includes("platform:support:manage"), false);
  assert.equal(financePerms.includes("platform:flags:manage"), false);
  assert.equal(financePerms.includes("platform:users:manage"), false);

  const opsPerms = ROLE_PERMISSIONS.platform_operations;
  assert.equal(opsPerms.includes("platform:roles:manage"), false);
  assert.equal(opsPerms.includes("platform:ledger:read"), false);
  assert.equal(opsPerms.includes("platform:settlements:operate"), false);
  assert.equal(opsPerms.includes("platform:refunds:operate"), false);
});

test("matchesInitialAdminPhone safely handles quotes/newlines and rejects synthetic QA phones", () => {
  assert.equal(
    matchesInitialAdminPhone("+917667602907", "production", '"+917667602907\\n"'),
    true
  );
  assert.equal(
    matchesInitialAdminPhone("+917667602907", "production", " +91 76676 02907 "),
    true
  );
  assert.equal(
    matchesInitialAdminPhone("+917667602907", "preview", "+917667602907"),
    false
  );
  assert.equal(
    matchesInitialAdminPhone("+919876500002", "production", "+919876500002"),
    false
  );
});

test("cross-org event update hijack and cross-org staff invitation are blocked", async () => {
  const actor = { id: "usr-organiser-admin", email: "orgadmin@nightlifez.test", role: "organiser_admin" };
  await assert.rejects(
    () =>
      upsertOrganiserEvent(
        {
          id: "evt-solstice-2026", // belongs to org-nightlifez-originals
          organizationId: "org-harbor-collective", // attacker's org
          title: "Hijacked Event",
          category: "concerts",
          citySlug: "bengaluru",
          venueSlug: "skyline-amphitheatre-bengaluru",
          startsAt: "2026-12-26T19:00:00+05:30",
          endsAt: "2026-12-26T23:00:00+05:30",
          dateLabel: "Sat, 26 Dec",
          summary: "Attempted cross-org overwrite.",
          tiers: [
            {
              sectionId: "sec-ga",
              name: "GA",
              description: "Entry",
              priceInr: 100,
              totalQuota: 10,
              maxPerOrder: 2
            }
          ]
        },
        actor
      ),
    /Forbidden: event belongs to another organization/i
  );

  await assert.rejects(
    () =>
      inviteStaffMember(
        {
          email: "cross@nightlifez.test",
          role: "checkin_staff",
          organizationId: "org-harbor-collective",
          eventId: "evt-solstice-2026" // belongs to org-nightlifez-originals
        },
        actor
      ),
    /Event does not belong to the specified organization/i
  );
});

test("role assignment is idempotent, revocation prevents removing last super admin, and logout-all revokes all sessions", async () => {
  const adminReq = await requestOtpChallenge({ phone: "+919876500002", countryCode: "+91" }, "10.9.0.1");
  const s1 = await verifyOtpChallenge({ challengeId: adminReq.challengeId, code: adminReq.previewSyntheticOtp! });
  const adminReq2 = await requestOtpChallenge({ phone: "+919876500002", countryCode: "+91" }, "10.9.0.2");
  const s2 = await verifyOtpChallenge({ challengeId: adminReq2.challengeId, code: adminReq2.previewSyntheticOtp! });

  assert.ok((await getSessionByToken(s1.token)).user);
  assert.ok((await getSessionByToken(s2.token)).user);

  // Assign and idempotently re-assign role to attendee
  const assigned1 = await assignRoleToUser(
    { userId: "usr-attendee-demo", role: "support_agent" },
    s1.user!
  );
  const assigned2 = await assignRoleToUser(
    { userId: "usr-attendee-demo", role: "support_agent" },
    s1.user!
  );
  assert.equal(assigned1.id, assigned2.id);

  const revoked = await revokeRoleFromUser(assigned1.id, s1.user!);
  assert.equal(revoked.id, assigned1.id);

  // Cannot revoke last active platform_super_admin
  await assert.rejects(
    () => revokeRoleFromUser("ra-adm-1", s1.user!),
    /last active platform_super_admin/i
  );

  // Cannot self-suspend or suspend last active platform_super_admin in memory store
  await assert.rejects(
    () =>
      moderateTarget(
        { targetType: "user", targetId: s1.user!.id, decision: "SUSPEND" },
        { id: s1.user!.id, email: s1.user!.email, role: "platform_super_admin" }
      ),
    /own account/i
  );
  await assert.rejects(
    () =>
      moderateTarget(
        { targetType: "user", targetId: s1.user!.id, decision: "SUSPEND" },
        { id: "usr-support-agent", email: "support@nightlifez.test", role: "platform_super_admin" }
      ),
    /last active platform_super_admin/i
  );

  // Logout all sessions revokes both s1 and s2
  const count = await signOutAllUserSessions(s1.user!.id);
  assert.ok(count >= 2);
  assert.equal((await getSessionByToken(s1.token)).user, null);
  assert.equal((await getSessionByToken(s2.token)).user, null);
});

test("UPI claim: blank UTR is allowed (optional), malformed/duplicate UTRs are rejected, and production blocks demo approval auto-confirm", async () => {
  const { events } = await listCitiesAndEvents({}, { includeNonPublished: true });
  const event = events.find((e) => e.id === "evt-solstice-2026")!;
  const orgId = event.organizationId!;
  const orgOwnerActor = { id: "usr-organiser-owner", email: "organiser@nightlifez.test", role: "organiser_owner" };

  try {
    await upsertOrganiserPaymentProfile(
      orgId,
      { upiEnabled: true, upiId: "utr.guard@okicici", payeeDisplayName: "UTR Guard Club" },
      orgOwnerActor
    );

    const b1 = await createDemoBooking(
      {
        eventSlug: event.slug,
        attendeeName: "UTR User 1",
        attendeeEmail: "utr1@nightlifez.test",
        items: [{ tierId: event.tiers[0]!.id, quantity: 1 }],
        paymentChannel: "ORGANISER_UPI",
        idempotencyKey: `utr-1-${Date.now()}`
      },
      { userId: "usr_utr_1" }
    );
    const b2 = await createDemoBooking(
      {
        eventSlug: event.slug,
        attendeeName: "UTR User 2",
        attendeeEmail: "utr2@nightlifez.test",
        items: [{ tierId: event.tiers[0]!.id, quantity: 1 }],
        paymentChannel: "ORGANISER_UPI",
        idempotencyKey: `utr-2-${Date.now()}`
      },
      { userId: "usr_utr_2" }
    );

    // A blank UTR is not an error (it is optional), and the claim confirms nothing.
    const b3 = await createDemoBooking(
      {
        eventSlug: event.slug,
        attendeeName: "UTR User 3",
        attendeeEmail: "utr3@nightlifez.test",
        items: [{ tierId: event.tiers[0]!.id, quantity: 1 }],
        paymentChannel: "ORGANISER_UPI",
        idempotencyKey: `utr-3-${Date.now()}`
      },
      { userId: "usr_utr_3" }
    );
    const blank = await submitAttendeeUpiClaim(b3.id, { claimedPaid: true, transactionRef: "" }, "usr_utr_3");
    assert.equal(blank.status, "AWAITING_PAYMENT_VERIFICATION");
    // Malformed UTR rejected
    await assert.rejects(
      () => submitAttendeeUpiClaim(b1.id, { claimedPaid: true, transactionRef: "bad!@" }, "usr_utr_1"),
      /valid 6–64 character/i
    );

    // Valid UTR accepted on b1
    const sharedUtr = `UTRREG${Date.now()}`;
    await submitAttendeeUpiClaim(b1.id, { claimedPaid: true, transactionRef: sharedUtr }, "usr_utr_1");

    // Duplicate UTR rejected on b2
    await assert.rejects(
      () => submitAttendeeUpiClaim(b2.id, { claimedPaid: true, transactionRef: sharedUtr }, "usr_utr_2"),
      /Duplicate UTR/i
    );
  } finally {
    await upsertOrganiserPaymentProfile(
      orgId,
      { upiEnabled: false, upiId: null, payeeDisplayName: null, paymentInstructions: null },
      orgOwnerActor
    );
  }

  // Updating phone clears phoneVerifiedAt
  const attReq = await requestOtpChallenge({ phone: "+919876500001", countryCode: "+91" }, "10.9.0.5");
  const attSes = await verifyOtpChallenge({ challengeId: attReq.challengeId, code: attReq.previewSyntheticOtp! });
  assert.ok(attSes.user?.phoneVerifiedAt);
  const updated = await updateUserProfile(attSes.user!.id, { phone: "+919999900123" });
  assert.equal(updated.phoneVerifiedAt, null);
  // Restore synthetic phone
  await updateUserProfile(attSes.user!.id, { phone: "+919876500001" });
  getMemoryStore().users.find((u) => u.id === attSes.user!.id)!.phoneVerifiedAt = new Date().toISOString();

  // Production blocks completeApprovedBookingPayment demo auto-confirm
  const prevVercelEnv = process.env.VERCEL_ENV;
  process.env.VERCEL_ENV = "production";
  try {
    await assert.rejects(
      () => completeApprovedBookingPayment("apv_any_token"),
      /disabled in production/i
    );
  } finally {
    if (prevVercelEnv === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prevVercelEnv;
  }

  // Unauthenticated createRefundRequest on owned booking fails
  const ownedBooking = await createDemoBooking(
    {
      eventSlug: "southern-cipher-live-coimbatore-2026",
      attendeeName: "Owned Buyer",
      attendeeEmail: "owned@nightlifez.test",
      items: [{ tierId: "tier-indie-ga", quantity: 1 }]
    },
    { userId: "usr-attendee-demo" }
  );
  await assert.rejects(
    () => createRefundRequest({ bookingId: ownedBooking.id, reason: "Cannot attend event" }, null),
    /own booking/i
  );
});
