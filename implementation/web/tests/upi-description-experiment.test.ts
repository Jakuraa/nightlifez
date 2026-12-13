import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import QRCode from "qrcode";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import {
  UPI_ALLOWED_PARAMS,
  UPI_PAYEE_ONLY_ALLOWED_PARAMS,
  buildUpiPayeeOnlyIntentRequest,
  buildUpiPaymentRequest,
  parseUpiP2mIntentUri,
  parseUpiPaymentUri
} from "@nightlifez/shared";
import { getMemoryStore } from "../src/lib/memoryStore.ts";
import { getCheckoutView } from "../src/lib/checkoutService.ts";
import {
  createMembershipPlan,
  createMembershipRequest,
  createTripBookingRequest,
  createTripListing,
  decideMembershipPayment,
  decideTripAdvancePayment,
  submitMembershipUpiClaim,
  submitTripAdvanceUpiClaim
} from "../src/lib/communityModulesService.ts";
import {
  submitAttendeeUpiClaim,
  upsertOrganiserPaymentProfile,
  verifyOrganiserUpiPayment
} from "../src/lib/organiserPaymentService.ts";
import { createServerPaymentOrder, getPaymentOrderInstructions } from "../src/lib/paymentOrderService.ts";
import { createDemoBooking, listCitiesAndEvents } from "../src/lib/repository.ts";
import { buildP2mAndroidIntentUrl, fallbackUrlFor, UPI_APP_UNAVAILABLE_HASH } from "../src/lib/upiLaunch.ts";
import { upiLaunchDiagnosticSchema } from "../src/lib/upiIntentDiagnostics.ts";
import { evaluateOrgP2mIntentCheckout } from "../src/lib/upiP2mIntentService.ts";

const OWNER = { id: "usr_payee_only_owner", email: "owner@falcor.test", role: "organiser_owner" };
const FALCOR_VPA = "biz.falcorco354@fbl";
const FALCOR_PAYEE = "FALCOR COMMERCIAL PRIVATE LIMITED";
const ANDROID_CHROME_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

async function decodeQr(payload: string): Promise<string> {
  const dataUrl = await QRCode.toDataURL(payload, { width: 256, margin: 2, errorCorrectionLevel: "M" });
  const png = PNG.sync.read(Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ""), "base64"));
  const decoded = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  assert.ok(decoded, "QR must decode");
  return decoded.data;
}

async function withFalcorUpi<T>(orgId: string, fn: () => Promise<T>): Promise<T> {
  await upsertOrganiserPaymentProfile(
    orgId,
    { upiEnabled: true, upiId: FALCOR_VPA, payeeDisplayName: FALCOR_PAYEE },
    OWNER
  );
  try {
    return await fn();
  } finally {
    await upsertOrganiserPaymentProfile(
      orgId,
      { upiEnabled: false, upiId: null, payeeDisplayName: null },
      OWNER
    );
  }
}

