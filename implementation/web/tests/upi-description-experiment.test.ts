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
  isAllowedByOmitTransactionNoteAllowlist,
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

test("UPI_ONE_TAP_OMIT_TRANSACTION_NOTE defaults OFF and toggles standard UPI intent description cleanly", () => {
  assert.equal(isUpiOneTapOmitTransactionNoteEnabled({}), false);
  assert.equal(isUpiOneTapOmitTransactionNoteEnabled({ UPI_ONE_TAP_OMIT_TRANSACTION_NOTE: "false" }), false);
  assert.equal(isUpiOneTapOmitTransactionNoteEnabled({ UPI_ONE_TAP_OMIT_TRANSACTION_NOTE: "0" }), false);
  assert.equal(isUpiOneTapOmitTransactionNoteEnabled({ UPI_ONE_TAP_OMIT_TRANSACTION_NOTE: "true" }), true);
  assert.equal(isUpiOneTapOmitTransactionNoteEnabled({ UPI_ONE_TAP_OMIT_TRANSACTION_NOTE: " 1 " }), true);
});

test("baseline vs description-free experiment: URI encoding, Android wrapper, QR consistency, and parameter parity", async () => {
  const orgId = "org-nightlifez-originals";
  await withFalcorUpi(orgId, async () => {
    const referenceCode = "MEM-AFE91A";
    const amountInr = 1;

    // 1. Baseline (flag disabled)
    const baseline = await evaluateOrgP2mIntentCheckout({
      organizationId: orgId,
      amountInr,
      referenceCode,
      payable: true,
      bookingCategory: "EXCLUSIVE_ACCESS",
      userAgent: ANDROID_CHROME_UA,
      viewerUserId: "usr_exp_1",
      env: { UPI_ONE_TAP_INTENT_ENABLED: "true" },
      production: true
    });
    assert.equal(baseline.enabled, true);
    assert.equal(baseline.eligible, true);
    assert.equal(baseline.intentMode, "STANDARD_UPI");
    assert.equal(baseline.intentVariant, "STANDARD_UPI_BASELINE");
    assert.equal(baseline.mcc, null);
    assert.equal(baseline.signed, false);
    assert.equal(
      baseline.upiPayUri,
      "upi://pay?pa=biz.falcorco354@fbl&pn=FALCOR%20COMMERCIAL%20PRIVATE%20LIMITED&am=1.00&cu=INR&tn=NIGHTLIFEZ%20MEM-AFE91A"
    );

    // 2. Description-free experiment (flag enabled + matching user allowlist)
    const experiment = await evaluateOrgP2mIntentCheckout({
      organizationId: orgId,
      amountInr,
      referenceCode,
      payable: true,
      bookingCategory: "EXCLUSIVE_ACCESS",
      userAgent: ANDROID_CHROME_UA,
      viewerUserId: "usr_exp_1",
      env: {
        UPI_ONE_TAP_INTENT_ENABLED: "true",
        UPI_ONE_TAP_OMIT_TRANSACTION_NOTE: "true",
        UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_USER_IDS: "usr_exp_1"
      },
      production: true
    });
    assert.equal(experiment.enabled, true);
    assert.equal(experiment.eligible, true);
    assert.equal(experiment.intentMode, "STANDARD_UPI");
    assert.equal(experiment.intentVariant, "STANDARD_UPI_NO_TN");
    assert.equal(experiment.mcc, null);
    assert.equal(experiment.signed, false);
    assert.equal(
      experiment.upiPayUri,
      "upi://pay?pa=biz.falcorco354@fbl&pn=FALCOR%20COMMERCIAL%20PRIVATE%20LIMITED&am=1.00&cu=INR"
    );

    // Verify no tn=, tn=null, empty tn, +, or double-encoding
    assert.doesNotMatch(experiment.upiPayUri!, /(?:^|[?&])tn=/i);
    assert.doesNotMatch(experiment.upiPayUri!, /null/i);
    assert.doesNotMatch(experiment.upiPayUri!, /\+/);
    assert.doesNotMatch(experiment.upiPayUri!, /%25/);

    const baseParams = parseUpiPaymentUri(baseline.upiPayUri!);
    const expParams = parseUpiPaymentUri(experiment.upiPayUri!);
    assert.deepEqual(Object.keys(baseParams), [...UPI_ALLOWED_PARAMS]);
    assert.deepEqual(Object.keys(expParams), [...UPI_BASE_ALLOWED_PARAMS]);
    assert.equal(expParams.pa, baseParams.pa);
    assert.equal(expParams.pn, baseParams.pn);
    assert.equal(expParams.am, baseParams.am);
    assert.equal(expParams.cu, "INR");
    assert.equal("tn" in expParams, false);
    assert.equal("tr" in expParams, false);
    assert.equal("mc" in expParams, false);

    // 3. Android intent wrapper preserves every parameter cleanly
    const fb = fallbackUrlFor("https://nightlifez.com/checkout/pass/mem_1", UPI_APP_UNAVAILABLE_HASH);
    const wrappedBaseline = buildP2mAndroidIntentUrl(baseline.upiPayUri!, fb);
    const wrappedExp = buildP2mAndroidIntentUrl(experiment.upiPayUri!, fb);
    assert.deepEqual(parseUpiP2mIntentUri(wrappedBaseline), baseParams);
    assert.deepEqual(parseUpiP2mIntentUri(wrappedExp), expParams);
    assert.equal(wrappedExp.includes("package="), false);
    assert.ok(wrappedExp.includes(`S.browser_fallback_url=${encodeURIComponent(fb)};end`));

    // 4. QR payload vs app-launch payload derive from the same canonical request
    const canonical = buildCanonicalUpiCheckoutPayloads(
      { upiId: FALCOR_VPA, payeeName: FALCOR_PAYEE, amountInr, referenceCode },
      { omitIntentTransactionNote: true }
    );
    const decodedQr = await decodeQr(canonical.qrRequest.uri);
    const qrParams = parseUpiPaymentUri(decodedQr);
    assert.equal(qrParams.pa, expParams.pa);
    assert.equal(qrParams.pn, expParams.pn);
    assert.equal(qrParams.am, expParams.am);
    assert.equal(qrParams.cu, expParams.cu);
    assert.equal(qrParams.tn, `NIGHTLIFEZ ${referenceCode}`);
  });
});

