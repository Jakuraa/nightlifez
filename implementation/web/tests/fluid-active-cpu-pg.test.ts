/**
 * Fluid Active CPU audit on PostgreSQL:
 *  - getCheckoutView on a lapsed hold: EXPIRED, and the row is not written.
 *  - getLapsedHeldQuantities: lapsed unpaid bookings + lapsed inventory holds, per tier; claimed
 *    bookings and live holds excluded; zero after the sweep (no double count).
 *  - runHoldExpirySweep (the cron job) returns the stock exactly once.
 *  - Public catalogue SQL: drafts / private / future-publish events excluded; tiers and offers
 *    only for the listed events.
 * Runs only with TEST_DATABASE_URL pointing at an isolated local database.
 */
import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { ensureSchemaBootstrapped } from "../src/lib/bootstrapDb.ts";
import { getCheckoutView } from "../src/lib/checkoutService.ts";
import { getPool, resetPoolForTests } from "../src/lib/db.ts";
import { getLapsedHeldQuantities, runHoldExpirySweep } from "../src/lib/holdExpiry.ts";
import { upsertOrganiserEvent } from "../src/lib/operationsStore.ts";
import { upsertOrganiserPaymentProfile } from "../src/lib/organiserPaymentService.ts";
import { createDemoBooking, listCitiesAndEvents } from "../src/lib/repository.ts";

const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim();
if (TEST_DB_URL) {
  const host = new URL(TEST_DB_URL).hostname;
  if (!["127.0.0.1", "localhost", ""].includes(host)) {
    throw new Error(`Refusing to run PG integration test against non-local host: ${host}`);
  }
}

const ORG_ID = "org-cpu-audit-pg";
const OWNER = { id: "usr-cpu-audit-owner", email: "owner@cpu-audit.test", role: "organiser_owner" };
const RUN = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
let n = 0;

