import test from "node:test";
import assert from "node:assert/strict";
import { parseUpiP2mIntentUri, parseUpiPaymentUri } from "@nightlifez/shared";
import { getMemoryStore } from "../src/lib/memoryStore.ts";
import { createDemoBooking, listCitiesAndEvents } from "../src/lib/repository.ts";
import { getCheckoutView, submitCheckoutPaid } from "../src/lib/checkoutService.ts";
import { upsertOrganiserPaymentProfile } from "../src/lib/organiserPaymentService.ts";
import { decidePaymentClaim } from "../src/lib/paymentInboxService.ts";
import {
  buildP2mAndroidIntentUrl,
  fallbackUrlFor,
  isEligibleP2mMobileUserAgent,
  isFirefoxAndroidUserAgent,
  UPI_APP_UNAVAILABLE_HASH
} from "../src/lib/upiLaunch.ts";
import {
  evaluateOrgP2mIntentCheckout,
  isAllowedByOneTapAllowlist,
  isAllowedByP2mAllowlist,
  isUpiOneTapIntentEnabled,
  isUpiP2mIntentCheckoutEnabled,
  resolveOrgP2mMerchantMcc
} from "../src/lib/upiP2mIntentService.ts";

const ANDROID_CHROME_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const ANDROID_FIREFOX_UA =
  "Mozilla/5.0 (Android 14; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0";
const ANDROID_WEBVIEW_UA =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8 wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 Instagram 350.0.0";
const IOS_SAFARI_UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
const DESKTOP_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const OWNER = { id: "usr-p2m-owner", email: "owner@p2m.test", role: "organiser_owner" };
const OTHER_OWNER = { id: "usr-other-owner", email: "other@p2m.test", role: "organiser_owner" };
const VPA = "p2m.merchant@ybl";
let seq = 0;

async function setupEvent(upiEnabled = true, upiId: string | null = VPA, payeeDisplayName: string | null = "P2M Club") {
  const { events } = await listCitiesAndEvents({}, { includeNonPublished: true });
  const event = events.find(
    (e) => e.organizationId && !e.approvalRequired && e.tiers.some((t) => t.remainingQuota >= 10 && t.priceInr > 0)
  );
  assert.ok(event, "seeded paid event");
  const orgId = event.organizationId!;
  const tier = event.tiers.find((t) => t.remainingQuota >= 10 && t.priceInr > 0)!;
  await upsertOrganiserPaymentProfile(
    orgId,
    { upiEnabled, upiId, payeeDisplayName },
    OWNER
  );
  return { event, orgId, tier };
}

async function createTicketHold(ctx: Awaited<ReturnType<typeof setupEvent>>, userId: string, qty = 1) {
  return createDemoBooking(
    {
      eventSlug: ctx.event.slug,
      attendeeName: "P2M Buyer",
      attendeeEmail: "",
      attendeePhone: "+919800000888",
      items: [{ tierId: ctx.tier.id, quantity: qty }],
      paymentChannel: "ORGANISER_UPI",
      idempotencyKey: `p2m-${userId}-${++seq}`
    },
    { userId }
  );
}