test("all booking categories (Event, Exclusive Access, Community Trip, Payment Order) use shared implementation, preserve pending state, manual fallback, and issue tickets once", async () => {
  const orgId = "org-nightlifez-originals";
  const store = getMemoryStore();
  const { events } = await listCitiesAndEvents({}, { includeNonPublished: true });
  const event = events.find((e) => e.organizationId === orgId && e.tiers.some((t) => t.remainingQuota >= 2 && t.priceInr > 0));
  assert.ok(event, "Expected paid event with quota");
  const tier = event.tiers.find((t) => t.remainingQuota >= 2 && t.priceInr > 0)!;

  await withFalcorUpi(orgId, async () => {
    const expEnv = {
      UPI_ONE_TAP_INTENT_ENABLED: "true",
      UPI_ONE_TAP_OMIT_TRANSACTION_NOTE: "true",
      UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_USER_IDS: "usr_desc_evt_1,usr_desc_pass_1,usr_desc_trip_1"
    };

    // A. Event ticket checkout
    const b1 = await createDemoBooking(
      {
        eventSlug: event.slug,
        attendeeName: "Test Buyer One",
        attendeeEmail: "buyer1@nightlifez.test",
        items: [{ tierId: tier.id, quantity: 1 }],
        paymentChannel: "ORGANISER_UPI",
        idempotencyKey: `desc-exp-evt-1-${Date.now()}`
      },
      { userId: "usr_desc_evt_1" }
    );
    const b2 = await createDemoBooking(
      {
        eventSlug: event.slug,
        attendeeName: "Test Buyer Two",
        attendeeEmail: "buyer2@nightlifez.test",
        items: [{ tierId: tier.id, quantity: 1 }],
        paymentChannel: "ORGANISER_UPI",
        idempotencyKey: `desc-exp-evt-2-${Date.now()}`
      },
      { userId: "usr_desc_evt_2" }
    );
    assert.notEqual(b1.referenceCode, b2.referenceCode, "booking references must be unique");

    const ticketCheckout = await getCheckoutView(
      "ticket",
      b1.id,
      { userId: "usr_desc_evt_1", phone: null },
      { userAgent: ANDROID_CHROME_UA, env: expEnv }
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

    // Payment order path for same event booking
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
      userId: "usr_desc_pass_1",
      memberName: "Pass Tester",
      memberEmail: "pass@nightlifez.test",
      memberPhone: "+919800100100"
    });
    assert.equal(memReq.membership.status, "PENDING_PAYMENT");
    const passCheckout = await getCheckoutView(
      "pass",
      memReq.membership.id,
      { userId: "usr_desc_pass_1", phone: "+919800100100" },
      { userAgent: ANDROID_CHROME_UA, env: expEnv }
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

    // C. Community trip checkout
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
      viewerUserId: "usr_desc_trip_1",
      env: expEnv,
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
    correlationRef: "MEM-AFE91A"
  });
  assert.equal(valid.correlationRef, "MEM-AFE91A");

  // Rejects invalid/PII-looking correlationRef (e.g., phone number)
  assert.equal(
    upiLaunchDiagnosticSchema.safeParse({
      ...valid,
      correlationRef: "+919876543210"
    }).success,
    false
  );
  // Rejects invalid launchResult
  assert.equal(
    upiLaunchDiagnosticSchema.safeParse({
      ...valid,
      launchResult: "PAYMENT_CONFIRMED"
    }).success,
    false
  );
});