test(
  "Fluid CPU audit paths on PostgreSQL",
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
         VALUES ($1, $1, 'CPU Audit PG', 'CPU Audit PG', 'cpu@nightlifez.test', 'bengaluru', 'APPROVED')
         ON CONFLICT (id) DO NOTHING`,
        [ORG_ID]
      );
      await upsertOrganiserPaymentProfile(ORG_ID, { upiEnabled: true, upiId: "cpu.audit@okaxis", payeeDisplayName: "CPU Audit" }, OWNER);
      const mkEvent = (title: string, lifecycleStatus: "PUBLISHED" | "DRAFT") =>
        upsertOrganiserEvent(
          {
            organizationId: ORG_ID,
            venueSlug: "skyline-amphitheatre-bengaluru",
            title: `${title} ${RUN}`,
            category: "music",
            citySlug: "bengaluru",
            dateLabel: "Sat, 27 Nov 2027 • 8:00 PM",
            startsAt: "2027-11-27T14:30:00.000Z",
            endsAt: "2027-11-27T21:00:00.000Z",
            lifecycleStatus,
            summary: "CPU audit regression event.",
            tiers: [
              { sectionId: "sec-vip", name: "Tier A", description: "Tier A seats", priceInr: 1, totalQuota: 30, maxPerOrder: 6 },
              { sectionId: "sec-ga", name: "Tier B", description: "Tier B seats", priceInr: 2, totalQuota: 30, maxPerOrder: 6 }
            ]
          },
          OWNER
        );
      const evt = await mkEvent("CPU Audit PG", "PUBLISHED");
      const [tierA, tierB] = evt.tiers;
      const remaining = async (tierId: string) =>
        (await pool.query("SELECT remaining_quota FROM ticket_tiers WHERE id = $1", [tierId])).rows[0].remaining_quota as number;
      const book = (userId: string, items: { tierId: string; quantity: number }[]) =>
        createDemoBooking(
          {
            eventSlug: evt.slug,
            attendeeName: "Verified Guest",
            attendeeEmail: "",
            attendeePhone: "+919800055566",
            items,
            paymentChannel: "ORGANISER_UPI",
            idempotencyKey: `cpu-${RUN}-${userId}-${++n}`
          },
          { userId }
        );

      await t.test("lapsed holds: read-only view, per-tier add-back, cron sweep returns stock once", async () => {
        const lapsed = await book("usr-cpu-a", [
          { tierId: tierA.id, quantity: 2 },
          { tierId: tierB.id, quantity: 1 }
        ]);
        const claimed = await book("usr-cpu-b", [{ tierId: tierA.id, quantity: 3 }]);
        const fresh = await book("usr-cpu-c", [{ tierId: tierB.id, quantity: 4 }]);
        await pool.query(`UPDATE bookings SET payment_expires_at = NOW() - INTERVAL '1 minute' WHERE id = ANY($1)`, [[lapsed.id, claimed.id]]);
        await pool.query(`UPDATE bookings SET payment_submitted_at = NOW() WHERE id = $1`, [claimed.id]);
        // Inventory holds: one lapsed, one live.
        const hold = async (tierId: string, qty: number, minutes: string) => {
          await pool.query("UPDATE ticket_tiers SET remaining_quota = remaining_quota - $1 WHERE id = $2", [qty, tierId]);
          await pool.query(
            `INSERT INTO inventory_holds (id, hold_token, user_id, event_id, tier_id, quantity, status, expires_at)
             VALUES ($1, $2, NULL, $3, $4, $5, 'ACTIVE', NOW() + ($6 || ' minutes')::interval)`,
            [`hld_cpu_${RUN}_${++n}`, crypto.randomBytes(8).toString("hex"), evt.id, tierId, qty, minutes]
          );
        };
        await hold(tierB.id, 5, "-5");
        await hold(tierA.id, 6, "30");
        const a0 = await remaining(tierA.id);
        const b0 = await remaining(tierB.id);
        assert.equal(a0, 30 - 2 - 3 - 6);
        assert.equal(b0, 30 - 1 - 4 - 5);

        const view = await getCheckoutView("ticket", lapsed.id, { userId: "usr-cpu-a", phone: "+919800055566" });
        assert.equal(view?.view.state, "EXPIRED", "poll shows expiry at once");
        const row = await pool.query("SELECT status FROM bookings WHERE id = $1", [lapsed.id]);
        assert.equal(row.rows[0].status, "AWAITING_PAYMENT_VERIFICATION", "the poll did not write");
        assert.equal(await remaining(tierA.id), a0, "nor touch stock");

        const add = await getLapsedHeldQuantities(evt.slug);
        assert.equal(add.get(tierA.id), 2, "tier A: only the lapsed unpaid booking (claimed one excluded, live hold excluded)");
        assert.equal(add.get(tierB.id), 1 + 5, "tier B: lapsed booking + lapsed inventory hold (fresh booking excluded)");
        assert.deepEqual(await getLapsedHeldQuantities(evt.id), add, "lookup by id matches slug");

        const swept = await Promise.all(Array.from({ length: 4 }, () => runHoldExpirySweep()));
        assert.ok(swept.reduce((s, x) => s + x.upiBookings, 0) >= 1);
        assert.equal(await remaining(tierA.id), a0 + 2, "tier A stock returned once");
        assert.equal(await remaining(tierB.id), b0 + 6, "tier B stock returned once");
        const after = await getLapsedHeldQuantities(evt.slug);
        assert.equal(after.get(tierA.id) ?? 0, 0);
        assert.equal(after.get(tierB.id) ?? 0, 0, "no double count after the sweep");
        const statuses = await pool.query("SELECT id, status FROM bookings WHERE id = ANY($1)", [[lapsed.id, claimed.id, fresh.id]]);
        const by = new Map(statuses.rows.map((r) => [String(r.id), String(r.status)]));
        assert.equal(by.get(lapsed.id), "EXPIRED");
        assert.equal(by.get(claimed.id), "AWAITING_PAYMENT_VERIFICATION", "claimed never expires");
        assert.equal(by.get(fresh.id), "AWAITING_PAYMENT_VERIFICATION");
      });

      await t.test("public catalogue SQL: only published, public, already-published events, with their own tiers", async () => {
        const draft = await mkEvent("CPU Audit Draft", "DRAFT");
        const priv = await mkEvent("CPU Audit Private", "PUBLISHED");
        await pool.query("UPDATE events SET visibility = 'PRIVATE' WHERE id = $1", [priv.id]);
        const later = await mkEvent("CPU Audit Scheduled", "PUBLISHED");
        await pool.query("UPDATE events SET publish_at = NOW() + INTERVAL '1 day' WHERE id = $1", [later.id]);

        const pub = await listCitiesAndEvents({});
        const ids = new Set(pub.events.map((e) => e.id));
        assert.ok(ids.has(evt.id), "published public event listed");
        for (const hidden of [draft, priv, later]) assert.ok(!ids.has(hidden.id), `${hidden.title} hidden`);
        const listed = pub.events.find((e) => e.id === evt.id)!;
        assert.deepEqual(listed.tiers.map((x) => x.id).sort(), [tierA.id, tierB.id].sort(), "tiers attached");
        assert.ok(pub.cities.length > 0, "header cities still returned");

        const all = await listCitiesAndEvents({}, { includeNonPublished: true });
        const allIds = new Set(all.events.map((e) => e.id));
        for (const e of [evt, draft, priv, later]) assert.ok(allIds.has(e.id), "organiser/admin path unchanged");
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
