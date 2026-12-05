import assert from "node:assert/strict";
import test from "node:test";
import {
  createMembershipPlan,
  createMembershipRequest,
  createPromoter,
  createTripBookingRequest,
  createTripListing,
  listOrganiserPromoters,
  lookupMembershipAccess,
  recordPromoterPayout,
  submitMembershipUpiClaim,
  submitTripAdvanceUpiClaim,
  updateMembershipByOrganiser,
  updateTripBookingByOrganiser
} from "../src/lib/communityModulesService.ts";
import {
  createUpiClaimToken,
  submitAttendeeUpiClaim,
  upsertOrganiserPaymentProfile,
  verifyOrganiserUpiPayment
} from "../src/lib/organiserPaymentService.ts";
import { createDemoBooking } from "../src/lib/repository.ts";

const ORG_ID = "org-nightlifez-originals";
const ACTOR = { id: "usr-organiser-owner", email: "organiser@nightlifez.test", role: "organiser_owner" };

test("promoter referral tracking enforces real paid gate, computes commission, and validates payout", async () => {
  await upsertOrganiserPaymentProfile(
    ORG_ID,
    {
      upiEnabled: true,
      upiId: "nightlifez@okaxis",
      payeeDisplayName: "Nightlifez Originals",
      paymentInstructions: "Pay via UPI and share UTR."
    },
    ACTOR
  );

  try {
    const promoter = await createPromoter(
      {
        organizationId: ORG_ID,
        name: "Arjun Kapoor",
        email: "arjun@promoter.test",
        referralCode: "ARJUN15",
        commissionPercent: 10,
        commissionFlatInr: 0,
        holdDays: 0
      },
      ACTOR
    );

    // Demo sandbox bookings MUST never accrue payable promoter commission.
    await createDemoBooking({
      eventSlug: "solstice-soundwave-bengaluru-2026",
      attendeeName: "Sandbox Guest",
      attendeeEmail: "sandboxguest@nightlifez.test",
      referralCode: "ARJUN15",
      paymentChannel: "DEMO_SANDBOX",
      items: [{ tierId: "tier-solstice-ga", quantity: 1 }]
    });

    const afterSandbox = await listOrganiserPromoters(ORG_ID);
    const sandboxPromoter = afterSandbox.promoters.find((p) => p.id === promoter.id);
    assert.ok(sandboxPromoter);
    assert.equal(sandboxPromoter.earnedCommissionInr ?? 0, 0);

    // Real verified Direct UPI booking MUST accrue payable commission after organiser verification.
    const realBooking = await createDemoBooking({
      eventSlug: "solstice-soundwave-bengaluru-2026",
      attendeeName: "Referred Guest",
      attendeeEmail: "refguest@nightlifez.test",
      referralCode: "ARJUN15",
      paymentChannel: "ORGANISER_UPI",
      items: [{ tierId: "tier-solstice-ga", quantity: 1 }]
    });

    await submitAttendeeUpiClaim(
      realBooking.id,
      {
        claimedPaid: true,
        transactionRef: "UTR411223344556",
        claimToken: createUpiClaimToken(realBooking.id, realBooking.referenceCode)
      },
      null
    );

    await verifyOrganiserUpiPayment(
      realBooking.id,
      {
        decision: "APPROVE",
        expectedAmountInr: realBooking.totalInr
      },
      ACTOR
    );

    const { promoters } = await listOrganiserPromoters(ORG_ID);
    const found = promoters.find((p) => p.id === promoter.id);
    assert.ok(found);
    assert.equal(found.referredBookings, 1);
    assert.ok((found.earnedCommissionInr ?? 0) > 0);
    assert.ok((found.availableCommissionInr ?? 0) >= 100);

    const payout = await recordPromoterPayout(
      {
        promoterId: promoter.id,
        organizationId: ORG_ID,
        amountInr: 100,
        paymentRef: "UTR9988776655"
      },
      ACTOR
    );
    assert.equal(payout.amountInr, 100);

    // Over-payout above payable balance and duplicate paymentRef must both fail closed.
    await assert.rejects(
      () =>
        recordPromoterPayout(
          {
            promoterId: promoter.id,
            organizationId: ORG_ID,
            amountInr: 100,
            paymentRef: "UTR9988776655"
          },
          ACTOR
        ),
      /duplicate|already|exceeds/i
    );
    await assert.rejects(
      () =>
        recordPromoterPayout(
          {
            promoterId: promoter.id,
            organizationId: ORG_ID,
            amountInr: 999999,
            paymentRef: "UTR_OVERPAY_TEST"
          },
          ACTOR
        ),
      /exceeds|available/i
    );
  } finally {
    await upsertOrganiserPaymentProfile(
      ORG_ID,
      {
        upiEnabled: false,
        upiId: null,
        payeeDisplayName: null,
        paymentInstructions: null
      },
      ACTOR
    );
  }
});

