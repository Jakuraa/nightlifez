import crypto from "node:crypto";
import { hasPermission, type RoleAssignmentRecord } from "@nightlifez/shared";
import { getPool } from "./db.ts";
import { getMemoryStore } from "./memoryStore.ts";

export interface EventChatMessageRecord {
  id: string;
  eventId: string;
  userId: string;
  authorName: string;
  authorRole: string;
  body: string;
  createdAt: string;
}

export interface EventPollView {
  id: string;
  eventId: string;
  createdBy: string;
  authorName: string;
  question: string;
  options: { label: string; votes: number }[];
  totalVotes: number;
  myVoteIndex: number | null;
  createdAt: string;
}

export interface PlusOneInviteRecord {
  id: string;
  token: string;
  eventId: string;
  eventSlug: string;
  inviterUserId: string;
  inviterName: string;
  guestNote: string | null;
  status: "OPEN" | "CLAIMED" | "REVOKED";
  claimedByUserId: string | null;
  claimedAt: string | null;
  expiresAt: string;
  createdAt: string;
}

export interface SocialMemberCard {
  id: string;
  fullName: string;
  bio: string;
  preferredCitySlug: string;
  favoriteCategories: string[];
  followerCount: number;
  followingCount: number;
  circleCount: number;
  isFollowing: boolean;
  isFollower: boolean;
  isCircle: boolean;
  hostedCount: number;
  attendedCount: number;
  upcomingCount: number;
}

let tablesReady = false;

