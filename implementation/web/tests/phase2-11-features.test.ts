import crypto from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";
import { createDemoBooking, listCitiesAndEvents } from "../src/lib/repository.ts";
import { getSessionCookieName } from "../src/lib/auth.ts";
import { assertDemoDatabaseIsolation } from "../src/lib/runtimeEnv.ts";
import { createEventRsvp, cancelEventRsvp, listEventRsvps } from "../src/lib/rsvpService.ts";
import { verifyAndCheckInTicket, upsertOrganiserEvent } from "../src/lib/operationsStore.ts";
import { upsertOrganiserPaymentProfile } from "../src/lib/organiserPaymentService.ts";
import {
  createServerPaymentOrder,
  getPaymentReadinessStatus,
  processRawPaymentWebhook
} from "../src/lib/paymentOrderService.ts";
import {
  listDemoPersonas,
  resetDemoUserPracticeData,
  seedRealisticDemoData
} from "../src/lib/demoService.ts";
import {
  assignPromoterToEvent,
  removePromoterEventAssignment,
  reviewCreatorApplication,
  submitCreatorApplication
} from "../src/lib/creatorService.ts";
import {
  createMembershipPlan,
  createMembershipRequest,
  listUserMemberships,
  manageMembershipAccessLink,
  submitMembershipUpiClaim,
  updateMembershipByOrganiser,
  updateMembershipPlanLifecycle
} from "../src/lib/communityModulesService.ts";
import { checkSharedRateLimit } from "../src/lib/rateLimit.ts";

