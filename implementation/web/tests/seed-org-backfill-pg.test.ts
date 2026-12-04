import assert from "node:assert/strict";
import test from "node:test";
import { SEED_EVENTS, SEED_VENUES } from "@nightlifez/shared";
import { ensureSchemaBootstrapped, SCHEMA_VERSION } from "../src/lib/bootstrapDb.ts";
import { getPool, resetPoolForTests } from "../src/lib/db.ts";
import { upsertPromoter } from "../src/lib/growthEngineService.ts";

const TEST_DB_URL = process.env.TEST_DATABASE_URL?.trim();
if (TEST_DB_URL) {
  const host = new URL(TEST_DB_URL).hostname;
  if (!["127.0.0.1", "localhost"].includes(host)) {
    throw new Error(`Refusing to run PG integration test against non-local host: ${host}`);
  }
}

// Regression: hosted Preview databases created before events/venues gained organization_id kept
// NULL owners forever, because the runtime bootstrap seeded with ON CONFLICT DO NOTHING. NULL-owner
// events broke promoter assignment ("Assigned event does not belong to the specified organization")
// and hid issued/checked-in tickets from organiser analytics (listTickets filters e.organization_id).
test(
  "PostgreSQL bootstrap backfills NULL organization_id on seed events/venues without overwriting owners",
  { skip: !TEST_DB_URL ? "Set TEST_DATABASE_URL to an isolated test Postgres DB to run" : false },
  async () => {
    const prevDb = process.env.DATABASE_URL;
    const prevAuthSecret = process.env.NIGHTLIFEZ_AUTH_SECRET;
    process.env.DATABASE_URL = TEST_DB_URL;
    process.env.NIGHTLIFEZ_AUTH_SECRET = "pg-test-auth-secret-32-bytes-minimum";

    await resetPoolForTests();
    let pool = getPool();
    assert.ok(pool);
    const legacyEvent = SEED_EVENTS.find((e) => e.organizerName !== "Harbor Collective")!;
    const customOwnedEvent = SEED_EVENTS.find((e) => e.id !== legacyEvent.id)!;
    const legacyVenue = SEED_VENUES.find((v) => v.citySlug !== "mumbai")!;
    try {
      await ensureSchemaBootstrapped(pool);

      // Simulate a database last bootstrapped by an older release.
      await pool.query("UPDATE events SET organization_id = NULL WHERE id = $1", [legacyEvent.id]);
      await pool.query("UPDATE venues SET organization_id = NULL WHERE slug = $1", [legacyVenue.slug]);
      await pool.query("UPDATE events SET organization_id = 'org-harbor-collective' WHERE id = $1", [customOwnedEvent.id]);
      await pool.query("DELETE FROM schema_migrations WHERE version LIKE $1", [`${SCHEMA_VERSION}:%`]);

      await resetPoolForTests();
      pool = getPool();
      assert.ok(pool);
      await ensureSchemaBootstrapped(pool);

      const evt = await pool.query("SELECT organization_id FROM events WHERE id = $1", [legacyEvent.id]);
      assert.equal(evt.rows[0].organization_id, "org-nightlifez-originals", "NULL seed event owner must be backfilled");
      const venue = await pool.query("SELECT organization_id FROM venues WHERE slug = $1", [legacyVenue.slug]);
      assert.equal(venue.rows[0].organization_id, "org-nightlifez-originals", "NULL seed venue owner must be backfilled");
      const custom = await pool.query("SELECT organization_id FROM events WHERE id = $1", [customOwnedEvent.id]);
      assert.equal(custom.rows[0].organization_id, "org-harbor-collective", "Existing owners must never be overwritten");

      const promoter = await upsertPromoter(
        {
          organizationId: "org-nightlifez-originals",
          eventId: legacyEvent.id,
          name: "Backfill Regression Promoter",
          email: "backfill.promoter@nightlifez.test",
          referralCode: `BKF${Date.now().toString(36).toUpperCase()}`.slice(0, 32)
        },
        { id: "usr-organiser-owner", email: "organiser@nightlifez.test", role: "organiser_owner" }
      );
      assert.equal(promoter.eventId, legacyEvent.id);
      await pool.query("DELETE FROM promoters WHERE id = $1", [promoter.id]);
    } finally {
      await pool
        ?.query("UPDATE events SET organization_id = $2 WHERE id = $1", [customOwnedEvent.id, "org-nightlifez-originals"])
        .catch(() => {});
      process.env.DATABASE_URL = prevDb;
      process.env.NIGHTLIFEZ_AUTH_SECRET = prevAuthSecret;
      await resetPoolForTests();
    }
  }
);
