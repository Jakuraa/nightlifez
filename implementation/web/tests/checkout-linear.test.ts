/**
 * Linear checkout (picker → hold → pay → "I've paid" → waiting → organiser Confirm) on the
 * in-memory store, plus the pay-experiment switch and the app-launch URLs.
 * The PostgreSQL concurrency proof (20 buyers, last 5 units) is in checkout-hold-pg.test.ts.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  CHECKOUT_HOLD_MS,
  checkOptionalUtr,
  checkoutPaidClaimSchema,
  eventCheckoutState,
  parseCheckoutPayVariant,
  passCheckoutState
} from "@nightlifez/shared";
import { runHoldExpirySweep } from "../src/lib/holdExpiry.ts";
import { getMemoryStore } from "../src/lib/memoryStore.ts";
import { createDemoBooking, listCitiesAndEvents } from "../src/lib/repository.ts";
import { expireStaleUpiBookings, upsertOrganiserPaymentProfile } from "../src/lib/organiserPaymentService.ts";
import {
  createMembershipPlan,
  createMembershipRequest,
  expireStalePassRequests,
  getPassSpotsLeft
} from "../src/lib/communityModulesService.ts";
import { decidePaymentClaim, listPaymentInbox } from "../src/lib/paymentInboxService.ts";
import {
  getAppLaunchMethod,
  getCheckoutPayVariant,
  getCheckoutView,
  parseCheckoutKind,
  submitCheckoutPaid
} from "../src/lib/checkoutService.ts";
import {
  APP_NOT_OPENED_HASH,
  buildIntentLaunchUrl,
  fallbackUrlFor,
  isAndroidUserAgent,
  launchUrlCarriesNoPaymentData,
  UPI_APPS
} from "../src/lib/upiLaunch.ts";

const OWNER = { id: "usr-linear-owner", email: "owner@linear.test", role: "organiser_owner" };
const UPI_ID = "linear.org@okaxis";
let seq = 0;

async function setup() {
  const { events } = await listCitiesAndEvents({}, { includeNonPublished: true });
  const event = events.find(
    (e) => e.organizationId && !e.approvalRequired && e.tiers.some((t) => t.remainingQuota >= 10 && t.priceInr > 0)
  );
  assert.ok(event, "seeded paid event with an organisation");
  const orgId = event.organizationId!;
  const tier = event.tiers.find((t) => t.remainingQuota >= 10 && t.priceInr > 0)!;
  await upsertOrganiserPaymentProfile(orgId, { upiEnabled: true, upiId: UPI_ID, payeeDisplayName: "Linear Org" }, OWNER);
  return { event, orgId, tier };
}

const storeTier = (eventId: string, tierId: string) =>
  getMemoryStore().events.find((e) => e.id === eventId)!.tiers.find((t) => t.id === tierId)!;

async function hold(ctx: Awaited<ReturnType<typeof setup>>, userId: string, qty = 2) {
  return createDemoBooking(
    {
      eventSlug: ctx.event.slug,
      attendeeName: "Verified Guest",
      attendeeEmail: "",
      attendeePhone: "+919800000777",
      items: [{ tierId: ctx.tier.id, quantity: qty }],
      paymentChannel: "ORGANISER_UPI",
      idempotencyKey: `linear-${userId}-${++seq}`
    },
    { userId }
  );
}

const viewer = (userId: string) => ({ userId, phone: "+919800000777" });
const ticketsFor = (bookingId: string) => getMemoryStore().tickets.filter((t) => t.bookingId === bookingId).length;
const confirm = (amountInr: number, referenceCode: string) => ({
  decision: "APPROVE",
  bankCreditConfirmed: true,
  expectedAmountInr: amountInr,
  expectedReferenceCode: referenceCode
});

test("shared rules: variant parsing, optional UTR, payer name, state mapping", () => {
  assert.equal(parseCheckoutPayVariant(undefined), "yano");
  assert.equal(parseCheckoutPayVariant(" AppLaunch "), "applaunch");
  assert.equal(parseCheckoutPayVariant("gateway"), "yano", "unknown values fall back to yano");

  assert.deepEqual(checkOptionalUtr(""), { utr: null, hint: null, error: null });
  assert.deepEqual(checkOptionalUtr(" 6340 9480 2760 "), { utr: "634094802760", hint: null, error: null });
  const odd = checkOptionalUtr("T2512061234");
  assert.equal(odd.error, null, "a non-12-digit ID is a hint, not a block");
  assert.ok(odd.hint);
  assert.ok(checkOptionalUtr("bad!@").error);

  assert.throws(() => checkoutPaidClaimSchema.parse({ payerName: " " }), /name on your UPI account/i);
  assert.deepEqual(checkoutPaidClaimSchema.parse({ payerName: " Asha K " }), { payerName: "Asha K" });

  assert.equal(eventCheckoutState({ status: "AWAITING_PAYMENT_VERIFICATION" }), "PAY");
  assert.equal(eventCheckoutState({ status: "AWAITING_PAYMENT_VERIFICATION", paymentSubmittedAt: "x" }), "WAITING");
  assert.equal(eventCheckoutState({ status: "CONFIRMED" }), "CONFIRMED");
  assert.equal(eventCheckoutState({ status: "REJECTED" }), "REJECTED");
  assert.equal(eventCheckoutState({ status: "EXPIRED" }), "EXPIRED");
  assert.equal(passCheckoutState({ status: "PENDING_PAYMENT" }), "PAY");
  assert.equal(passCheckoutState({ status: "AWAITING_VERIFICATION" }), "WAITING");
  assert.equal(passCheckoutState({ status: "ACTIVE" }), "CONFIRMED");
  assert.equal(passCheckoutState({ status: "EXPIRED" }), "EXPIRED");
  assert.equal(passCheckoutState({ status: "EXPIRED", startsAt: "2026-01-01" }), "CONFIRMED", "a used-up pass was paid");
  assert.equal(parseCheckoutKind("ticket"), "ticket");
  assert.equal(parseCheckoutKind("trip"), null);
});

test("experiment switch: per-organisation override, global default, yano when unset", () => {
  assert.equal(getCheckoutPayVariant("org-a", {}), "yano");
  assert.equal(getCheckoutPayVariant("org-a", { CHECKOUT_PAY_VARIANT: "applaunch" }), "applaunch");
  const env = { CHECKOUT_PAY_VARIANT: "yano", CHECKOUT_PAY_VARIANT_ORGS: "org-a=applaunch, org-b=yano" };
  assert.equal(getCheckoutPayVariant("org-a", env), "applaunch");
  assert.equal(getCheckoutPayVariant("org-b", env), "yano");
  assert.equal(getCheckoutPayVariant("org-c", env), "yano");
  assert.equal(getAppLaunchMethod({}), "L1");
  assert.equal(getAppLaunchMethod({ CHECKOUT_APPLAUNCH_METHOD: "L3" }), "L3");
  assert.equal(getAppLaunchMethod({ CHECKOUT_APPLAUNCH_METHOD: "L4" }), "L1", "L4 has no fallback: never used in checkout");
});

test("app-launch URLs: package + browser_fallback_url, never pa=/am=/a UPI ID", () => {
  const page = "https://preview.nightlifez.test/checkout/ticket/bk_1?x=1#old";
  const fb = fallbackUrlFor(page, APP_NOT_OPENED_HASH);
  assert.equal(fb, "https://preview.nightlifez.test/checkout/ticket/bk_1?x=1#app-not-opened");
  for (const app of UPI_APPS) {
    for (const m of ["L1", "L2", "L3"] as const) {
      const url = buildIntentLaunchUrl(app.id, m, fb);
      assert.ok(url.startsWith("intent://"), url);
      assert.ok(url.endsWith(";end"), url);
      assert.ok(url.includes(`;package=${app.androidPackage};`), url);
      assert.ok(url.includes(`S.browser_fallback_url=${encodeURIComponent(fb)}`), url);
      assert.equal(launchUrlCarriesNoPaymentData(url), true, url);
      assert.doesNotMatch(url, /pa=|am=|@/);
    }
  }
  assert.equal(
    buildIntentLaunchUrl("gpay", "L1", fb).split(";S.")[0],
    "intent://#Intent;action=android.intent.action.MAIN;category=android.intent.category.LAUNCHER;package=com.google.android.apps.nbu.paisa.user"
  );
  assert.equal(buildIntentLaunchUrl("bhim", "L2", fb).split(";S.")[0], "intent://pay#Intent;scheme=upi;package=in.org.npci.upiapp");
  assert.equal(buildIntentLaunchUrl("paytm", "L3", fb).split(";S.")[0], "intent://#Intent;package=net.one97.paytm");
  assert.throws(() => buildIntentLaunchUrl("gpay", "L4" as never, fb), /cannot carry a fallback/);
  assert.equal(launchUrlCarriesNoPaymentData(`upi://pay?pa=${UPI_ID}&am=1.00`), false);
  assert.equal(isAndroidUserAgent("Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131"), true);
  assert.equal(isAndroidUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1"), false);
});

test("ticket: hold → pay view (exact server amount) → I've paid → waiting → organiser Confirm → ticket", async () => {
  const ctx = await setup();
  const before = storeTier(ctx.event.id, ctx.tier.id).remainingQuota;
  const booking = await hold(ctx, "usr-linear-1");
  assert.equal(storeTier(ctx.event.id, ctx.tier.id).remainingQuota, before - 2, "Continue reserves the stock");

  assert.equal(await getCheckoutView("ticket", booking.id, viewer("usr-someone-else")), null, "only the buyer sees it");
  const pay = (await getCheckoutView("ticket", booking.id, viewer("usr-linear-1")))!.view;
  assert.equal(pay.state, "PAY");
  assert.equal(pay.amountInr, booking.totalInr, "amount is the server total, exact");
  assert.equal(pay.payee?.upiId, UPI_ID);
  assert.ok(pay.holdExpiresAt);
  const holdMs = new Date(pay.holdExpiresAt!).getTime() - Date.now();
  assert.equal(CHECKOUT_HOLD_MS, 5 * 60 * 1000, "checkout hold must be 5 minutes");
  assert.ok(holdMs > CHECKOUT_HOLD_MS - 60_000 && holdMs <= CHECKOUT_HOLD_MS + 1000, "5-minute hold");

  await assert.rejects(() => submitCheckoutPaid("ticket", booking.id, { utr: "634094802760" }, viewer("usr-linear-1")), /name on your UPI account/i);
  await assert.rejects(() => submitCheckoutPaid("ticket", booking.id, { payerName: "Asha K" }, viewer("usr-someone-else")), /Not found/);
  const waiting = await submitCheckoutPaid("ticket", booking.id, { payerName: "Asha K", utr: null }, viewer("usr-linear-1"));
  assert.equal(waiting.state, "WAITING");
  assert.equal(ticketsFor(booking.id), 0, "I've paid never issues tickets");
  assert.equal(getMemoryStore().bookings.find((b) => b.id === booking.id)!.status, "AWAITING_PAYMENT_VERIFICATION");
  // Repeating "I've paid" (double tap, polling) changes nothing.
  assert.equal((await submitCheckoutPaid("ticket", booking.id, { payerName: "Asha K" }, viewer("usr-linear-1"))).state, "WAITING");

  // The claim never expires out of the organiser's queue, even past the hold.
  getMemoryStore().bookings.find((b) => b.id === booking.id)!.paymentExpiresAt = new Date(Date.now() - 1000).toISOString();
  await expireStaleUpiBookings();
  assert.equal((await getCheckoutView("ticket", booking.id, viewer("usr-linear-1")))!.view.state, "WAITING");

  const inbox = await listPaymentInbox({ organizationId: ctx.orgId, q: booking.referenceCode });
  const row = inbox.items.find((i) => i.id === booking.id);
  assert.ok(row, "the organiser sees it in the inbox");
  assert.equal(row!.payerName, "Asha K", "with the payer's UPI name");
  assert.equal(row!.utr, null);

  const { bankCreditConfirmed: _x, ...unticked } = confirm(booking.totalInr, booking.referenceCode);
  await assert.rejects(() => decidePaymentClaim(ctx.orgId, "EVENT_TICKET", booking.id, unticked, OWNER), /bank account/);
  const ok = await decidePaymentClaim(ctx.orgId, "EVENT_TICKET", booking.id, confirm(booking.totalInr, booking.referenceCode), OWNER);
  assert.equal(ok.outcome, "APPROVED");
  const done = (await getCheckoutView("ticket", booking.id, viewer("usr-linear-1")))!.view;
  assert.equal(done.state, "CONFIRMED");
  assert.equal(done.tickets.length, 2);
  assert.ok(done.tickets.every((t) => t.qrToken.length > 10));
});

test("ticket: reject shows the reason and returns the stock; an unpaid hold expires and returns the stock", async () => {
  const ctx = await setup();
  const before = storeTier(ctx.event.id, ctx.tier.id).remainingQuota;
  const booking = await hold(ctx, "usr-linear-2");
  await submitCheckoutPaid("ticket", booking.id, { payerName: "Ravi M" }, viewer("usr-linear-2"));
  await decidePaymentClaim(
    ctx.orgId,
    "EVENT_TICKET",
    booking.id,
    { decision: "REJECT", reason: "No credit in my account", expectedReferenceCode: booking.referenceCode },
    OWNER
  );
  const rejected = (await getCheckoutView("ticket", booking.id, viewer("usr-linear-2")))!.view;
  assert.equal(rejected.state, "REJECTED");
  assert.equal(rejected.rejectionReason, "No credit in my account");
  assert.equal(rejected.retryHref, `/events/${ctx.event.slug}/book`);
  assert.equal(ticketsFor(booking.id), 0);
  assert.equal(storeTier(ctx.event.id, ctx.tier.id).remainingQuota, before, "rejection releases the stock");
  await assert.rejects(() => submitCheckoutPaid("ticket", booking.id, { payerName: "Ravi M" }, viewer("usr-linear-2")), /can no longer be paid/);

  const unpaid = await hold(ctx, "usr-linear-3");
  assert.equal(storeTier(ctx.event.id, ctx.tier.id).remainingQuota, before - 2);
  getMemoryStore().bookings.find((b) => b.id === unpaid.id)!.paymentExpiresAt = new Date(Date.now() - 1000).toISOString();
  const expired = (await getCheckoutView("ticket", unpaid.id, viewer("usr-linear-3")))!.view;
  assert.equal(expired.state, "EXPIRED", "the poll shows expiry at once");
  // The poll is read-only now: the stock comes back when the cron sweep (or the next
  // reservation) runs, not as a side effect of the buyer's poll.
  assert.equal(getMemoryStore().bookings.find((b) => b.id === unpaid.id)!.status, "AWAITING_PAYMENT_VERIFICATION", "poll did not write");
  assert.equal(storeTier(ctx.event.id, ctx.tier.id).remainingQuota, before - 2);
  await runHoldExpirySweep();
  assert.equal(storeTier(ctx.event.id, ctx.tier.id).remainingQuota, before, "expiry sweep releases the stock");
});

test("pass: a 30-minute spot hold, I've paid → waiting, Confirm → pass QR; capacity is never exceeded", async () => {
  const ctx = await setup();
  const plan = await createMembershipPlan(
    {
      organizationId: ctx.orgId,
      name: `Linear Circle ${++seq}`,
      description: "Two spots only.",
      capacity: 2,
      status: "PUBLISHED",
      priceInr: 499,
      durationDays: 30,
      perks: [],
      accessLinks: [{ platform: "WHATSAPP_GROUP", label: "Circle", inviteUrl: "https://chat.whatsapp.com/linear", isActive: true }]
    },
    OWNER
  );
  const a = await createMembershipRequest({ planId: plan.id, userId: "usr-pass-a", memberPhone: "+919800000101" });
  const b = await createMembershipRequest({ planId: plan.id, userId: "usr-pass-b", memberPhone: "+919800000102" });
  assert.deepEqual(await getPassSpotsLeft(plan.id), { capacity: 2, spotsLeft: 0 });
  await assert.rejects(
    () => createMembershipRequest({ planId: plan.id, userId: "usr-pass-c", memberPhone: "+919800000103" }),
    /full capacity/,
    "unpaid holds count against capacity"
  );

  const va = { userId: "usr-pass-a", phone: "+919800000101" };
  const pay = (await getCheckoutView("pass", a.membership.id, va))!.view;
  assert.equal(pay.state, "PAY");
  assert.equal(pay.amountInr, 499);
  assert.ok(pay.holdExpiresAt);
  assert.equal((await submitCheckoutPaid("pass", a.membership.id, { payerName: "Asha K" }, va)).state, "WAITING");
  assert.equal(getMemoryStore().memberships.find((m) => m.id === a.membership.id)!.status, "AWAITING_VERIFICATION");
  await decidePaymentClaim(ctx.orgId, "EXCLUSIVE_ACCESS", a.membership.id, confirm(499, a.membership.referenceCode), OWNER);
  const active = (await getCheckoutView("pass", a.membership.id, va))!.view;
  assert.equal(active.state, "CONFIRMED");
  assert.equal(active.tickets.length, 1);
  assert.equal(active.accessLinks.length, 1);

  // b never pays: after 30 minutes the spot returns.
  getMemoryStore().memberships.find((m) => m.id === b.membership.id)!.createdAt = new Date(Date.now() - CHECKOUT_HOLD_MS - 1000).toISOString();
  assert.equal(await expireStalePassRequests(), 1);
  assert.equal(
    (await getCheckoutView("pass", b.membership.id, { userId: "usr-pass-b", phone: "+919800000102" }))!.view.state,
    "EXPIRED"
  );
  assert.deepEqual(await getPassSpotsLeft(plan.id), { capacity: 2, spotsLeft: 1 });
  await createMembershipRequest({ planId: plan.id, userId: "usr-pass-c", memberPhone: "+919800000103" });
});