test("server feature flag UPI_P2M_INTENT_CHECKOUT_ENABLED defaults OFF and gates P2M payload", async () => {
  assert.equal(isUpiP2mIntentCheckoutEnabled({}), false);
  assert.equal(isUpiP2mIntentCheckoutEnabled({ UPI_P2M_INTENT_CHECKOUT_ENABLED: "false" }), false);
  assert.equal(isUpiP2mIntentCheckoutEnabled({ UPI_P2M_INTENT_CHECKOUT_ENABLED: "true" }), true);
  assert.equal(isUpiP2mIntentCheckoutEnabled({ UPI_P2M_INTENT_CHECKOUT_ENABLED: " 1 " }), true);

  const ctx = await setupEvent(true);
  const booking = await createTicketHold(ctx, "usr-p2m-flag");

  const offView = (
    await getCheckoutView("ticket", booking.id, { userId: "usr-p2m-flag", phone: "+919800000888" }, {
      userAgent: ANDROID_CHROME_UA,
      env: {}
    })
  )!.view;
  assert.equal(offView.p2mIntent?.enabled, false);
  assert.equal(offView.p2mIntent?.eligible, false);
  assert.equal(offView.p2mIntent?.ineligibleReason, "FEATURE_DISABLED");
  assert.equal(offView.p2mIntent?.upiPayUri, null);

  const onView = (
    await getCheckoutView("ticket", booking.id, { userId: "usr-p2m-flag", phone: "+919800000888" }, {
      userAgent: ANDROID_CHROME_UA,
      env: { UPI_P2M_INTENT_CHECKOUT_ENABLED: "true" }
    })
  )!.view;
  assert.equal(onView.p2mIntent?.enabled, true);
  assert.equal(onView.p2mIntent?.eligible, true);
  assert.equal(onView.p2mIntent?.signed, false);
  assert.equal(onView.p2mIntent?.mcc, "7922");
  assert.ok(onView.p2mIntent?.upiPayUri);

  const parsed = parseUpiP2mIntentUri(onView.p2mIntent!.upiPayUri!);
  assert.equal(parsed.pa, VPA);
  assert.equal(parsed.pn, "P2M Club");
  assert.equal(parsed.am, booking.totalInr.toFixed(2));
  assert.equal(parsed.cu, "INR");
  assert.equal(parsed.tr, booking.referenceCode);
  assert.equal(parsed.tn, `NIGHTLIFEZ ${booking.referenceCode}`);
  assert.equal(parsed.mc, "7922");
  assert.equal(parsed.mode, "04");
  assert.equal(parsed.purpose, "00");
});

test("device and browser eligibility blocks desktop, iOS, and Android in-app WebViews", () => {
  assert.deepEqual(isEligibleP2mMobileUserAgent(ANDROID_CHROME_UA), { eligible: true });
  assert.deepEqual(isEligibleP2mMobileUserAgent(ANDROID_FIREFOX_UA), { eligible: true });
  assert.equal(isFirefoxAndroidUserAgent(ANDROID_FIREFOX_UA), true);
  assert.equal(isFirefoxAndroidUserAgent(ANDROID_CHROME_UA), false);

  assert.deepEqual(isEligibleP2mMobileUserAgent(ANDROID_WEBVIEW_UA), {
    eligible: false,
    reason: "UNSUPPORTED_BROWSER"
  });
  assert.deepEqual(isEligibleP2mMobileUserAgent(IOS_SAFARI_UA), {
    eligible: false,
    reason: "UNSUPPORTED_DEVICE"
  });
  assert.deepEqual(isEligibleP2mMobileUserAgent(DESKTOP_UA), {
    eligible: false,
    reason: "UNSUPPORTED_DEVICE"
  });
});

test("Android intent URL wraps P2M params without package pinning and preserves browser_fallback_url", () => {
  const upiUri = `upi://pay?pa=${VPA}&pn=P2M%20Club&mc=7922&tr=NLZ-ABC123&am=500.00&cu=INR&tn=NIGHTLIFEZ%20NLZ-ABC123&mode=04&purpose=00`;
  const fb = fallbackUrlFor("https://preview.nightlifez.test/checkout/ticket/bk_1#old", UPI_APP_UNAVAILABLE_HASH);
  assert.equal(fb, "https://preview.nightlifez.test/checkout/ticket/bk_1#upi-app-unavailable");

  const chromeIntent = buildP2mAndroidIntentUrl(upiUri, fb);
  assert.ok(chromeIntent.startsWith("intent://pay?"));
  assert.ok(chromeIntent.includes("#Intent;scheme=upi;action=android.intent.action.VIEW;"));
  assert.ok(chromeIntent.includes(`S.browser_fallback_url=${encodeURIComponent(fb)};end`));
  assert.equal(chromeIntent.includes("package="), false, "must allow Android chooser for 'Pay with any UPI app'");
  assert.equal(parseUpiP2mIntentUri(chromeIntent).am, "500.00");

  const firefoxIntent = buildP2mAndroidIntentUrl(upiUri, fb, { includeFallback: false });
  assert.equal(firefoxIntent.includes("S.browser_fallback_url"), false);
  assert.ok(firefoxIntent.endsWith(";end"));
});

