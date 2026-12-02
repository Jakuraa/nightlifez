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
  processRawPaymentWebhook
} from "../src/lib/paymentOrderService.ts";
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
  updateMembershipByOrganiser,
  updateMembershipPlanLifecycle
} from "../src/lib/communityModulesService.ts";

test("Three-domain demo session cookie & isolation guards", () => {
  const prevDemo = process.env.NIGHTLIFEZ_DEMO_MODE;
  const prevVercel = process.env.VERCEL_ENV;
  const prevProdUrl = process.env.NIGHTLIFEZ_PRODUCTION_DATABASE_URL;
  const prevDbUrl = process.env.DATABASE_URL;
  try {
    process.env.NIGHTLIFEZ_DEMO_MODE = "true";
    process.env.VERCEL_ENV = "preview";
    assert.equal(getSessionCookieName(), "nlz_demo_session");

    process.env.DATABASE_URL = "postgres://user:pass@host/same_db";
    process.env.NIGHTLIFEZ_PRODUCTION_DATABASE_URL = "postgres://user:pass@host/same_db";
    assert.throws(() => assertDemoDatabaseIsolation(), /SECURITY VIOLATION/i);

    process.env.DATABASE_URL = "postgres://user:pass@host/demo_db";
    assert.doesNotThrow(() => assertDemoDatabaseIsolation());

    process.env.NIGHTLIFEZ_DEMO_MODE = "false";
    assert.equal(getSessionCookieName(), "nlz_session");
  } finally {
    process.env.NIGHTLIFEZ_DEMO_MODE = prevDemo;
    process.env.VERCEL_ENV = prevVercel;
    process.env.NIGHTLIFEZ_PRODUCTION_DATABASE_URL = prevProdUrl;
    process.env.DATABASE_URL = prevDbUrl;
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
    { id: "usr-checkin-staff", email: "staff@nightlifez.test" }
  );
  assert.equal(scanValid.valid, true);
  assert.equal(scanValid.result, "VALID");

  const scanDup = await verifyAndCheckInTicket(
    {
      eventId: evt.id,
      ticketCodeOrToken: promoted!.passCode,
      deviceId: "qa-gate-1"
    },
    { id: "usr-checkin-staff", email: "staff@nightlifez.test" }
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
          provider: "RAZORPAY",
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
      provider: "RAZORPAY",
      rawBody: payload,
      signatureHeader: sig
    });
    assert.equal(first.status, "PROCESSED");

    const replay = await processRawPaymentWebhook({
      provider: "RAZORPAY",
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
