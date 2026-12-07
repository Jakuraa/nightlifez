import assert from "node:assert/strict";
import test from "node:test";
import {
  CHECKOUT_HOLD_MINUTES,
  CHECKOUT_HOLD_MS,
  findNearestLocation,
  INDIA_LOCATIONS_CATALOG,
  queryLocationDirectory
} from "@nightlifez/shared";
import { getCheckoutView, submitCheckoutPaid } from "../src/lib/checkoutService.ts";
import { createHostHandoffRedirect, HostHandoffError, redeemHostHandoffToken } from "../src/lib/hostHandoffService.ts";
import { getMemoryStore } from "../src/lib/memoryStore.ts";
import { upsertOrganiserPaymentProfile } from "../src/lib/organiserPaymentService.ts";
import { resolveWorkspaces } from "../src/lib/otpService.ts";
import { createDemoBooking } from "../src/lib/repository.ts";

test("checkout hold is strictly 5 minutes and stale-tab submissions after expiry fail closed", async () => {
  assert.equal(CHECKOUT_HOLD_MINUTES, 5);
  assert.equal(CHECKOUT_HOLD_MS, 5 * 60 * 1000);

  const store = getMemoryStore();
  await upsertOrganiserPaymentProfile(
    "org-nightlifez-originals",
    { upiEnabled: true, upiId: "nlz.test@ybl", payeeDisplayName: "Nightlifez" },
    { id: "usr-organiser-owner", email: "organiser@nightlifez.test", role: "organiser_owner" }
  );

  const event = store.events.find((e) => e.slug === "solstice-soundwave-bengaluru-2026")!;
  const tier = event.tiers[0]!;
  const beforeQuota = tier.remainingQuota;

  const booking = await createDemoBooking(
    {
      eventSlug: event.slug,
      attendeeName: "Riya Sen",
      attendeeEmail: "riya@example.com",
      attendeePhone: "+919876500099",
      paymentChannel: "ORGANISER_UPI",
      items: [{ tierId: tier.id, quantity: 1 }]
    },
    { userId: "usr-surgical-1" }
  );

  assert.ok(booking.paymentExpiresAt);
  const deltaMs = Date.parse(booking.paymentExpiresAt!) - Date.now();
  assert.ok(deltaMs > 4 * 60 * 1000 && deltaMs <= 5 * 60 * 1000 + 2000, "New hold must be 5 minutes");
  assert.equal(tier.remainingQuota, beforeQuota - 1);

  // Simulate an older recorded expiry (existing holds keep their recorded expiry, no artificial extension)
  const recordedPast = new Date(Date.now() - 1000).toISOString();
  store.bookings.find((b) => b.id === booking.id)!.paymentExpiresAt = recordedPast;

  // Stale browser tab trying to submit "I've paid" after expiry must be rejected and stock returned
  await assert.rejects(
    () => submitCheckoutPaid("ticket", booking.id, { payerName: "Riya Sen" }, { userId: "usr-surgical-1", phone: "+919876500099" }),
    /expired|no longer be paid/i
  );
  const viewAfter = await getCheckoutView("ticket", booking.id, { userId: "usr-surgical-1", phone: "+919876500099" });
  assert.equal(viewAfter?.view.state, "EXPIRED");
  assert.equal(tier.remainingQuota, beforeQuota, "Expired hold must restore tier quota");
});

