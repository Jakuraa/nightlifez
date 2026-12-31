import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  checkEventRoomAccess,
  createEventPoll,
  createPlusOneInvite,
  getPlusOneInviteByToken,
  listEventChatMessages,
  listEventPolls,
  postEventChatMessage,
  revokePlusOneInvite,
  toggleUserFollow,
  updateUserBio,
  voteEventPoll
} from "../src/lib/socialStore.ts";
import { createEventRsvp } from "../src/lib/rsvpService.ts";
import { listCitiesAndEvents } from "../src/lib/repository.ts";
import { upsertOrganiserEvent } from "../src/lib/operationsStore.ts";

test("complete social graph: follow -> mutual Circle -> bio update", async () => {
  await updateUserBio("usr-a", "Techno & rooftop enthusiast");
  const f1 = await toggleUserFollow("usr-a", "usr-b", true);
  assert.equal(f1.following, true);
  assert.equal(f1.isCircle, false);

  const f2 = await toggleUserFollow("usr-b", "usr-a", true);
  assert.equal(f2.following, true);
  assert.equal(f2.isCircle, true);

  const unfollow = await toggleUserFollow("usr-b", "usr-a", false);
  assert.equal(unfollow.following, false);
  assert.equal(unfollow.isCircle, false);
});

test("event room access control, chat messages, polls & votes", async () => {
  const { events } = await listCitiesAndEvents({}, { includeNonPublished: true });
  const seed = events[0];
  const evt = await upsertOrganiserEvent(
    {
      organizationId: seed.organizationId ?? "org-nightlifez-originals",
      title: "Event Room Verification Night",
      category: "music",
      citySlug: seed.citySlug,
      venueSlug: seed.venueSlug,
      startsAt: "2027-01-20T20:00:00+05:30",
      endsAt: "2027-01-21T01:00:00+05:30",
      dateLabel: "Wed, 20 Jan · 8:00 PM",
      summary: "Test event for room chat and polls.",
      lifecycleStatus: "PUBLISHED",
      rsvpEnabled: true,
      rsvpCapacity: 20,
      rsvpMaxGuests: 2,
      tiers: [
        { sectionId: "sec-ga", name: "Free Entry", description: "RSVP", priceInr: 0, totalQuota: 20, maxPerOrder: 2 }
      ]
    },
    { id: "usr-organiser-owner", email: "orgowner@nightlifez.test", role: "organiser_owner" }
  );

  // Unconfirmed user cannot enter event room.
  const denied = await checkEventRoomAccess(evt.id, evt.organizationId, { id: "usr-stranger" }, []);
  assert.equal(denied.allowed, false);

  // Confirm RSVP -> access granted.
  await createEventRsvp({ eventSlug: evt.slug, guestCount: 1 }, { userId: "usr-room-guest", phone: "+919900011122" });
  const allowed = await checkEventRoomAccess(evt.id, evt.organizationId, { id: "usr-room-guest", phone: "+919900011122" }, []);
  assert.equal(allowed.allowed, true);
  assert.equal(allowed.roleLabel, "guest");

  // Chat message persists.
  const msg = await postEventChatMessage({
    eventId: evt.id,
    userId: "usr-room-guest",
    authorName: "Room Guest",
    authorRole: "guest",
    body: "Anyone sharing a cab from Indiranagar?"
  });
  const msgs = await listEventChatMessages(evt.id);
  assert.ok(msgs.some((m) => m.id === msg.id));

  // Poll creation + voting works.
  const poll = await createEventPoll({
    eventId: evt.id,
    createdBy: "usr-host",
    authorName: "Host",
    question: "Pre-party meetup time?",
    options: ["7:30 PM", "8:30 PM"]
  });
  await voteEventPoll(poll.id, "usr-room-guest", 1);
  const polls = await listEventPolls(evt.id, "usr-room-guest");
  const found = polls.find((p) => p.id === poll.id);
  assert.equal(found?.totalVotes, 1);
  assert.equal(found?.myVoteIndex, 1);
  assert.equal(found?.options[1]?.votes, 1);
});

test("single-use +1 invite creation, lookup, and revocation", async () => {
  const { events } = await listCitiesAndEvents({}, { includeNonPublished: true });
  const evt = events[0];
  const inv = await createPlusOneInvite({
    eventId: evt.id,
    eventSlug: evt.slug,
    inviterUserId: "usr-inviter-1",
    inviterName: "Asha",
    guestNote: "Come join us!"
  });
  const fetched = await getPlusOneInviteByToken(inv.token);
  assert.equal(fetched?.status, "OPEN");
  const revoked = await revokePlusOneInvite(inv.token, "usr-inviter-1");
  assert.equal(revoked, true);
  const after = await getPlusOneInviteByToken(inv.token);
  assert.equal(after?.status, "REVOKED");
});

test("preview session endpoint is strictly fail-closed outside preview env", () => {
  const src = fs.readFileSync(new URL("../src/app/api/preview/session/route.ts", import.meta.url), "utf8");
  assert.match(src, /!isProductionRuntime\(\) && process\.env\.NIGHTLIFEZ_ENV\?\.trim\(\)\.toLowerCase\(\) === "preview"/);
  assert.match(src, /status: 404/);
});