test("failure matrix: missing/invalid VPA, missing payee, invalid/zero amount, invalid MCC, expired hold, non-payable", async () => {
  const env = { UPI_P2M_INTENT_CHECKOUT_ENABLED: "true" };
  const ctx = await setupEvent(true);

  // Missing VPA (upiEnabled=false)
  await upsertOrganiserPaymentProfile(ctx.orgId, { upiEnabled: false, upiId: null, payeeDisplayName: null }, OWNER);
  const missingRes = await evaluateOrgP2mIntentCheckout({
    organizationId: ctx.orgId,
    amountInr: 100,
    referenceCode: "NLZ-FAIL01",
    payable: true,
    userAgent: ANDROID_CHROME_UA,
    env
  });
  assert.equal(missingRes.eligible, false);
  assert.equal(missingRes.ineligibleReason, "MISSING_VPA");
  assert.equal(missingRes.upiPayUri, null);

  // Invalid VPA injected directly in store (never silently substitutes a platform VPA)
  const store = getMemoryStore();
  const prof = store.organiserPaymentProfiles.find((p) => p.organizationId === ctx.orgId)!;
  prof.upiEnabled = true;
  prof.upiId = "bad-vpa";
  prof.payeeDisplayName = "P2M Club";
  const invalidVpaRes = await evaluateOrgP2mIntentCheckout({
    organizationId: ctx.orgId,
    amountInr: 100,
    referenceCode: "NLZ-FAIL02",
    payable: true,
    userAgent: ANDROID_CHROME_UA,
    env
  });
  assert.equal(invalidVpaRes.ineligibleReason, "INVALID_VPA");
  assert.equal(invalidVpaRes.upiPayUri, null);

  // Missing / unusable payee name
  prof.upiId = VPA;
  prof.payeeDisplayName = "!";
  const badPayeeRes = await evaluateOrgP2mIntentCheckout({
    organizationId: ctx.orgId,
    amountInr: 100,
    referenceCode: "NLZ-FAIL03",
    payable: true,
    userAgent: ANDROID_CHROME_UA,
    env
  });
  assert.equal(badPayeeRes.ineligibleReason, "MISSING_PAYEE_NAME");

  // Restore valid profile for remaining checks
  await upsertOrganiserPaymentProfile(ctx.orgId, { upiEnabled: true, upiId: VPA, payeeDisplayName: "P2M Club" }, OWNER);

  // Zero / negative / over-limit amount
  const zeroRes = await evaluateOrgP2mIntentCheckout({
    organizationId: ctx.orgId,
    amountInr: 0,
    referenceCode: "NLZ-FAIL04",
    payable: true,
    userAgent: ANDROID_CHROME_UA,
    env
  });
  assert.equal(zeroRes.ineligibleReason, "INVALID_AMOUNT");

  const overRes = await evaluateOrgP2mIntentCheckout({
    organizationId: ctx.orgId,
    amountInr: 150000,
    referenceCode: "NLZ-FAIL05",
    payable: true,
    userAgent: ANDROID_CHROME_UA,
    env
  });
  assert.equal(overRes.ineligibleReason, "AMOUNT_EXCEEDS_UPI_LIMIT");

  // Invalid MCC override (0000)
  assert.equal(resolveOrgP2mMerchantMcc(ctx.orgId, { UPI_P2M_MERCHANT_MCC_ORGS: `${ctx.orgId}=0000` }), "0000");
  const badMccRes = await evaluateOrgP2mIntentCheckout({
    organizationId: ctx.orgId,
    amountInr: 100,
    referenceCode: "NLZ-FAIL06",
    payable: true,
    userAgent: ANDROID_CHROME_UA,
    env: { ...env, UPI_P2M_MERCHANT_MCC_ORGS: `${ctx.orgId}=0000` }
  });
  assert.equal(badMccRes.ineligibleReason, "INVALID_MCC");

  // Expired hold
  const expiredRes = await evaluateOrgP2mIntentCheckout({
    organizationId: ctx.orgId,
    amountInr: 100,
    referenceCode: "NLZ-FAIL07",
    payable: true,
    holdExpiresAt: new Date(Date.now() - 1000).toISOString(),
    userAgent: ANDROID_CHROME_UA,
    env
  });
  assert.equal(expiredRes.ineligibleReason, "HOLD_EXPIRED");

  // Non-payable state (e.g. already WAITING or CONFIRMED)
  const nonPayableRes = await evaluateOrgP2mIntentCheckout({
    organizationId: ctx.orgId,
    amountInr: 100,
    referenceCode: "NLZ-FAIL08",
    payable: false,
    userAgent: ANDROID_CHROME_UA,
    env
  });
  assert.equal(nonPayableRes.ineligibleReason, "BOOKING_NOT_PAYABLE");
});

