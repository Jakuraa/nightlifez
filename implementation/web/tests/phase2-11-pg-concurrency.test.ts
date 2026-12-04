import assert from "node:assert/strict";
import test from "node:test";
import { ensureSchemaBootstrapped } from "../src/lib/bootstrapDb.ts";
import { getPool, resetPoolForTests } from "../src/lib/db.ts";
import { createDemoBooking, listCitiesAndEvents } from "../src/lib/repository.ts";
import { createEventRsvp, cancelEventRsvp, listEventRsvps } from "../src/lib/rsvpService.ts";
import { upsertOrganiserEvent, verifyAndCheckInTicket } from "../src/lib/operationsStore.ts";
import {
  resetDemoDatabase,
  resetDemoUserPracticeData,
  seedRealisticDemoData,
  verifyDemoEnvironmentReadiness
} from "../src/lib/demoService.ts";

const RUN_PG = Boolean(process.env.DATABASE_URL?.trim());

test("PostgreSQL concurrent RSVP burst strictly caps CONFIRMED spots and waitlists overflow", { skip: !RUN_PG }, async () => {
  const pool = getPool();
  assert.ok(pool);

  const catalog = await listCitiesAndEvents({}, { includeNonPublished: true });
  const seedEvt = catalog.events.find((e) => e.organizationId === "org-nightlifez-originals") ?? catalog.events[0];
  const evt = await upsertOrganiserEvent(
    {
      organizationId: seedEvt.organizationId ?? "org-nightlifez-originals",
      title: `PG Concurrent RSVP Test ${Date.now()}`,
      category: "music",
      citySlug: seedEvt.citySlug,
      venueSlug: seedEvt.venueSlug,
      startsAt: "2026-12-29T20:00:00+05:30",
      endsAt: "2026-12-30T01:00:00+05:30",
      dateLabel: "Tue, 29 Dec · 8:00 PM",
      summary: "PG advisory lock concurrency test event.",
      lifecycleStatus: "PUBLISHED",
      rsvpEnabled: true,
      rsvpCapacity: 3,
      rsvpMaxGuests: 1,
      tiers: [
        {
          sectionId: "sec-ga",
          name: "GA",
          description: "Standard",
          priceInr: 499,
          totalQuota: 50,
          maxPerOrder: 4
        }
      ]
    },
    { id: "usr-organiser-owner", email: "orgowner@nightlifez.test", role: "organiser_owner" }
  );

  // Fire 8 concurrent RSVP requests against capacity 3
  const results = await Promise.all(
    Array.from({ length: 8 }, (_, idx) =>
      createEventRsvp(
        { eventSlug: evt.slug, guestCount: 1 },
        { userId: `usr-pg-rsvp-${idx}`, phone: `+9198444000${10 + idx}` }
      )
    )
  );

  const confirmed = results.filter((r) => r.status === "CONFIRMED");
  const waitlisted = results.filter((r) => r.status === "WAITLISTED");
  assert.equal(confirmed.length, 3, "Exactly 3 confirmed RSVPs must win capacity=3 under concurrency");
  assert.equal(waitlisted.length, 5, "Overflow 5 RSVPs must land on WAITLISTED");

  // Concurrent duplicate check-in on confirmed[0] must grant entry exactly once
  const scans = await Promise.all(
    Array.from({ length: 5 }, (_, idx) =>
      verifyAndCheckInTicket(
        {
          eventId: evt.id,
          ticketCodeOrToken: confirmed[0].qrToken,
          deviceId: `pg-gate-${idx}`
        },
        { id: "usr-checkin-staff", email: "staff@nightlifez.test" }
      )
    )
  );
  const granted = scans.filter((s) => s.valid);
  assert.equal(granted.length, 1, "Concurrent RSVP check-in must only succeed once");

  // Cancel confirmed[1] -> waitlist first user gets auto-promoted cleanly
  const cancelRes = await cancelEventRsvp(confirmed[1].id, {
    userId: confirmed[1].userId!,
    isOrganiserAuthorized: true
  });
  assert.ok(cancelRes.promoted.length > 0);
  const all = await listEventRsvps({ eventId: evt.id });
  const promotedRow = all.find((r) => r.id === cancelRes.promoted[0].id);
  assert.equal(promotedRow?.status, "CONFIRMED");
});

