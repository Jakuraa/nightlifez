/**
 * P0 regression suite: real UPI payments declined with
 * "You exceeded the bank limit for this payment" (no debit).
 *
 * NIGHTLIFEZ emits a static P2P request (pa, pn, am, cu, tn). Dynamic-merchant
 * fields such as `tr`/`mc` are excluded by design. Whether their removal resolves
 * the production declines is a hypothesis pending real-device verification.
 *
 * Exercises the server checkout paths end-to-end against the in-memory store with
 * realistic UPI payloads. No real financial transaction is ever initiated.
 */
import test from "node:test";
import assert from "node:assert/strict";
import QRCode from "qrcode";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import {
  UPI_ALLOWED_PARAMS,
  buildUpiAppDeepLink,
  buildUpiPaymentRequest,
  parseUpiPaymentUri,
  type BookingRecord,
  type PulseEvent
} from "@nightlifez/shared";
import { getMemoryStore } from "../src/lib/memoryStore.ts";
import {
  buildBookingUpiPayload,
  createUpiClaimToken,
  expireStaleUpiBookings,
  submitAttendeeUpiClaim,
  upsertOrganiserPaymentProfile,
  verifyOrganiserUpiPayment
} from "../src/lib/organiserPaymentService.ts";
import { getOrganiserPaymentAdapter } from "../src/lib/paymentAdapter.ts";
import { createServerPaymentOrder } from "../src/lib/paymentOrderService.ts";
import { createDemoBooking, listCitiesAndEvents } from "../src/lib/repository.ts";
import {
  createMembershipPlan,
  createMembershipRequest,
  createTripBookingRequest,
  createTripListing
} from "../src/lib/communityModulesService.ts";

const OWNER = { id: "usr_p0_owner", email: "owner.p0@nightlifez.test", role: "organiser_owner" };
const MERCHANT_VPA = "nightlifez.events@okicici";
const PAYEE = "NIGHTLIFEZ Events";

async function decodeQr(payload: string): Promise<string> {
  const dataUrl = await QRCode.toDataURL(payload, { width: 224, margin: 2, errorCorrectionLevel: "M" });
  const png = PNG.sync.read(Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ""), "base64"));
  const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  assert.ok(decoded, "QR must decode");
  return decoded.data;
}

async function pickEvents(count: number): Promise<PulseEvent[]> {
  const { events } = await listCitiesAndEvents({}, { includeNonPublished: true });
  const orgId = "org-nightlifez-originals";
  const picked = events.filter((e) => e.organizationId === orgId && e.tiers.some((t) => t.remainingQuota >= 3 && t.priceInr > 0));
  assert.ok(picked.length >= count, `need ${count} paid events with quota in ${orgId}`);
  return picked.slice(0, count);
}

function paidTier(event: PulseEvent) {
  return event.tiers.find((t) => t.remainingQuota >= 3 && t.priceInr > 0)!;
}

async function withDirectUpi<T>(orgId: string, fn: () => Promise<T>): Promise<T> {
  await upsertOrganiserPaymentProfile(orgId, { upiEnabled: true, upiId: MERCHANT_VPA, payeeDisplayName: PAYEE }, OWNER);
  try {
    return await fn();
  } finally {
    await upsertOrganiserPaymentProfile(orgId, { upiEnabled: false, upiId: null, payeeDisplayName: null }, OWNER);
  }
}

async function book(event: PulseEvent, who: string, userId: string | null, quantity = 1): Promise<BookingRecord> {
  return createDemoBooking(
    {
      eventSlug: event.slug,
      attendeeName: `P0 ${who}`,
      attendeeEmail: `${who.toLowerCase()}@nightlifez.test`,
      items: [{ tierId: paidTier(event).id, quantity }],
      paymentChannel: "ORGANISER_UPI",
      idempotencyKey: `p0-${who}-${Date.now()}-${Math.random()}`
    },
    { userId }
  );
}

