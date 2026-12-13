/**
 * Fluid Active CPU audit (Dec 2026): the guarantees behind the CPU cuts.
 *  - Waiting-screen polling: 10s → ×1.5 → 30s cap, with a polling budget.
 *  - Polling endpoints are read-only: no expiry sweep on checkout view, quote, pass spots or
 *    GET /api/bookings. Lapsed holds are presented as expired, and the quote adds their
 *    stock back, so buyers never wait on the sweep. The sweep runs from Vercel Cron.
 *  - Reservations and "I've paid" still sweep first (stock is never wrongly refused).
 *  - Public catalogue caching never touches per-user or payment routes.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  CHECKOUT_POLL_BUDGET_MS,
  CHECKOUT_POLL_MAX_MS,
  CHECKOUT_POLL_MS,
  isLapsedUnpaidBooking,
  isLapsedUnpaidPassRequest,
  nextCheckoutPollDelay
} from "@nightlifez/shared";
import { getCheckoutView } from "../src/lib/checkoutService.ts";
import { isAuthorizedCronRequest } from "../src/lib/cronAuth.ts";
import { getLapsedHeldQuantities, presentLapsedHold, runHoldExpirySweep } from "../src/lib/holdExpiry.ts";
import { getMemoryStore } from "../src/lib/memoryStore.ts";
import { upsertOrganiserPaymentProfile } from "../src/lib/organiserPaymentService.ts";
import { createDemoBooking, listCitiesAndEvents } from "../src/lib/repository.ts";

const src = (rel: string) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), "utf8");

test("waiting-screen poll: starts at 10s, backs off ×1.5, caps at 30s, has a budget", () => {
  assert.equal(CHECKOUT_POLL_MS, 10_000);
  assert.equal(CHECKOUT_POLL_MAX_MS, 30_000);
  const seq: number[] = [];
  let d: number | null = null;
  for (let i = 0; i < 6; i++) seq.push((d = nextCheckoutPollDelay(d)));
  assert.deepEqual(seq, [10_000, 15_000, 22_500, 30_000, 30_000, 30_000]);
  assert.equal(nextCheckoutPollDelay(1), 10_000, "never faster than 10s");
  assert.equal(nextCheckoutPollDelay(Number.NaN), 10_000);
  // Over the 30-minute budget a waiting buyer makes ~63 polls instead of 360 at a flat 5s.
  let t = 0;
  let n = 0;
  d = null;
  while (true) {
    d = nextCheckoutPollDelay(d);
    if (t + d > CHECKOUT_POLL_BUDGET_MS) break;
    t += d;
    n++;
  }
  assert.ok(n <= 65, `polls per 30 min: ${n}`);
  const flow = src("src/components/checkout/CheckoutFlow.tsx");
  assert.match(flow, /visibilityState !== "visible"/, "no polling while hidden");
  assert.match(flow, /CHECKOUT_POLL_BUDGET_MS/, "polling stops after the budget");
  assert.doesNotMatch(flow, /setInterval\(\(\) => void refresh\(\)/, "no fixed-interval poll");
});

test("lapsed-hold predicates", () => {
  const now = Date.parse("2026-12-10T10:00:00Z");
  const past = "2026-12-10T09:59:59Z";
  const future = "2026-12-10T10:00:01Z";
  assert.equal(isLapsedUnpaidBooking({ status: "AWAITING_PAYMENT_VERIFICATION", paymentExpiresAt: past }, now), true);
  assert.equal(isLapsedUnpaidBooking({ status: "AWAITING_PAYMENT_VERIFICATION", paymentExpiresAt: future }, now), false);
  assert.equal(
    isLapsedUnpaidBooking({ status: "AWAITING_PAYMENT_VERIFICATION", paymentExpiresAt: past, paymentSubmittedAt: past }, now),
    false,
    "a claimed booking waits for the organiser and never lapses"
  );
  assert.equal(isLapsedUnpaidBooking({ status: "CONFIRMED", paymentExpiresAt: past }, now), false);
  assert.equal(isLapsedUnpaidBooking({ status: "AWAITING_PAYMENT_VERIFICATION", paymentExpiresAt: null }, now), false);
  assert.equal(isLapsedUnpaidPassRequest({ status: "PENDING_PAYMENT", createdAt: "2026-12-10T09:54:59Z" }, now), true);
  assert.equal(isLapsedUnpaidPassRequest({ status: "PENDING_PAYMENT", createdAt: "2026-12-10T09:56:00Z" }, now), false);
  assert.equal(isLapsedUnpaidPassRequest({ status: "AWAITING_VERIFICATION", createdAt: "2026-12-10T09:00:00Z" }, now), false);
  const shown = presentLapsedHold(
    { status: "AWAITING_PAYMENT_VERIFICATION" as const, paymentStatus: "PENDING" as const, paymentSubmittedAt: null, paymentExpiresAt: past },
    now
  );
  assert.equal(shown.status, "EXPIRED");
  assert.equal(shown.paymentStatus, "CANCELLED");
});

test("cron auth fails closed", () => {
  const secret = "s3cret-value-1234567890";
  assert.equal(isAuthorizedCronRequest(`Bearer ${secret}`, secret), true);
  assert.equal(isAuthorizedCronRequest(`Bearer ${secret}x`, secret), false);
  assert.equal(isAuthorizedCronRequest(null, secret), false);
  assert.equal(isAuthorizedCronRequest(`Bearer ${secret}`, undefined), false, "unset secret → refuse");
  assert.equal(isAuthorizedCronRequest("Bearer short", "short"), false, "secret under 16 chars → refuse");
  const vercel = JSON.parse(src("vercel.json"));
  assert.deepEqual(vercel.crons, [{ path: "/api/cron/expire-holds", schedule: "*/5 * * * *" }]);
  assert.deepEqual(vercel.regions, ["sin1"], "region unchanged");
});

