import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseUpiPaymentUri, UPI_ALLOWED_PARAMS } from "@nightlifez/shared";
import {
  ANDROID_WIZARD_STEPS,
  buildManualPayStep2Copy,
  buildManualVerifyChecklist,
  clampWizardStep,
  copyToClipboardWithFallback,
  parseStoredWizardStep,
  readStoredWizardStep,
  wizardStorageKey,
  writeStoredWizardStep
} from "../src/lib/androidUpiWizard.ts";
import { getCheckoutView, submitCheckoutPaid } from "../src/lib/checkoutService.ts";
import {
  createMembershipPlan,
  createMembershipRequest,
  createTripBookingRequest,
  createTripListing,
  decideMembershipPayment,
  decideTripAdvancePayment,
  submitTripAdvanceUpiClaim
} from "../src/lib/communityModulesService.ts";
import { getMemoryStore } from "../src/lib/memoryStore.ts";
import { upsertOrganiserPaymentProfile, verifyOrganiserUpiPayment } from "../src/lib/organiserPaymentService.ts";
import { createDemoBooking, listCitiesAndEvents } from "../src/lib/repository.ts";
import { evaluateOrgP2mIntentCheckout } from "../src/lib/upiP2mIntentService.ts";

const OWNER = { id: "usr_wizard_owner", email: "owner@wizard.test", role: "organiser_owner" };
const ORG_ID = "org-nightlifez-originals";
const VPA = "wizard.merchant@okicici";
const PAYEE = "Wizard Nightlife Co";
const ANDROID_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";

test("wizard metadata defines all 5 progressive steps and safe persistence/clamping", () => {
  assert.deepEqual(
    ANDROID_WIZARD_STEPS.map((s) => s.step),
    [1, 2, 3, 4, 5]
  );
  assert.equal(clampWizardStep(0), 1);
  assert.equal(clampWizardStep(-3), 1);
  assert.equal(clampWizardStep(Number.NaN), 1);
  assert.equal(clampWizardStep(2.9), 2);
  assert.equal(clampWizardStep(5), 5);
  assert.equal(clampWizardStep(9), 5);

  assert.equal(parseStoredWizardStep(null), 1);
  assert.equal(parseStoredWizardStep("invalid"), 1);
  assert.equal(parseStoredWizardStep("5"), 5);
  assert.equal(wizardStorageKey("ticket", "nlz-123"), "nlz-android-upi-wizard-v5:ticket:NLZ-123");

  // Fake window.sessionStorage roundtrip for page refresh / app-switch persistence
  const store = new Map<string, string>();
  const origWindow = (globalThis as Record<string, unknown>).window;
  (globalThis as Record<string, unknown>).window = {
    sessionStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      }
    }
  };
  try {
    assert.equal(readStoredWizardStep("pass", "MEM-999"), 1);
    writeStoredWizardStep("pass", "MEM-999", 4);
    assert.equal(readStoredWizardStep("pass", "MEM-999"), 4);
    writeStoredWizardStep("pass", "MEM-999", 5);
    assert.equal(readStoredWizardStep("pass", "MEM-999"), 5);
  } finally {
    (globalThis as Record<string, unknown>).window = origWindow;
  }
});