export async function ensureSocialTables(): Promise<void> {
  const pool = getPool();
  if (!pool || tablesReady) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS org_follows (
      user_id TEXT NOT NULL,
      organization_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, organization_id)
    );
    CREATE TABLE IF NOT EXISTS user_follows (
      follower_id TEXT NOT NULL,
      following_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (follower_id, following_id)
    );
    CREATE TABLE IF NOT EXISTS event_chat_messages (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      author_name TEXT NOT NULL,
      author_role TEXT NOT NULL DEFAULT 'guest',
      body TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS event_polls (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      created_by TEXT NOT NULL,
      author_name TEXT NOT NULL,
      question TEXT NOT NULL,
      options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS event_poll_votes (
      poll_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      option_index INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (poll_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS plus_one_invites (
      id TEXT PRIMARY KEY,
      token TEXT UNIQUE NOT NULL,
      event_id TEXT NOT NULL,
      event_slug TEXT NOT NULL,
      inviter_user_id TEXT NOT NULL,
      inviter_name TEXT NOT NULL,
      guest_note TEXT,
      status TEXT NOT NULL DEFAULT 'OPEN',
      claimed_by_user_id TEXT,
      claimed_at TIMESTAMPTZ,
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE users ADD COLUMN IF NOT EXISTS bio TEXT;
  `);
  tablesReady = true;
}

/**
 * Checks whether a user is authorized to access an event's private room (chat & polls):
 * confirmed/checked-in RSVP, confirmed booking, event host/organiser, staff, or super admin.
 */
export async function checkEventRoomAccess(
  eventId: string,
  organizationId: string | null | undefined,
  user: { id: string; phone?: string | null },
  assignments: RoleAssignmentRecord[]
): Promise<{ allowed: boolean; roleLabel: "host" | "staff" | "guest" | null }> {
  if (hasPermission(assignments, "platform:roles:manage")) {
    return { allowed: true, roleLabel: "host" };
  }
  if (
    organizationId &&
    (hasPermission(assignments, "org:events:write", { organizationId }) ||
      hasPermission(assignments, "org:guests:manage", { organizationId, eventId }))
  ) {
    return { allowed: true, roleLabel: "host" };
  }
  if (hasPermission(assignments, "staff:tickets:scan", { organizationId: organizationId ?? undefined, eventId })) {
    return { allowed: true, roleLabel: "staff" };
  }

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const hasBooking = store.bookings.some(
      (b) =>
        b.eventId === eventId &&
        (b.userId === user.id || (user.phone && b.attendeePhone === user.phone)) &&
        (b.status === "CONFIRMED" || b.status === "CONFIRMED_DEMO")
    );
    const hasRsvp = store.eventRsvps.some(
      (r) =>
        r.eventId === eventId &&
        (r.userId === user.id || (user.phone && r.phone === user.phone)) &&
        (r.status === "CONFIRMED" || r.status === "CHECKED_IN")
    );
    return hasBooking || hasRsvp ? { allowed: true, roleLabel: "guest" } : { allowed: false, roleLabel: null };
  }

  const bkRes = await pool.query(
    `SELECT 1 FROM bookings
     WHERE event_id = $1 AND (user_id = $2 OR ($3::text IS NOT NULL AND attendee_phone = $3))
       AND status IN ('CONFIRMED', 'CONFIRMED_DEMO', 'PARTIALLY_PAID_DEMO')
     LIMIT 1`,
    [eventId, user.id, user.phone ?? null]
  );
  if (bkRes.rowCount && bkRes.rowCount > 0) return { allowed: true, roleLabel: "guest" };

  const rsvpRes = await pool.query(
    `SELECT 1 FROM event_rsvps
     WHERE event_id = $1 AND (user_id = $2 OR ($3::text IS NOT NULL AND phone = $3))
       AND status IN ('CONFIRMED', 'CHECKED_IN')
     LIMIT 1`,
    [eventId, user.id, user.phone ?? null]
  );
  if (rsvpRes.rowCount && rsvpRes.rowCount > 0) return { allowed: true, roleLabel: "guest" };

  return { allowed: false, roleLabel: null };
}

export async function listEventChatMessages(eventId: string): Promise<EventChatMessageRecord[]> {
  const pool = getPool();
  if (!pool) {
    return getMemoryStore()
      .eventChatMessages.filter((m) => m.eventId === eventId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  await ensureSocialTables();
  const res = await pool.query(
    `SELECT id, event_id, user_id, author_name, author_role, body, created_at
     FROM event_chat_messages WHERE event_id = $1 ORDER BY created_at ASC LIMIT 200`,
    [eventId]
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    eventId: String(r.event_id),
    userId: String(r.user_id),
    authorName: String(r.author_name),
    authorRole: String(r.author_role),
    body: String(r.body),
    createdAt: new Date(r.created_at).toISOString()
  }));
}

export async function postEventChatMessage(input: {
  eventId: string;
  userId: string;
  authorName: string;
  authorRole: string;
  body: string;
}): Promise<EventChatMessageRecord> {
  const body = input.body.trim().slice(0, 600);
  if (!body) throw new Error("Message cannot be empty.");
  const msg: EventChatMessageRecord = {
    id: `msg_${crypto.randomUUID().slice(0, 12)}`,
    eventId: input.eventId,
    userId: input.userId,
    authorName: input.authorName.trim() || "Member",
    authorRole: input.authorRole,
    body,
    createdAt: new Date().toISOString()
  };
  const pool = getPool();
  if (!pool) {
    getMemoryStore().eventChatMessages.push(msg);
    return msg;
  }
  await ensureSocialTables();
  await pool.query(
    `INSERT INTO event_chat_messages (id, event_id, user_id, author_name, author_role, body, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7)`,
    [msg.id, msg.eventId, msg.userId, msg.authorName, msg.authorRole, msg.body, msg.createdAt]
  );
  return msg;
}

export async function listEventPolls(eventId: string, viewerUserId: string | null): Promise<EventPollView[]> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    return store.eventPolls
      .filter((p) => p.eventId === eventId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((p) => {
        const votes = store.eventPollVotes.filter((v) => v.pollId === p.id);
        const my = viewerUserId ? votes.find((v) => v.userId === viewerUserId) : undefined;
        return {
          id: p.id,
          eventId: p.eventId,
          createdBy: p.createdBy,
          authorName: p.authorName,
          question: p.question,
          options: p.options.map((label, idx) => ({
            label,
            votes: votes.filter((v) => v.optionIndex === idx).length
          })),
          totalVotes: votes.length,
          myVoteIndex: my ? my.optionIndex : null,
          createdAt: p.createdAt
        };
      });
  }
  await ensureSocialTables();
  const pollsRes = await pool.query(
    `SELECT id, event_id, created_by, author_name, question, options_json, created_at
     FROM event_polls WHERE event_id = $1 ORDER BY created_at DESC LIMIT 20`,
    [eventId]
  );
  if (pollsRes.rows.length === 0) return [];
  const pollIds = pollsRes.rows.map((r) => String(r.id));
  const votesRes = await pool.query(
    `SELECT poll_id, user_id, option_index FROM event_poll_votes WHERE poll_id = ANY($1::text[])`,
    [pollIds]
  );
  return pollsRes.rows.map((r) => {
    const pid = String(r.id);
    const opts: string[] = Array.isArray(r.options_json) ? r.options_json.map(String) : [];
    const votes = votesRes.rows.filter((v) => String(v.poll_id) === pid);
    const my = viewerUserId ? votes.find((v) => String(v.user_id) === viewerUserId) : undefined;
    return {
      id: pid,
      eventId: String(r.event_id),
      createdBy: String(r.created_by),
      authorName: String(r.author_name),
      question: String(r.question),
      options: opts.map((label, idx) => ({
        label,
        votes: votes.filter((v) => Number(v.option_index) === idx).length
      })),
      totalVotes: votes.length,
      myVoteIndex: my ? Number(my.option_index) : null,
      createdAt: new Date(r.created_at).toISOString()
    };
  });
}

export async function createEventPoll(input: {
  eventId: string;
  createdBy: string;
  authorName: string;
  question: string;
  options: string[];
}): Promise<EventPollView> {
  const question = input.question.trim().slice(0, 180);
  const options = input.options.map((o) => o.trim().slice(0, 80)).filter(Boolean).slice(0, 6);
  if (question.length < 4) throw new Error("Poll question must be at least 4 characters.");
  if (options.length < 2) throw new Error("Provide at least 2 poll options.");
  const id = `poll_${crypto.randomUUID().slice(0, 12)}`;
  const createdAt = new Date().toISOString();
  const pool = getPool();
  if (!pool) {
    getMemoryStore().eventPolls.unshift({ id, eventId: input.eventId, createdBy: input.createdBy, authorName: input.authorName, question, options, createdAt });
  } else {
    await ensureSocialTables();
    await pool.query(
      `INSERT INTO event_polls (id, event_id, created_by, author_name, question, options_json, created_at)
       VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7)`,
      [id, input.eventId, input.createdBy, input.authorName, question, JSON.stringify(options), createdAt]
    );
  }
  return {
    id,
    eventId: input.eventId,
    createdBy: input.createdBy,
    authorName: input.authorName,
    question,
    options: options.map((label) => ({ label, votes: 0 })),
    totalVotes: 0,
    myVoteIndex: null,
    createdAt
  };
}

export async function voteEventPoll(pollId: string, userId: string, optionIndex: number): Promise<void> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const poll = store.eventPolls.find((p) => p.id === pollId);
    if (!poll || optionIndex < 0 || optionIndex >= poll.options.length) {
      throw new Error("Invalid poll option.");
    }
    const existing = store.eventPollVotes.find((v) => v.pollId === pollId && v.userId === userId);
    if (existing) existing.optionIndex = optionIndex;
    else store.eventPollVotes.push({ pollId, userId, optionIndex, createdAt: new Date().toISOString() });
    return;
  }
  await ensureSocialTables();
  const pRes = await pool.query("SELECT options_json FROM event_polls WHERE id = $1 LIMIT 1", [pollId]);
  const opts = Array.isArray(pRes.rows[0]?.options_json) ? pRes.rows[0].options_json : [];
  if (!pRes.rowCount || optionIndex < 0 || optionIndex >= opts.length) {
    throw new Error("Invalid poll option.");
  }
  await pool.query(
    `INSERT INTO event_poll_votes (poll_id, user_id, option_index)
     VALUES ($1,$2,$3)
     ON CONFLICT (poll_id, user_id) DO UPDATE SET option_index = EXCLUDED.option_index, created_at = NOW()`,
    [pollId, userId, optionIndex]
  );
}

export async function createPlusOneInvite(input: {
  eventId: string;
  eventSlug: string;
  inviterUserId: string;
  inviterName: string;
  guestNote?: string | null;
}): Promise<PlusOneInviteRecord> {
  const id = `p1_${crypto.randomUUID().slice(0, 12)}`;
  const token = `nlzp1_${crypto.randomBytes(8).toString("hex")}`;
  const createdAt = new Date().toISOString();
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
  const record: PlusOneInviteRecord = {
    id,
    token,
    eventId: input.eventId,
    eventSlug: input.eventSlug,
    inviterUserId: input.inviterUserId,
    inviterName: input.inviterName.trim() || "NIGHTLIFEZ member",
    guestNote: input.guestNote?.trim().slice(0, 160) || null,
    status: "OPEN",
    claimedByUserId: null,
    claimedAt: null,
    expiresAt,
    createdAt
  };
  const pool = getPool();
  if (!pool) {
    getMemoryStore().plusOneInvites.unshift(record);
    return record;
  }
  await ensureSocialTables();
  await pool.query(
    `INSERT INTO plus_one_invites (id, token, event_id, event_slug, inviter_user_id, inviter_name, guest_note, status, expires_at, created_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,'OPEN',$8,$9)`,
    [record.id, record.token, record.eventId, record.eventSlug, record.inviterUserId, record.inviterName, record.guestNote, record.expiresAt, record.createdAt]
  );
  return record;
}

export async function getPlusOneInviteByToken(token: string): Promise<PlusOneInviteRecord | null> {
  const clean = token.trim();
  const pool = getPool();
  if (!pool) {
    return getMemoryStore().plusOneInvites.find((i) => i.token === clean) ?? null;
  }
  await ensureSocialTables();
  const res = await pool.query("SELECT * FROM plus_one_invites WHERE token = $1 LIMIT 1", [clean]);
  if (!res.rowCount) return null;
  const r = res.rows[0];
  return {
    id: String(r.id),
    token: String(r.token),
    eventId: String(r.event_id),
    eventSlug: String(r.event_slug),
    inviterUserId: String(r.inviter_user_id),
    inviterName: String(r.inviter_name),
    guestNote: r.guest_note ? String(r.guest_note) : null,
    status: String(r.status) as PlusOneInviteRecord["status"],
    claimedByUserId: r.claimed_by_user_id ? String(r.claimed_by_user_id) : null,
    claimedAt: r.claimed_at ? new Date(r.claimed_at).toISOString() : null,
    expiresAt: new Date(r.expires_at).toISOString(),
    createdAt: new Date(r.created_at).toISOString()
  };
}

export async function listMyPlusOneInvites(userId: string): Promise<PlusOneInviteRecord[]> {
  const pool = getPool();
  if (!pool) {
    return getMemoryStore().plusOneInvites.filter((i) => i.inviterUserId === userId);
  }
  await ensureSocialTables();
  const res = await pool.query(
    "SELECT * FROM plus_one_invites WHERE inviter_user_id = $1 ORDER BY created_at DESC LIMIT 50",
    [userId]
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    token: String(r.token),
    eventId: String(r.event_id),
    eventSlug: String(r.event_slug),
    inviterUserId: String(r.inviter_user_id),
    inviterName: String(r.inviter_name),
    guestNote: r.guest_note ? String(r.guest_note) : null,
    status: String(r.status) as PlusOneInviteRecord["status"],
    claimedByUserId: r.claimed_by_user_id ? String(r.claimed_by_user_id) : null,
    claimedAt: r.claimed_at ? new Date(r.claimed_at).toISOString() : null,
    expiresAt: new Date(r.expires_at).toISOString(),
    createdAt: new Date(r.created_at).toISOString()
  }));
}

export async function revokePlusOneInvite(token: string, userId: string): Promise<boolean> {
  const pool = getPool();
  if (!pool) {
    const item = getMemoryStore().plusOneInvites.find((i) => i.token === token && i.inviterUserId === userId && i.status === "OPEN");
    if (!item) return false;
    item.status = "REVOKED";
    return true;
  }
  await ensureSocialTables();
  const res = await pool.query(
    "UPDATE plus_one_invites SET status = 'REVOKED' WHERE token = $1 AND inviter_user_id = $2 AND status = 'OPEN'",
    [token, userId]
  );
  return Boolean(res.rowCount && res.rowCount > 0);
}

export async function toggleUserFollow(followerId: string, targetUserId: string, desired?: boolean): Promise<{ following: boolean; isCircle: boolean; followerCount: number }> {
  if (followerId === targetUserId) throw new Error("You cannot follow yourself.");
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const idx = store.userFollows.findIndex((f) => f.followerId === followerId && f.followingId === targetUserId);
    const next = typeof desired === "boolean" ? desired : idx < 0;
    if (next && idx < 0) store.userFollows.push({ followerId, followingId: targetUserId, createdAt: new Date().toISOString() });
    if (!next && idx >= 0) store.userFollows.splice(idx, 1);
    const isFollower = store.userFollows.some((f) => f.followerId === targetUserId && f.followingId === followerId);
    const followerCount = store.userFollows.filter((f) => f.followingId === targetUserId).length;
    return { following: next, isCircle: next && isFollower, followerCount };
  }
  await ensureSocialTables();
  const ex = await pool.query("SELECT 1 FROM user_follows WHERE follower_id = $1 AND following_id = $2", [followerId, targetUserId]);
  const already = Boolean(ex.rowCount && ex.rowCount > 0);
  const next = typeof desired === "boolean" ? desired : !already;
  if (next && !already) {
    await pool.query("INSERT INTO user_follows (follower_id, following_id) VALUES ($1,$2) ON CONFLICT DO NOTHING", [followerId, targetUserId]);
  } else if (!next && already) {
    await pool.query("DELETE FROM user_follows WHERE follower_id = $1 AND following_id = $2", [followerId, targetUserId]);
  }
  const backRes = await pool.query("SELECT 1 FROM user_follows WHERE follower_id = $1 AND following_id = $2", [targetUserId, followerId]);
  const cntRes = await pool.query("SELECT COUNT(*)::int AS cnt FROM user_follows WHERE following_id = $1", [targetUserId]);
  return { following: next, isCircle: next && Boolean(backRes.rowCount && backRes.rowCount > 0), followerCount: Number(cntRes.rows[0]?.cnt ?? 0) };
}

export async function listSocialDirectory(viewerUserId: string | null): Promise<SocialMemberCard[]> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    return store.users.slice(0, 30).map((u) => {
      const followers = store.userFollows.filter((f) => f.followingId === u.id).map((f) => f.followerId);
      const following = store.userFollows.filter((f) => f.followerId === u.id).map((f) => f.followingId);
      const circleCount = following.filter((id) => followers.includes(id)).length;
      const isFollowing = Boolean(viewerUserId && followers.includes(viewerUserId));
      const isFollower = Boolean(viewerUserId && following.includes(viewerUserId));
      return {
        id: u.id,
        fullName: u.fullName || "NIGHTLIFEZ Member",
        bio: store.userBios.get(u.id) ?? "",
        preferredCitySlug: u.preferredCitySlug,
        favoriteCategories: u.favoriteCategories,
        followerCount: followers.length,
        followingCount: following.length,
        circleCount,
        isFollowing,
        isFollower,
        isCircle: isFollowing && isFollower,
        hostedCount: store.events.filter((e) => e.organizationId && store.roleAssignments.some((ra) => ra.userId === u.id && ra.organizationId === e.organizationId)).length,
        attendedCount: store.eventRsvps.filter((r) => r.userId === u.id && r.status === "CHECKED_IN").length,
        upcomingCount: store.eventRsvps.filter((r) => r.userId === u.id && r.status === "CONFIRMED").length + store.bookings.filter((b) => b.userId === u.id && (b.status === "CONFIRMED" || b.status === "CONFIRMED_DEMO")).length
      };
    });
  }
  await ensureSocialTables();
  const uRes = await pool.query(
    `SELECT id, full_name, COALESCE(bio, '') AS bio, preferred_city_slug, favorite_categories_json
     FROM users WHERE status = 'ACTIVE' ORDER BY created_at DESC LIMIT 30`
  );
  const fRes = await pool.query("SELECT follower_id, following_id FROM user_follows");
  const rsvpRes = await pool.query("SELECT user_id, status, COUNT(*)::int AS cnt FROM event_rsvps WHERE user_id IS NOT NULL GROUP BY user_id, status");
  const bkRes = await pool.query("SELECT user_id, COUNT(*)::int AS cnt FROM bookings WHERE user_id IS NOT NULL AND status IN ('CONFIRMED','CONFIRMED_DEMO') GROUP BY user_id");

  return uRes.rows.map((u) => {
    const uid = String(u.id);
    const followers = fRes.rows.filter((f) => String(f.following_id) === uid).map((f) => String(f.follower_id));
    const following = fRes.rows.filter((f) => String(f.follower_id) === uid).map((f) => String(f.following_id));
    const circleCount = following.filter((id) => followers.includes(id)).length;
    const isFollowing = Boolean(viewerUserId && followers.includes(viewerUserId));
    const isFollower = Boolean(viewerUserId && following.includes(viewerUserId));
    const attended = rsvpRes.rows.filter((r) => String(r.user_id) === uid && String(r.status) === "CHECKED_IN").reduce((a, b) => a + Number(b.cnt), 0);
    const upcomingRsvp = rsvpRes.rows.filter((r) => String(r.user_id) === uid && String(r.status) === "CONFIRMED").reduce((a, b) => a + Number(b.cnt), 0);
    const upcomingBk = bkRes.rows.filter((b) => String(b.user_id) === uid).reduce((a, b) => a + Number(b.cnt), 0);
    return {
      id: uid,
      fullName: String(u.full_name || "NIGHTLIFEZ Member"),
      bio: String(u.bio || ""),
      preferredCitySlug: String(u.preferred_city_slug || "bengaluru"),
      favoriteCategories: Array.isArray(u.favorite_categories_json) ? u.favorite_categories_json.map(String) : [],
      followerCount: followers.length,
      followingCount: following.length,
      circleCount,
      isFollowing,
      isFollower,
      isCircle: isFollowing && isFollower,
      hostedCount: 0,
      attendedCount: attended,
      upcomingCount: upcomingRsvp + upcomingBk
    };
  });
}

export async function getSocialMemberProfile(targetUserId: string, viewerUserId: string | null): Promise<SocialMemberCard | null> {
  const all = await listSocialDirectory(viewerUserId);
  return all.find((m) => m.id === targetUserId) ?? null;
}

export async function updateUserBio(userId: string, bio: string): Promise<string> {
  const clean = bio.trim().slice(0, 240);
  const pool = getPool();
  if (!pool) {
    getMemoryStore().userBios.set(userId, clean);
    return clean;
  }
  await ensureSocialTables();
  await pool.query("UPDATE users SET bio = $1 WHERE id = $2", [clean, userId]);
  return clean;
}