test("polling endpoints never run the expiry sweep; writes still do", () => {
  const readOnly = [
    "src/app/api/checkout/quote/route.ts",
    "src/app/api/checkout/[kind]/[id]/route.ts",
    "src/app/api/bookings/route.ts"
  ];
  for (const f of readOnly) assert.doesNotMatch(src(f), /expireStale\w+\(/, `${f} must not sweep`);
  const checkout = src("src/lib/checkoutService.ts");
  const views = checkout.slice(checkout.indexOf("async function ticketView"), checkout.indexOf("export async function getCheckoutView"));
  assert.ok(views.length > 100);
  assert.doesNotMatch(views, /expireStale\w+\(/, "ticket/pass views are read-only");
  const spots = src("src/lib/communityModulesService.ts");
  const spotsFn = spots.slice(spots.indexOf("export async function getPassSpotsLeft"), spots.indexOf("export async function createMembershipRequest"));
  assert.doesNotMatch(spotsFn, /expireStale\w+\(/, "pass spots is read-only");
  // Write paths keep sweeping first.
  assert.match(checkout.slice(checkout.indexOf("export async function submitCheckoutPaid")), /expireStaleUpiBookings\(\)/);
  const repo = src("src/lib/repository.ts");
  assert.match(repo.slice(repo.indexOf("export async function createInventoryHold")), /await expireStaleHolds\(\)/);
  assert.match(repo.slice(repo.indexOf("export async function createDemoBooking")), /await expireStaleUpiBookings\(\)/);
});

test("a lapsed hold: poll shows EXPIRED without writing, quote counts its stock, cron sweep returns it", async () => {
  const store = getMemoryStore();
  const { events } = await listCitiesAndEvents({}, { includeNonPublished: true });
  const event = events.find((e) => e.organizationId && !e.approvalRequired && e.tiers.some((t) => t.remainingQuota >= 5 && t.priceInr > 0))!;
  assert.ok(event);
  const tier = event.tiers.find((t) => t.remainingQuota >= 5 && t.priceInr > 0)!;
  await upsertOrganiserPaymentProfile(
    event.organizationId!,
    { upiEnabled: true, upiId: "cpu.audit@okaxis", payeeDisplayName: "CPU Audit" },
    { id: "usr-cpu-owner", email: "owner@cpu.test", role: "organiser_owner" }
  );
  const live = () => store.events.find((e) => e.id === event.id)!.tiers.find((t) => t.id === tier.id)!;
  const before = live().remainingQuota;
  const booking = await createDemoBooking(
    {
      eventSlug: event.slug,
      attendeeName: "Cpu Guest",
      attendeeEmail: "",
      attendeePhone: "+919800000888",
      items: [{ tierId: tier.id, quantity: 3 }],
      paymentChannel: "ORGANISER_UPI",
      idempotencyKey: `cpu-audit-${Date.now()}`
    },
    { userId: "usr-cpu-1" }
  );
  assert.equal(live().remainingQuota, before - 3);
  store.bookings.find((b) => b.id === booking.id)!.paymentExpiresAt = new Date(Date.now() - 1000).toISOString();

  const view = (await getCheckoutView("ticket", booking.id, { userId: "usr-cpu-1", phone: "+919800000888" }))!.view;
  assert.equal(view.state, "EXPIRED");
  assert.equal(store.bookings.find((b) => b.id === booking.id)!.status, "AWAITING_PAYMENT_VERIFICATION", "no write on poll");

  const lapsed = await getLapsedHeldQuantities(event.slug);
  assert.equal(lapsed.get(tier.id), 3, "quote adds the lapsed hold back to remaining");
  assert.equal(live().remainingQuota + (lapsed.get(tier.id) ?? 0), before);

  const swept = await runHoldExpirySweep();
  assert.ok(swept.upiBookings >= 1);
  assert.equal(live().remainingQuota, before, "sweep returns the stock");
  assert.equal((await getLapsedHeldQuantities(event.slug)).get(tier.id) ?? 0, 0, "and is not double-counted after");
});

test("public catalogue cache is only used by public reads, and the book page keeps live stock", () => {
  const cacheCode = src("src/lib/publicCatalog.ts")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/.*$/gm, "");
  assert.doesNotMatch(cacheCode, /getSession|cookies\(|headers\(|listBookings|Payment|payee/i, "no per-user or payment data in the cache module");
  const importsFromRepo = /import \{([^}]*)\} from "\.\/repository\.ts"/.exec(cacheCode)![1].split(",").map((s) => s.trim()).sort();
  assert.deepEqual(importsFromRepo, ["getEventDetail", "listAllLocations", "listCitiesAndEvents"], "only catalogue reads are cached");
  for (const f of [
    "src/app/api/checkout/quote/route.ts",
    "src/app/api/checkout/[kind]/[id]/route.ts",
    "src/app/api/bookings/route.ts",
    "src/lib/checkoutService.ts"
  ]) {
    assert.doesNotMatch(src(f), /publicCatalog/, `${f} must not use the public cache`);
  }
  const book = src("src/app/events/[slug]/book/page.tsx");
  assert.match(book, /getEventDetail\(slug\)/, "book page reads the event live");
  assert.doesNotMatch(book, /getPublicEventDetail/);
  assert.match(src("src/app/events/[slug]/page.tsx"), /getPublicEventDetail\(slug\)/);
  assert.match(src("src/app/api/events/route.ts"), /s-maxage|PUBLIC_CDN_CACHE_CONTROL/);
  // Each catalogue mutation drops the cache.
  for (const f of [
    "src/app/api/organiser/events/route.ts",
    "src/app/api/organiser/offers/route.ts",
    "src/app/api/organiser/events/[id]/duplicate/route.ts",
    "src/app/api/admin/cities/route.ts",
    "src/app/api/admin/moderate/route.ts",
    "src/app/api/venue-portal/route.ts"
  ]) {
    assert.match(src(f), /invalidatePublicCatalog\(\)/, `${f} invalidates`);
  }
});

test("public catalogue SQL is bounded; wallet lookup fetches one booking", () => {
  const repo = src("src/lib/repository.ts");
  assert.match(repo, /PUBLIC_EVENT_LIST_LIMIT = 500/);
  assert.match(repo, /lifecycle_status = 'PUBLISHED' AND visibility = 'PUBLIC'/);
  const bookings = src("src/app/api/bookings/route.ts");
  assert.doesNotMatch(bookings, /listBookings\(\{\}\)/, "no platform-wide scan for a wallet token");
  assert.match(bookings, /listBookings\(\{ id: verified\.bookingId \}\)/);
});

test("middleware matcher skips static assets but still covers pages and APIs", () => {
  const mw = src("src/middleware.ts");
  const m = /matcher:\s*\[\s*"([^"]+)"/.exec(mw);
  assert.ok(m);
  // Next matcher strings are path-to-regexp; this one is a plain regex group, so test it as one.
  const re = new RegExp(`^${m![1].replace(/\\\\/g, "\\")}$`);
  for (const p of ["/art/evt.svg", "/brand/logo.svg", "/icons/i.png", "/sw.js", "/favicon.ico", "/_next/static/x.js"]) {
    assert.equal(re.test(p), false, `${p} skips middleware`);
  }
  for (const p of ["/", "/artists/x", "/events", "/api/events", "/api/cron/expire-holds", "/brandnew", "/organiser"]) {
    assert.equal(re.test(p), true, `${p} runs middleware`);
  }
});