test("Demo reset, concurrent seeding idempotency, per-user isolation, and fast cold migration check in PostgreSQL", { skip: !RUN_PG || process.env.NIGHTLIFEZ_DEMO_MODE !== "true" }, async () => {
  const pool = getPool();
  assert.ok(pool);

  const res = await resetDemoDatabase();
  assert.equal(res.ok, true);
  assert.ok(res.seededSummary.plans >= 2);
  assert.ok(res.seededSummary.rsvps >= 1);

  // Concurrent seed calls after full reset must never create duplicate plans
  await pool.query("TRUNCATE TABLE membership_plans CASCADE");
  const concurrentSeeds = await Promise.all([
    seedRealisticDemoData(),
    seedRealisticDemoData(),
    seedRealisticDemoData()
  ]);
  assert.ok(concurrentSeeds.some((s) => s.seeded), "Initial concurrent seed batch must seed baseline plans");
  const subsequentSeed = await seedRealisticDemoData();
  assert.equal(subsequentSeed.seeded, false, "Subsequent seed check must no-op idempotently");
  const planCountRes = await pool.query("SELECT COUNT(*)::int AS cnt FROM membership_plans");
  assert.equal(Number(planCountRes.rows[0]?.cnt ?? 0), 2);

  // Per-user reset isolation on PostgreSQL
  await createDemoBooking(
    {
      eventSlug: "solstice-soundwave-bengaluru-2026",
      attendeeName: "",
      attendeeEmail: "",
      attendeePhone: "+919876500091",
      simulatePaymentOutcome: "CONFIRMED",
      paymentChannel: "DEMO_SANDBOX",
      items: [{ tierId: "tier-solstice-ga", quantity: 1 }]
    },
    { userId: "usr-pg-reset-a" }
  );
  await createDemoBooking(
    {
      eventSlug: "solstice-soundwave-bengaluru-2026",
      attendeeName: "",
      attendeeEmail: "",
      attendeePhone: "+919876500092",
      simulatePaymentOutcome: "CONFIRMED",
      paymentChannel: "DEMO_SANDBOX",
      items: [{ tierId: "tier-solstice-ga", quantity: 1 }]
    },
    { userId: "usr-pg-reset-b" }
  );

  await resetDemoUserPracticeData("usr-pg-reset-a");
  const aAfter = await pool.query("SELECT COUNT(*)::int AS cnt FROM bookings WHERE user_id = 'usr-pg-reset-a'");
  const bAfter = await pool.query("SELECT COUNT(*)::int AS cnt FROM bookings WHERE user_id = 'usr-pg-reset-b'");
  assert.equal(Number(aAfter.rows[0]?.cnt ?? 0), 0);
  assert.equal(Number(bAfter.rows[0]?.cnt ?? 0), 1);

  const readiness = await verifyDemoEnvironmentReadiness();
  assert.equal(readiness.ready, true);
  assert.equal(readiness.demoMode, true);
  assert.equal(readiness.database, "postgres-connected");
  assert.equal(readiness.isolated, true);
  assert.equal(readiness.personasCount, 7);

  // Simulated cold start against already-migrated schema must stay fast via schema_migrations
  globalThis.__nightlifezSchemaBootstrapped = undefined;
  const coldStart = Date.now();
  await ensureSchemaBootstrapped(pool);
  const coldMs = Date.now() - coldStart;
  assert.ok(coldMs < 1000, `Expected cold migration check < 1000ms, got ${coldMs}ms`);
});

test.after(async () => {
  await resetPoolForTests();
});