test("workspace resolution and host handoff enforce multi-role access, suspension, and role revocation", async () => {
  const store = getMemoryStore();
  const orgMap = new Map(store.organizations.map((o) => [o.id, o.name]));

  // Multi-role: organiser_owner + venue_manager gets organiser, venue-portal, and attendee wallet (/bookings)
  const multi = resolveWorkspaces(
    [
      {
        id: "ra-1",
        userId: "u-multi",
        role: "organiser_owner",
        organizationId: "org-nightlifez-originals",
        venueSlug: null,
        eventId: null,
        grantedBy: null,
        createdAt: new Date().toISOString()
      },
      {
        id: "ra-2",
        userId: "u-multi",
        role: "venue_manager",
        organizationId: "org-nightlifez-originals",
        venueSlug: "skyline-amphitheatre-bengaluru",
        eventId: null,
        grantedBy: null,
        createdAt: new Date().toISOString()
      }
    ],
    orgMap
  );
  assert.ok(multi.workspaces.some((w) => w.path === "/organiser"));
  assert.ok(multi.workspaces.some((w) => w.path === "/venue-portal"));
  assert.ok(multi.workspaces.some((w) => w.path === "/bookings"));

  // Empty roles or attendee-only cannot mint partner/admin handoff
  assert.throws(
    () =>
      createHostHandoffRedirect({
        session: {
          user: {
            id: "u-att",
            email: null,
            fullName: "Att",
            phone: "+919876500001",
            phoneVerifiedAt: new Date().toISOString(),
            preferredCitySlug: "bengaluru",
            favoriteCategories: [],
            status: "ACTIVE",
            createdAt: new Date().toISOString()
          },
          assignments: [],
          roles: [],
          workspaces: []
        },
        targetSurface: "partner",
        targetPath: "/organiser",
        requestHostHeader: "nightlifez.com",
        protocol: "https:"
      }),
    (err: unknown) => err instanceof HostHandoffError && err.status === 403
  );

  // Suspended user cannot mint handoff
  assert.throws(
    () =>
      createHostHandoffRedirect({
        session: {
          user: {
            id: "usr-organiser-owner",
            email: "org@test",
            fullName: "Org",
            phone: "+919876500005",
            phoneVerifiedAt: new Date().toISOString(),
            preferredCitySlug: "bengaluru",
            favoriteCategories: [],
            status: "SUSPENDED",
            createdAt: new Date().toISOString()
          },
          assignments: [],
          roles: ["organiser_owner"],
          workspaces: []
        },
        targetSurface: "partner",
        targetPath: "/organiser",
        requestHostHeader: "nightlifez.com",
        protocol: "https:"
      }),
    (err: unknown) => err instanceof HostHandoffError && err.status === 403
  );

  // Revoked role between token mint and redemption fails closed
  const orgUser = store.users.find((u) => u.id === "usr-organiser-owner")!;
  const prevStatus = orgUser.status;
  orgUser.status = "ACTIVE";
  const handoff = createHostHandoffRedirect({
    session: {
      user: orgUser,
      assignments: store.roleAssignments.filter((r) => r.userId === orgUser.id),
      roles: ["organiser_owner"],
      workspaces: []
    },
    targetSurface: "partner",
    targetPath: "/organiser",
    requestHostHeader: "localhost:3100",
    protocol: "http:"
  });
  const token = new URL(handoff.redirectUrl).searchParams.get("token")!;

  // Revoke all partner roles for orgUser temporarily before redeeming
  const savedRoles = store.roleAssignments.filter((r) => r.userId === orgUser.id);
  store.roleAssignments = store.roleAssignments.filter((r) => r.userId !== orgUser.id);
  try {
    await assert.rejects(
      () => redeemHostHandoffToken({ token, requestHostHeader: "partner.localhost:3100" }),
      (err: unknown) => err instanceof HostHandoffError && err.status === 403
    );
  } finally {
    store.roleAssignments.push(...savedRoles);
    orgUser.status = prevStatus;
  }
});

test("authoritative India city inventory supports broad search and GPS nearest-city lookup", () => {
  const kochi = queryLocationDirectory(INDIA_LOCATIONS_CATALOG, { q: "Kochi", countryCode: "IN" });
  assert.ok(kochi.items.some((c) => c.name === "Kochi" && c.state === "Kerala"));

  const jaipur = queryLocationDirectory(INDIA_LOCATIONS_CATALOG, { q: "Jaipur", countryCode: "IN" });
  assert.ok(jaipur.items.some((c) => c.name === "Jaipur" && c.state === "Rajasthan"));

  const nearestBlr = findNearestLocation(12.9716, 77.5946, INDIA_LOCATIONS_CATALOG);
  assert.ok(nearestBlr);
  assert.equal(nearestBlr.location.state, "Karnataka");

  assert.equal(findNearestLocation(Number.NaN, 77.5946, INDIA_LOCATIONS_CATALOG), null);
});