test("payee-only Android one-tap UPI URI contains only pa, omits am/tn/tr/mc/mode/purpose, and preserves Android wrapper & QR", async () => {
  const orgId = "org-nightlifez-originals";
  await withFalcorUpi(orgId, async () => {
    const referenceCode = "MEM-087E46";
    const amountInr = 1;

    const intent = await evaluateOrgP2mIntentCheckout({
      organizationId: orgId,
      amountInr,
      referenceCode,
      payable: true,
      bookingCategory: "EXCLUSIVE_ACCESS",
      userAgent: ANDROID_CHROME_UA,
      viewerUserId: "usr_ordinary_customer",
      env: { UPI_ONE_TAP_INTENT_ENABLED: "true" },
      production: true
    });

    assert.equal(intent.enabled, true);
    assert.equal(intent.eligible, true);
    assert.equal(intent.intentMode, "STANDARD_UPI");
    assert.equal(intent.intentVariant, "STANDARD_UPI_PAYEE_ONLY");
    assert.equal(intent.mcc, null);
    assert.equal(intent.signed, false);
    assert.equal(intent.upiPayUri, "upi://pay?pa=biz.falcorco354@fbl");
    assert.equal(intent.diagnostics?.amPresent, false);
    assert.equal(intent.diagnostics?.tnPresent, false);
    assert.equal(intent.diagnostics?.trPresent, false);
    assert.equal(intent.diagnostics?.mcPresent, false);

    // No prefilled amount, note, merchant, or empty query params
    assert.doesNotMatch(intent.upiPayUri!, /(?:^|[?&])(?:am|pn|cu|tn|tr|mc|mode|purpose)=/i);
    assert.doesNotMatch(intent.upiPayUri!, /=&|&$/);
    assert.doesNotMatch(intent.upiPayUri!, /null/i);

    const parsed = parseUpiPaymentUri(intent.upiPayUri!);
    assert.deepEqual(Object.keys(parsed), [...UPI_PAYEE_ONLY_ALLOWED_PARAMS]);
    assert.equal(parsed.pa, FALCOR_VPA);

    // Android intent wrapper preserves pa and browser fallback without adding forbidden params
    const fb = fallbackUrlFor("https://nightlifez.com/checkout/pass/mem_1", UPI_APP_UNAVAILABLE_HASH);
    const wrapped = buildP2mAndroidIntentUrl(intent.upiPayUri!, fb);
    assert.equal(
      wrapped,
      `intent://pay?pa=${FALCOR_VPA}#Intent;scheme=upi;action=android.intent.action.VIEW;S.browser_fallback_url=${encodeURIComponent(fb)};end`
    );
    assert.deepEqual(parseUpiP2mIntentUri(wrapped), { pa: FALCOR_VPA });
    assert.equal(wrapped.includes("package="), false);

    // QR payload stays completely unchanged (pa, pn, am, cu, tn)
    const qrReq = buildUpiPaymentRequest({ upiId: FALCOR_VPA, payeeName: FALCOR_PAYEE, amountInr, referenceCode });
    const decodedQr = await decodeQr(qrReq.uri);
    const qrParams = parseUpiPaymentUri(decodedQr);
    assert.deepEqual(Object.keys(qrParams), [...UPI_ALLOWED_PARAMS]);
    assert.equal(qrParams.pa, FALCOR_VPA);
    assert.equal(qrParams.pn, FALCOR_PAYEE);
    assert.equal(qrParams.am, "1.00");
    assert.equal(qrParams.cu, "INR");
    assert.equal(qrParams.tn, `NIGHTLIFEZ ${referenceCode}`);
  });
});

test("VPA is server-derived from authorised organiser profile and fails closed when disabled or invalid", async () => {
  const orgId = "org-harbor-collective";
  await upsertOrganiserPaymentProfile(orgId, { upiEnabled: false, upiId: null, payeeDisplayName: null }, OWNER);
  const disabled = await evaluateOrgP2mIntentCheckout({
    organizationId: orgId,
    amountInr: 500,
    referenceCode: "NLZ-NOAUTH1",
    payable: true,
    userAgent: ANDROID_CHROME_UA,
    viewerUserId: "usr_test",
    env: { UPI_ONE_TAP_INTENT_ENABLED: "true" },
    production: true
  });
  assert.equal(disabled.eligible, false);
  assert.equal(disabled.ineligibleReason, "MISSING_VPA");
  assert.equal(disabled.upiPayUri, null);

  // Even when a different VPA exists on another org, checkout uses only the booking's org profile
  await withFalcorUpi(orgId, async () => {
    const enabled = await evaluateOrgP2mIntentCheckout({
      organizationId: orgId,
      amountInr: 500,
      referenceCode: "NLZ-AUTH01",
      payable: true,
      userAgent: ANDROID_CHROME_UA,
      viewerUserId: "usr_test",
      env: { UPI_ONE_TAP_INTENT_ENABLED: "true" },
      production: true
    });
    assert.equal(enabled.eligible, true);
    assert.equal(enabled.upiPayUri, `upi://pay?pa=${FALCOR_VPA}`);
  });
});