test("manual pay step 2 and step 4 verification checklist match specification with zero UPI/intent URLs", () => {
  const step2 = buildManualPayStep2Copy(VPA);
  assert.equal(
    step2.headline,
    "Open Google Pay, PhonePe, Paytm or your preferred UPI app. Choose Pay to UPI ID / UPI ID or mobile number."
  );
  assert.ok(step2.pasteHint.includes(VPA));

  const checklist = buildManualVerifyChecklist({
    payeeName: PAYEE,
    upiId: VPA,
    amountDisplay: "₹1,250.00",
    amountText: "1250"
  });
  assert.equal(checklist.length, 3);
  assert.ok(checklist[0].includes(PAYEE));
  assert.ok(checklist[1].includes(VPA));
  assert.ok(checklist[2].includes("₹1,250.00") && checklist[2].includes("1250"));
  for (const s of [step2.headline, step2.pasteHint, ...checklist]) {
    assert.doesNotMatch(s, /(?:upi|intent|tez|phonepe|paytmmp|gpay):\/\//i);
  }
});

test("copyToClipboardWithFallback succeeds via Clipboard API, falls back to execCommand, and returns false when blocked", async () => {
  const origNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
  const setGlobal = (name: string, value: unknown) => {
    Object.defineProperty(globalThis, name, { configurable: true, writable: true, value });
  };

  try {
    let copied = "";
    setGlobal("navigator", {
      clipboard: {
        writeText: async (v: string) => {
          copied = v;
        }
      }
    });
    assert.equal(await copyToClipboardWithFallback(VPA), true);
    assert.equal(copied, VPA);

    // Reject async clipboard -> falls back cleanly to execCommand("copy")
    let execCalled = false;
    const fakeTa = {
      value: "",
      style: {} as Record<string, string>,
      setAttribute() {},
      focus() {},
      select() {}
    };
    setGlobal("navigator", {
      clipboard: {
        writeText: async () => {
          throw new Error("Permission denied");
        }
      }
    });
    setGlobal("document", {
      createElement: () => fakeTa,
      body: { appendChild() {}, removeChild() {} },
      execCommand: (cmd: string) => {
        execCalled = cmd === "copy";
        return true;
      }
    });
    assert.equal(await copyToClipboardWithFallback(VPA), true);
    assert.equal(execCalled, true);
    assert.equal(fakeTa.value, VPA);

    // Both clipboard API and execCommand blocked -> returns false so UI exposes manual fallback
    setGlobal("document", {
      createElement: () => fakeTa,
      body: { appendChild() {}, removeChild() {} },
      execCommand: () => false
    });
    assert.equal(await copyToClipboardWithFallback(VPA), false);
  } finally {
    if (origNav) Object.defineProperty(globalThis, "navigator", origNav);
    if (origDoc) Object.defineProperty(globalThis, "document", origDoc);
  }
});

test("Android UI & checkout source files never construct or launch upi://pay or intent://pay and keep desktop/QR unchanged", () => {
  const wizardSrc = readFileSync(new URL("../src/components/checkout/AndroidManualUpiWizard.tsx", import.meta.url), "utf8");
  const checkoutSrc = readFileSync(new URL("../src/components/checkout/CheckoutFlow.tsx", import.meta.url), "utf8");
  const panelSrc = readFileSync(new URL("../src/components/DirectUpiPaymentPanel.tsx", import.meta.url), "utf8");

  for (const src of [wizardSrc, checkoutSrc, panelSrc]) {
    const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    assert.doesNotMatch(code, /upi:\/\/pay/i);
    assert.doesNotMatch(code, /intent:\/\/pay/i);
    assert.doesNotMatch(code, /buildP2mAndroidIntentUrl|buildIntentLaunchUrl/);
  }
  assert.match(checkoutSrc, /const androidWizard = android && Boolean\(c\.payee\);/);
  assert.match(checkoutSrc, /submittingRef/);
  assert.match(checkoutSrc, /testId="pay-qr"/);
  assert.match(panelSrc, /const showAndroidWizard = android && status === "PENDING_PAYMENT";/);
  assert.match(panelSrc, /submittingRef/);
  assert.match(panelSrc, /data-testid=\{t\("desktop-layout"\)\}/);
});

test("Android manual wizard preserves server amount/VPA, UTR validation, duplicate protection, pending state & exactly-once issuance across Event, Membership and Trip", async () => {
  await upsertOrganiserPaymentProfile(
    ORG_ID,
    { upiEnabled: true, upiId: VPA, payeeDisplayName: PAYEE },
    OWNER
  );
  const store = getMemoryStore();

  try {
    // 1. Event Ticket
    const { events } = await listCitiesAndEvents({}, { includeNonPublished: true });
    const event = events.find((e) => e.organizationId === ORG_ID && e.tiers.some((t) => t.remainingQuota >= 2 && t.priceInr > 0));
    assert.ok(event);
    const tier = event.tiers.find((t) => t.remainingQuota >= 2 && t.priceInr > 0)!;
    const booking = await createDemoBooking(
      {
        eventSlug: event.slug,
        attendeeName: "Android Event Buyer",
        attendeeEmail: "evt@wizard.test",
        items: [{ tierId: tier.id, quantity: 1 }],
        paymentChannel: "ORGANISER_UPI",
        idempotencyKey: `wiz-evt-${Date.now()}`
      },
      { userId: "usr_wiz_evt" }
    );
    const evtCheckout = await getCheckoutView(
      "ticket",
      booking.id,
      { userId: "usr_wiz_evt", phone: null },
      { userAgent: ANDROID_UA, env: { UPI_ONE_TAP_INTENT_ENABLED: "true" } }
    );
    assert.ok(evtCheckout);
    assert.equal(evtCheckout.view.payee?.upiId, VPA);
    assert.equal(evtCheckout.view.amountInr, booking.totalInr);
    assert.equal(evtCheckout.view.p2mIntent?.upiPayUri, null);
    assert.equal(evtCheckout.view.p2mIntent?.ineligibleReason, "ANDROID_MANUAL_WIZARD");
    const qrParams = parseUpiPaymentUri(evtCheckout.view.payee!.qrPayload);
    assert.deepEqual(Object.keys(qrParams), [...UPI_ALLOWED_PARAMS]);
    assert.equal(qrParams.pa, VPA);
    assert.equal(qrParams.am, booking.totalInr.toFixed(2));

    // Malformed UTR rejected
    await assert.rejects(
      () => submitCheckoutPaid("ticket", booking.id, { payerName: "Android Buyer", utr: "bad!" }, { userId: "usr_wiz_evt", phone: null }),
      /Invalid/i
    );

    const dupUtr = `88${String(Date.now()).slice(-10)}`;
    const afterClaim = await submitCheckoutPaid(
      "ticket",
      booking.id,
      { payerName: "Android Buyer", utr: dupUtr },
      { userId: "usr_wiz_evt", phone: null }
    );
    assert.equal(afterClaim.state, "WAITING", "UTR submission never auto-confirms");
    assert.equal(afterClaim.tickets.length, 0);

    // Organiser verifies -> exactly once issuance
    await verifyOrganiserUpiPayment(
      booking.id,
      { decision: "APPROVE", expectedAmountInr: booking.totalInr, expectedReferenceCode: booking.referenceCode },
      OWNER
    );
    assert.equal(store.tickets.filter((t) => t.bookingId === booking.id).length, 1);

    // 2. Exclusive Access Membership (also tests duplicate UTR protection across bookings)
    const plan = await createMembershipPlan(
      {
        organizationId: ORG_ID,
        name: `Wizard Circle ${Date.now()}`,
        description: "Wizard pass",
        priceInr: 299,
        durationDays: 30,
        perks: ["Entry"],
        privateInviteUrl: "https://chat.whatsapp.com/wizard"
      },
      OWNER
    );
    const mem = await createMembershipRequest({
      planId: plan.id,
      userId: "usr_wiz_mem",
      memberName: "Android Member",
      memberEmail: "mem@wizard.test",
      memberPhone: "+919800200201"
    });
    const memCheckout = await getCheckoutView(
      "pass",
      mem.membership.id,
      { userId: "usr_wiz_mem", phone: "+919800200201" },
      { userAgent: ANDROID_UA, env: { UPI_ONE_TAP_INTENT_ENABLED: "true" } }
    );
    assert.ok(memCheckout);
    assert.equal(memCheckout.view.payee?.upiId, VPA);
    assert.equal(memCheckout.view.amountInr, 299);
    assert.equal(memCheckout.view.p2mIntent?.upiPayUri, null);

    // Duplicate UTR from Event booking must fail closed
    await assert.rejects(
      () => submitCheckoutPaid("pass", mem.membership.id, { payerName: "Android Member", utr: dupUtr }, { userId: "usr_wiz_mem", phone: "+919800200201" }),
      /already used|duplicate/i
    );

    const uniqueMemUtr = `89${String(Date.now()).slice(-10)}`;
    const memAfter = await submitCheckoutPaid(
      "pass",
      mem.membership.id,
      { payerName: "Android Member", utr: uniqueMemUtr },
      { userId: "usr_wiz_mem", phone: "+919800200201" }
    );
    assert.equal(memAfter.state, "WAITING");
    await decideMembershipPayment(
      mem.membership.id,
      ORG_ID,
      { decision: "APPROVE", expectedAmountInr: 299, expectedReferenceCode: mem.membership.referenceCode },
      OWNER
    );
    assert.equal(store.memberships.find((m) => m.id === mem.membership.id)?.status, "ACTIVE");

    // 3. Community Trip
    const trip = await createTripListing(
      {
        organizationId: ORG_ID,
        title: `Wizard Trip ${Date.now()}`,
        destination: "Coorg",
        citySlug: "bengaluru",
        departureLabel: "Fri 9 PM",
        returnLabel: "Sun 8 PM",
        priceInr: 3000,
        advanceInr: 500,
        totalSeats: 8,
        pickupPoints: [{ id: "pk_wiz", label: "Indiranagar", timeLabel: "9 PM", address: "100ft Rd" }],
        summary: "Wizard trip"
      },
      OWNER
    );
    const tripReq = await createTripBookingRequest({
      tripSlug: trip.slug,
      travellerName: "Android Traveller",
      travellerEmail: "trip@wizard.test",
      travellerPhone: "+919800200202",
      pickupPointId: "pk_wiz",
      seats: 1
    });
    const tripIntent = await evaluateOrgP2mIntentCheckout({
      organizationId: tripReq.booking.organizationId,
      amountInr: tripReq.booking.advanceInr,
      referenceCode: tripReq.booking.referenceCode,
      payable: true,
      bookingCategory: "TRIP_ADVANCE",
      userAgent: ANDROID_UA,
      env: { UPI_ONE_TAP_INTENT_ENABLED: "true" }
    });
    assert.equal(tripIntent.upiPayUri, null);
    assert.equal(tripIntent.ineligibleReason, "ANDROID_MANUAL_WIZARD");

    const tripUtr = `90${String(Date.now()).slice(-10)}`;
    await submitTripAdvanceUpiClaim(tripReq.booking.referenceCode, tripUtr, { claimToken: tripReq.claimToken });
    assert.equal(store.tripBookings.find((b) => b.id === tripReq.booking.id)?.paymentStatus, "AWAITING_VERIFICATION");
    await decideTripAdvancePayment(
      tripReq.booking.id,
      ORG_ID,
      { decision: "APPROVE", expectedAmountInr: 500, expectedReferenceCode: tripReq.booking.referenceCode },
      OWNER
    );
    assert.equal(store.tripBookings.find((b) => b.id === tripReq.booking.id)?.paymentStatus, "ADVANCE_PAID");
  } finally {
    await upsertOrganiserPaymentProfile(ORG_ID, { upiEnabled: false, upiId: null, payeeDisplayName: null }, OWNER);
  }
});
