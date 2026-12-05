/**
 * Phase 1 Direct Organiser UPI on real PostgreSQL: row locks, advisory UTR
 * locks, guarded UPDATEs and the unified inbox SQL, under genuine concurrency
 * (the pg pool runs the racing calls on separate connections).
 *
 * Runs only with TEST_DATABASE_URL pointing at an isolated local database.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { ensureSchemaBootstrapped } from "../src/lib/bootstrapDb.ts";
import { getPool, resetPoolForTests } from "../src/lib/db.ts";
import { upsertOrganiserEvent } from "../src/lib/operationsStore.ts";
import {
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
import { decidePaymentClaim, listPaymentInbox } from "../src/lib/paymentInboxService.ts";
import { createDemoBooking } from "../src/lib/repository.ts";

const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim();
if (TEST_DB_URL) {
  const host = new URL(TEST_DB_URL).hostname;
  if (!["127.0.0.1", "localhost", ""].includes(host)) {
    throw new Error(`Refusing to run PG integration test against non-local host: ${host}`);
  }
}

const ORG_ID = "org-nightlifez-originals";
const OTHER_ORG = "org-phase1-pg-other";
const OWNER = { id: "usr-phase1-pg-owner", email: "owner@phase1-pg.test", role: "organiser_owner" };
const RACERS = 8;

let n = 0;
// Idempotency keys must be unique per run: a reused key replays the earlier booking.
const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const utr = (p: string) => `${p}${Date.now().toString().slice(-7)}${++n}`;
const approve = (amountInr: number, referenceCode: string, u: string | null) => ({
  decision: "APPROVE",
  bankCreditConfirmed: true,
  expectedAmountInr: amountInr,
  expectedReferenceCode: referenceCode,
  ...(u ? { expectedUtr: u } : {})
});
const countFulfilled = (rs: PromiseSettledResult<{ outcome: string }>[], outcome: string) =>
  rs.filter((r) => r.status === "fulfilled" && r.value.outcome === outcome).length;

test(
  "PostgreSQL Phase 1 Direct UPI: exactly-once approval under concurrency for every module, cross-module UTR lock, inbox SQL",
  { skip: !TEST_DB_URL ? "Set TEST_DATABASE_URL to an isolated test Postgres DB to run" : false },
  async (t) => {
    const prevDb = process.env.DATABASE_URL;
    const prevAuthSecret = process.env.NIGHTLIFEZ_AUTH_SECRET;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.NIGHTLIFEZ_AUTH_SECRET = "pg-test-auth-secret-32-bytes-minimum";
    await resetPoolForTests();
    const pool = getPool();
    assert.ok(pool);
    let eventSlug = "";

    try {
      await ensureSchemaBootstrapped(pool);
      await upsertOrganiserPaymentProfile(
        ORG_ID,
        { upiEnabled: true, upiId: "phase1.pg@okaxis", payeeDisplayName: "Phase One PG", paymentInstructions: "Add ref" },
        OWNER
      );
      const evt = await upsertOrganiserEvent(
        {
          organizationId: ORG_ID,
          venueSlug: "skyline-amphitheatre-bengaluru",
          title: `Phase1 PG Direct UPI ${Date.now()}`,
          category: "music",
          citySlug: "bengaluru",
          dateLabel: "Sat, 27 Nov 2027 • 8:00 PM",
          startsAt: "2027-11-27T14:30:00.000Z",
          endsAt: "2027-11-27T21:00:00.000Z",
          lifecycleStatus: "PUBLISHED",
          summary: "Phase 1 Direct UPI PG verification event.",
          tiers: [
            { sectionId: "sec-vip", name: "Phase1 Tier", description: "General", priceInr: 1250, totalQuota: 200, maxPerOrder: 4 }
          ]
        },
        OWNER
      );
      eventSlug = evt.slug;
      const tier = evt.tiers[0]!;
      const book = (userId: string, qty = 2) =>
        createDemoBooking(
          {
            eventSlug,
            attendeeName: `PG Buyer ${userId}`,
            attendeeEmail: `${userId}@phase1-pg.test`,
            attendeePhone: "+919800011122",
            items: [{ tierId: tier.id, quantity: qty }],
            paymentChannel: "ORGANISER_UPI",
            idempotencyKey: `p1pg-${RUN}-${userId}-${++n}`
          },
          { userId }
        );

      await t.test("event tickets: concurrent approvals issue tickets exactly once", async () => {
        const b = await book("usr-p1pg-evt", 3);
        const u = utr("PGEVT");
        await submitAttendeeUpiClaim(b.id, { claimedPaid: true, transactionRef: u }, "usr-p1pg-evt");
        const before = await pool.query("SELECT COUNT(*)::int AS n FROM tickets WHERE booking_id = $1", [b.id]);
        assert.equal(before.rows[0].n, 0, "claim issues no tickets");

        const results = await Promise.allSettled(
          Array.from({ length: RACERS }, () => decidePaymentClaim(ORG_ID, "EVENT_TICKET", b.id, approve(b.totalInr, b.referenceCode, u), OWNER))
        );
        assert.equal(countFulfilled(results, "APPROVED"), 1, JSON.stringify(results.map((r) => r.status === "fulfilled" ? r.value.outcome : String(r.reason))));
        assert.equal(countFulfilled(results, "ALREADY_CONFIRMED"), RACERS - 1);
        const after = await pool.query("SELECT COUNT(*)::int AS n FROM tickets WHERE booking_id = $1", [b.id]);
        assert.equal(after.rows[0].n, 3, "exactly one set of tickets");
        const audits = await pool.query(
          "SELECT COUNT(*)::int AS n FROM audit_logs WHERE target_id = $1 AND action ILIKE '%VERIF%'",
          [b.id]
        );
        assert.ok(audits.rows[0].n >= 1, "approval audited");
      });

      await t.test("event tickets: approve racing reject — exactly one decision wins", async () => {
        const b = await book("usr-p1pg-race", 1);
        const u = utr("PGRACE");
        await submitAttendeeUpiClaim(b.id, { claimedPaid: true, transactionRef: u }, "usr-p1pg-race");
        const results = await Promise.allSettled([
          decidePaymentClaim(ORG_ID, "EVENT_TICKET", b.id, approve(b.totalInr, b.referenceCode, u), OWNER),
          decidePaymentClaim(ORG_ID, "EVENT_TICKET", b.id, { decision: "REJECT", reason: "Credit not found", expectedReferenceCode: b.referenceCode }, OWNER),
          decidePaymentClaim(ORG_ID, "EVENT_TICKET", b.id, approve(b.totalInr, b.referenceCode, u), OWNER)
        ]);
        const row = await pool.query("SELECT status FROM bookings WHERE id = $1", [b.id]);
        const final = String(row.rows[0].status);
        assert.ok(final === "CONFIRMED" || final === "REJECTED", final);
        const tickets = await pool.query("SELECT COUNT(*)::int AS n FROM tickets WHERE booking_id = $1", [b.id]);
        assert.equal(tickets.rows[0].n, final === "CONFIRMED" ? 1 : 0);
        assert.equal(countFulfilled(results, "APPROVED") + countFulfilled(results, "REJECTED"), 1, "one effective decision");
      });

      await t.test("Exclusive Access: concurrent approvals activate once and never extend the term", async () => {
        const plan = await createMembershipPlan(
          { organizationId: ORG_ID, name: `Phase1 PG Circle ${Date.now()}`, description: "PG concurrency circle", priceInr: 1799, durationDays: 30, perks: [] },
          OWNER
        );
        const req = await createMembershipRequest({ planId: plan.id, memberName: "PG Member", memberEmail: "pgm@phase1-pg.test", memberPhone: "+919877700011" });
        const stored = await pool.query("SELECT amount_inr FROM memberships WHERE id = $1", [req.membership.id]);
        assert.equal(Number(stored.rows[0].amount_inr), 1799, "server price persisted on the pass");
        const u = utr("PGMEM");
        await submitMembershipUpiClaim(req.membership.referenceCode, u, { phone: "+919877700011" });
        const results = await Promise.allSettled(
          Array.from({ length: RACERS }, () =>
            decidePaymentClaim(ORG_ID, "EXCLUSIVE_ACCESS", req.membership.id, approve(1799, req.membership.referenceCode, u), OWNER)
          )
        );
        assert.equal(countFulfilled(results, "APPROVED"), 1);
        assert.equal(countFulfilled(results, "ALREADY_CONFIRMED"), RACERS - 1);
        const m1 = await pool.query("SELECT status, expires_at, payment_verified_by FROM memberships WHERE id = $1", [req.membership.id]);
        assert.equal(String(m1.rows[0].status), "ACTIVE");
        assert.equal(String(m1.rows[0].payment_verified_by), OWNER.id, "verifier recorded by user id");
        const expiry = new Date(m1.rows[0].expires_at).toISOString();
        await decidePaymentClaim(ORG_ID, "EXCLUSIVE_ACCESS", req.membership.id, approve(1799, req.membership.referenceCode, u), OWNER);
        const m2 = await pool.query("SELECT expires_at FROM memberships WHERE id = $1", [req.membership.id]);
        assert.equal(new Date(m2.rows[0].expires_at).toISOString(), expiry);
      });

      await t.test("Trips: concurrent approvals credit the advance once", async () => {
        const trip = await createTripListing(
          {
            organizationId: ORG_ID,
            title: `Phase1 PG Trip ${Date.now()}`,
            destination: "Chikmagalur",
            citySlug: "bengaluru",
            departureLabel: "Fri 9 PM",
            returnLabel: "Sun 8 PM",
            priceInr: 7000,
            advanceInr: 2500,
            totalSeats: 12,
            pickupPoints: [{ id: "pk_pg", label: "Silk Board", timeLabel: "9 PM", address: "Silk Board" }],
            summary: "PG concurrency trip"
          },
          OWNER
        );
        const req = await createTripBookingRequest({ tripSlug: trip.slug, travellerName: "PG Traveller", travellerEmail: "pgt@phase1-pg.test", travellerPhone: "+919866600022", pickupPointId: "pk_pg", seats: 1 });
        const u = utr("PGTRP");
        await assert.rejects(() => submitTripAdvanceUpiClaim(req.booking.referenceCode, u), /Forbidden/);
        await submitTripAdvanceUpiClaim(req.booking.referenceCode, u, { claimToken: req.claimToken });
        const results = await Promise.allSettled(
          Array.from({ length: RACERS }, () =>
            decidePaymentClaim(ORG_ID, "TRIP_ADVANCE", req.booking.id, approve(2500, req.booking.referenceCode, u), OWNER)
          )
        );
        assert.equal(countFulfilled(results, "APPROVED"), 1);
        assert.equal(countFulfilled(results, "ALREADY_CONFIRMED"), RACERS - 1);
        const row = await pool.query("SELECT payment_status, paid_inr FROM trip_bookings WHERE id = $1", [req.booking.id]);
        assert.equal(String(row.rows[0].payment_status), "ADVANCE_PAID");
        assert.equal(Number(row.rows[0].paid_inr), 2500, "advance credited exactly once");
      });

      await t.test("one UTR, claimed concurrently on an event, a pass and a trip: exactly one claim succeeds", async () => {
        const shared = utr("PGXMOD");
        const b = await book("usr-p1pg-xmod", 1);
        const plan = await createMembershipPlan(
          { organizationId: ORG_ID, name: `Phase1 PG XMod ${Date.now()}`, description: "PG cross-module circle", priceInr: 999, durationDays: 30, perks: [] },
          OWNER
        );
        const mem = await createMembershipRequest({ planId: plan.id, memberName: "XMod", memberEmail: "xm@phase1-pg.test", memberPhone: "+919855500033" });
        const trip = await createTripListing(
          {
            organizationId: ORG_ID,
            title: `Phase1 PG XMod Trip ${Date.now()}`,
            destination: "Wayanad",
            citySlug: "bengaluru",
            departureLabel: "Fri",
            returnLabel: "Sun",
            priceInr: 5000,
            advanceInr: 1000,
            totalSeats: 5,
            pickupPoints: [{ id: "pk_xm", label: "Hebbal", timeLabel: "9 PM", address: "Hebbal" }],
            summary: "PG cross-module trip"
          },
          OWNER
        );
        const tb = await createTripBookingRequest({ tripSlug: trip.slug, travellerName: "XMod T", travellerEmail: "xmt@phase1-pg.test", travellerPhone: "+919844400044", pickupPointId: "pk_xm", seats: 1 });

        const results = await Promise.allSettled([
          submitAttendeeUpiClaim(b.id, { claimedPaid: true, transactionRef: shared }, "usr-p1pg-xmod"),
          submitMembershipUpiClaim(mem.membership.referenceCode, shared.toLowerCase(), { phone: "+919855500033" }),
          submitTripAdvanceUpiClaim(tb.booking.referenceCode, ` ${shared} `, { claimToken: tb.claimToken })
        ]);
        const ok = results.filter((r) => r.status === "fulfilled").length;
        assert.equal(ok, 1, JSON.stringify(results.map((r) => (r.status === "fulfilled" ? "ok" : String(r.reason)))));
        for (const r of results) {
          if (r.status === "rejected") assert.match(String(r.reason), /Duplicate UTR/);
        }
        const page = await listPaymentInbox({ organizationId: ORG_ID, q: shared });
        assert.equal(page.total, 1);
      });

      await t.test("a claimed booking never expires out of the inbox; an unclaimed one does", async () => {
        const claimed = await book("usr-p1pg-exp1", 1);
        const unclaimed = await book("usr-p1pg-exp2", 1);
        await submitAttendeeUpiClaim(claimed.id, { claimedPaid: true, transactionRef: utr("PGEXP") }, "usr-p1pg-exp1");
        await pool.query("UPDATE bookings SET payment_expires_at = NOW() - INTERVAL '1 minute' WHERE id = ANY($1)", [[claimed.id, unclaimed.id]]);
        await expireStaleUpiBookings();
        const rows = await pool.query("SELECT id, status FROM bookings WHERE id = ANY($1)", [[claimed.id, unclaimed.id]]);
        const st = Object.fromEntries(rows.rows.map((r) => [String(r.id), String(r.status)]));
        assert.equal(st[claimed.id], "AWAITING_PAYMENT_VERIFICATION");
        assert.equal(st[unclaimed.id], "EXPIRED");
      });

      await t.test("inbox SQL: filters, search, sort, pagination, summary, facets, duplicate flags and org isolation", async () => {
        const created: { id: string; ref: string; utr: string; totalInr: number }[] = [];
        for (let i = 0; i < 12; i++) {
          const b = await book(`usr-p1pg-bulk-${i}`, 1 + (i % 3));
          const u = utr("PGBULK");
          await submitAttendeeUpiClaim(b.id, { claimedPaid: true, transactionRef: u }, `usr-p1pg-bulk-${i}`);
          created.push({ id: b.id, ref: b.referenceCode, utr: u, totalInr: b.totalInr });
        }
        const p1 = await listPaymentInbox({ organizationId: ORG_ID, status: "AWAITING_ORGANISER_VERIFICATION", productId: evt.id, kind: "EVENT_TICKET", pageSize: 5, page: 1 });
        const p2 = await listPaymentInbox({ organizationId: ORG_ID, status: "AWAITING_ORGANISER_VERIFICATION", productId: evt.id, kind: "EVENT_TICKET", pageSize: 5, page: 2 });
        assert.ok(p1.total >= 12);
        assert.equal(p1.items.length, 5);
        assert.equal(new Set([...p1.items, ...p2.items].map((i) => i.id)).size, 10);
        assert.ok(p1.items.every((i) => i.status === "AWAITING_ORGANISER_VERIFICATION" && i.productId === evt.id));
        assert.ok(p1.summary.awaitingCount >= 12);
        assert.ok(p1.products.some((p) => p.productId === evt.id));

        const hit = await listPaymentInbox({ organizationId: ORG_ID, q: created[4].utr.toLowerCase() });
        assert.deepEqual(hit.items.map((i) => i.id), [created[4].id]);
        assert.equal(hit.items[0].amountInr, created[4].totalInr, "exact server total incl. fees/GST");
        const wildcard = await listPaymentInbox({ organizationId: ORG_ID, q: "%" });
        assert.equal(wildcard.total, 0, "LIKE wildcards are escaped");

        const desc = await listPaymentInbox({ organizationId: ORG_ID, sort: "amount_desc", pageSize: 100 });
        const amts = desc.items.map((i) => i.amountInr);
        assert.deepEqual(amts, [...amts].sort((a, b) => b - a));

        // A legacy duplicate already in the data (trips have no unique index) is flagged, not hidden.
        const trip = await createTripListing(
          {
            organizationId: ORG_ID,
            title: `Phase1 PG Dup Trip ${Date.now()}`,
            destination: "Ooty",
            citySlug: "bengaluru",
            departureLabel: "Fri",
            returnLabel: "Sun",
            priceInr: 3000,
            advanceInr: 800,
            totalSeats: 5,
            pickupPoints: [{ id: "pk_d", label: "KR Puram", timeLabel: "9 PM", address: "KR Puram" }],
            summary: "PG duplicate flag trip"
          },
          OWNER
        );
        const tb = await createTripBookingRequest({ tripSlug: trip.slug, travellerName: "Legacy Dup", travellerEmail: "ld@phase1-pg.test", travellerPhone: "+919833300055", pickupPointId: "pk_d", seats: 1 });
        await pool.query(
          "UPDATE trip_bookings SET upi_tx_ref = $2, payment_status = 'AWAITING_VERIFICATION', payment_submitted_at = NOW() WHERE id = $1",
          [tb.booking.id, created[5].utr]
        );
        const dupOnly = await listPaymentInbox({ organizationId: ORG_ID, duplicatesOnly: true, pageSize: 100 });
        const ids = dupOnly.items.map((i) => i.id);
        assert.ok(ids.includes(tb.booking.id) && ids.includes(created[5].id));
        assert.ok(dupOnly.items.every((i) => i.duplicateUtrCount >= 1));
        assert.ok(dupOnly.summary.duplicateUtrCount >= 2);

        const other = await listPaymentInbox({ organizationId: OTHER_ORG });
        assert.equal(other.total, 0, "no rows leak across organisations");
        await assert.rejects(
          () => decidePaymentClaim(OTHER_ORG, "EVENT_TICKET", created[0].id, approve(created[0].totalInr, created[0].ref, created[0].utr), OWNER),
          /not found/i
        );
        await assert.rejects(
          () => decidePaymentClaim(OTHER_ORG, "TRIP_ADVANCE", tb.booking.id, approve(800, tb.booking.referenceCode, created[5].utr), OWNER),
          /not found/i
        );
      });
    } finally {
      await upsertOrganiserPaymentProfile(
        ORG_ID,
        { upiEnabled: false, upiId: null, payeeDisplayName: null, paymentInstructions: null },
        OWNER
      ).catch(() => {});
      if (eventSlug) await pool.query("DELETE FROM events WHERE slug = $1", [eventSlug]).catch(() => {});
      await resetPoolForTests();
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
      if (prevAuthSecret === undefined) delete process.env.NIGHTLIFEZ_AUTH_SECRET;
      else process.env.NIGHTLIFEZ_AUTH_SECRET = prevAuthSecret;
    }
  }
);
