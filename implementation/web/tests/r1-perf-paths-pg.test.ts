/**
 * R1 performance rewrites on real PostgreSQL. Each hot path now takes fewer round trips; these
 * tests pin the behaviour that must not change:
 *  - expireStaleUpiBookings is one CTE statement: several expired bookings (one with two
 *    tiers) return exactly their quantities per tier, a claimed booking never expires, and
 *    5 concurrent sweeps never return stock twice.
 *  - expireStaleHolds: same guarantees for inventory holds.
 *  - getSessionByToken is one query: role assignments with their own org names, nothing
 *    for a suspended user, nothing for an expired session.
 *  - getEventDetail reads the event, tiers, offers and venue in one parallel round.
 *
 * Runs only with TEST_DATABASE_URL pointing at an isolated local database.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import test from "node:test";
import { hashSessionToken } from "../src/lib/auth.ts";
import { getSessionByToken } from "../src/lib/authStore.ts";
import { ensureSchemaBootstrapped } from "../src/lib/bootstrapDb.ts";
import { getPool, resetPoolForTests } from "../src/lib/db.ts";
import { upsertOrganiserEvent } from "../src/lib/operationsStore.ts";
import { expireStaleUpiBookings, upsertOrganiserPaymentProfile } from "../src/lib/organiserPaymentService.ts";
import { createDemoBooking, expireStaleHolds, getEventDetail } from "../src/lib/repository.ts";

const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim();
if (TEST_DB_URL) {
  const host = new URL(TEST_DB_URL).hostname;
  if (!["127.0.0.1", "localhost", ""].includes(host)) {
    throw new Error(`Refusing to run PG integration test against non-local host: ${host}`);
  }
}

const ORG_ID = "org-r1-perf-pg";
const ORG_NAME = "R1 Perf PG Collective";
const OWNER = { id: "usr-r1-perf-owner", email: "owner@r1-perf.test", role: "organiser_owner" };
const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let n = 0;

test(
  "R1 hot paths on PostgreSQL: one-statement sweeps, one-query sessions, one-round event detail",
  { skip: !TEST_DB_URL ? "Set TEST_DATABASE_URL to an isolated test Postgres DB to run" : false },
  async (t) => {
    const prevDb = process.env.DATABASE_URL;
    const prevAuthSecret = process.env.NIGHTLIFEZ_AUTH_SECRET;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.NIGHTLIFEZ_AUTH_SECRET = "pg-test-auth-secret-32-bytes-minimum";
    await resetPoolForTests();
    const pool = getPool();
    assert.ok(pool);

    try {
      await ensureSchemaBootstrapped(pool);
      await pool.query(
        `INSERT INTO organizations (id, slug, name, legal_name, contact_email, city_slug, approval_status)
         VALUES ($1, $1, $2, $2, 'r1-perf@nightlifez.test', 'bengaluru', 'APPROVED')
         ON CONFLICT (id) DO NOTHING`,
        [ORG_ID, ORG_NAME]
      );
      await upsertOrganiserPaymentProfile(ORG_ID, { upiEnabled: true, upiId: "r1.perf@okaxis", payeeDisplayName: "R1 Perf" }, OWNER);
      const evt = await upsertOrganiserEvent(
        {
          organizationId: ORG_ID,
          venueSlug: "skyline-amphitheatre-bengaluru",
          title: `R1 Perf PG ${RUN}`,
          category: "music",
          citySlug: "bengaluru",
          dateLabel: "Sat, 27 Nov 2027 • 8:00 PM",
          startsAt: "2027-11-27T14:30:00.000Z",
          endsAt: "2027-11-27T21:00:00.000Z",
          lifecycleStatus: "PUBLISHED",
          summary: "R1 performance regression event.",
          tiers: [
            { sectionId: "sec-vip", name: "Tier A", description: "Tier A seats", priceInr: 1, totalQuota: 30, maxPerOrder: 6 },
            { sectionId: "sec-ga", name: "Tier B", description: "Tier B seats", priceInr: 2, totalQuota: 30, maxPerOrder: 6 }
          ]
        },
        OWNER
      );
      const [tierA, tierB] = evt.tiers;
      assert.ok(tierA && tierB);
      const remaining = async (tierId: string) =>
        (await pool.query("SELECT remaining_quota FROM ticket_tiers WHERE id = $1", [tierId])).rows[0].remaining_quota as number;
      const book = (userId: string, items: { tierId: string; quantity: number }[]) =>
        createDemoBooking(
          {
            eventSlug: evt.slug,
            attendeeName: "Verified Guest",
            attendeeEmail: "",
            attendeePhone: "+919800044455",
            items,
            paymentChannel: "ORGANISER_UPI",
            idempotencyKey: `r1-${RUN}-${userId}-${++n}`
          },
          { userId }
        );

      await t.test("expireStaleUpiBookings: per-tier totals, claimed bookings untouched, concurrent sweeps return stock once", async () => {
        const a = await book("usr-r1-a", [{ tierId: tierA.id, quantity: 2 }]);
        const b = await book("usr-r1-b", [{ tierId: tierA.id, quantity: 3 }]);
        const c = await book("usr-r1-c", [
          { tierId: tierA.id, quantity: 1 },
          { tierId: tierB.id, quantity: 2 }
        ]);
        const claimed = await book("usr-r1-d", [{ tierId: tierA.id, quantity: 4 }]);
        const fresh = await book("usr-r1-e", [{ tierId: tierB.id, quantity: 5 }]);
        assert.equal(await remaining(tierA.id), 30 - 2 - 3 - 1 - 4);
        assert.equal(await remaining(tierB.id), 30 - 2 - 5);

        const ids = [a, b, c, claimed].map((x) => x.id);
        await pool.query(`UPDATE bookings SET payment_expires_at = NOW() - INTERVAL '1 minute' WHERE id = ANY($1)`, [ids]);
        await pool.query(`UPDATE bookings SET payment_submitted_at = NOW() WHERE id = $1`, [claimed.id]);

        const counts = await Promise.all(Array.from({ length: 5 }, () => expireStaleUpiBookings()));
        // >= 3: the shared test DB may hold other suites' expired bookings. Exactly-once is
        // proven by the per-tier stock below (a double return would overshoot it).
        assert.ok(counts.reduce((s, x) => s + x, 0) >= 3, `the 3 unclaimed expired bookings are expired (got ${counts})`);
        assert.equal(await remaining(tierA.id), 30 - 4, "tier A: only the claimed booking still holds stock");
        assert.equal(await remaining(tierB.id), 30 - 5, "tier B: only the fresh booking still holds stock");

        const statuses = await pool.query("SELECT id, status, payment_status FROM bookings WHERE id = ANY($1)", [
          [...ids, fresh.id]
        ]);
        const byId = new Map(statuses.rows.map((r) => [String(r.id), r]));
        for (const x of [a, b, c]) {
          assert.equal(byId.get(x.id)?.status, "EXPIRED");
          assert.equal(byId.get(x.id)?.payment_status, "CANCELLED");
        }
        assert.equal(byId.get(claimed.id)?.status, "AWAITING_PAYMENT_VERIFICATION", "a claimed booking never expires");
        assert.equal(byId.get(fresh.id)?.status, "AWAITING_PAYMENT_VERIFICATION", "an unexpired hold stays");
        await expireStaleUpiBookings();
        assert.equal(await remaining(tierA.id), 30 - 4);
      });

      await t.test("expireStaleHolds: per-tier totals, concurrent sweeps return stock once", async () => {
        const before = { a: await remaining(tierA.id), b: await remaining(tierB.id) };
        const hold = async (tierId: string, qty: number, expired: boolean) => {
          await pool.query("UPDATE ticket_tiers SET remaining_quota = remaining_quota - $1 WHERE id = $2", [qty, tierId]);
          await pool.query(
            `INSERT INTO inventory_holds (id, hold_token, user_id, event_id, tier_id, quantity, status, expires_at)
             VALUES ($1, $2, NULL, $3, $4, $5, 'ACTIVE', NOW() + ($6 || ' minutes')::interval)`,
            [`hld_r1_${RUN}_${++n}`, crypto.randomBytes(8).toString("hex"), evt.id, tierId, qty, expired ? "-5" : "30"]
          );
        };
        await hold(tierA.id, 2, true);
        await hold(tierA.id, 1, true);
        await hold(tierB.id, 3, true);
        await hold(tierB.id, 4, false);

        const counts = await Promise.all(Array.from({ length: 5 }, () => expireStaleHolds()));
        assert.ok(counts.reduce((s, x) => s + x, 0) >= 3, `the 3 expired holds are expired (got ${counts})`);
        const active = await pool.query("SELECT COUNT(*)::int AS c FROM inventory_holds WHERE event_id = $1 AND status = 'ACTIVE'", [evt.id]);
        assert.equal(active.rows[0].c, 1, "only the unexpired hold stays ACTIVE");
        assert.equal(await remaining(tierA.id), before.a, "tier A: both expired holds returned exactly once");
        assert.equal(await remaining(tierB.id), before.b - 4, "tier B: the expired hold returned, the live one kept");
      });

      await t.test("getSessionByToken: one query resolves the user, assignments and only their org names", async () => {
        const userId = `usr-r1-sess-${RUN}`;
        await pool.query(
          `INSERT INTO users (id, email, full_name, phone, phone_verified_at, status) VALUES ($1, NULL, 'R1 Session', $2, NOW(), 'ACTIVE')`,
          [userId, `+9198${String(Date.now()).slice(-8)}`]
        );
        await pool.query(
          `INSERT INTO role_assignments (id, user_id, role, organization_id) VALUES ($1, $2, 'organiser_owner', $3), ($4, $2, 'organiser_staff', $3)`,
          [`ra-r1-1-${RUN}`, userId, ORG_ID, `ra-r1-2-${RUN}`]
        );
        const token = crypto.randomBytes(24).toString("hex");
        await pool.query(
          `INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ($1, $2, $3, NOW() + INTERVAL '1 hour')`,
          [`ses-r1-${RUN}`, userId, hashSessionToken(token)]
        );

        const view = await getSessionByToken(token);
        assert.equal(view.user?.id, userId);
        assert.deepEqual(view.assignments.map((a) => a.role).sort(), ["organiser_owner", "organiser_staff"]);
        assert.ok(view.assignments.every((a) => a.organizationId === ORG_ID));
        assert.ok(view.assignments.every((a) => !Number.isNaN(Date.parse(a.createdAt))), "createdAt is a valid ISO date");
        const labels = (view.workspaces ?? []).map((w) => w.label).join(" | ");
        assert.match(labels, new RegExp(ORG_NAME), `workspace label uses the org's name: ${labels}`);

        await pool.query("UPDATE users SET status = 'SUSPENDED' WHERE id = $1", [userId]);
        const suspended = await getSessionByToken(token);
        assert.equal(suspended.user?.id, userId, "a suspended user keeps their identity");
        assert.deepEqual(suspended.assignments, [], "a suspended user carries no role assignments");

        await pool.query("UPDATE users SET status = 'ACTIVE' WHERE id = $1", [userId]);
        await pool.query("UPDATE sessions SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1", [`ses-r1-${RUN}`]);
        const expired = await getSessionByToken(token);
        assert.equal(expired.user, null, "an expired session resolves to no user");
        assert.equal((await getSessionByToken(crypto.randomBytes(24).toString("hex"))).user, null);
      });

      await t.test("getEventDetail: event, tiers (price order), venue; unknown slug is null", async () => {
        const detail = await getEventDetail(evt.slug);
        assert.ok(detail);
        assert.equal(detail.event.id, evt.id);
        assert.deepEqual(detail.event.tiers.map((x) => x.id), [tierA.id, tierB.id]);
        assert.equal(detail.venue?.slug, "skyline-amphitheatre-bengaluru");
        const byId = await getEventDetail(evt.id);
        assert.equal(byId?.event.id, evt.id, "lookup by id still works");
        assert.equal(await getEventDetail(`no-such-event-${RUN}`), null);
      });
    } finally {
      await resetPoolForTests();
      if (prevDb === undefined) delete process.env.DATABASE_URL;
      else process.env.DATABASE_URL = prevDb;
      if (prevAuthSecret === undefined) delete process.env.NIGHTLIFEZ_AUTH_SECRET;
      else process.env.NIGHTLIFEZ_AUTH_SECRET = prevAuthSecret;
    }
  }
);