test("payment integrity: app return & UTR submission never confirm, duplicate UTR blocked, cross-org isolated, exactly-once issuance", async () => {
  const env = { UPI_P2M_INTENT_CHECKOUT_ENABLED: "true" };
  const ctx = await setupEvent(true);
  const b1 = await createTicketHold(ctx, "usr-p2m-buyer1", 2);
  const b2 = await createTicketHold(ctx, "usr-p2m-buyer2", 1);
  const v1 = { userId: "usr-p2m-buyer1", phone: "+919800000888" };
  const v2 = { userId: "usr-p2m-buyer2", phone: "+919800000888" };

  // App return / repeated checkout GET never moves state from PAY or issues tickets
  const payView = (await getCheckoutView("ticket", b1.id, v1, { userAgent: ANDROID_CHROME_UA, env }))!.view;
  assert.equal(payView.state, "PAY");
  assert.equal(getMemoryStore().tickets.filter((t) => t.bookingId === b1.id).length, 0);

  // Buyer submits "I've paid" with UTR -> WAITING, still 0 tickets
  const utr = `63409480${String(++seq).padStart(4, "0")}`;
  const waiting = await submitCheckoutPaid("ticket", b1.id, { payerName: "Rohan S", utr }, v1);
  assert.equal(waiting.state, "WAITING");
  assert.equal(waiting.tickets.length, 0);
  assert.equal(getMemoryStore().tickets.filter((t) => t.bookingId === b1.id).length, 0);

  // Duplicate submission on same booking is idempotent (stays WAITING, 0 tickets)
  const dupSame = await submitCheckoutPaid("ticket", b1.id, { payerName: "Rohan S", utr }, v1);
  assert.equal(dupSame.state, "WAITING");
  assert.equal(getMemoryStore().tickets.filter((t) => t.bookingId === b1.id).length, 0);

  // Same UTR submitted against a DIFFERENT booking is rejected
  await assert.rejects(
    () => submitCheckoutPaid("ticket", b2.id, { payerName: "Rohan S", utr }, v2),
    /already been submitted/i
  );

  // Cross-org isolation: another organiser cannot access or verify this booking
  await assert.rejects(
    () =>
      decidePaymentClaim(
        "org-some-other-tenant",
        "EVENT_TICKET",
        b1.id,
        {
          decision: "APPROVE",
          bankCreditConfirmed: true,
          expectedAmountInr: b1.totalInr,
          expectedReferenceCode: b1.referenceCode
        },
        OTHER_OWNER
      ),
    /Forbidden|does not belong|not found/i
  );

  // Wrong amount / wrong reference fails closed
  await assert.rejects(
    () =>
      decidePaymentClaim(
        ctx.orgId,
        "EVENT_TICKET",
        b1.id,
        {
          decision: "APPROVE",
          bankCreditConfirmed: true,
          expectedAmountInr: b1.totalInr + 1,
          expectedReferenceCode: b1.referenceCode
        },
        OWNER
      ),
    /amount mismatch/i
  );
  await assert.rejects(
    () =>
      decidePaymentClaim(
        ctx.orgId,
        "EVENT_TICKET",
        b1.id,
        {
          decision: "APPROVE",
          bankCreditConfirmed: true,
          expectedAmountInr: b1.totalInr,
          expectedReferenceCode: "NLZ-WRONG1"
        },
        OWNER
      ),
    /Reference mismatch/i
  );

  // Organiser verifies with bankCreditConfirmed=true -> tickets issued exactly once
  const firstConfirm = await decidePaymentClaim(
    ctx.orgId,
    "EVENT_TICKET",
    b1.id,
    {
      decision: "APPROVE",
      bankCreditConfirmed: true,
      expectedAmountInr: b1.totalInr,
      expectedReferenceCode: b1.referenceCode
    },
    OWNER
  );
  assert.equal(firstConfirm.outcome, "APPROVED");
  assert.equal(getMemoryStore().tickets.filter((t) => t.bookingId === b1.id).length, 2);

  // Organiser verifies twice / concurrent replay -> idempotent ALREADY_CONFIRMED, never double-issues
  const secondConfirm = await decidePaymentClaim(
    ctx.orgId,
    "EVENT_TICKET",
    b1.id,
    {
      decision: "APPROVE",
      bankCreditConfirmed: true,
      expectedAmountInr: b1.totalInr,
      expectedReferenceCode: b1.referenceCode
    },
    OWNER
  );
  assert.equal(secondConfirm.outcome, "ALREADY_CONFIRMED");
  assert.equal(getMemoryStore().tickets.filter((t) => t.bookingId === b1.id).length, 2);

  // Claim after expiry fails closed
  getMemoryStore().bookings.find((b) => b.id === b2.id)!.paymentExpiresAt = new Date(Date.now() - 1000).toISOString();
  await assert.rejects(
    () => submitCheckoutPaid("ticket", b2.id, { payerName: "Late Buyer" }, v2),
    /expired/i
  );
});