function ticketCount(bookingId: string): number {
  return getMemoryStore().tickets.filter((t) => t.bookingId === bookingId).length;
}

test("Direct UPI adapter emits the canonical static P2P request (no dynamic-merchant fields) with the exact amount", async () => {
  const adapter = getOrganiserPaymentAdapter("ORGANISER_UPI");
  const res = await adapter.initiatePayment({
    amountInr: 1499,
    referenceCode: "NLZ-9A8B7C",
    upiId: MERCHANT_VPA,
    payeeDisplayName: PAYEE
  });
  assert.equal(res.state, "PENDING");
  assert.equal(res.requiresManualVerification, true, "never auto-confirm");
  assert.equal(
    res.upiUri,
    "upi://pay?pa=nightlifez.events@okicici&pn=NIGHTLIFEZ%20Events&am=1499.00&cu=INR&tn=NIGHTLIFEZ%20NLZ-9A8B7C"
  );
  assert.deepEqual(Object.keys(parseUpiPaymentUri(res.upiUri!)), [...UPI_ALLOWED_PARAMS]);

  // ₹0: nothing to collect, never an `am=0.00` request.
  const zero = await adapter.initiatePayment({ amountInr: 0, referenceCode: "NLZ-000000", upiId: MERCHANT_VPA, payeeDisplayName: PAYEE });
  assert.equal(zero.upiUri, null);

  await assert.rejects(
    () => adapter.initiatePayment({ amountInr: -50, referenceCode: "NLZ-NEG001", upiId: MERCHANT_VPA, payeeDisplayName: PAYEE }),
    /greater than ₹0/
  );
  await assert.rejects(
    () => adapter.initiatePayment({ amountInr: 500, referenceCode: "NLZ-BADVPA", upiId: "not-a-vpa", payeeDisplayName: PAYEE }),
    /Invalid organiser UPI ID/
  );
  await assert.rejects(
    () => adapter.initiatePayment({ amountInr: 500, referenceCode: "NLZ-NOPAYE", upiId: MERCHANT_VPA, payeeDisplayName: "##" }),
    /payee/i
  );
});

test("checkout: server payload, client QR, Android intent and iOS links are identical for one booking", async () => {
  const [event] = await pickEvents(1);
  await withDirectUpi(event.organizationId!, async () => {
    const booking = await book(event, "QrEquality", "usr_p0_qr", 2);
    assert.equal(booking.status, "AWAITING_PAYMENT_VERIFICATION");
    assert.ok(booking.totalInr > 0);

    const server = await buildBookingUpiPayload(booking);
    assert.ok(server);
    // Client (BookingFlow) builds from the public payment info + booking.
    const client = buildUpiPaymentRequest({
      upiId: server.upiId,
      payeeName: server.payeeDisplayName,
      amountInr: booking.totalInr,
      referenceCode: booking.referenceCode
    });
    assert.equal(client.uri, server.upiUri, "server and client must emit the same request");

    const params = parseUpiPaymentUri(client.uri);
    assert.equal(params.am, booking.totalInr.toFixed(2), "amount is exactly the booking total");
    assert.equal(params.tn, `NIGHTLIFEZ ${booking.referenceCode}`);
    assert.equal(params.pa, MERCHANT_VPA);
    assert.equal("tr" in params, false);

    // QR payload equality with the mobile deep link.
    assert.equal(await decodeQr(client.uri), client.uri);
    // Android intent: anchor href is the upi:// URI itself.
    assert.ok(client.uri.startsWith("upi://pay?"));
    // iOS app-specific schemes reuse the identical query.
    for (const app of ["GOOGLE_PAY", "PHONEPE", "PAYTM"] as const) {
      const link = buildUpiAppDeepLink(client, app);
      assert.equal(link.slice(link.indexOf("?")), client.query);
    }

    // Payment order path (server-stored intent) agrees as well.
    const order = await createServerPaymentOrder({
      bookingId: booking.id,
      organizationId: event.organizationId!,
      referenceCode: booking.referenceCode,
      amountInr: booking.totalInr
    });
    assert.equal(order.upiIntentUri, client.uri);
  });
});