test("all booking categories (Event, Exclusive Access, Community Trip, Payment Order) use payee-only one-tap UPI, keep amount on site, keep QR/manual unchanged, and reject underpayments", async () => {
  const orgId = "org-nightlifez-originals";
  const store = getMemoryStore();
  const { events } = await listCitiesAndEvents({}, { includeNonPublished: true });
  const event = events.find((e) => e.organizationId === orgId && e.tiers.some((t) => t.remainingQuota >= 2 && t.priceInr > 1));
  assert.ok(event, "Expected paid event with price > ₹1 and quota");
  const tier = event.tiers.find((t) => t.remainingQuota >= 2 && t.priceInr > 1)!;

  await withFalcorUpi(orgId, async () => {
    const prodEnv = { UPI_ONE_TAP_INTENT_ENABLED: "true" };

    // A. Event ticket checkout
    const b1 = await createDemoBooking(
      {
        eventSlug: event.slug,
        attendeeName: "Payee Only Buyer",
        attendeeEmail: "buyer@nightlifez.test",
        items: [{ tierId: tier.id, quantity: 1 }],
        paymentChannel: "ORGANISER_UPI",
        idempotencyKey: `payee-only-evt-1-${Date.now()}`
      },
      { userId: "usr_payee_evt_1" }
    );
    const ticketCheckout = await getCheckoutView(
      "ticket",
      b1.id,
      { userId: "usr_payee_evt_1", phone: null },
      { userAgent: ANDROID_CHROME_UA, env: prodEnv }
    );
    assert.ok(ticketCheckout);
    assert.equal(ticketCheckout.view.state, "PAY");
    assert.equal(ticketCheckout.view.amountInr, b1.totalInr, "server amount stays on CheckoutView");
    assert.equal(ticketCheckout.view.tickets.length, 0);
    assert.equal(ticketCheckout.view.payee?.upiId, FALCOR_VPA);
    assert.equal(ticketCheckout.view.payee?.payeeName, FALCOR_PAYEE);
    assert.equal(ticketCheckout.view.p2mIntent?.intentVariant, "STANDARD_UPI_PAYEE_ONLY");
    assert.equal(ticketCheckout.view.p2mIntent?.upiPayUri, `upi://pay?pa=${FALCOR_VPA}`);

    // QR payload unchanged for same booking
    const evtQrParams = parseUpiPaymentUri(ticketCheckout.view.payee!.qrPayload);
    assert.deepEqual(Object.keys(evtQrParams), [...UPI_ALLOWED_PARAMS]);
    assert.equal(evtQrParams.am, b1.totalInr.toFixed(2));
    assert.equal(evtQrParams.tn, `NIGHTLIFEZ ${b1.referenceCode}`);

    // Payment order keeps QR payload unchanged
    const order = await createServerPaymentOrder({
      bookingId: b1.id,
      organizationId: orgId,
      referenceCode: b1.referenceCode,
      amountInr: b1.totalInr
    });
    const orderInstructions = await getPaymentOrderInstructions(order, orgId, b1.referenceCode);
    assert.equal(order.upiIntentUri, orderInstructions?.qrPayload);
    assert.equal(order.upiIntentUri, ticketCheckout.view.payee?.qrPayload);

    // Underpayment on claim & organiser verification is strictly rejected with 0 tickets issued
    const underpaidAmount = Math.max(1, b1.totalInr - 1);
    await assert.rejects(
      () =>
        submitAttendeeUpiClaim(
          b1.id,
          { claimedPaid: true, transactionRef: "712345678901", expectedAmountInr: underpaidAmount },
          "usr_payee_evt_1"
        ),
      /Amount mismatch/
    );
    assert.equal(store.tickets.filter((t) => t.bookingId === b1.id).length, 0);

    await submitAttendeeUpiClaim(
      b1.id,
      { claimedPaid: true, transactionRef: "712345678901", expectedAmountInr: b1.totalInr },
      "usr_payee_evt_1"
    );
    assert.equal(store.tickets.filter((t) => t.bookingId === b1.id).length, 0, "UTR submission never issues tickets");

    await assert.rejects(
      () =>
        verifyOrganiserUpiPayment(
          b1.id,
          { decision: "APPROVE", expectedAmountInr: underpaidAmount, expectedReferenceCode: b1.referenceCode },
          OWNER
        ),
      /amount mismatch/i
    );
    assert.equal(store.tickets.filter((t) => t.bookingId === b1.id).length, 0, "underpayment never issues tickets");

    await verifyOrganiserUpiPayment(
      b1.id,
      { decision: "APPROVE", expectedAmountInr: b1.totalInr, expectedReferenceCode: b1.referenceCode },
      OWNER
    );
    assert.equal(store.tickets.filter((t) => t.bookingId === b1.id).length, 1);
    await assert.rejects(
      () => verifyOrganiserUpiPayment(b1.id, { decision: "APPROVE", expectedAmountInr: b1.totalInr }, OWNER),
      /cannot be verified/
    );
    assert.equal(store.tickets.filter((t) => t.bookingId === b1.id).length, 1, "tickets issued exactly once");

    // B. Exclusive Access checkout
    const plan = await createMembershipPlan(
      {
        organizationId: orgId,
        name: `Falcor Payee-Only Pass ${Date.now()}`,
        description: "Test pass",
        priceInr: 199,
        durationDays: 30,
        perks: ["Entry"],
        privateInviteUrl: "https://chat.whatsapp.com/falcor-test"
      },
      OWNER
    );
    const memReq = await createMembershipRequest({
      planId: plan.id,
      userId: "usr_payee_pass_1",
      memberName: "Pass Tester",
      memberEmail: "pass@nightlifez.test",
      memberPhone: "+919800100100"
    });
    const passCheckout = await getCheckoutView(
      "pass",
      memReq.membership.id,
      { userId: "usr_payee_pass_1", phone: "+919800100100" },
      { userAgent: ANDROID_CHROME_UA, env: prodEnv }
    );
    assert.ok(passCheckout);
    assert.equal(passCheckout.view.amountInr, 199);
    assert.equal(passCheckout.view.p2mIntent?.intentVariant, "STANDARD_UPI_PAYEE_ONLY");
    assert.equal(passCheckout.view.p2mIntent?.upiPayUri, `upi://pay?pa=${FALCOR_VPA}`);
    assert.equal(parseUpiPaymentUri(passCheckout.view.payee!.qrPayload).am, "199.00");
    assert.equal(parseUpiPaymentUri(passCheckout.view.payee!.qrPayload).tn, `NIGHTLIFEZ ${memReq.membership.referenceCode}`);

    await submitMembershipUpiClaim(memReq.membership.referenceCode, "712345678902", {
      userId: "usr_payee_pass_1",
      phone: "+919800100100"
    });
    await assert.rejects(
      () =>
        decideMembershipPayment(
          memReq.membership.id,
          orgId,
          { decision: "APPROVE", expectedAmountInr: 100, expectedReferenceCode: memReq.membership.referenceCode },
          OWNER
        ),
      /amount mismatch/i
    );
    assert.equal(
      store.memberships.find((m) => m.id === memReq.membership.id)?.status,
      "AWAITING_VERIFICATION",
      "underpayment must not activate membership"
    );

    // C. Community trip checkout
    const trip = await createTripListing(
      {
        organizationId: orgId,
        title: `Falcor Payee-Only Trip ${Date.now()}`,
        destination: "Hampi",
        citySlug: "bengaluru",
        departureLabel: "Fri, 18 Dec · 9:00 PM",
        returnLabel: "Sun, 20 Dec · 8:00 PM",
        priceInr: 1000,
        advanceInr: 250,
        totalSeats: 5,
        pickupPoints: [{ id: "pk_falcor", label: "MG Road", timeLabel: "9:00 PM", address: "MG Road" }],
        summary: "Test trip"
      },
      OWNER
    );
    const tripReq = await createTripBookingRequest({
      tripSlug: trip.slug,
      travellerName: "Trip Tester",
      travellerEmail: "trip@nightlifez.test",
      travellerPhone: "+919800100101",
      pickupPointId: "pk_falcor",
      seats: 1
    });
    const tripIntent = await evaluateOrgP2mIntentCheckout({
      organizationId: tripReq.booking.organizationId,
      amountInr: tripReq.booking.advanceInr,
      referenceCode: tripReq.booking.referenceCode,
      payable: true,
      bookingCategory: "TRIP_ADVANCE",
      userAgent: ANDROID_CHROME_UA,
      viewerUserId: null,
      env: prodEnv,
      production: true
    });
    assert.equal(tripIntent.eligible, true);
    assert.equal(tripIntent.intentVariant, "STANDARD_UPI_PAYEE_ONLY");
    assert.equal(
      tripIntent.upiPayUri,
      buildUpiPayeeOnlyIntentRequest({
        upiId: FALCOR_VPA,
        payeeName: FALCOR_PAYEE,
        amountInr: tripReq.booking.advanceInr,
        referenceCode: tripReq.booking.referenceCode
      }).uri
    );
    assert.equal(parseUpiPaymentUri(tripReq.upiUri!).am, "250.00");

    await submitTripAdvanceUpiClaim(tripReq.booking.referenceCode, "712345678903", {
      claimToken: tripReq.claimToken
    });
    await assert.rejects(
      () =>
        decideTripAdvancePayment(
          tripReq.booking.id,
          orgId,
          { decision: "APPROVE", expectedAmountInr: 1, expectedReferenceCode: tripReq.booking.referenceCode },
          OWNER
        ),
      /amount mismatch/i
    );
    assert.equal(
      store.tripBookings.find((t) => t.id === tripReq.booking.id)?.paymentStatus,
      "AWAITING_VERIFICATION",
      "underpayment must not confirm trip advance"
    );
  });
});

