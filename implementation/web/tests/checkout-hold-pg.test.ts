/**
 * Linear checkout holds on real PostgreSQL, under genuine concurrency (the pg pool runs the
 * racing calls on separate connections):
 *  - 20 buyers race for the last 5 tickets: exactly 5 holds, never an oversell.
 *  - 20 buyers race for the last 5 pass spots: exactly 5 holds.
 *  - An unpaid hold expires after 30 minutes and returns the stock / spot.
 *  - Rejection returns the stock; "I've paid" never confirms.
 *
 * Runs only with TEST_DATABASE_URL pointing at an isolated local database.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { CHECKOUT_HOLD_MINUTES } from "@nightlifez/shared";
import { ensureSchemaBootstrapped } from "../src/lib/bootstrapDb.ts";
import { getPool, resetPoolForTests } from "../src/lib/db.ts";
import { upsertOrganiserEvent } from "../src/lib/operationsStore.ts";
import { expireStaleUpiBookings, upsertOrganiserPaymentProfile } from "../src/lib/organiserPaymentService.ts";
import {
  createMembershipPlan,
  createMembershipRequest,
  expireStalePassRequests,
  getPassSpotsLeft
} from "../src/lib/communityModulesService.ts";
import { decidePaymentClaim } from "../src/lib/paymentInboxService.ts";
import { getCheckoutView, submitCheckoutPaid } from "../src/lib/checkoutService.ts";
import { createDemoBooking } from "../src/lib/repository.ts";

const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim();
if (TEST_DB_URL) {
  const host = new URL(TEST_DB_URL).hostname;
  if (!["127.0.0.1", "localhost", ""].includes(host)) {
    throw new Error(`Refusing to run PG integration test against non-local host: ${host}`);
  }
}

/** A dedicated organisation: other pg suites toggle the seed org's UPI profile in parallel. */
const ORG_ID = "org-checkout-hold-pg";
const OWNER = { id: "usr-hold-pg-owner", email: "owner@hold-pg.test", role: "organiser_owner" };
const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const BUYERS = 20;
/** 12 digits, unique per run (the DB keeps UTRs between runs and rejects duplicates). */
const RUN_UTR = String(Date.now()).slice(-12);
const LAST_UNITS = 5;
let n = 0;