test("reference is unique per booking attempt and drives distinct UPI requests", async () => {
  const [event] = await pickEvents(1);
  await withDirectUpi(event.organizationId!, async () => {
    const a = await book(event, "RefA", "usr_p0_ref_a");
    const b = await book(event, "RefB", "usr_p0_ref_b");
    assert.notEqual(a.referenceCode, b.referenceCode);
    const [pa, pb] = await Promise.all([buildBookingUpiPayload(a), buildBookingUpiPayload(b)]);
    assert.notEqual(pa!.upiUri, pb!.upiUri);
  });
});

test("no tickets before verified payment; tampered amount and unauthorized verification are refused", async () => {
  const [event] = await pickEvents(1);
  const orgId = event.organizationId!;
  await withDirectUpi(orgId, async () => {
    const booking = await book(event, "Tamper", "usr_p0_tamper", 2);
    assert.equal(ticketCount(booking.id), 0, "no tickets at checkout");

    // Tampered amount on the attendee claim.
    await assert.rejects(
      () => submitAttendeeUpiClaim(booking.id, { claimedPaid: true, transactionRef: "412345678901", expectedAmountInr: 1 }, "usr_p0_tamper"),
      /Amount mismatch/
    );
    const claimed = await submitAttendeeUpiClaim(
      booking.id,
      { claimedPaid: true, transactionRef: "412345678901", expectedAmountInr: booking.totalInr },
      "usr_p0_tamper"
    );
    assert.equal(claimed.status, "AWAITING_PAYMENT_VERIFICATION", "UTR entry alone never confirms");
    assert.equal(ticketCount(booking.id), 0, "no tickets after UTR claim");

    // Unauthorized verification attempts.
    for (const actor of [
      { id: "usr_p0_tamper", email: null, role: "attendee" },
      { id: "usr_p0_staff", email: null, role: "checkin_staff" },
      { id: "usr_p0_box", email: null, role: "box_office" },
      {
        id: "usr_p0_other_org",
        email: null,
        role: "organiser_owner",
        roleAssignments: [{ role: "organiser_owner" as const, organizationId: "org-harbor-collective", venueSlug: null, eventId: null }]
      }
    ]) {
      await assert.rejects(() => verifyOrganiserUpiPayment(booking.id, { decision: "APPROVE" }, actor), /Forbidden/);
    }
    // Tampered amount on organiser verification.
    await assert.rejects(
      () => verifyOrganiserUpiPayment(booking.id, { decision: "APPROVE", expectedAmountInr: booking.totalInr - 1 }, OWNER),
      /amount mismatch/i
    );
    assert.equal(ticketCount(booking.id), 0, "refused verifications issue nothing");

    const verified = await verifyOrganiserUpiPayment(
      booking.id,
      { decision: "APPROVE", expectedAmountInr: booking.totalInr },
      OWNER
    );
    assert.equal(verified.status, "CONFIRMED");
    assert.equal(ticketCount(booking.id), 2, "tickets only after organiser verification");
  });
});