test("buyer checkout UI displays amount, payee, UPI ID, manual-amount instructions/warning before launch, and keeps QR & manual fallbacks", () => {
  const checkoutSrc = readFileSync(new URL("../src/components/checkout/CheckoutFlow.tsx", import.meta.url), "utf8");
  const panelSrc = readFileSync(new URL("../src/components/DirectUpiPaymentPanel.tsx", import.meta.url), "utf8");

  // CheckoutFlow: visible amount, payee, UPI ID, manual entry instruction & warning before launch + fallbacks
  assert.match(checkoutSrc, /data-testid="pay-amount"/);
  assert.match(checkoutSrc, /data-testid="pay-payee"/);
  assert.match(checkoutSrc, /testId="pay-one-tap-upi-id"/);
  assert.match(checkoutSrc, /testId="pay-one-tap-amount"/);
  assert.match(checkoutSrc, /data-testid="pay-payee-only-warning"/);
  assert.match(checkoutSrc, /Enter \{amount\} manually in your UPI app/);
  assert.match(checkoutSrc, /pay-p2m-fallback/);
  assert.match(checkoutSrc, /CopyRow label="UPI ID" value=\{c\.payee\.upiId\}/);
  assert.match(checkoutSrc, /QrImage payload=\{c\.payee\.qrPayload\}/);

  // DirectUpiPaymentPanel: visible amount, payee, UPI ID, manual-amount warning + fallbacks
  assert.match(panelSrc, /data-testid=\{t\("p2m-payee-only-warning"\)\}/);
  assert.match(panelSrc, /Enter \{amount\} manually in your UPI app/);
  assert.match(panelSrc, /primary-copy-btn/);
  assert.match(panelSrc, /copy-vpa-btn/);
  assert.match(panelSrc, /qrPayload/);
});

test("diagnostic logging schema supports STANDARD_UPI_PAYEE_ONLY safely and rejects PII or forged confirmation", () => {
  const valid = upiLaunchDiagnosticSchema.parse({
    variant: "STANDARD_UPI_PAYEE_ONLY",
    amPresent: false,
    tnPresent: false,
    trPresent: false,
    mcPresent: false,
    paymentMethod: "DIRECT_UPI",
    bookingCategory: "EXCLUSIVE_ACCESS",
    attemptTimestamp: "2026-12-13T18:10:00.000Z",
    launchResult: "LAUNCH_ATTEMPTED",
    correlationRef: "MEM-087E46"
  });
  assert.equal(valid.variant, "STANDARD_UPI_PAYEE_ONLY");
  assert.equal(valid.amPresent, false);

  assert.equal(
    upiLaunchDiagnosticSchema.safeParse({
      ...valid,
      correlationRef: "+919876543210"
    }).success,
    false
  );
  assert.equal(
    upiLaunchDiagnosticSchema.safeParse({
      ...valid,
      launchResult: "PAYMENT_CONFIRMED"
    }).success,
    false
  );
});