test("trips lifecycle: create trip, book with Direct UPI advance, verify, collect balance, board", async () => {
  await upsertOrganiserPaymentProfile(
    ORG_ID,
    {
      upiEnabled: true,
      upiId: "nightlifez@okaxis",
      payeeDisplayName: "NIGHTLIFEZ Originals",
      paymentInstructions: "Pay directly"
    },
    ACTOR
  );

  const trip = await createTripListing(
    {
      organizationId: ORG_ID,
      title: "Coorg Coffee & Music Retreat",
      destination: "Coorg",
      citySlug: "bengaluru",
      departureLabel: "Fri, 18 Dec · 9:00 PM",
      returnLabel: "Sun, 20 Dec · 8:00 PM",
      priceInr: 5000,
      advanceInr: 1500,
      totalSeats: 20,
      pickupPoints: [{ id: "pk_1", label: "Indiranagar Metro", timeLabel: "9:00 PM", address: "Indiranagar" }],
      summary: "2 nights retreat with acoustic sessions."
    },
    ACTOR
  );

  const req = await createTripBookingRequest({
    tripSlug: trip.slug,
    travellerName: "Kavya S",
    travellerEmail: "kavya@nightlifez.test",
    travellerPhone: "+919876500111",
    pickupPointId: "pk_1",
    seats: 2
  });
  assert.equal(req.booking.advanceInr, 3000);
  assert.ok(req.upiUri?.includes("upi://pay"));

  // Phase 1: the claim requires proof of possession (claim token or traveller phone).
  await assert.rejects(
    () => submitTripAdvanceUpiClaim(req.booking.referenceCode, "UTR1234567890"),
    /Forbidden/
  );
  const claimed = await submitTripAdvanceUpiClaim(req.booking.referenceCode, "UTR1234567890", {
    claimToken: req.claimToken
  });
  assert.equal(claimed.paymentStatus, "AWAITING_VERIFICATION");

  const verified = await updateTripBookingByOrganiser(
    { bookingId: claimed.id, organizationId: ORG_ID, action: "VERIFY_ADVANCE" },
    ACTOR
  );
  assert.equal(verified.paymentStatus, "ADVANCE_PAID");
  assert.equal(verified.balanceInr, 7000);

  const balanced = await updateTripBookingByOrganiser(
    { bookingId: claimed.id, organizationId: ORG_ID, action: "COLLECT_BALANCE" },
    ACTOR
  );
  assert.equal(balanced.paymentStatus, "FULLY_PAID");
  assert.equal(balanced.balanceInr, 0);

  const boarded = await updateTripBookingByOrganiser(
    { bookingId: claimed.id, organizationId: ORG_ID, action: "MARK_BOARDED" },
    ACTOR
  );
  assert.equal(boarded.boarded, true);
});

test("memberships lifecycle: gated invite link locked until organiser verifies UPI and activates", async () => {
  const plan = await createMembershipPlan(
    {
      organizationId: ORG_ID,
      name: "Midnight Circle",
      description: "VIP community access",
      priceInr: 1999,
      durationDays: 90,
      perks: ["Priority entry", "Private drops"],
      privateInviteUrl: "https://chat.whatsapp.com/secret-midnight-circle"
    },
    ACTOR
  );

  const req = await createMembershipRequest({
    planId: plan.id,
    memberName: "Rohan M",
    memberEmail: "rohan@nightlifez.test",
    memberPhone: "+919876500222"
  });
  assert.equal(req.membership.privateInviteUrl, null);

  await submitMembershipUpiClaim(req.membership.referenceCode, "UTR5544332211", { phone: "+919876500222" });

  const beforeActivation = await lookupMembershipAccess(req.membership.referenceCode, "rohan@nightlifez.test");
  assert.equal(beforeActivation?.privateInviteUrl, null);

  await updateMembershipByOrganiser(
    { membershipId: req.membership.id, organizationId: ORG_ID, action: "ACTIVATE" },
    ACTOR
  );

  const afterActivation = await lookupMembershipAccess(req.membership.referenceCode, "rohan@nightlifez.test");
  assert.equal(afterActivation?.status, "ACTIVE");
  assert.equal(afterActivation?.privateInviteUrl, "https://chat.whatsapp.com/secret-midnight-circle");
});