test("duplicate UTR and wrong-event payment claims are rejected", async () => {
  const [eventA, eventB] = await pickEvents(2);
  await withDirectUpi(eventA.organizationId!, async () => {
    const first = await book(eventA, "DupFirst", "usr_p0_dup1");
    const second = await book(eventB, "DupSecond", "usr_p0_dup2");
    const utr = `5${String(Date.now()).slice(-11)}`;

    await submitAttendeeUpiClaim(first.id, { claimedPaid: true, transactionRef: utr }, "usr_p0_dup1");
    await assert.rejects(
      () => submitAttendeeUpiClaim(second.id, { claimedPaid: true, transactionRef: ` ${utr.toLowerCase()} ` }, "usr_p0_dup2"),
      /Duplicate UTR/
    );

    // Wrong-event claim: a guest claim token for event A's booking cannot claim event B's booking.
    const guestA = await book(eventA, "GuestA", null);
    const guestB = await book(eventB, "GuestB", null);
    const tokenForA = createUpiClaimToken(guestA.id, guestA.referenceCode);
    await assert.rejects(
      () => submitAttendeeUpiClaim(guestB.id, { claimedPaid: true, transactionRef: "UTRWRONGEVT1", claimToken: tokenForA }, null),
      /Forbidden/
    );
    // Registered attendee cannot claim another attendee's booking on a different event.
    await assert.rejects(
      () => submitAttendeeUpiClaim(second.id, { claimedPaid: true, transactionRef: "UTRWRONGEVT2" }, "usr_p0_dup1"),
      /Forbidden/
    );
    assert.equal(ticketCount(guestB.id), 0);
    assert.equal(ticketCount(second.id), 0);
  });
});

test("failed (rejected) and abandoned (expired) payment attempts never issue tickets or accept late claims", async () => {
  const [event] = await pickEvents(1);
  await withDirectUpi(event.organizationId!, async () => {
    // Failed: organiser finds no credit and rejects.
    const failed = await book(event, "Failed", "usr_p0_failed");
    const rejected = await verifyOrganiserUpiPayment(
      failed.id,
      { decision: "REJECT", rejectionReason: "No credit in bank statement" },
      OWNER
    );
    assert.equal(rejected.status, "REJECTED");
    assert.equal(rejected.paymentStatus, "FAILED");
    await assert.rejects(
      () => submitAttendeeUpiClaim(failed.id, { claimedPaid: true, transactionRef: "UTRLATE00001" }, "usr_p0_failed"),
      /cannot accept a UPI claim/
    );
    await assert.rejects(() => verifyOrganiserUpiPayment(failed.id, { decision: "APPROVE" }, OWNER), /cannot be verified/);
    assert.equal(ticketCount(failed.id), 0);

    // Abandoned: customer never pays; hold expires.
    const abandoned = await book(event, "Abandoned", "usr_p0_abandoned");
    getMemoryStore().bookings.find((b) => b.id === abandoned.id)!.paymentExpiresAt = new Date(Date.now() - 1000).toISOString();
    await expireStaleUpiBookings();
    assert.equal(getMemoryStore().bookings.find((b) => b.id === abandoned.id)!.status, "EXPIRED");
    await assert.rejects(
      () => submitAttendeeUpiClaim(abandoned.id, { claimedPaid: true, transactionRef: "UTRLATE00002" }, "usr_p0_abandoned"),
      /cannot accept a UPI claim/
    );
    await assert.rejects(() => verifyOrganiserUpiPayment(abandoned.id, { decision: "APPROVE" }, OWNER), /cannot be verified/);
    assert.equal(ticketCount(abandoned.id), 0);
  });
});