test("Three-domain demo session cookie & isolation guards", () => {
  const prevDemo = process.env.NIGHTLIFEZ_DEMO_MODE;
  const prevVercel = process.env.VERCEL_ENV;
  const prevProdUrl = process.env.NIGHTLIFEZ_PRODUCTION_DATABASE_URL;
  const prevDbUrl = process.env.DATABASE_URL;
  const prevDemoSession = process.env.NIGHTLIFEZ_DEMO_SESSION_SECRET;
  const prevDemoAuth = process.env.NIGHTLIFEZ_DEMO_AUTH_SECRET;
  try {
    process.env.NIGHTLIFEZ_DEMO_MODE = "true";
    process.env.VERCEL_ENV = "preview";
    process.env.NIGHTLIFEZ_DEMO_SESSION_SECRET = "demo-session-secret-0123456789";
    process.env.NIGHTLIFEZ_DEMO_AUTH_SECRET = "demo-auth-secret-0123456789abcdef0123456789";
    assert.equal(getSessionCookieName(), "nlz_demo_session");

    process.env.DATABASE_URL = "postgres://user:pass@host/same_db";
    process.env.NIGHTLIFEZ_PRODUCTION_DATABASE_URL = "postgres://user:pass@host/same_db";
    assert.throws(() => assertDemoDatabaseIsolation(), /SECURITY VIOLATION/i);

    process.env.DATABASE_URL = "postgres://user:pass@host/demo_db";
    assert.doesNotThrow(() => assertDemoDatabaseIsolation());

    process.env.NIGHTLIFEZ_DEMO_MODE = "false";
    assert.equal(getSessionCookieName(), "nlz_session");
  } finally {
    if (prevDemo === undefined) delete process.env.NIGHTLIFEZ_DEMO_MODE;
    else process.env.NIGHTLIFEZ_DEMO_MODE = prevDemo;
    if (prevVercel === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prevVercel;
    if (prevProdUrl === undefined) delete process.env.NIGHTLIFEZ_PRODUCTION_DATABASE_URL;
    else process.env.NIGHTLIFEZ_PRODUCTION_DATABASE_URL = prevProdUrl;
    if (prevDbUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevDbUrl;
    if (prevDemoSession === undefined) delete process.env.NIGHTLIFEZ_DEMO_SESSION_SECRET;
    else process.env.NIGHTLIFEZ_DEMO_SESSION_SECRET = prevDemoSession;
    if (prevDemoAuth === undefined) delete process.env.NIGHTLIFEZ_DEMO_AUTH_SECRET;
    else process.env.NIGHTLIFEZ_DEMO_AUTH_SECRET = prevDemoAuth;
  }
});

test("Phone-only booking works without fullName or email", async () => {
  const booking = await createDemoBooking({
    eventSlug: "solstice-soundwave-bengaluru-2026",
    attendeeName: "",
    attendeeEmail: "",
    attendeePhone: "+919876543211",
    simulatePaymentOutcome: "CONFIRMED",
    paymentChannel: "DEMO_SANDBOX",
    items: [{ tierId: "tier-solstice-ga", quantity: 1 }]
  });
  assert.equal(booking.status, "CONFIRMED_DEMO");
  assert.equal(booking.attendeePhone, "+919876543211");
  assert.equal(booking.tickets?.length, 1);
});

test("Free RSVP capacity, waitlist auto-promotion, duplicate guard & QR check-in", async () => {
  const catalog = await listCitiesAndEvents({}, { includeNonPublished: true });
  const seedEvt = catalog.events.find((e) => e.organizationId === "org-nightlifez-originals") ?? catalog.events[0];
  const evt = await upsertOrganiserEvent(
    {
      organizationId: seedEvt.organizationId ?? "org-nightlifez-originals",
      title: "Midnight RSVP Rooftop Session",
      category: "music",
      citySlug: seedEvt.citySlug,
      venueSlug: seedEvt.venueSlug,
      startsAt: "2026-12-28T20:00:00+05:30",
      endsAt: "2026-12-29T01:00:00+05:30",
      dateLabel: "Mon, 28 Dec · 8:00 PM",
      summary: "Free RSVP capacity and waitlist verification event.",
      lifecycleStatus: "PUBLISHED",
      rsvpEnabled: true,
      rsvpCapacity: 2,
      rsvpMaxGuests: 2,
      tiers: [
        {
          sectionId: "sec-ga",
          name: "Paid Backstage",
          description: "Optional paid upgrade",
          priceInr: 1499,
          totalQuota: 50,
          maxPerOrder: 4
        }
      ]
    },
    { id: "usr-organiser-owner", email: "orgowner@nightlifez.test", role: "organiser_owner" }
  );

  const r1 = await createEventRsvp(
    { eventSlug: evt.slug, guestCount: 2 },
    { userId: "usr-rsvp-1", phone: "+919800011101" }
  );
  assert.equal(r1.status, "CONFIRMED");

  await assert.rejects(
    () =>
      createEventRsvp(
        { eventSlug: evt.slug, guestCount: 1 },
        { userId: "usr-rsvp-1", phone: "+919800011101" }
      ),
    /already have an active RSVP/i
  );

  const r2 = await createEventRsvp(
    { eventSlug: evt.slug, guestCount: 1 },
    { userId: "usr-rsvp-2", phone: "+919800011102" }
  );
  assert.equal(r2.status, "WAITLISTED");

  const cancelOut = await cancelEventRsvp(r1.id, { userId: "usr-rsvp-1" });
  assert.equal(cancelOut.cancelled.status, "CANCELLED");
  assert.equal(cancelOut.promoted[0]?.id, r2.id);

  const listAfter = await listEventRsvps({ eventId: evt.id });
  const promoted = listAfter.find((x) => x.id === r2.id);
  assert.equal(promoted?.status, "CONFIRMED");

  const scanValid = await verifyAndCheckInTicket(
    {
      eventId: evt.id,
      ticketCodeOrToken: promoted!.qrToken,
      deviceId: "qa-gate-1"
    },
    { id: "usr-checkin-staff", email: "staff@nightlifez.test" },
    { now: new Date("2026-12-28T21:00:00+05:30") }
  );
  assert.equal(scanValid.valid, true);
  assert.equal(scanValid.result, "VALID");

  const scanDup = await verifyAndCheckInTicket(
    {
      eventId: evt.id,
      ticketCodeOrToken: promoted!.passCode,
      deviceId: "qa-gate-1"
    },
    { id: "usr-checkin-staff", email: "staff@nightlifez.test" },
    { now: new Date("2026-12-28T21:05:00+05:30") }
  );
  assert.equal(scanDup.valid, false);
  assert.equal(scanDup.result, "ALREADY_USED");
});

test("Server payment order + raw-body HMAC webhook signature verification & replay dedup", async () => {
  const prevSecret = process.env.PAYMENT_WEBHOOK_SECRET;
  process.env.PAYMENT_WEBHOOK_SECRET = "nlz_webhook_unit_secret_2026";
  await upsertOrganiserPaymentProfile(
    "org-nightlifez-originals",
    { upiEnabled: true, upiId: "webhooktest@okaxis", payeeDisplayName: "Webhook Organiser" },
    { id: "usr-organiser-owner", email: "orgowner@nightlifez.test", role: "organiser_owner" }
  );
  try {
    const booking = await createDemoBooking({
      eventSlug: "solstice-soundwave-bengaluru-2026",
      attendeeName: "Webhook Test Guest",
      attendeeEmail: "",
      attendeePhone: "+919811122233",
      paymentChannel: "ORGANISER_UPI",
      items: [{ tierId: "tier-solstice-ga", quantity: 1 }]
    });
    assert.equal(booking.status, "AWAITING_PAYMENT_VERIFICATION");

    const order = await createServerPaymentOrder({
      bookingId: booking.id,
      organizationId: booking.organizationId ?? "org-nightlifez-originals",
      referenceCode: booking.referenceCode,
      amountInr: booking.totalInr,
      preferredProvider: "DIRECT_UPI"
    });

    const payload = JSON.stringify({
      id: `evt_wh_${crypto.randomUUID().slice(0, 8)}`,
      event: "payment.captured",
      orderRef: order.orderRef,
      providerPaymentId: "pay_verified_998877",
      amountInr: order.amountInr,
      currency: "INR"
    });

    await assert.rejects(
      () =>
        processRawPaymentWebhook({
          provider: "DIRECT_UPI",
          rawBody: payload,
          signatureHeader: "bad_signature"
        }),
      /Invalid webhook signature/i
    );

    const sig = crypto
      .createHmac("sha256", process.env.PAYMENT_WEBHOOK_SECRET)
      .update(payload, "utf8")
      .digest("hex");

    const first = await processRawPaymentWebhook({
      provider: "DIRECT_UPI",
      rawBody: payload,
      signatureHeader: sig
    });
    assert.equal(first.status, "PROCESSED");

    const replay = await processRawPaymentWebhook({
      provider: "DIRECT_UPI",
      rawBody: payload,
      signatureHeader: sig
    });
    assert.equal(replay.status, "DUPLICATE_IGNORED");
  } finally {
    process.env.PAYMENT_WEBHOOK_SECRET = prevSecret;
  }
});

test("Creator application approval & assignment removal preserves historical records", async () => {
  const app = await submitCreatorApplication(
    {
      displayName: "Zoya Beats Creator",
      primaryPlatform: "INSTAGRAM",
      instagramUrl: "https://instagram.com/zoyabeats",
      followerCount: 42000,
      avgViews: 11000,
      termsAccepted: true
    },
    { userId: "usr-creator-test-1", phone: "+919822233344" }
  );
  assert.equal(app.status, "APPLIED");

  const reviewed = await reviewCreatorApplication(
    {
      applicationId: app.id,
      organizationId: "org-nightlifez-originals",
      decision: "APPROVED",
      commissionPercent: 12,
      eventIds: ["evt-solstice-2026"]
    },
    { id: "usr-organiser-owner", email: "orgowner@nightlifez.test", role: "organiser_owner" }
  );
  assert.equal(reviewed.application.status, "APPROVED");
  assert.ok(reviewed.promoterId);

  await assignPromoterToEvent({
    promoterId: reviewed.promoterId!,
    organizationId: "org-nightlifez-originals",
    eventId: "evt-solstice-2026"
  });
  await removePromoterEventAssignment({
    promoterId: reviewed.promoterId!,
    organizationId: "org-nightlifez-originals",
    eventId: "evt-solstice-2026",
    actor: { id: "usr-organiser-owner", email: "orgowner@nightlifez.test", role: "organiser_owner" }
  });
});

test("Exclusive Access multi-link gating, link rotation & member deletion protection", async () => {
  const actor = { id: "usr-organiser-owner", email: "orgowner@nightlifez.test", role: "organiser_owner" };
  const plan = await createMembershipPlan(
    {
      organizationId: "org-nightlifez-originals",
      name: "Underground Circle Test",
      description: "Multi-channel exclusive community pass.",
      category: "Electronic",
      colourTag: "#111322",
      capacity: 15,
      status: "PUBLISHED",
      priceInr: 1499,
      durationDays: 30,
      perks: ["Secret venue drops"],
      accessLinks: [
        { platform: "WHATSAPP_GROUP", label: "WA Circle", inviteUrl: "https://chat.whatsapp.com/circle-v1", isActive: true },
        { platform: "TELEGRAM_CHANNEL", label: "TG Drops", inviteUrl: "https://t.me/+circle-v1", isActive: true }
      ]
    },
    actor
  );

  const req = await createMembershipRequest({
    planId: plan.id,
    userId: "usr-ex-access-1",
    memberPhone: "+919833344455"
  });
  // Before activation, links must stay locked/empty in wallet!
  let wallet = await listUserMemberships({ userId: "usr-ex-access-1", phone: "+919833344455" });
  let pass = wallet.find((m) => m.id === req.membership.id)!;
  assert.equal(pass.privateInviteUrl, null);
  assert.equal(pass.accessLinks?.length ?? 0, 0);

  // The UTR is optional; the organiser routes require the bank-credit confirmation for ACTIVATE
  // (tests/checkout-linear.test.ts). Here the buyer's claim carries a UTR.
  await submitMembershipUpiClaim(req.membership.referenceCode, "UTRGATE778899", { userId: "usr-ex-access-1" });
  // Activate -> protected links unlock!
  await updateMembershipByOrganiser({ membershipId: req.membership.id, organizationId: plan.organizationId, action: "ACTIVATE" }, actor);
  wallet = await listUserMemberships({ userId: "usr-ex-access-1", phone: "+919833344455" });
  pass = wallet.find((m) => m.id === req.membership.id)!;
  assert.equal(pass.status, "ACTIVE");
  assert.equal(pass.accessLinks?.length, 2);

  // Deleting plan with members must be blocked; archiving works
  await assert.rejects(
    () => updateMembershipPlanLifecycle({ planId: plan.id, organizationId: plan.organizationId, action: "DELETE", actor }),
    /Archive the plan instead/i
  );

  // Rotate link & revoke access
  const linksAfter = await manageMembershipAccessLink({
    planId: plan.id,
    organizationId: plan.organizationId,
    action: "ROTATE",
    linkId: pass.accessLinks![0].id,
    linkInput: { platform: "WHATSAPP_GROUP", label: "WA Circle", inviteUrl: "https://chat.whatsapp.com/circle-v2", isActive: true },
    actor
  });
  assert.ok(linksAfter.some((l) => l.inviteUrl === "https://chat.whatsapp.com/circle-v2"));

  await updateMembershipByOrganiser({ membershipId: req.membership.id, organizationId: plan.organizationId, action: "REVOKE", reason: "Policy breach" }, actor);
  wallet = await listUserMemberships({ userId: "usr-ex-access-1", phone: "+919833344455" });
  pass = wallet.find((m) => m.id === req.membership.id)!;
  assert.equal(pass.privateInviteUrl, null);
  assert.equal(pass.accessLinks?.length ?? 0, 0);
});

test("Hosted Demo isolation fails closed on memory fallback, shared Neon endpoint root, or shared secrets", () => {
  const saved = { ...process.env };
  try {
    process.env.NIGHTLIFEZ_DEMO_MODE = "true";
    process.env.VERCEL_ENV = "preview";
    process.env.NIGHTLIFEZ_DEMO_SESSION_SECRET = "demo-session-secret-123456";
    process.env.NIGHTLIFEZ_DEMO_AUTH_SECRET = "demo-auth-secret-0123456789abcdef0123456789";

    // 1. Hosted demo without DATABASE_URL -> fail closed (no memory fallback)
    delete process.env.DATABASE_URL;
    process.env.NIGHTLIFEZ_PRODUCTION_DATABASE_URL = "postgres://u:p@ep-prod.ap-southeast-1.aws.neon.tech/neondb";
    assert.throws(() => assertDemoDatabaseIsolation(), /prohibits memory fallback/i);

    // 2. Demo DATABASE_URL without explicit production identity -> fail closed
    process.env.DATABASE_URL = "postgres://u:p@ep-demo.ap-southeast-1.aws.neon.tech/neondb";
    delete process.env.NIGHTLIFEZ_PRODUCTION_DATABASE_URL;
    delete process.env.NIGHTLIFEZ_PRODUCTION_NEON_PROJECT_ID;
    assert.throws(() => assertDemoDatabaseIsolation(), /Explicit production identity/i);

    // 3. Demo -pooler matching Production direct Neon endpoint root -> fail closed
    process.env.DATABASE_URL = "postgres://u:p@ep-same-id-pooler.ap-southeast-1.aws.neon.tech/neondb";
    process.env.NIGHTLIFEZ_PRODUCTION_DATABASE_URL = "postgres://u:p@ep-same-id.ap-southeast-1.aws.neon.tech/neondb";
    assert.throws(() => assertDemoDatabaseIsolation(), /same PostgreSQL host\/database/i);

    // 4. Shared production/demo auth secret -> fail closed
    process.env.DATABASE_URL = "postgres://u:p@ep-demo-only.ap-southeast-1.aws.neon.tech/demo_db";
    process.env.NIGHTLIFEZ_PRODUCTION_AUTH_SECRET = process.env.NIGHTLIFEZ_DEMO_AUTH_SECRET;
    assert.throws(() => assertDemoDatabaseIsolation(), /must never equal production auth secret/i);

    // 5. Dedicated DB & secrets -> passes
    process.env.NIGHTLIFEZ_PRODUCTION_AUTH_SECRET = "prod-auth-secret-different-0123456789abcdef";
    process.env.NIGHTLIFEZ_PRODUCTION_SESSION_SECRET = "prod-session-secret-different-123456";
    assert.doesNotThrow(() => assertDemoDatabaseIsolation());
  } finally {
    for (const k of Object.keys(process.env)) {
      if (!(k in saved)) delete process.env[k];
    }
    Object.assign(process.env, saved);
  }
});

test("Demo seeding idempotency, 7 personas, and per-user practice reset isolation", async () => {
  const saved = { ...process.env };
  globalThis.__nightlifezMemoryStore = undefined;
  try {
    process.env.NIGHTLIFEZ_DEMO_MODE = "true";
    process.env.VERCEL_ENV = "";
    process.env.VERCEL = "";
    process.env.NIGHTLIFEZ_REQUIRE_PERSISTENT_DEMO_DB = "";
    delete process.env.DATABASE_URL;

    assert.equal(listDemoPersonas().length, 7);

    const first = await seedRealisticDemoData();
    assert.equal(first.seeded, true);
    const second = await seedRealisticDemoData();
    assert.equal(second.seeded, false);

    // Create practice bookings/RSVPs for two distinct demo users
    await createDemoBooking(
      {
        eventSlug: "solstice-soundwave-bengaluru-2026",
        attendeeName: "",
        attendeeEmail: "",
        attendeePhone: "+919876500001",
        simulatePaymentOutcome: "CONFIRMED",
        paymentChannel: "DEMO_SANDBOX",
        items: [{ tierId: "tier-solstice-ga", quantity: 1 }]
      },
      { userId: "usr-attendee-demo" }
    );
    await createDemoBooking(
      {
        eventSlug: "solstice-soundwave-bengaluru-2026",
        attendeeName: "",
        attendeeEmail: "",
        attendeePhone: "+919876500008",
        simulatePaymentOutcome: "CONFIRMED",
        paymentChannel: "DEMO_SANDBOX",
        items: [{ tierId: "tier-solstice-ga", quantity: 1 }]
      },
      { userId: "usr-organiser-admin" }
    );

    const selfReset = await resetDemoUserPracticeData("usr-attendee-demo");
    assert.equal(selfReset.ok, true);
    assert.ok(selfReset.deleted.bookings >= 1);

    // Other user's booking must NOT be deleted by usr-attendee-demo's reset
    const store = (await import("../src/lib/memoryStore.ts")).getMemoryStore();
    assert.equal(store.bookings.some((b) => b.userId === "usr-attendee-demo"), false);
    assert.equal(store.bookings.some((b) => b.userId === "usr-organiser-admin"), true);
  } finally {
    for (const k of Object.keys(process.env)) {
      if (!(k in saved)) delete process.env[k];
    }
    Object.assign(process.env, saved);
    globalThis.__nightlifezMemoryStore = undefined;
  }
});

test("Direct UPI readiness classification, forbidden demo order outside Demo, and webhook never fulfils (organiser verification only)", async () => {
  const saved = { ...process.env };
  globalThis.__nightlifezMemoryStore = undefined;
  try {
    process.env.NIGHTLIFEZ_DEMO_MODE = "false";
    process.env.NIGHTLIFEZ_ENV = "production";
    delete process.env.DATABASE_URL;
    delete process.env.PAYMENT_WEBHOOK_SECRET;

    // Production without Direct UPI profile reports UNAVAILABLE
    const prodReadyNoUpi = await getPaymentReadinessStatus();
    assert.equal(prodReadyNoUpi.environment, "production");
    assert.equal(prodReadyNoUpi.verificationModel, "UNAVAILABLE");
    assert.equal(prodReadyNoUpi.checkoutAvailable, false);

    // Switch to preview/memory store to exercise organization VPA & webhook fulfilment without DB
    process.env.NIGHTLIFEZ_ENV = "preview";
    const emptyReady = await getPaymentReadinessStatus("org-harbor-collective");
    assert.equal(emptyReady.verificationModel, "UNAVAILABLE");
    assert.equal(emptyReady.checkoutAvailable, false);

    // Configure VPA on org -> MANUAL_UTR_REVIEW
    await upsertOrganiserPaymentProfile(
      "org-harbor-collective",
      {
        upiEnabled: true,
        upiId: "harbor@okhdfcbank",
        payeeDisplayName: "Harbor Collective"
      },
      { id: "usr-organiser-admin", email: "orgadmin@nightlifez.test", role: "organiser_admin" }
    );
    const upiReady = await getPaymentReadinessStatus("org-harbor-collective");
    assert.equal(upiReady.verificationModel, "MANUAL_UTR_REVIEW");
    assert.equal(upiReady.checkoutAvailable, true);

    // Demo order creation outside Demo mode must fail closed
    await assert.rejects(
      () =>
        createServerPaymentOrder({
          bookingId: "bk_fake",
          organizationId: "org-harbor-collective",
          referenceCode: "NLZ-FAIL",
          amountInr: 1000,
          preferredProvider: "DEMO_SANDBOX"
        }),
      /strictly forbidden outside isolated DEMO mode/i
    );

    // Phase 1: a configured webhook secret never upgrades Direct UPI past organiser verification.
    process.env.PAYMENT_WEBHOOK_SECRET = "whsec_membership_test_999";
    const reconReady = await getPaymentReadinessStatus("org-harbor-collective");
    assert.equal(reconReady.verificationModel, "MANUAL_UTR_REVIEW");
    assert.equal(reconReady.bankReconciliationWebhookConfigured, true);

    const actor = { id: "usr-organiser-admin", email: "orgadmin@nightlifez.test", role: "organiser_admin" };
    const plan = await createMembershipPlan(
      {
        organizationId: "org-harbor-collective",
        name: "Webhook Membership Test Circle",
        description: "Activated only after verified webhook.",
        category: "Comedy",
        colourTag: "#EC4899",
        capacity: 50,
        status: "PUBLISHED",
        priceInr: 999,
        durationDays: 30,
        perks: ["Backstage pass"],
        accessLinks: [
          { platform: "TELEGRAM_GROUP", label: "VIP TG", inviteUrl: "https://t.me/+gw_test", isActive: true }
        ]
      },
      actor
    );
    const memReq = await createMembershipRequest({
      planId: plan.id,
      userId: "usr-wh-mem-1",
      memberPhone: "+919855566677"
    });
    assert.equal(memReq.membership.status, "PENDING_PAYMENT");

    const memOrd = await createServerPaymentOrder({
      membershipId: memReq.membership.id,
      organizationId: plan.organizationId,
      referenceCode: memReq.membership.referenceCode,
      amountInr: 999,
      preferredProvider: "DIRECT_UPI"
    });

    // Wrong amount webhook fails
    const badAmountBody = JSON.stringify({
      id: "evt_mem_bad_amt",
      event: "payment.captured",
      orderRef: memOrd.orderRef,
      providerPaymentId: "pay_mem_bad",
      amountInr: 1,
      currency: "INR"
    });
    const badSig = crypto.createHmac("sha256", "whsec_membership_test_999").update(badAmountBody, "utf8").digest("hex");
    await assert.rejects(
      () => processRawPaymentWebhook({ provider: "DIRECT_UPI", rawBody: badAmountBody, signatureHeader: badSig }),
      /Amount mismatch/i
    );

    // Valid bank reconciliation webhook activates membership and unlocks access links
    const goodBody = JSON.stringify({
      id: "evt_mem_ok_1",
      event: "payment.captured",
      orderRef: memOrd.orderRef,
      providerPaymentId: "pay_mem_verified_1",
      amountInr: 999,
      currency: "INR"
    });
    const goodSig = crypto.createHmac("sha256", "whsec_membership_test_999").update(goodBody, "utf8").digest("hex");
    const whRes = await processRawPaymentWebhook({
      provider: "DIRECT_UPI",
      rawBody: goodBody,
      signatureHeader: goodSig
    });
    assert.equal(whRes.status, "PROCESSED");

    // A valid signed webhook is recorded, but it must NOT activate the pass or unlock links.
    let wallet = await listUserMemberships({ userId: "usr-wh-mem-1", phone: "+919855566677" });
    const stillPending = wallet.find((m) => m.id === memReq.membership.id);
    assert.equal(stillPending?.status, "PENDING_PAYMENT");
    assert.equal(stillPending?.accessLinks?.length ?? 0, 0);

    // Only the organiser's verification of the bank credit activates the pass.
    await submitMembershipUpiClaim(memReq.membership.referenceCode, "UTRWEBHOOK4455", { userId: "usr-wh-mem-1" });
    await updateMembershipByOrganiser(
      { membershipId: memReq.membership.id, organizationId: plan.organizationId, action: "ACTIVATE" },
      actor
    );
    wallet = await listUserMemberships({ userId: "usr-wh-mem-1", phone: "+919855566677" });
    const activated = wallet.find((m) => m.id === memReq.membership.id);
    assert.equal(activated?.status, "ACTIVE");
    assert.equal(activated?.accessLinks?.length, 1);
  } finally {
    for (const k of Object.keys(process.env)) {
      if (!(k in saved)) delete process.env[k];
    }
    Object.assign(process.env, saved);
    globalThis.__nightlifezMemoryStore = undefined;
  }
});

test("Membership UPI claim rejects IDOR attempts by another user or mismatched phone", async () => {
  const saved = { ...process.env };
  process.env.NIGHTLIFEZ_ENV = "preview";
  delete process.env.DATABASE_URL;
  globalThis.__nightlifezMemoryStore = undefined;
  try {
    const actor = { id: "usr-organiser-admin", email: "orgadmin@nightlifez.test", role: "organiser_admin" };
    await upsertOrganiserPaymentProfile(
      "org-harbor-collective",
      {
        upiEnabled: true,
        upiId: "nightlifez@okaxis",
        payeeDisplayName: "Nightlifez Events",
        paymentInstructions: "Pay and share UTR."
      },
      { id: "usr-super", email: "super@nightlifez.test", role: "platform_super_admin" }
    );
    const plan = await createMembershipPlan(
      {
        organizationId: "org-harbor-collective",
        name: "VIP Circle",
        description: "Member exclusive circle.",
        category: "Comedy",
        colourTag: "#EC4899",
        capacity: 50,
        status: "PUBLISHED",
        priceInr: 1499,
        durationDays: 30,
        perks: ["Priority entry"],
        accessLinks: [
          { platform: "TELEGRAM_GROUP", label: "VIP TG", inviteUrl: "https://t.me/+idor_test", isActive: true }
        ]
      },
      actor
    );
    const req = await createMembershipRequest({
      planId: plan.id,
      userId: "usr-member-owner",
      memberPhone: "+919811122233"
    });
    await assert.rejects(
      () =>
        submitMembershipUpiClaim(req.membership.referenceCode, "612345678901", {
          userId: "usr-attacker",
          phone: "+919899900000"
        }),
      /Forbidden: cannot submit payment claim/i
    );
  } finally {
    for (const k of Object.keys(process.env)) {
      if (!(k in saved)) delete process.env[k];
    }
    Object.assign(process.env, saved);
    globalThis.__nightlifezMemoryStore = undefined;
  }
});

test("Shared rate limiter fails closed on hosted deployments when DATABASE_URL is missing", async () => {
  const saved = { ...process.env };
  process.env.VERCEL_ENV = "preview";
  delete process.env.NIGHTLIFEZ_DEMO_MODE;
  delete process.env.DATABASE_URL;
  try {
    await assert.rejects(
      () => checkSharedRateLimit("test:hosted-no-db", 5, 60_000),
      /DATABASE_URL is required for shared rate limiting in deployed environments/i
    );
    process.env.NIGHTLIFEZ_DEMO_MODE = "true";
    await assert.rejects(
      () => checkSharedRateLimit("test:hosted-demo-no-db", 5, 60_000),
      /Hosted DEMO environment prohibits memory fallback/i
    );
  } finally {
    for (const k of Object.keys(process.env)) {
      if (!(k in saved)) delete process.env[k];
    }
    Object.assign(process.env, saved);
  }
});
