import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import QRCode from "qrcode";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import {
  UPI_ALLOWED_PARAMS,
  UPI_BASE_ALLOWED_PARAMS,
  buildCanonicalUpiCheckoutPayloads,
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
  createTripListing
} from "../src/lib/communityModulesService.ts";
import {
  upsertOrganiserPaymentProfile,
  verifyOrganiserUpiPayment
} from "../src/lib/organiserPaymentService.ts";
import { createServerPaymentOrder, getPaymentOrderInstructions } from "../src/lib/paymentOrderService.ts";
import { createDemoBooking, listCitiesAndEvents } from "../src/lib/repository.ts";
import { buildP2mAndroidIntentUrl, fallbackUrlFor, UPI_APP_UNAVAILABLE_HASH } from "../src/lib/upiLaunch.ts";
import { upiLaunchDiagnosticSchema } from "../src/lib/upiIntentDiagnostics.ts";
import {
  evaluateOrgP2mIntentCheckout,
  isUpiOneTapOmitTransactionNoteEnabled
} from "../src/lib/upiP2mIntentService.ts";

const OWNER = { id: "usr_desc_exp_owner", email: "owner@falcor.test", role: "organiser_owner" };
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

test("UPI_ONE_TAP_OMIT_TRANSACTION_NOTE defaults ON (description-free) and rolls back cleanly with false/0", () => {
  assert.equal(isUpiOneTapOmitTransactionNoteEnabled({}), true);
  assert.equal(isUpiOneTapOmitTransactionNoteEnabled({ UPI_ONE_TAP_OMIT_TRANSACTION_NOTE: "" }), true);
  assert.equal(isUpiOneTapOmitTransactionNoteEnabled({ UPI_ONE_TAP_OMIT_TRANSACTION_NOTE: "true" }), true);
  assert.equal(isUpiOneTapOmitTransactionNoteEnabled({ UPI_ONE_TAP_OMIT_TRANSACTION_NOTE: " 1 " }), true);
  assert.equal(isUpiOneTapOmitTransactionNoteEnabled({ UPI_ONE_TAP_OMIT_TRANSACTION_NOTE: "false" }), false);
  assert.equal(isUpiOneTapOmitTransactionNoteEnabled({ UPI_ONE_TAP_OMIT_TRANSACTION_NOTE: " 0 " }), false);
});