test("all checkout surfaces (event, payment order, trip, membership) emit the canonical request for their exact amount", async () => {
  const orgId = "org-nightlifez-originals";
  const [event] = await pickEvents(1);
  const store = getMemoryStore();

  await withDirectUpi(orgId, async () => {
    const expectFor = (amountInr: number, referenceCode: string) =>
      buildUpiPaymentRequest({ upiId: MERCHANT_VPA, payeeName: PAYEE, amountInr, referenceCode }).uri;

    // 1. Event booking (server payload used by the checkout page).
    const booking = await book(event, "SurfaceEvent", "usr_p0_surface_evt");
    const eventPayload = await buildBookingUpiPayload(booking);
    assert.equal(eventPayload?.upiUri, expectFor(booking.totalInr, booking.referenceCode));

    // 2. Server payment order for the same booking (amount from the booking, not the client).
    const order = await createServerPaymentOrder({
      bookingId: booking.id,
      organizationId: orgId,
      referenceCode: booking.referenceCode,
      amountInr: booking.totalInr
    });
    assert.equal(order.upiIntentUri, eventPayload?.upiUri);

    // 3. Trip: advance x seats.
    const trip = await createTripListing(
      {
        organizationId: orgId,
        title: `P0 UPI Trip ${Date.now()}`,
        destination: "Coorg",
        citySlug: "bengaluru",
        departureLabel: "Fri, 18 Dec · 9:00 PM",
        returnLabel: "Sun, 20 Dec · 8:00 PM",
        priceInr: 5000,
        advanceInr: 1499.5,
        totalSeats: 10,
        pickupPoints: [{ id: "pk_p0", label: "Indiranagar Metro", timeLabel: "9:00 PM", address: "Indiranagar" }],
        summary: "P0 surface test."
      },
      OWNER
    );
    const tripReq = await createTripBookingRequest({
      tripSlug: trip.slug,
      travellerName: "P0 Traveller",
      travellerEmail: "p0.trip@nightlifez.test",
      travellerPhone: "+919800113301",
      pickupPointId: "pk_p0",
      seats: 2
    });
    assert.equal(tripReq.booking.advanceInr, 2999);
    assert.equal(tripReq.upiUri, expectFor(2999, tripReq.booking.referenceCode));
    assert.equal(parseUpiPaymentUri(tripReq.upiUri!).am, "2999.00");

    // 4. Exclusive Access membership: plan price.
    const plan = await createMembershipPlan(
      {
        organizationId: orgId,
        name: `P0 Circle ${Date.now()}`,
        description: "P0 surface test plan",
        priceInr: 1999,
        durationDays: 30,
        perks: ["Priority entry"],
        privateInviteUrl: "https://chat.whatsapp.com/p0-surface-test"
      },
      OWNER
    );
    const memReq = await createMembershipRequest({
      planId: plan.id,
      memberName: "P0 Member",
      memberEmail: "p0.member@nightlifez.test",
      memberPhone: "+919800113302"
    });
    assert.equal(memReq.upiUri, expectFor(1999, memReq.membership.referenceCode));

    // Every surface: static P2P shape, scannable QR identical to the deep link,
    // and app links carrying the identical query.
    for (const uri of [eventPayload!.upiUri, order.upiIntentUri!, tripReq.upiUri!, memReq.upiUri!]) {
      assert.deepEqual(Object.keys(parseUpiPaymentUri(uri)), [...UPI_ALLOWED_PARAMS]);
      assert.equal(await decodeQr(uri), uri);
      for (const app of ["GOOGLE_PAY", "PHONEPE", "PAYTM"] as const) {
        const link = buildUpiAppDeepLink(uri, app);
        assert.equal(link.slice(link.indexOf("?")), uri.slice(uri.indexOf("?")));
      }
    }

    // Invalid organiser beneficiary: trip and membership checkouts refuse BEFORE persisting.
    store.organiserPaymentProfiles.find((p) => p.organizationId === orgId)!.payeeDisplayName = "##";
    const tripCountBefore = store.tripBookings.length;
    const memCountBefore = store.memberships.length;
    await assert.rejects(
      () =>
        createTripBookingRequest({
          tripSlug: trip.slug,
          travellerName: "P0 Orphan",
          travellerEmail: "p0.orphan@nightlifez.test",
          travellerPhone: "+919800113303",
          pickupPointId: "pk_p0",
          seats: 1
        }),
      /payee/i
    );
    await assert.rejects(
      () => createMembershipRequest({ planId: plan.id, memberName: "P0 Orphan", memberPhone: "+919800113304" }),
      /payee/i
    );
    assert.equal(store.tripBookings.length, tripCountBefore, "no orphaned pending trip booking");
    assert.equal(store.memberships.length, memCountBefore, "no orphaned pending membership");
  });
});
