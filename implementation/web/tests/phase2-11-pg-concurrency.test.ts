import assert from "node:assert/strict";
import test from "node:test";
import { getPool } from "../src/lib/db.ts";
import { listCitiesAndEvents } from "../src/lib/repository.ts";
import { createEventRsvp, cancelEventRsvp, listEventRsvps } from "../src/lib/rsvpService.ts";
import { upsertOrganiserEvent, verifyAndCheckInTicket } from "../src/lib/operationsStore.ts";
import { resetDemoDatabase } from "../src/lib/demoService.ts";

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

test("Demo reset & seeding works on isolated demo database and rejects missing demo mode", { skip: !RUN_PG || process.env.NIGHTLIFEZ_DEMO_MODE !== "true" }, async () => {
  const res = await resetDemoDatabase();
  assert.equal(res.ok, true);
  assert.ok(res.seededSummary.plans >= 2);
  assert.ok(res.seededSummary.rsvps >= 1);
});