test("controlled production rollout: allowlists restrict to owner/org and production requires explicit MCC", async () => {
  const ctx = await setupEvent(true);
  assert.equal(isAllowedByP2mAllowlist("org-a", "usr-1", {}), true);
  assert.equal(isAllowedByP2mAllowlist("org-a", "usr-1", { UPI_P2M_INTENT_ALLOWED_USER_IDS: "usr-owner" }), false);
  assert.equal(isAllowedByP2mAllowlist("org-a", "usr-owner", { UPI_P2M_INTENT_ALLOWED_USER_IDS: "usr-owner" }), true);
  assert.equal(isAllowedByP2mAllowlist("org-a", "usr-owner", { UPI_P2M_INTENT_ALLOWED_ORGS: "org-b" }), false);
  assert.equal(isAllowedByP2mAllowlist("org-b", "usr-owner", { UPI_P2M_INTENT_ALLOWED_ORGS: "org-b" }), true);

  // Ordinary customer blocked when user allowlist is configured
  const blockedUser = await evaluateOrgP2mIntentCheckout({
    organizationId: ctx.orgId,
    amountInr: 100,
    referenceCode: "NLZ-ALLOW1",
    payable: true,
    userAgent: ANDROID_CHROME_UA,
    viewerUserId: "usr-ordinary-buyer",
    env: { UPI_P2M_INTENT_CHECKOUT_ENABLED: "true", UPI_P2M_INTENT_ALLOWED_USER_IDS: "usr-owner-test" },
    production: true
  });
  assert.equal(blockedUser.eligible, false);
  assert.equal(blockedUser.ineligibleReason, "ALLOWLIST_RESTRICTED");
  assert.equal(blockedUser.upiPayUri, null);

  // Production without explicit MCC refuses rather than inventing a default MCC
  assert.equal(resolveOrgP2mMerchantMcc(ctx.orgId, {}, true), null);
  const missingProdMcc = await evaluateOrgP2mIntentCheckout({
    organizationId: ctx.orgId,
    amountInr: 100,
    referenceCode: "NLZ-ALLOW2",
    payable: true,
    userAgent: ANDROID_CHROME_UA,
    viewerUserId: "usr-owner-test",
    env: { UPI_P2M_INTENT_CHECKOUT_ENABLED: "true", UPI_P2M_INTENT_ALLOWED_USER_IDS: "usr-owner-test" },
    production: true
  });
  assert.equal(missingProdMcc.eligible, false);
  assert.equal(missingProdMcc.ineligibleReason, "INVALID_MCC");
  assert.equal(missingProdMcc.upiPayUri, null);

  // Production with explicit owner allowlist + explicit org MCC succeeds cleanly
  const allowedProd = await evaluateOrgP2mIntentCheckout({
    organizationId: ctx.orgId,
    amountInr: 100,
    referenceCode: "NLZ-ALLOW3",
    payable: true,
    userAgent: ANDROID_CHROME_UA,
    viewerUserId: "usr-owner-test",
    env: {
      UPI_P2M_INTENT_CHECKOUT_ENABLED: "true",
      UPI_P2M_INTENT_ALLOWED_USER_IDS: "usr-owner-test",
      UPI_P2M_INTENT_ALLOWED_ORGS: ctx.orgId,
      UPI_P2M_MERCHANT_MCC_ORGS: `${ctx.orgId}=5813`
    },
    production: true
  });
  assert.equal(allowedProd.eligible, true);
  assert.equal(allowedProd.intentMode, "P2M_MERCHANT");
  assert.equal(allowedProd.mcc, "5813");
  assert.equal(parseUpiP2mIntentUri(allowedProd.upiPayUri!).mc, "5813");
});

