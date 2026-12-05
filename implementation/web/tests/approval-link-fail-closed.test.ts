import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { readFileSync } from "node:fs";
import { assertAuthorized } from "../src/lib/auth.ts";
import { signInUser } from "../src/lib/authStore.ts";
import { getMemoryStore } from "../src/lib/memoryStore.ts";
import { upsertOrganiserEvent } from "../src/lib/operationsStore.ts";
import { submitAttendeeUpiClaim, upsertOrganiserPaymentProfile } from "../src/lib/organiserPaymentService.ts";
import { decidePaymentClaim } from "../src/lib/paymentInboxService.ts";
import { createDemoBooking, getEventDetail, listCitiesAndEvents } from "../src/lib/repository.ts";
import {
  completeApprovedBookingPayment,
  decideBookingApproval,
  DemoAutoApproveDisabledError,
  demoAutoApproveRefusalReason,
  getApprovalBookingByToken,
  isDemoAutoApproveEnabled
} from "../src/lib/sellerGuestService.ts";

/**
 * P0: POST /api/bookings/approve/[token] (completeApprovedBookingPayment) confirms a
 * booking and issues VALID tickets through the demo sandbox, with no real payment and
 * no organiser verification. It must fail closed everywhere unless DEMO_AUTO_APPROVE=true
 * AND NIGHTLIFEZ_DEMO_MODE=true AND the demo DB isolation check passes.
 */

const DEMO_PASS = process.env.NIGHTLIFEZ_SANDBOX_DEMO_PASSWORD || "NightlifezDemo#2026";
const ORG_ID = "org-nightlifez-originals";

const GATE_ENV = [
  "DEMO_AUTO_APPROVE",
  "NIGHTLIFEZ_DEMO_MODE",
  "VERCEL",
  "VERCEL_ENV",
  "NIGHTLIFEZ_ENV",
  "DATABASE_URL",
  "NIGHTLIFEZ_PRODUCTION_DATABASE_URL",
  "NIGHTLIFEZ_PRODUCTION_NEON_PROJECT_ID",
  "NIGHTLIFEZ_REQUIRE_PERSISTENT_DEMO_DB"
] as const;