test("default description-free Android one-tap UPI omits tn completely while rollback switch restores tn and QR stays unchanged", async () => {
  const orgId = "org-nightlifez-originals";
  await withFalcorUpi(orgId, async () => {
    const referenceCode = "MEM-087E46";
    const amountInr = 1;

    // 1. Default behaviour (no omit flag set) -> description-free for all eligible customers
    const defaultIntent = await evaluateOrgP2mIntentCheckout({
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
    assert.equal(defaultIntent.enabled, true);
    assert.equal(defaultIntent.eligible, true);
    assert.equal(defaultIntent.intentMode, "STANDARD_UPI");
    assert.equal(defaultIntent.intentVariant, "STANDARD_UPI_NO_TN");
    assert.equal(defaultIntent.mcc, null);
    assert.equal(defaultIntent.signed, false);
    assert.equal(
      defaultIntent.upiPayUri,
      "upi://pay?pa=biz.falcorco354@fbl&pn=FALCOR%20COMMERCIAL%20PRIVATE%20LIMITED&am=1.00&cu=INR"
    );
    assert.doesNotMatch(defaultIntent.upiPayUri!, /(?:^|[?&])tn=/i);
    assert.doesNotMatch(defaultIntent.upiPayUri!, /null/i);
    assert.doesNotMatch(defaultIntent.upiPayUri!, /\+/);
    assert.doesNotMatch(defaultIntent.upiPayUri!, /%25/);

    // 2. Rollback switch (UPI_ONE_TAP_OMIT_TRANSACTION_NOTE=false) -> restores baseline tn
    const rollback = await evaluateOrgP2mIntentCheckout({
      organizationId: orgId,
      amountInr,
      referenceCode,
      payable: true,
      bookingCategory: "EXCLUSIVE_ACCESS",
      userAgent: ANDROID_CHROME_UA,
      viewerUserId: "usr_ordinary_customer",
      env: { UPI_ONE_TAP_INTENT_ENABLED: "true", UPI_ONE_TAP_OMIT_TRANSACTION_NOTE: "false" },
      production: true
    });
    assert.equal(rollback.intentVariant, "STANDARD_UPI_BASELINE");
    assert.equal(
      rollback.upiPayUri,
      "upi://pay?pa=biz.falcorco354@fbl&pn=FALCOR%20COMMERCIAL%20PRIVATE%20LIMITED&am=1.00&cu=INR&tn=NIGHTLIFEZ%20MEM-087E46"
    );

    const noTnParams = parseUpiPaymentUri(defaultIntent.upiPayUri!);
    const baseParams = parseUpiPaymentUri(rollback.upiPayUri!);
    assert.deepEqual(Object.keys(noTnParams), [...UPI_BASE_ALLOWED_PARAMS]);
    assert.deepEqual(Object.keys(baseParams), [...UPI_ALLOWED_PARAMS]);
    assert.equal(noTnParams.pa, baseParams.pa);
    assert.equal(noTnParams.pn, baseParams.pn);
    assert.equal(noTnParams.am, baseParams.am);
    assert.equal(noTnParams.cu, "INR");
    assert.equal("tn" in noTnParams, false);
    assert.equal("tr" in noTnParams, false);
    assert.equal("mc" in noTnParams, false);

    // 3. Android intent wrapper preserves every parameter and omits tn
    const fb = fallbackUrlFor("https://nightlifez.com/checkout/pass/mem_1", UPI_APP_UNAVAILABLE_HASH);
    const wrappedDefault = buildP2mAndroidIntentUrl(defaultIntent.upiPayUri!, fb);
    const wrappedRollback = buildP2mAndroidIntentUrl(rollback.upiPayUri!, fb);
    assert.deepEqual(parseUpiP2mIntentUri(wrappedDefault), noTnParams);
    assert.deepEqual(parseUpiP2mIntentUri(wrappedRollback), baseParams);
    assert.doesNotMatch(wrappedDefault, /(?:^|[?&])tn=/i);
    assert.equal(wrappedDefault.includes("package="), false);
    assert.ok(wrappedDefault.includes(`S.browser_fallback_url=${encodeURIComponent(fb)};end`));

    // 4. QR payload stays unchanged (still retains tn)
    const canonical = buildCanonicalUpiCheckoutPayloads(
      { upiId: FALCOR_VPA, payeeName: FALCOR_PAYEE, amountInr, referenceCode },
      { omitIntentTransactionNote: true }
    );
    const decodedQr = await decodeQr(canonical.qrRequest.uri);
    const qrParams = parseUpiPaymentUri(decodedQr);
    assert.equal(qrParams.pa, noTnParams.pa);
    assert.equal(qrParams.pn, noTnParams.pn);
    assert.equal(qrParams.am, noTnParams.am);
    assert.equal(qrParams.cu, noTnParams.cu);
    assert.equal(qrParams.tn, `NIGHTLIFEZ ${referenceCode}`);
  });
});

test("all booking categories (Event, Exclusive Access, Community Trip, Payment Order) omit tn in one-tap UPI, keep QR & manual fallback unchanged, and issue tickets once", async () => {
  const orgId = "org-nightlifez-originals";
  const store = getMemoryStore();
  const { events } = await listCitiesAndEvents({}, { includeNonPublished: true });
  const event = events.find((e) => e.organizationId === orgId && e.tiers.some((t) => t.remainingQuota >= 2 && t.priceInr > 0));
  assert.ok(event, "Expected paid event with quota");
  const tier = event.tiers.find((t) => t.remainingQuota >= 2 && t.priceInr > 0)!;

  await withFalcorUpi(orgId, async () => {
    const prodEnv = { UPI_ONE_TAP_INTENT_ENABLED: "true" };

    // A. Event ticket checkout (ordinary customer, no allowlist needed)
    const b1 = await createDemoBooking(
      {
        eventSlug: event.slug,
        attendeeName: "Test Buyer One",
        attendeeEmail: "buyer1@nightlifez.test",
        items: [{ tierId: tier.id, quantity: 1 }],
        paymentChannel: "ORGANISER_UPI",
        idempotencyKey: `desc-default-evt-1-${Date.now()}`
      },
      { userId: "usr_default_evt_1" }
    );
    const b2 = await createDemoBooking(
      {
        eventSlug: event.slug,
        attendeeName: "Test Buyer Two",
        attendeeEmail: "buyer2@nightlifez.test",
        items: [{ tierId: tier.id, quantity: 1 }],
        paymentChannel: "ORGANISER_UPI",
        idempotencyKey: `desc-default-evt-2-${Date.now()}`
      },
      { userId: "usr_default_evt_2" }
    );
    assert.notEqual(b1.referenceCode, b2.referenceCode, "booking references must be unique");

    const ticketCheckout = await getCheckoutView(
      "ticket",
      b1.id,
      { userId: "usr_default_evt_1", phone: null },
      { userAgent: ANDROID_CHROME_UA, env: prodEnv }
    );
    assert.ok(ticketCheckout);
    assert.equal(ticketCheckout.view.state, "PAY");
    assert.equal(ticketCheckout.view.tickets.length, 0);
    assert.equal(ticketCheckout.view.referenceCode, b1.referenceCode);
    assert.equal(ticketCheckout.view.payee?.upiId, FALCOR_VPA);
    assert.equal(ticketCheckout.view.payee?.payeeName, FALCOR_PAYEE);
    assert.equal(ticketCheckout.view.p2mIntent?.intentVariant, "STANDARD_UPI_NO_TN");
    assert.equal(ticketCheckout.view.p2mIntent?.diagnostics?.bookingCategory, "EVENT_TICKET");
    assert.equal(ticketCheckout.view.p2mIntent?.diagnostics?.tnPresent, false);

    const evtIntentParams = parseUpiPaymentUri(ticketCheckout.view.p2mIntent!.upiPayUri!);
    const evtQrParams = parseUpiPaymentUri(ticketCheckout.view.payee!.qrPayload);
    assert.deepEqual(Object.keys(evtIntentParams), [...UPI_BASE_ALLOWED_PARAMS]);
    assert.equal(evtIntentParams.pa, evtQrParams.pa);
    assert.equal(evtIntentParams.pn, evtQrParams.pn);
    assert.equal(evtIntentParams.am, b1.totalInr.toFixed(2));
    assert.equal(evtIntentParams.am, evtQrParams.am);
    assert.equal(evtIntentParams.cu, "INR");
    assert.equal("tn" in evtIntentParams, false);
    assert.equal(evtQrParams.tn, `NIGHTLIFEZ ${b1.referenceCode}`, "QR payload remains unchanged");

    // Payment order path for same event booking keeps QR payload unchanged
    const order = await createServerPaymentOrder({
      bookingId: b1.id,
      organizationId: orgId,
      referenceCode: b1.referenceCode,
      amountInr: b1.totalInr
    });
    const orderInstructions = await getPaymentOrderInstructions(order, orgId, b1.referenceCode);
    assert.equal(order.upiIntentUri, orderInstructions?.qrPayload);
    assert.equal(order.upiIntentUri, ticketCheckout.view.payee?.qrPayload);

    // Exactly-once ticket issuance only after organiser verification
    await verifyOrganiserUpiPayment(
      b1.id,
      { decision: "APPROVE", expectedAmountInr: b1.totalInr },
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
        name: `Falcor Test Pass ${Date.now()}`,
        description: "Test pass",
        priceInr: 1,
        durationDays: 30,
        perks: ["Entry"],
        privateInviteUrl: "https://chat.whatsapp.com/falcor-test"
      },
      OWNER
    );
    const memReq = await createMembershipRequest({
      planId: plan.id,
      userId: "usr_default_pass_1",
      memberName: "Pass Tester",
      memberEmail: "pass@nightlifez.test",
      memberPhone: "+919800100100"
    });
    assert.equal(memReq.membership.status, "PENDING_PAYMENT");
    const passCheckout = await getCheckoutView(
      "pass",
      memReq.membership.id,
      { userId: "usr_default_pass_1", phone: "+919800100100" },
      { userAgent: ANDROID_CHROME_UA, env: prodEnv }
    );
    assert.ok(passCheckout);
    assert.equal(passCheckout.view.state, "PAY");
    assert.equal(passCheckout.view.referenceCode, memReq.membership.referenceCode);
    assert.equal(passCheckout.view.p2mIntent?.intentVariant, "STANDARD_UPI_NO_TN");
    assert.equal(passCheckout.view.p2mIntent?.diagnostics?.bookingCategory, "EXCLUSIVE_ACCESS");
    assert.equal(
      passCheckout.view.p2mIntent?.upiPayUri,
      "upi://pay?pa=biz.falcorco354@fbl&pn=FALCOR%20COMMERCIAL%20PRIVATE%20LIMITED&am=1.00&cu=INR"
    );
    assert.equal(
      parseUpiPaymentUri(passCheckout.view.payee!.qrPayload).tn,
      `NIGHTLIFEZ ${memReq.membership.referenceCode}`,
      "Exclusive Access QR retains tn"
    );

    // C. Community trip checkout (works for guest/unauthenticated too)
    const trip = await createTripListing(
      {
        organizationId: orgId,
        title: `Falcor Test Trip ${Date.now()}`,
        destination: "Hampi",
        citySlug: "bengaluru",
        departureLabel: "Fri, 18 Dec · 9:00 PM",
        returnLabel: "Sun, 20 Dec · 8:00 PM",
        priceInr: 10,
        advanceInr: 1,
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
    assert.equal(tripReq.booking.paymentStatus, "PENDING");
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
    assert.equal(tripIntent.intentVariant, "STANDARD_UPI_NO_TN");
    assert.equal(tripIntent.diagnostics?.bookingCategory, "TRIP_ADVANCE");
    assert.equal(
      tripIntent.upiPayUri,
      buildUpiPaymentRequest(
        {
          upiId: FALCOR_VPA,
          payeeName: FALCOR_PAYEE,
          amountInr: tripReq.booking.advanceInr,
          referenceCode: tripReq.booking.referenceCode
        },
        { omitTransactionNote: true }
      ).uri
    );
  });
});

test("manual UPI ID and QR fallbacks remain present in both CheckoutFlow and DirectUpiPaymentPanel", () => {
  const checkoutSrc = readFileSync(new URL("../src/components/checkout/CheckoutFlow.tsx", import.meta.url), "utf8");
  const panelSrc = readFileSync(new URL("../src/components/DirectUpiPaymentPanel.tsx", import.meta.url), "utf8");
  assert.match(checkoutSrc, /pay-p2m-fallback/);
  assert.match(checkoutSrc, /CopyRow label="UPI ID" value=\{c\.payee\.upiId\}/);
  assert.match(checkoutSrc, /QrImage payload=\{c\.payee\.qrPayload\}/);
  assert.match(panelSrc, /primary-copy-btn/);
  assert.match(panelSrc, /copy-vpa-btn/);
  assert.match(panelSrc, /qrPayload/);
});

test("diagnostic logging schema strictly allows safe fields only and rejects PII or unknown properties", () => {
  const valid = upiLaunchDiagnosticSchema.parse({
    variant: "STANDARD_UPI_NO_TN",
    tnPresent: false,
    trPresent: false,
    mcPresent: false,
    paymentMethod: "DIRECT_UPI",
    bookingCategory: "EXCLUSIVE_ACCESS",
    attemptTimestamp: "2026-12-13T06:30:00.000Z",
    launchResult: "LAUNCH_ATTEMPTED",
    correlationRef: "MEM-087E46"
  });
  assert.equal(valid.correlationRef, "MEM-087E46");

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