test("UPI_ONE_TAP_INTENT_ENABLED emits standard direct UPI intent in Production without inventing MCC or P2M metadata", async () => {
  assert.equal(isUpiOneTapIntentEnabled({}), false);
  assert.equal(isUpiOneTapIntentEnabled({ UPI_ONE_TAP_INTENT_ENABLED: "true" }), true);
  assert.equal(isAllowedByOneTapAllowlist("org-a", "usr-1", {}), true);
  assert.equal(isAllowedByOneTapAllowlist("org-a", "usr-1", { UPI_ONE_TAP_INTENT_ALLOWED_USER_IDS: "usr-2" }), false);

  const ctx = await setupEvent(true, VPA, "P2M Club");
  const booking = await createTicketHold(ctx, "usr-onetap-1", 1);

  const res = await evaluateOrgP2mIntentCheckout({
    organizationId: ctx.orgId,
    amountInr: booking.totalInr,
    referenceCode: booking.referenceCode,
    payable: true,
    holdExpiresAt: booking.paymentExpiresAt ?? null,
    userAgent: ANDROID_CHROME_UA,
    viewerUserId: "usr-onetap-1",
    env: { UPI_ONE_TAP_INTENT_ENABLED: "true" },
    production: true
  });

  assert.equal(res.enabled, true);
  assert.equal(res.eligible, true);
  assert.equal(res.intentMode, "STANDARD_UPI");
  assert.equal(res.intentVariant, "STANDARD_UPI_PAYEE_ONLY");
  assert.equal(res.mcc, null);
  assert.equal(res.signed, false);
  assert.ok(res.upiPayUri);

  const parsed = parseUpiPaymentUri(res.upiPayUri!);
  assert.deepEqual(Object.keys(parsed), ["pa"]);
  assert.equal(parsed.pa, VPA);
  for (const forbidden of ["pn", "am", "cu", "tn", "mc", "tr", "mode", "purpose"]) {
    assert.equal(forbidden in parsed, false, `payee-only intent must not include ${forbidden}`);
  }
  assert.doesNotMatch(res.upiPayUri!, /(?:^|[?&])(?:am|tn|tr|mc|mode|purpose)=/i);

  const fb = fallbackUrlFor("https://nightlifez.com/checkout/ticket/bk_1", UPI_APP_UNAVAILABLE_HASH);
  const androidIntent = buildP2mAndroidIntentUrl(res.upiPayUri!, fb);
  assert.ok(androidIntent.startsWith("intent://pay?pa="));
  assert.ok(androidIntent.includes(`S.browser_fallback_url=${encodeURIComponent(fb)};end`));
  assert.equal(androidIntent.includes("package="), false);

  // Desktop & iOS still get fallback (UNSUPPORTED_DEVICE) when UPI_ONE_TAP_INTENT_ENABLED=true
  const desktopRes = await evaluateOrgP2mIntentCheckout({
    organizationId: ctx.orgId,
    amountInr: booking.totalInr,
    referenceCode: booking.referenceCode,
    payable: true,
    userAgent: DESKTOP_UA,
    viewerUserId: "usr-onetap-1",
    env: { UPI_ONE_TAP_INTENT_ENABLED: "true" },
    production: true
  });
  assert.equal(desktopRes.eligible, false);
  assert.equal(desktopRes.ineligibleReason, "UNSUPPORTED_DEVICE");
  assert.equal(desktopRes.upiPayUri, null);

  // If P2M flag is ON without MCC in Production AND one-tap flag is ON, falls back safely to STANDARD_UPI
  const p2mFallbackToOneTap = await evaluateOrgP2mIntentCheckout({
    organizationId: ctx.orgId,
    amountInr: booking.totalInr,
    referenceCode: booking.referenceCode,
    payable: true,
    userAgent: ANDROID_CHROME_UA,
    viewerUserId: "usr-onetap-1",
    env: { UPI_P2M_INTENT_CHECKOUT_ENABLED: "true", UPI_ONE_TAP_INTENT_ENABLED: "true" },
    production: true
  });
  assert.equal(p2mFallbackToOneTap.eligible, true);
  assert.equal(p2mFallbackToOneTap.intentMode, "STANDARD_UPI");
});