test("fail-closed allowlist guard for UPI_ONE_TAP_OMIT_TRANSACTION_NOTE covers flag, allowlists, auth, malformed values, and tenant isolation", async () => {
  const testOrg = "org-nightlifez-originals";
  const otherOrg = "org-harbor-collective";
  const testUser = "usr_allowlist_tester";
  const ordinaryUser = "usr_ordinary_buyer";

  // Unit checks on isAllowedByOmitTransactionNoteAllowlist
  assert.equal(isAllowedByOmitTransactionNoteAllowlist(testOrg, testUser, {}), false, "missing allowlists fail closed");
  assert.equal(
    isAllowedByOmitTransactionNoteAllowlist(testOrg, testUser, {
      UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_USER_IDS: "",
      UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_ORGS: "   , , "
    }),
    false,
    "empty / whitespace / comma-only allowlists fail closed"
  );
  assert.equal(
    isAllowedByOmitTransactionNoteAllowlist(testOrg, null, {
      UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_ORGS: testOrg
    }),
    false,
    "unauthenticated user (null) is never eligible even when org is allowlisted"
  );
  for (const unauth of [undefined, "", "   ", "null", "undefined"]) {
    assert.equal(
      isAllowedByOmitTransactionNoteAllowlist(testOrg, unauth, {
        UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_USER_IDS: "null,undefined",
        UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_ORGS: testOrg
      }),
      false,
      `unauthenticated/sentinel userId ${String(unauth)} must fail closed`
    );
  }
  for (const malformed of ["*", `${testUser}, *`, `${testUser};${ordinaryUser}`, `${testUser} ${ordinaryUser}`, `["${testUser}"]`]) {
    assert.equal(
      isAllowedByOmitTransactionNoteAllowlist(testOrg, testUser, {
        UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_USER_IDS: malformed
      }),
      false,
      `malformed user allowlist ${malformed} must fail closed`
    );
    assert.equal(
      isAllowedByOmitTransactionNoteAllowlist(testOrg, testUser, {
        UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_ORGS: malformed
      }),
      false,
      `malformed org allowlist ${malformed} must fail closed`
    );
  }
  assert.equal(
    isAllowedByOmitTransactionNoteAllowlist(otherOrg, testUser, {
      UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_USER_IDS: ` ${testUser} , usr_other `
    }),
    true,
    "matching test user is eligible"
  );
  assert.equal(
    isAllowedByOmitTransactionNoteAllowlist(testOrg, ordinaryUser, {
      UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_ORGS: testOrg
    }),
    true,
    "authenticated user on matching authorised org is eligible"
  );
  assert.equal(
    isAllowedByOmitTransactionNoteAllowlist(otherOrg, ordinaryUser, {
      UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_USER_IDS: testUser,
      UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_ORGS: testOrg
    }),
    false,
    "non-matching user and non-matching org are not eligible"
  );

  // End-to-end checkout evaluation tests against Falcor VPA
  await withFalcorUpi(testOrg, async () => {
    const { events } = await listCitiesAndEvents({}, { includeNonPublished: true });
    const event = events.find((e) => e.organizationId === testOrg && e.tiers.some((t) => t.remainingQuota >= 3 && t.priceInr > 0));
    assert.ok(event);
    const tier = event.tiers.find((t) => t.remainingQuota >= 3 && t.priceInr > 0)!;

    const testBooking = await createDemoBooking(
      {
        eventSlug: event.slug,
        attendeeName: "Allowlisted Tester",
        attendeeEmail: "tester@nightlifez.test",
        items: [{ tierId: tier.id, quantity: 1 }],
        paymentChannel: "ORGANISER_UPI",
        idempotencyKey: `allow-test-${Date.now()}`
      },
      { userId: testUser }
    );
    const ordinaryBooking = await createDemoBooking(
      {
        eventSlug: event.slug,
        attendeeName: "Ordinary Customer",
        attendeeEmail: "ordinary@nightlifez.test",
        items: [{ tierId: tier.id, quantity: 1 }],
        paymentChannel: "ORGANISER_UPI",
        idempotencyKey: `allow-ord-${Date.now()}`
      },
      { userId: ordinaryUser }
    );

    // 1. Flag OFF with matching allowlist -> retains baseline tn
    const flagOff = await getCheckoutView(
      "ticket",
      testBooking.id,
      { userId: testUser, phone: null },
      {
        userAgent: ANDROID_CHROME_UA,
        env: {
          UPI_ONE_TAP_INTENT_ENABLED: "true",
          UPI_ONE_TAP_OMIT_TRANSACTION_NOTE: "false",
          UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_USER_IDS: testUser,
          UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_ORGS: testOrg
        }
      }
    );
    assert.equal(flagOff?.view.p2mIntent?.intentVariant, "STANDARD_UPI_BASELINE");
    assert.equal(parseUpiPaymentUri(flagOff!.view.p2mIntent!.upiPayUri!).tn, `NIGHTLIFEZ ${testBooking.referenceCode}`);

    // 2. Flag ON with no allowlist -> fails closed, retains baseline tn
    const noAllowlist = await getCheckoutView(
      "ticket",
      testBooking.id,
      { userId: testUser, phone: null },
      {
        userAgent: ANDROID_CHROME_UA,
        env: {
          UPI_ONE_TAP_INTENT_ENABLED: "true",
          UPI_ONE_TAP_OMIT_TRANSACTION_NOTE: "true"
        }
      }
    );
    assert.equal(noAllowlist?.view.p2mIntent?.intentVariant, "STANDARD_UPI_BASELINE");
    assert.equal(parseUpiPaymentUri(noAllowlist!.view.p2mIntent!.upiPayUri!).tn, `NIGHTLIFEZ ${testBooking.referenceCode}`);

    // 3. Flag ON + user allowlist -> testUser omits tn, ordinary customer in SAME org retains tn & QR
    const userOnlyEnv = {
      UPI_ONE_TAP_INTENT_ENABLED: "true",
      UPI_ONE_TAP_OMIT_TRANSACTION_NOTE: "true",
      UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_USER_IDS: testUser
    };
    const testerView = await getCheckoutView(
      "ticket",
      testBooking.id,
      { userId: testUser, phone: null },
      { userAgent: ANDROID_CHROME_UA, env: userOnlyEnv }
    );
    const ordinaryView = await getCheckoutView(
      "ticket",
      ordinaryBooking.id,
      { userId: ordinaryUser, phone: null },
      { userAgent: ANDROID_CHROME_UA, env: userOnlyEnv }
    );
    assert.equal(testerView?.view.p2mIntent?.intentVariant, "STANDARD_UPI_NO_TN");
    assert.equal("tn" in parseUpiPaymentUri(testerView!.view.p2mIntent!.upiPayUri!), false);
    assert.equal(ordinaryView?.view.p2mIntent?.intentVariant, "STANDARD_UPI_BASELINE");
    assert.equal(
      parseUpiPaymentUri(ordinaryView!.view.p2mIntent!.upiPayUri!).tn,
      `NIGHTLIFEZ ${ordinaryBooking.referenceCode}`
    );
    assert.equal(
      parseUpiPaymentUri(ordinaryView!.view.payee!.qrPayload).tn,
      `NIGHTLIFEZ ${ordinaryBooking.referenceCode}`
    );

    // 4. Tenant isolation: ordinaryUser cannot read testUser's booking view
    const crossTenant = await getCheckoutView(
      "ticket",
      testBooking.id,
      { userId: ordinaryUser, phone: null },
      { userAgent: ANDROID_CHROME_UA, env: userOnlyEnv }
    );
    assert.equal(crossTenant, null);

    // 5. Flag ON + org allowlist -> authenticated user on testOrg omits tn; non-matching org keeps tn; unauthenticated keeps tn
    const orgOnlyEnv = {
      UPI_ONE_TAP_INTENT_ENABLED: "true",
      UPI_ONE_TAP_OMIT_TRANSACTION_NOTE: "true",
      UPI_ONE_TAP_OMIT_TRANSACTION_NOTE_ALLOWED_ORGS: testOrg
    };
    const orgMatchedView = await getCheckoutView(
      "ticket",
      ordinaryBooking.id,
      { userId: ordinaryUser, phone: null },
      { userAgent: ANDROID_CHROME_UA, env: orgOnlyEnv }
    );
    assert.equal(orgMatchedView?.view.p2mIntent?.intentVariant, "STANDARD_UPI_NO_TN");
    assert.equal("tn" in parseUpiPaymentUri(orgMatchedView!.view.p2mIntent!.upiPayUri!), false);

    const unauthOrgIntent = await evaluateOrgP2mIntentCheckout({
      organizationId: testOrg,
      amountInr: 1,
      referenceCode: "TRP-UNAUTH1",
      payable: true,
      bookingCategory: "TRIP_ADVANCE",
      userAgent: ANDROID_CHROME_UA,
      viewerUserId: null,
      env: orgOnlyEnv,
      production: true
    });
    assert.equal(unauthOrgIntent.eligible, true);
    assert.equal(unauthOrgIntent.intentVariant, "STANDARD_UPI_BASELINE");
    assert.equal(parseUpiPaymentUri(unauthOrgIntent.upiPayUri!).tn, "NIGHTLIFEZ TRP-UNAUTH1");

    await withFalcorUpi(otherOrg, async () => {
      const nonMatchingOrgIntent = await evaluateOrgP2mIntentCheckout({
        organizationId: otherOrg,
        amountInr: 1,
        referenceCode: "NLZ-OTHER1",
        payable: true,
        bookingCategory: "EVENT_TICKET",
        userAgent: ANDROID_CHROME_UA,
        viewerUserId: ordinaryUser,
        env: orgOnlyEnv,
        production: true
      });
      assert.equal(nonMatchingOrgIntent.eligible, true);
      assert.equal(nonMatchingOrgIntent.intentVariant, "STANDARD_UPI_BASELINE");
      assert.equal(parseUpiPaymentUri(nonMatchingOrgIntent.upiPayUri!).tn, "NIGHTLIFEZ NLZ-OTHER1");
    });
  });
});
