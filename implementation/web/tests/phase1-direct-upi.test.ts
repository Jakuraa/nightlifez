/**
 * Phase 1 Direct Organiser UPI: the buyer → claim → organiser verification
 * lifecycle across event tickets, Exclusive Access passes and trip advances,
 * on the in-memory store. The PostgreSQL concurrency equivalents live in
 * phase1-direct-upi-pg.test.ts.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { hasPermission } from "@nightlifez/shared";
import { getMemoryStore } from "../src/lib/memoryStore.ts";
import {
  buildOrgDirectUpiInstructions,
  expireStaleUpiBookings,
  submitAttendeeUpiClaim,
  upsertOrganiserPaymentProfile
} from "../src/lib/organiserPaymentService.ts";
import {
  createMembershipPlan,
  createMembershipRequest,
  createTripBookingRequest,
  createTripListing,
  submitMembershipUpiClaim,
  submitTripAdvanceUpiClaim
} from "../src/lib/communityModulesService.ts";
import {
  decidePaymentClaim,
  getPaymentClaimOrganization,
  listPaymentInbox
} from "../src/lib/paymentInboxService.ts";
import { createServerPaymentOrder } from "../src/lib/paymentOrderService.ts";
import { createDemoBooking, listCitiesAndEvents } from "../src/lib/repository.ts";

const OWNER = { id: "usr-phase1-owner", email: "owner@phase1.test", role: "organiser_owner" };
const OTHER_ORG = "org-phase1-someone-else";

let seq = 0;
const utr = (prefix: string) => `${prefix}${Date.now().toString().slice(-8)}${++seq}`;

async function setup() {
  const { events } = await listCitiesAndEvents({}, { includeNonPublished: true });
  const event = events.find((e) => e.organizationId && e.tiers.some((t) => t.remainingQuota >= 20 && t.priceInr > 0));
  assert.ok(event, "seeded paid event with an organisation");
  const orgId = event.organizationId!;
  const tier = event.tiers.find((t) => t.remainingQuota >= 20 && t.priceInr > 0)!;
  await upsertOrganiserPaymentProfile(
    orgId,
    { upiEnabled: true, upiId: "phase1.org@okaxis", payeeDisplayName: "Phase One Org", paymentInstructions: "Add the ref in the note" },
    OWNER
  );
  return { event, orgId, tier };
}

async function newEventBooking(ctx: Awaited<ReturnType<typeof setup>>, userId: string, qty = 1) {
  return createDemoBooking(
    {
      eventSlug: ctx.event.slug,
      attendeeName: `Buyer ${userId}`,
      attendeeEmail: `${userId}@phase1.test`,
      attendeePhone: "+919800000001",
      items: [{ tierId: ctx.tier.id, quantity: qty }],
      paymentChannel: "ORGANISER_UPI",
      idempotencyKey: `phase1-${userId}-${++seq}`
    },
    { userId }
  );
}

const ticketsFor = (bookingId: string) => getMemoryStore().tickets.filter((t) => t.bookingId === bookingId).length;

const approve = (item: { amountInr: number; referenceCode: string; utr: string | null }, extra: Record<string, unknown> = {}) => ({
  decision: "APPROVE",
  bankCreditConfirmed: true,
  expectedAmountInr: item.amountInr,
  expectedReferenceCode: item.referenceCode,
  ...(item.utr ? { expectedUtr: item.utr } : {}),
  ...extra
});

test("buyer instructions: organiser's UPI ID, payee name, exact server amount and booking reference; none when unconfigured or ₹0", async () => {
  const ctx = await setup();
  const booking = await newEventBooking(ctx, "usr-p1-instr", 2);
  const i = await buildOrgDirectUpiInstructions(ctx.orgId, booking.totalInr, booking.referenceCode, booking.paymentExpiresAt ?? null);
  assert.ok(i);
  assert.equal(i.upiId, "phase1.org@okaxis");
  assert.equal(i.payeeName, "Phase One Org");
  assert.equal(i.amountInr, booking.totalInr);
  assert.equal(i.amountText, `${booking.totalInr}.00`);
  assert.equal(i.referenceCode, booking.referenceCode);
  assert.equal(i.organiserInstructions, "Add the ref in the note");
  assert.ok(i.qrPayload.includes("pa=phase1.org@okaxis"));
  assert.ok(i.qrPayload.includes(`am=${booking.totalInr}.00`));

  assert.equal(await buildOrgDirectUpiInstructions(ctx.orgId, 0, booking.referenceCode), null, "₹0 has nothing to pay");
  assert.equal(await buildOrgDirectUpiInstructions(OTHER_ORG, 500, booking.referenceCode), null, "unconfigured organisation");

  // Another organisation's instructions never carry this organiser's UPI ID.
  await upsertOrganiserPaymentProfile(
    ctx.orgId === "org-nightlifez-originals" ? "org-harbor-collective" : "org-nightlifez-originals",
    { upiEnabled: true, upiId: "someone.else@okhdfc", payeeDisplayName: "Someone Else" },
    OWNER
  );
  const otherOrgInstr = await buildOrgDirectUpiInstructions(
    ctx.orgId === "org-nightlifez-originals" ? "org-harbor-collective" : "org-nightlifez-originals",
    500,
    "NLZ-OTHER001"
  );
  assert.equal(otherOrgInstr?.upiId, "someone.else@okhdfc");
});

test("payment orders refuse zero / fractional Direct UPI amounts", async () => {
  const ctx = await setup();
  await assert.rejects(
    () => createServerPaymentOrder({ organizationId: ctx.orgId, referenceCode: "NLZ-ZERO0001", amountInr: 0, preferredProvider: "DIRECT_UPI" }),
    /greater than ₹0/
  );
  await assert.rejects(
    () => createServerPaymentOrder({ organizationId: ctx.orgId, referenceCode: "NLZ-FRAC0001", amountInr: 99.5, preferredProvider: "DIRECT_UPI" }),
    /whole number/
  );
  await assert.rejects(
    () => createServerPaymentOrder({ organizationId: ctx.orgId, referenceCode: "NLZ-NEG00001", amountInr: -10, preferredProvider: "DIRECT_UPI" }),
    /negative/
  );
});

test("event tickets: claim never issues tickets; organiser approval issues exactly once; replays are idempotent", async () => {
  const ctx = await setup();
  const store = getMemoryStore();
  const booking = await newEventBooking(ctx, "usr-p1-event", 2);
  assert.equal(booking.tickets?.length ?? 0, 0);

  const u = utr("EVT");
  const claimed = await submitAttendeeUpiClaim(booking.id, { claimedPaid: true, transactionRef: u, expectedAmountInr: booking.totalInr }, "usr-p1-event");
  assert.equal(claimed.status, "AWAITING_PAYMENT_VERIFICATION");
  assert.equal(claimed.tickets?.length ?? 0, 0, "a submitted UTR never issues tickets");

  const inbox = await listPaymentInbox({ organizationId: ctx.orgId, status: "AWAITING_ORGANISER_VERIFICATION", q: booking.referenceCode });
  assert.equal(inbox.total, 1);
  const item = inbox.items[0];
  assert.equal(item.kind, "EVENT_TICKET");
  assert.equal(item.amountInr, booking.totalInr);
  assert.equal(item.utr, u);
  assert.equal(item.buyerName, "Buyer usr-p1-event");
  assert.ok(item.submittedAt);

  // Guards: wrong amount, wrong reference, missing bank confirmation, stale UTR.
  await assert.rejects(() => decidePaymentClaim(ctx.orgId, "EVENT_TICKET", booking.id, approve(item, { expectedAmountInr: item.amountInr + 1 }), OWNER), /amount mismatch/i);
  await assert.rejects(() => decidePaymentClaim(ctx.orgId, "EVENT_TICKET", booking.id, approve(item, { expectedReferenceCode: "NLZ-WRONG001" }), OWNER), /Reference mismatch/);
  await assert.rejects(() => decidePaymentClaim(ctx.orgId, "EVENT_TICKET", booking.id, approve(item, { bankCreditConfirmed: false }), OWNER), /bank account/);
  await assert.rejects(() => decidePaymentClaim(ctx.orgId, "EVENT_TICKET", booking.id, approve(item, { expectedUtr: "SOMEOTHERUTR1" }), OWNER), /UTR changed/);
  assert.equal(ticketsFor(booking.id), 0, "failed approvals issue nothing");

  const first = await decidePaymentClaim(ctx.orgId, "EVENT_TICKET", booking.id, approve(item), OWNER);
  assert.equal(first.outcome, "APPROVED");
  assert.equal(first.item?.status, "CONFIRMED");
  const issued = ticketsFor(booking.id);
  assert.equal(issued, 2);

  const replay = await decidePaymentClaim(ctx.orgId, "EVENT_TICKET", booking.id, approve(item), OWNER);
  assert.equal(replay.outcome, "ALREADY_CONFIRMED");
  assert.equal(ticketsFor(booking.id), issued, "no double issuance");

  await assert.rejects(
    () => decidePaymentClaim(ctx.orgId, "EVENT_TICKET", booking.id, { decision: "REJECT", reason: "changed my mind", expectedReferenceCode: booking.referenceCode }, OWNER),
    /cannot|already|state/i,
    "a confirmed payment cannot be rejected"
  );
  assert.ok(store.auditLogs.some((a) => a.targetId === booking.id && /VERIF|APPROV/.test(a.action)), "approval audited");
});

test("event tickets: rejection releases the UTR and issues nothing; approval needs the bank-credit confirmation, not a UTR", async () => {
  const ctx = await setup();
  const store = getMemoryStore();
  const booking = await newEventBooking(ctx, "usr-p1-reject");
  const u = utr("REJ");
  await submitAttendeeUpiClaim(booking.id, { claimedPaid: true, transactionRef: u }, "usr-p1-reject");
  await assert.rejects(
    () => decidePaymentClaim(ctx.orgId, "EVENT_TICKET", booking.id, { decision: "REJECT", reason: "x", expectedReferenceCode: booking.referenceCode }, OWNER),
    /reason/
  );
  const rejected = await decidePaymentClaim(
    ctx.orgId,
    "EVENT_TICKET",
    booking.id,
    { decision: "REJECT", reason: "No credit with this UTR in my account", expectedReferenceCode: booking.referenceCode },
    OWNER
  );
  assert.equal(rejected.outcome, "REJECTED");
  assert.equal(rejected.item?.rejectionReason, "No credit with this UTR in my account");
  assert.equal(ticketsFor(booking.id), 0);

  // The rejected UTR is released (existing rule) and can be used on a genuine claim.
  const again = await newEventBooking(ctx, "usr-p1-reject");
  await submitAttendeeUpiClaim(again.id, { claimedPaid: true, transactionRef: u }, "usr-p1-reject");

  // The UTR is optional: the organiser's bank-credit confirmation is what approves.
  const noClaim = await newEventBooking(ctx, "usr-p1-noclaim");
  const base = { amountInr: noClaim.totalInr, referenceCode: noClaim.referenceCode, utr: null };
  const { bankCreditConfirmed: _unticked, ...unticked } = approve(base);
  await assert.rejects(
    () => decidePaymentClaim(ctx.orgId, "EVENT_TICKET", noClaim.id, unticked, OWNER),
    /money reached your bank account/,
    "no approval without the bank-credit checkbox"
  );
  assert.equal(ticketsFor(noClaim.id), 0);
  await assert.rejects(
    () => decidePaymentClaim(ctx.orgId, "EVENT_TICKET", noClaim.id, approve(base, { organiserUtr: u }), OWNER),
    /Duplicate UTR/,
    "organiser-entered UTR is duplicate-checked too"
  );
  const ok = await decidePaymentClaim(ctx.orgId, "EVENT_TICKET", noClaim.id, approve(base, { organiserUtr: utr("BANK") }), OWNER);
  assert.equal(ok.outcome, "APPROVED");

  // Buyer said "I've paid" with only their UPI name, no UTR: the organiser can still confirm.
  const nameOnly = await newEventBooking(ctx, "usr-p1-nameonly");
  await submitAttendeeUpiClaim(nameOnly.id, { claimedPaid: true, transactionRef: null, payerName: "Asha K" }, "usr-p1-nameonly");
  assert.equal(ticketsFor(nameOnly.id), 0, "I've paid issues nothing");
  const byName = await decidePaymentClaim(
    ctx.orgId,
    "EVENT_TICKET",
    nameOnly.id,
    approve({ amountInr: nameOnly.totalInr, referenceCode: nameOnly.referenceCode, utr: null }),
    OWNER
  );
  assert.equal(byName.outcome, "APPROVED");
  assert.ok(ticketsFor(nameOnly.id) > 0, "only the organiser's Confirm issues tickets");
});

test("expired bookings: an unclaimed booking expires; a claimed booking never expires out of the inbox; expired cannot be claimed", async () => {
  const ctx = await setup();
  const store = getMemoryStore();
  const unclaimed = await newEventBooking(ctx, "usr-p1-exp1");
  const claimed = await newEventBooking(ctx, "usr-p1-exp2");
  await submitAttendeeUpiClaim(claimed.id, { claimedPaid: true, transactionRef: utr("EXP") }, "usr-p1-exp2");
  const past = new Date(Date.now() - 60_000).toISOString();
  store.bookings.find((b) => b.id === unclaimed.id)!.paymentExpiresAt = past;
  store.bookings.find((b) => b.id === claimed.id)!.paymentExpiresAt = past;

  await expireStaleUpiBookings();
  assert.equal(store.bookings.find((b) => b.id === unclaimed.id)?.status, "EXPIRED");
  assert.equal(store.bookings.find((b) => b.id === claimed.id)?.status, "AWAITING_PAYMENT_VERIFICATION");

  await assert.rejects(
    () => submitAttendeeUpiClaim(unclaimed.id, { claimedPaid: true, transactionRef: utr("LATE") }, "usr-p1-exp1"),
    /cannot accept a UPI claim/
  );
  await assert.rejects(
    () =>
      decidePaymentClaim(ctx.orgId, "EVENT_TICKET", unclaimed.id, approve({ amountInr: unclaimed.totalInr, referenceCode: unclaimed.referenceCode, utr: null }, { organiserUtr: utr("EXPB") }), OWNER),
    /cannot be verified/
  );
  const expiredRow = (await listPaymentInbox({ organizationId: ctx.orgId, q: unclaimed.referenceCode })).items[0];
  assert.equal(expiredRow.status, "EXPIRED");
});

test("Exclusive Access: owner-only claim, approval activates once with an unchanged expiry, links unlock only after verification", async () => {
  const ctx = await setup();
  const plan = await createMembershipPlan(
    {
      organizationId: ctx.orgId,
      name: "Phase One Circle",
      description: "Members only",
      priceInr: 1499,
      durationDays: 30,
      perks: ["Priority entry"],
      privateInviteUrl: "https://chat.whatsapp.com/phase-one-circle"
    },
    OWNER
  );
  const req = await createMembershipRequest({ planId: plan.id, memberName: "Meera P", memberEmail: "meera@phase1.test", memberPhone: "+919811100022" });
  assert.equal(req.paymentInstructions?.amountInr, 1499, "server-priced pass amount");
  assert.equal(req.paymentInstructions?.upiId, "phase1.org@okaxis");

  const u = utr("MEM");
  await assert.rejects(() => submitMembershipUpiClaim(req.membership.referenceCode, u, { phone: "+919999999999" }), /Forbidden/);
  const claimed = await submitMembershipUpiClaim(req.membership.referenceCode, u, { phone: "+919811100022" });
  assert.equal(claimed.status, "AWAITING_VERIFICATION");
  assert.equal(claimed.privateInviteUrl ?? null, null);

  const item = (await listPaymentInbox({ organizationId: ctx.orgId, kind: "EXCLUSIVE_ACCESS", q: u })).items[0];
  assert.equal(item.amountInr, 1499);
  assert.equal(item.status, "AWAITING_ORGANISER_VERIFICATION");

  await assert.rejects(() => decidePaymentClaim(ctx.orgId, "EXCLUSIVE_ACCESS", item.id, approve(item, { expectedAmountInr: 1500 }), OWNER), /amount mismatch/i);
  const first = await decidePaymentClaim(ctx.orgId, "EXCLUSIVE_ACCESS", item.id, approve(item), OWNER);
  assert.equal(first.outcome, "APPROVED");
  const store = getMemoryStore();
  const m = store.memberships.find((x) => x.id === item.id)!;
  assert.equal(m.status, "ACTIVE");
  const expiry = m.expiresAt;
  assert.ok(expiry);

  const replay = await decidePaymentClaim(ctx.orgId, "EXCLUSIVE_ACCESS", item.id, approve(item), OWNER);
  assert.equal(replay.outcome, "ALREADY_CONFIRMED");
  assert.equal(store.memberships.find((x) => x.id === item.id)!.expiresAt, expiry, "re-approval must not extend the pass");
});

test("Trips: claim needs the claim token or traveller phone; approval confirms the advance once", async () => {
  const ctx = await setup();
  const trip = await createTripListing(
    {
      organizationId: ctx.orgId,
      title: "Phase One Hampi Trip",
      destination: "Hampi",
      citySlug: "bengaluru",
      departureLabel: "Fri 9 PM",
      returnLabel: "Sun 8 PM",
      priceInr: 6000,
      advanceInr: 2000,
      totalSeats: 10,
      pickupPoints: [{ id: "pk_a", label: "Majestic", timeLabel: "9 PM", address: "Majestic" }],
      summary: "Boulders and sunsets"
    },
    OWNER
  );
  const req = await createTripBookingRequest({
    tripSlug: trip.slug,
    travellerName: "Kiran T",
    travellerEmail: "kiran@phase1.test",
    travellerPhone: "+919822200033",
    pickupPointId: "pk_a",
    seats: 1
  });
  assert.equal(req.paymentInstructions?.amountInr, 2000);
  assert.ok(req.claimToken);

  const u = utr("TRP");
  await assert.rejects(() => submitTripAdvanceUpiClaim(req.booking.referenceCode, u), /Forbidden/);
  await assert.rejects(() => submitTripAdvanceUpiClaim(req.booking.referenceCode, u, { claimToken: "forged.token" }), /Forbidden/);
  await assert.rejects(() => submitTripAdvanceUpiClaim(req.booking.referenceCode, u, { travellerPhone: "+910000000000" }), /Forbidden/);
  const claimed = await submitTripAdvanceUpiClaim(req.booking.referenceCode, u, { travellerPhone: "98222 00033" });
  assert.equal(claimed.paymentStatus, "AWAITING_VERIFICATION");

  const item = (await listPaymentInbox({ organizationId: ctx.orgId, kind: "TRIP_ADVANCE", q: req.booking.referenceCode })).items[0];
  assert.equal(item.amountInr, 2000);
  const first = await decidePaymentClaim(ctx.orgId, "TRIP_ADVANCE", item.id, approve(item), OWNER);
  assert.equal(first.outcome, "APPROVED");
  assert.equal(first.item?.status, "CONFIRMED");
  const paidAfterFirst = getMemoryStore().tripBookings.find((t) => t.id === item.id)!.paidInr;
  const replay = await decidePaymentClaim(ctx.orgId, "TRIP_ADVANCE", item.id, approve(item), OWNER);
  assert.equal(replay.outcome, "ALREADY_CONFIRMED");
  assert.equal(getMemoryStore().tripBookings.find((t) => t.id === item.id)!.paidInr, paidAfterFirst, "advance credited once");
});

test("one UTR can pay for only one active claim across events, passes and trips in an organisation", async () => {
  const ctx = await setup();
  const shared = utr("XMOD");
  const booking = await newEventBooking(ctx, "usr-p1-xmod");
  await submitAttendeeUpiClaim(booking.id, { claimedPaid: true, transactionRef: shared }, "usr-p1-xmod");

  const plan = await createMembershipPlan(
    { organizationId: ctx.orgId, name: "XMod Circle", description: "Cross-module UTR test circle", priceInr: 999, durationDays: 30, perks: [] },
    OWNER
  );
  const mem = await createMembershipRequest({ planId: plan.id, memberName: "Dup Tester", memberEmail: "dup@phase1.test", memberPhone: "+919833300044" });
  await assert.rejects(() => submitMembershipUpiClaim(mem.membership.referenceCode, shared.toLowerCase(), { phone: "+919833300044" }), /Duplicate UTR/);

  const trip = await createTripListing(
    {
      organizationId: ctx.orgId,
      title: "XMod Trip",
      destination: "Gokarna",
      citySlug: "bengaluru",
      departureLabel: "Fri",
      returnLabel: "Sun",
      priceInr: 4000,
      advanceInr: 1000,
      totalSeats: 5,
      pickupPoints: [{ id: "pk_x", label: "Hebbal", timeLabel: "9 PM", address: "Hebbal" }],
      summary: "Beach"
    },
    OWNER
  );
  const tb = await createTripBookingRequest({ tripSlug: trip.slug, travellerName: "Dup", travellerEmail: "dup2@phase1.test", travellerPhone: "+919844400055", pickupPointId: "pk_x", seats: 1 });
  await assert.rejects(() => submitTripAdvanceUpiClaim(tb.booking.referenceCode, ` ${shared} `, { claimToken: tb.claimToken }), /Duplicate UTR/);

  // Duplicate warnings surface in the inbox for organiser-entered duplicates already on file.
  const page = await listPaymentInbox({ organizationId: ctx.orgId, q: shared });
  assert.equal(page.total, 1, "only the first claim holds the UTR");
});

test("organisation boundaries: inbox and decisions never cross organisations; permission is org-scoped", async () => {
  const ctx = await setup();
  const booking = await newEventBooking(ctx, "usr-p1-xorg");
  const u = utr("XORG");
  await submitAttendeeUpiClaim(booking.id, { claimedPaid: true, transactionRef: u }, "usr-p1-xorg");

  const otherInbox = await listPaymentInbox({ organizationId: OTHER_ORG });
  assert.equal(otherInbox.items.some((i) => i.id === booking.id), false);
  assert.equal(otherInbox.total, 0);

  const item = { amountInr: booking.totalInr, referenceCode: booking.referenceCode, utr: u };
  await assert.rejects(() => decidePaymentClaim(OTHER_ORG, "EVENT_TICKET", booking.id, approve(item), OWNER), /not found/i);
  assert.equal(getMemoryStore().bookings.find((b) => b.id === booking.id)?.status, "AWAITING_PAYMENT_VERIFICATION");
  assert.equal(await getPaymentClaimOrganization("EVENT_TICKET", booking.id), ctx.orgId);

  // The API route authorises org:payments:manage for the record's own organisation.
  const otherOrgOwner = [{ role: "organiser_owner" as const, organizationId: OTHER_ORG, venueSlug: null, eventId: null }];
  assert.equal(hasPermission(otherOrgOwner, "org:payments:manage", { organizationId: ctx.orgId }), false);
  assert.equal(hasPermission(otherOrgOwner, "org:payments:manage", { organizationId: OTHER_ORG }), true);
  const attendee = [{ role: "attendee" as const, organizationId: null, venueSlug: null, eventId: null }];
  assert.equal(hasPermission(attendee, "org:payments:manage", { organizationId: ctx.orgId }), false);
});

test("inbox: search, filters, sorting, pagination and summary for a large organisation", async () => {
  const ctx = await setup();
  const created: { id: string; ref: string; utr: string }[] = [];
  for (let n = 0; n < 30; n++) {
    const b = await newEventBooking(ctx, `usr-p1-bulk-${n}`, 1 + (n % 3));
    const u = utr("BULK");
    await submitAttendeeUpiClaim(b.id, { claimedPaid: true, transactionRef: u }, `usr-p1-bulk-${n}`);
    created.push({ id: b.id, ref: b.referenceCode, utr: u });
  }
  const p1 = await listPaymentInbox({ organizationId: ctx.orgId, status: "AWAITING_ORGANISER_VERIFICATION", pageSize: 10, page: 1 });
  const p2 = await listPaymentInbox({ organizationId: ctx.orgId, status: "AWAITING_ORGANISER_VERIFICATION", pageSize: 10, page: 2 });
  assert.ok(p1.total >= 30);
  assert.equal(p1.items.length, 10);
  assert.equal(p2.items.length, 10);
  assert.equal(new Set([...p1.items, ...p2.items].map((i) => i.id)).size, 20, "pages do not overlap");
  assert.ok(p1.summary.awaitingCount >= 30);
  assert.ok(p1.summary.awaitingAmountInr > 0);

  const byUtr = await listPaymentInbox({ organizationId: ctx.orgId, q: created[7].utr.toLowerCase() });
  assert.deepEqual(byUtr.items.map((i) => i.id), [created[7].id]);
  const byRef = await listPaymentInbox({ organizationId: ctx.orgId, q: created[12].ref });
  assert.deepEqual(byRef.items.map((i) => i.id), [created[12].id]);

  const byProduct = await listPaymentInbox({ organizationId: ctx.orgId, productId: ctx.event.id, kind: "EVENT_TICKET", pageSize: 100 });
  assert.ok(byProduct.items.every((i) => i.productId === ctx.event.id));
  assert.ok(byProduct.products.some((p) => p.productId === ctx.event.id && p.kind === "EVENT_TICKET"));

  const amountDesc = await listPaymentInbox({ organizationId: ctx.orgId, sort: "amount_desc", pageSize: 100 });
  const amounts = amountDesc.items.map((i) => i.amountInr);
  assert.deepEqual(amounts, [...amounts].sort((a, b) => b - a));
  const oldest = await listPaymentInbox({ organizationId: ctx.orgId, sort: "submitted_asc", status: "AWAITING_ORGANISER_VERIFICATION", pageSize: 100 });
  const times = oldest.items.map((i) => Date.parse(i.submittedAt ?? i.createdAt));
  assert.deepEqual(times, [...times].sort((a, b) => a - b));

  const future = await listPaymentInbox({ organizationId: ctx.orgId, from: new Date(Date.now() + 86_400_000).toISOString() });
  assert.equal(future.total, 0, "date filter");
});