/** Runs fn with exactly these gate-related env vars (all others in GATE_ENV unset), then restores. */
async function withEnv<T>(vars: Partial<Record<(typeof GATE_ENV)[number], string>>, fn: () => Promise<T> | T): Promise<T> {
  const saved = new Map(GATE_ENV.map((k) => [k, process.env[k]]));
  for (const k of GATE_ENV) delete process.env[k];
  Object.assign(process.env, vars);
  try {
    return await fn();
  } finally {
    for (const [k, v] of saved) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

const OPT_IN = { DEMO_AUTO_APPROVE: "true", NIGHTLIFEZ_DEMO_MODE: "true" } as const;

let seq = 0;
let ctxPromise: Promise<{ eventSlug: string; eventId: string; tierId: string; actor: { id: string; email: string | null; role: string } }> | null = null;

function context() {
  ctxPromise ??= (async () => {
    const session = await signInUser({ email: "organiser@nightlifez.test", password: DEMO_PASS });
    const actor = { id: session.user!.id, email: session.user!.email, role: "organiser_owner" };
    const evt = await upsertOrganiserEvent(
      {
        organizationId: ORG_ID,
        title: "Fail-Closed Approval Night",
        category: "parties",
        citySlug: "bengaluru",
        venueSlug: "skyline-amphitheatre-bengaluru",
        startsAt: "2027-04-10T19:00:00+05:30",
        endsAt: "2027-04-10T23:00:00+05:30",
        dateLabel: "Sat, 10 Apr · 7:00 PM",
        summary: "Approval-gated event for the fail-closed demo payment tests.",
        lifecycleStatus: "PUBLISHED",
        approvalRequired: true,
        tiers: [{ sectionId: "sec-ga", name: "Pass", description: "Entry", priceInr: 900, totalQuota: 60, maxPerOrder: 4 }]
      },
      actor
    );
    return { eventSlug: evt.slug, eventId: evt.id, tierId: evt.tiers[0]!.id, actor };
  })();
  return ctxPromise;
}

/** A request the organiser has approved: status APPROVED_AWAITING_PAYMENT with an approval token. */
async function approvedRequest(expiresInHours = 24) {
  const ctx = await context();
  const n = ++seq;
  const req = await createDemoBooking({
    eventSlug: ctx.eventSlug,
    attendeeName: `Approval Buyer ${n}`,
    attendeeEmail: `approval.buyer.${n}@nightlifez.test`,
    items: [{ tierId: ctx.tierId, quantity: 1 }],
    attendees: [{ tierId: ctx.tierId, fullName: `Approval Buyer ${n}`, email: `approval.buyer.${n}@nightlifez.test`, answers: {} }]
  });
  assert.equal(req.status, "PENDING_APPROVAL");
  const approved = await decideBookingApproval(req.id, { decision: "APPROVE", expiresInHours }, ctx.actor);
  assert.equal(approved.status, "APPROVED_AWAITING_PAYMENT");
  assert.match(approved.approvalToken ?? "", /^apv_[0-9a-f]{32}$/);
  return approved;
}

const ticketsFor = (bookingId: string) => getMemoryStore().tickets.filter((t) => t.bookingId === bookingId).length;
// Read from the memory store directly: getEventDetail() would call getPool(), which the
// app itself refuses under the production/hosted env vars these tests simulate.
const quota = async () => {
  const ctx = await context();
  const evt = getMemoryStore().events.find((e) => e.id === ctx.eventId);
  return evt ? evt.tiers.find((t) => t.id === ctx.tierId)!.remainingQuota : (await getEventDetail(ctx.eventId))!.event.tiers.find((t) => t.id === ctx.tierId)!.remainingQuota;
};

/** Booking state that a refused call must leave exactly as it was. */
async function snapshot(bookingId: string) {
  const store = getMemoryStore();
  const b = store.bookings.find((x) => x.id === bookingId)!;
  return {
    status: b.status,
    paymentStatus: b.paymentStatus,
    paymentRef: b.paymentRef ?? null,
    tickets: ticketsFor(bookingId),
    quota: await quota()
  };
}

async function assertRefused(token: string, bookingId: string, label: string) {
  const before = await snapshot(bookingId);
  await assert.rejects(
    () => completeApprovedBookingPayment(token),
    (err: unknown) => err instanceof DemoAutoApproveDisabledError && err.code === "DEMO_AUTO_APPROVE_DISABLED",
    `${label}: must be refused with DemoAutoApproveDisabledError (route → 403)`
  );
  assert.deepEqual(await snapshot(bookingId), before, `${label}: refusal must not change the booking`);
  assert.equal(before.status, "APPROVED_AWAITING_PAYMENT", `${label}: booking stays pending`);
  assert.equal(before.tickets, 0, `${label}: 0 tickets`);
}

test("(a) no env flags: approval demo payment is refused, booking stays pending, 0 tickets, quota untouched", async () => {
  const booking = await approvedRequest();
  await withEnv({}, async () => {
    assert.equal(isDemoAutoApproveEnabled(), false);
    await assertRefused(booking.approvalToken!, booking.id, "no flags");
  });
});

test("(b) Preview, unset, production and unknown environments are all refused identically", async () => {
  const booking = await approvedRequest();
  const envs: Array<[string, Record<string, string>]> = [
    ["VERCEL_ENV=preview", { VERCEL: "1", VERCEL_ENV: "preview" }],
    ["VERCEL_ENV unset", {}],
    ["VERCEL_ENV=production", { VERCEL: "1", VERCEL_ENV: "production" }],
    ["VERCEL_ENV=development", { VERCEL_ENV: "development" }],
    ["unknown NIGHTLIFEZ_ENV=staging", { NIGHTLIFEZ_ENV: "staging" }]
  ];
  for (const [label, vars] of envs) {
    await withEnv(vars, async () => {
      assert.equal(demoAutoApproveRefusalReason(), "DEMO_AUTO_APPROVE is not set to true", label);
      await assertRefused(booking.approvalToken!, booking.id, label);
    });
  }
});

test("(b) every partial opt-in is refused: each of the three conditions is required", async () => {
  const booking = await approvedRequest();
  const partial: Array<[string, Record<string, string>]> = [
    ["DEMO_AUTO_APPROVE only", { DEMO_AUTO_APPROVE: "true" }],
    ["DEMO_AUTO_APPROVE only, on Preview", { DEMO_AUTO_APPROVE: "true", VERCEL: "1", VERCEL_ENV: "preview" }],
    ["demo mode only", { NIGHTLIFEZ_DEMO_MODE: "true" }],
    ["DEMO_AUTO_APPROVE=TRUE (not exactly 'true')", { DEMO_AUTO_APPROVE: "TRUE", NIGHTLIFEZ_DEMO_MODE: "true" }],
    ["DEMO_AUTO_APPROVE=1", { DEMO_AUTO_APPROVE: "1", NIGHTLIFEZ_DEMO_MODE: "true" }],
    ["opt-in on hosted Preview with no demo DATABASE_URL (isolation fails)", { ...OPT_IN, VERCEL: "1", VERCEL_ENV: "preview" }],
    [
      "opt-in with demo DATABASE_URL == production DATABASE_URL (isolation fails)",
      {
        ...OPT_IN,
        DATABASE_URL: "postgres://u:p@prod-db.example:5432/nightlifez",
        NIGHTLIFEZ_PRODUCTION_DATABASE_URL: "postgres://u:p@prod-db.example:5432/nightlifez"
      }
    ],
    [
      "opt-in with demo DATABASE_URL but no production identity to compare against (isolation fails)",
      { ...OPT_IN, DATABASE_URL: "postgres://u:p@demo-db.example:5432/nightlifez_demo" }
    ]
  ];
  for (const [label, vars] of partial) {
    await withEnv(vars, async () => {
      assert.notEqual(demoAutoApproveRefusalReason(), null, label);
      await assertRefused(booking.approvalToken!, booking.id, label);
    });
  }
});

test("(b) the explicit demo opt-in (flag + demo mode + isolated DB) is the only way the demo confirm runs", async () => {
  const booking = await approvedRequest();
  const quotaBefore = await quota();
  const paid = await withEnv(OPT_IN, async () => {
    assert.equal(isDemoAutoApproveEnabled(), true);
    return completeApprovedBookingPayment(booking.approvalToken!);
  });
  assert.equal(paid.status, "CONFIRMED_DEMO");
  assert.equal(paid.tickets?.length, 1);
  assert.equal(await quota(), quotaBefore - 1);
});

test("(c) the legitimate path: organiser session with payments permission + bank-credit confirmation confirms and issues tickets", async () => {
  const { events } = await listCitiesAndEvents({}, { includeNonPublished: true });
  const event = events.find((e) => e.organizationId === ORG_ID && !e.approvalRequired && e.tiers.some((t) => t.priceInr > 0 && t.remainingQuota >= 5));
  assert.ok(event, "seeded paid event for the organiser");
  const tier = event.tiers.find((t) => t.priceInr > 0 && t.remainingQuota >= 5)!;
  const session = await signInUser({ email: "organiser@nightlifez.test", password: DEMO_PASS });
  // Same authorization the payment-inbox decision route applies to the session.
  assert.equal(assertAuthorized(session, "org:payments:manage", { organizationId: ORG_ID }).ok, true);
  const actor = {
    id: session.user!.id,
    email: session.user!.email,
    role: session.roles[0] ?? "organiser_owner",
    roles: session.roles,
    roleAssignments: session.assignments
  };
  await upsertOrganiserPaymentProfile(
    ORG_ID,
    { upiEnabled: true, upiId: "failclosed.org@okaxis", payeeDisplayName: "Fail Closed Org" },
    actor
  );

  await withEnv({}, async () => {
    const userId = `usr-failclosed-${crypto.randomUUID().slice(0, 8)}`;
    const booking = await createDemoBooking(
      {
        eventSlug: event.slug,
        attendeeName: "Verified Buyer",
        attendeeEmail: `${userId}@nightlifez.test`,
        attendeePhone: "+919800000077",
        items: [{ tierId: tier.id, quantity: 1 }],
        paymentChannel: "ORGANISER_UPI",
        idempotencyKey: `failclosed-${userId}`
      },
      { userId }
    );
    const utr = `FC${Date.now().toString().slice(-10)}`;
    await submitAttendeeUpiClaim(booking.id, { claimedPaid: true, transactionRef: utr, expectedAmountInr: booking.totalInr }, userId);
    assert.equal(ticketsFor(booking.id), 0, "UTR submission issues nothing");

    const decision = (extra: Record<string, unknown> = {}) => ({
      decision: "APPROVE",
      bankCreditConfirmed: true,
      expectedAmountInr: booking.totalInr,
      expectedReferenceCode: booking.referenceCode,
      expectedUtr: utr,
      ...extra
    });
    // Without the explicit bank-credit confirmation nothing is confirmed.
    await assert.rejects(() => decidePaymentClaim(ORG_ID, "EVENT_TICKET", booking.id, decision({ bankCreditConfirmed: false }), actor), /bank account/);
    // A buyer cannot verify their own payment.
    await assert.rejects(
      () => decidePaymentClaim(ORG_ID, "EVENT_TICKET", booking.id, decision(), { id: userId, email: null, role: "attendee" }),
      /Forbidden/
    );
    assert.equal(ticketsFor(booking.id), 0);

    const ok = await decidePaymentClaim(ORG_ID, "EVENT_TICKET", booking.id, decision(), actor);
    assert.equal(ok.outcome, "APPROVED");
    assert.equal(ok.item?.status, "CONFIRMED");
    assert.equal(ticketsFor(booking.id), 1, "tickets issued only after organiser verification");
  });
});

test("(d) forged, expired and reused approval tokens are rejected (even with the demo opt-in on)", async () => {
  await withEnv(OPT_IN, async () => {
    // Forged: wrong shape, and well-formed but unknown.
    for (const forged of ["apv_any_token", "", "apv_" + "g".repeat(32), "../../etc/passwd", `apv_${crypto.randomBytes(16).toString("hex")}`]) {
      await assert.rejects(() => completeApprovedBookingPayment(forged), /Approval link is invalid/, `forged token ${JSON.stringify(forged)}`);
    }

    // Expired: no tickets, no quota change.
    const expiring = await approvedRequest(1);
    getMemoryStore().bookings.find((b) => b.id === expiring.id)!.approvalExpiresAt = new Date(Date.now() - 60_000).toISOString();
    const quotaBefore = await quota();
    await assert.rejects(() => completeApprovedBookingPayment(expiring.approvalToken!), /expired/i);
    assert.equal((await getApprovalBookingByToken(expiring.approvalToken!))?.status, "EXPIRED");
    assert.equal(ticketsFor(expiring.id), 0);
    assert.equal(await quota(), quotaBefore);

    // Reused: the first use confirms; the second is rejected and issues nothing more.
    const once = await approvedRequest();
    const first = await completeApprovedBookingPayment(once.approvalToken!);
    assert.equal(first.status, "CONFIRMED_DEMO");
    const issued = ticketsFor(once.id);
    assert.equal(issued, 1);
    await assert.rejects(() => completeApprovedBookingPayment(once.approvalToken!), /already been used/);
    assert.equal(ticketsFor(once.id), issued, "a reused link issues no extra tickets");
  });
});

test("route: refusal maps to 403 before any state change; GET tells the page whether the button may show", () => {
  const route = readFileSync(new URL("../src/app/api/bookings/approve/[token]/route.ts", import.meta.url), "utf8");
  assert.match(route, /err instanceof DemoAutoApproveDisabledError[\s\S]{0,200}status: 403/);
  assert.match(route, /demoPaymentEnabled: isDemoAutoApproveEnabled\(\)/);
  // The production-only VERCEL_ENV check is gone: the gate does not depend on VERCEL_ENV.
  const svc = readFileSync(new URL("../src/lib/sellerGuestService.ts", import.meta.url), "utf8");
  const fn = svc.slice(svc.indexOf("export async function completeApprovedBookingPayment"));
  assert.doesNotMatch(fn.slice(0, 400), /VERCEL_ENV/);
  assert.match(fn.slice(0, 400), /demoAutoApproveRefusalReason\(\)/, "gate is the first thing the function does");
  const page = readFileSync(new URL("../src/app/bookings/approve/[token]/page.tsx", import.meta.url), "utf8");
  assert.match(page, /\{demoPaymentEnabled \? \(/);
  assert.match(page, /approval-demo-payment-disabled/);
});