test(
  "PostgreSQL checkout holds: no oversell under 20 concurrent buyers, 30-minute expiry and rejection return stock",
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
      await pool.query(
        `INSERT INTO organizations (id, slug, name, legal_name, contact_email, city_slug, approval_status)
         VALUES ($1, $1, 'Checkout Hold PG', 'Checkout Hold PG', 'hold-pg@nightlifez.test', 'bengaluru', 'APPROVED')
         ON CONFLICT (id) DO NOTHING`,
        [ORG_ID]
      );
      await upsertOrganiserPaymentProfile(ORG_ID, { upiEnabled: true, upiId: "hold.pg@okaxis", payeeDisplayName: "Hold PG" }, OWNER);
      const evt = await upsertOrganiserEvent(
        {
          organizationId: ORG_ID,
          venueSlug: "skyline-amphitheatre-bengaluru",
          title: `Checkout Hold PG ${RUN}`,
          category: "music",
          citySlug: "bengaluru",
          dateLabel: "Sat, 27 Nov 2027 • 8:00 PM",
          startsAt: "2027-11-27T14:30:00.000Z",
          endsAt: "2027-11-27T21:00:00.000Z",
          lifecycleStatus: "PUBLISHED",
          summary: "Checkout hold concurrency event.",
          tiers: [{ sectionId: "sec-vip", name: "Hold Tier", description: "General", priceInr: 1, totalQuota: 25, maxPerOrder: 4 }]
        },
        OWNER
      );
      eventSlug = evt.slug;
      const tier = evt.tiers[0]!;
      const remaining = async () =>
        (await pool.query("SELECT remaining_quota FROM ticket_tiers WHERE id = $1", [tier.id])).rows[0].remaining_quota as number;
      const book = (userId: string, qty: number) =>
        createDemoBooking(
          {
            eventSlug,
            attendeeName: "Verified Guest",
            attendeeEmail: "",
            attendeePhone: "+919800022233",
            items: [{ tierId: tier.id, quantity: qty }],
            paymentChannel: "ORGANISER_UPI",
            idempotencyKey: `hold-${RUN}-${userId}-${++n}`
          },
          { userId }
        );

      await t.test("20 buyers race for the last 5 tickets: exactly 5 holds, never an oversell", async () => {
        for (let i = 0; i < 5; i++) await book(`usr-hold-fill-${i}`, 4);
        assert.equal(await remaining(), LAST_UNITS);

        const results = await Promise.allSettled(
          Array.from({ length: BUYERS }, (_, i) => book(`usr-hold-race-${i}`, 1))
        );
        const won = results.filter((r) => r.status === "fulfilled");
        const lost = results.filter((r) => r.status === "rejected");
        assert.equal(won.length, LAST_UNITS, lost.map((r) => String((r as PromiseRejectedResult).reason)).join("\n"));
        assert.equal(lost.length, BUYERS - LAST_UNITS);
        for (const r of lost) assert.match(String((r as PromiseRejectedResult).reason), /sold out|not enough|remaining|available|quota/i);
        assert.equal(await remaining(), 0, "stock never goes negative");
        const held = await pool.query(
          "SELECT COALESCE(SUM((item->>'quantity')::int), 0)::int AS n FROM bookings, jsonb_array_elements(items) AS item WHERE event_id = $1 AND status = 'AWAITING_PAYMENT_VERIFICATION'",
          [evt.id]
        ).catch(() => null);
        if (held) assert.equal(held.rows[0].n, 25, "held units equal the tier's total, no more");
      });

      await t.test("an unpaid hold expires after 30 minutes and returns its stock", async () => {
        const victim = await pool.query(
          "SELECT id FROM bookings WHERE event_id = $1 AND status = 'AWAITING_PAYMENT_VERIFICATION' AND payment_submitted_at IS NULL ORDER BY created_at DESC LIMIT 1",
          [evt.id]
        );
        const id = victim.rows[0].id as string;
        await pool.query(`UPDATE bookings SET payment_expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [id]);
        await expireStaleUpiBookings();
        const row = await pool.query("SELECT status FROM bookings WHERE id = $1", [id]);
        assert.equal(row.rows[0].status, "EXPIRED");
        assert.equal(await remaining(), 1, "expired hold returned its unit");
      });

      await t.test("I've paid waits for the organiser; Reject returns the stock; only Confirm issues tickets", async () => {
        const buyer = { userId: "usr-hold-pay", phone: "+919800022233" };
        const b = await book(buyer.userId, 1);
        assert.equal(await remaining(), 0);
        const waiting = await submitCheckoutPaid("ticket", b.id, { payerName: "Asha K" }, buyer);
        assert.equal(waiting.state, "WAITING");
        const tickets = async (id: string) =>
          (await pool.query("SELECT COUNT(*)::int AS n FROM tickets WHERE booking_id = $1", [id])).rows[0].n as number;
        assert.equal(await tickets(b.id), 0, "I've paid issues nothing");
        // A claimed booking never expires out of the organiser's queue.
        await pool.query(`UPDATE bookings SET payment_expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [b.id]);
        await expireStaleUpiBookings();
        assert.equal((await getCheckoutView("ticket", b.id, buyer))!.view.state, "WAITING");

        await decidePaymentClaim(ORG_ID, "EVENT_TICKET", b.id, { decision: "REJECT", reason: "Not in my bank", expectedReferenceCode: b.referenceCode }, OWNER);
        const rejected = (await getCheckoutView("ticket", b.id, buyer))!.view;
        assert.equal(rejected.state, "REJECTED");
        assert.equal(rejected.rejectionReason, "Not in my bank");
        assert.equal(await remaining(), 1, "rejection returned the unit");
        assert.equal(await tickets(b.id), 0);

        const c = await book("usr-hold-confirm", 1);
        await submitCheckoutPaid("ticket", c.id, { payerName: "Ravi M", utr: RUN_UTR }, { userId: "usr-hold-confirm", phone: "+919800022233" });
        const ok = await decidePaymentClaim(
          ORG_ID,
          "EVENT_TICKET",
          c.id,
          { decision: "APPROVE", bankCreditConfirmed: true, expectedAmountInr: c.totalInr, expectedReferenceCode: c.referenceCode, expectedUtr: RUN_UTR },
          OWNER
        );
        assert.equal(ok.outcome, "APPROVED");
        assert.equal(await tickets(c.id), 1);
        const audit = await pool.query(
          "SELECT after_json->>'payerName' AS name FROM audit_logs WHERE action = 'PAYMENT_CLAIM_SUBMITTED' AND target_id = $1",
          [c.id]
        );
        assert.equal(audit.rows[0]?.name, "Ravi M", "payer name recorded in the same transaction as the claim");
      });

      await t.test("20 buyers race for the last 5 pass spots: exactly 5 holds; an expired hold frees its spot", async () => {
        const plan = await createMembershipPlan(
          {
            organizationId: ORG_ID,
            name: `Hold PG Circle ${RUN}`,
            description: "Five spots.",
            capacity: LAST_UNITS,
            status: "PUBLISHED",
            priceInr: 1,
            durationDays: 30,
            perks: [],
            accessLinks: [{ platform: "WHATSAPP_GROUP", label: "Circle", inviteUrl: "https://chat.whatsapp.com/holdpg", isActive: true }]
          },
          OWNER
        );
        const results = await Promise.allSettled(
          Array.from({ length: BUYERS }, (_, i) =>
            createMembershipRequest({ planId: plan.id, userId: `usr-hold-pass-${RUN}-${i}`, memberPhone: `+9198000${String(30000 + i)}` })
          )
        );
        const won = results.filter((r) => r.status === "fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<typeof createMembershipRequest>>>[];
        assert.equal(won.length, LAST_UNITS);
        for (const r of results) if (r.status === "rejected") assert.match(String(r.reason), /full capacity/);
        assert.deepEqual(await getPassSpotsLeft(plan.id), { capacity: LAST_UNITS, spotsLeft: 0 });

        await pool.query(
          `UPDATE memberships SET created_at = NOW() - make_interval(mins => $2) - INTERVAL '1 minute' WHERE id = $1`,
          [won[0].value.membership.id, CHECKOUT_HOLD_MINUTES]
        );
        assert.equal(await expireStalePassRequests(), 1);
        assert.deepEqual(await getPassSpotsLeft(plan.id), { capacity: LAST_UNITS, spotsLeft: 1 });
        await pool.query("DELETE FROM memberships WHERE plan_id = $1", [plan.id]).catch(() => {});
        await pool.query("DELETE FROM membership_plans WHERE id = $1", [plan.id]).catch(() => {});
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
