import crypto from "node:crypto";
import {
  createRsvpSchema,
  type EventRsvpRecord,
  type RsvpStatus
} from "@nightlifez/shared";
import { signQrPayload } from "./auth.ts";
import { recordAuditLog } from "./authStore.ts";
import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import { getPool } from "./db.ts";
import { getMemoryStore } from "./memoryStore.ts";
import { getEventDetail } from "./repository.ts";

function mapRsvpRow(r: Record<string, unknown>): EventRsvpRecord {
  return {
    id: String(r.id),
    referenceCode: String(r.reference_code),
    eventId: String(r.event_id),
    eventSlug: r.event_slug ? String(r.event_slug) : undefined,
    eventTitle: r.event_title ? String(r.event_title) : undefined,
    dateLabel: r.date_label ? String(r.date_label) : undefined,
    venueName: r.venue_name ? String(r.venue_name) : undefined,
    organizationId: r.organization_id ? String(r.organization_id) : null,
    userId: r.user_id ? String(r.user_id) : null,
    phone: String(r.phone),
    guestName: r.guest_name ? String(r.guest_name) : null,
    guestEmail: r.guest_email ? String(r.guest_email) : null,
    guestCount: Number(r.guest_count),
    status: String(r.status) as RsvpStatus,
    passCode: String(r.pass_code),
    qrToken: String(r.qr_token),
    checkedInAt: r.checked_in_at ? new Date(String(r.checked_in_at)).toISOString() : null,
    checkedInBy: r.checked_in_by ? String(r.checked_in_by) : null,
    cancelledAt: r.cancelled_at ? new Date(String(r.cancelled_at)).toISOString() : null,
    promotedAt: r.promoted_at ? new Date(String(r.promoted_at)).toISOString() : null,
    createdAt: new Date(String(r.created_at)).toISOString()
  };
}

export async function getEventRsvpAvailability(eventId: string): Promise<{
  rsvpEnabled: boolean;
  rsvpCapacity: number | null;
  rsvpMaxGuests: number;
  confirmedGuests: number;
  waitlistedGuests: number;
  checkedInGuests: number;
  remainingSpots: number | null;
}> {
  const detail = await getEventDetail(eventId, { includeNonPublished: true });
  const evt = detail?.event;
  const rsvpEnabled = Boolean(evt?.rsvpEnabled);
  const rsvpCapacity = evt?.rsvpCapacity ?? null;
  const rsvpMaxGuests = evt?.rsvpMaxGuests ?? 2;

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const list = store.eventRsvps.filter((r) => r.eventId === eventId);
    const confirmedGuests = list
      .filter((r) => r.status === "CONFIRMED" || r.status === "CHECKED_IN")
      .reduce((s, r) => s + r.guestCount, 0);
    const waitlistedGuests = list
      .filter((r) => r.status === "WAITLISTED")
      .reduce((s, r) => s + r.guestCount, 0);
    const checkedInGuests = list
      .filter((r) => r.status === "CHECKED_IN")
      .reduce((s, r) => s + r.guestCount, 0);
    return {
      rsvpEnabled,
      rsvpCapacity,
      rsvpMaxGuests,
      confirmedGuests,
      waitlistedGuests,
      checkedInGuests,
      remainingSpots: rsvpCapacity !== null ? Math.max(0, rsvpCapacity - confirmedGuests) : null
    };
  }

  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    `SELECT
       COALESCE(SUM(guest_count) FILTER (WHERE status IN ('CONFIRMED', 'CHECKED_IN')), 0)::int AS confirmed_guests,
       COALESCE(SUM(guest_count) FILTER (WHERE status = 'WAITLISTED'), 0)::int AS waitlisted_guests,
       COALESCE(SUM(guest_count) FILTER (WHERE status = 'CHECKED_IN'), 0)::int AS checked_in_guests
     FROM event_rsvps WHERE event_id = $1`,
    [eventId]
  );
  const row = res.rows[0] ?? {};
  const confirmedGuests = Number(row.confirmed_guests ?? 0);
  return {
    rsvpEnabled,
    rsvpCapacity,
    rsvpMaxGuests,
    confirmedGuests,
    waitlistedGuests: Number(row.waitlisted_guests ?? 0),
    checkedInGuests: Number(row.checked_in_guests ?? 0),
    remainingSpots: rsvpCapacity !== null ? Math.max(0, rsvpCapacity - confirmedGuests) : null
  };
}

export async function createEventRsvp(
  rawInput: unknown,
  actor: { userId: string; phone: string; fullName?: string | null; email?: string | null }
): Promise<EventRsvpRecord> {
  const input = createRsvpSchema.parse(rawInput);
  const detail = await getEventDetail(input.eventSlug);
  if (!detail) throw new Error("Event not found.");
  const { event } = detail;

  if ((event.lifecycleStatus ?? "PUBLISHED") !== "PUBLISHED") {
    throw new Error("Event is not open for RSVPs.");
  }

  // Free RSVP is allowed on RSVP-enabled events or events with a ₹0 tier
  const hasFreeTier = event.tiers.some((t) => t.priceInr === 0);
  if (!event.rsvpEnabled && !hasFreeTier) {
    throw new Error("Free RSVP is not enabled for this event.");
  }

  const maxGuests = event.rsvpMaxGuests ?? 2;
  if (input.guestCount > maxGuests) {
    throw new Error(`Maximum ${maxGuests} guest(s) per RSVP.`);
  }

  const rsvpId = `rsv_${crypto.randomUUID().slice(0, 12)}`;
  const refCode = `NLZ-RS-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const passCode = `NLZ-RSVP-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const qrToken = signQrPayload(rsvpId, event.id, passCode);
  const nowIso = new Date().toISOString();
  const guestName = input.guestName?.trim() || actor.fullName || null;
  const guestEmail = input.guestEmail?.trim().toLowerCase() || actor.email || null;
  const capacity = event.rsvpCapacity ?? null;

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const dup = store.eventRsvps.find(
      (r) =>
        r.eventId === event.id &&
        r.phone === actor.phone &&
        (r.status === "CONFIRMED" || r.status === "WAITLISTED" || r.status === "CHECKED_IN")
    );
    if (dup) {
      throw new Error("You already have an active RSVP or waitlist entry for this event.");
    }
    const used = store.eventRsvps
      .filter((r) => r.eventId === event.id && (r.status === "CONFIRMED" || r.status === "CHECKED_IN"))
      .reduce((s, r) => s + r.guestCount, 0);
    const status: RsvpStatus = capacity !== null && used + input.guestCount > capacity ? "WAITLISTED" : "CONFIRMED";
    const record: EventRsvpRecord = {
      id: rsvpId,
      referenceCode: refCode,
      eventId: event.id,
      eventSlug: event.slug,
      eventTitle: event.title,
      dateLabel: event.dateLabel,
      venueName: event.venueName,
      organizationId: event.organizationId ?? null,
      userId: actor.userId,
      phone: actor.phone,
      guestName,
      guestEmail,
      guestCount: input.guestCount,
      status,
      passCode,
      qrToken,
      checkedInAt: null,
      checkedInBy: null,
      cancelledAt: null,
      promotedAt: null,
      createdAt: nowIso
    };
    store.eventRsvps.unshift(record);
    return record;
  }

  await ensureSchemaBootstrapped(pool);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`rsvp:${event.id}`]);

    const evtRow = await client.query(
      "SELECT rsvp_capacity, rsvp_enabled FROM events WHERE id = $1 LIMIT 1",
      [event.id]
    );
    const dbCapacity = evtRow.rows[0]?.rsvp_capacity !== null && evtRow.rows[0]?.rsvp_capacity !== undefined
      ? Number(evtRow.rows[0].rsvp_capacity)
      : capacity;

    const dupRes = await client.query(
      `SELECT id FROM event_rsvps
       WHERE event_id = $1 AND phone = $2 AND status IN ('CONFIRMED', 'WAITLISTED', 'CHECKED_IN')
       LIMIT 1`,
      [event.id, actor.phone]
    );
    if ((dupRes.rowCount ?? 0) > 0) {
      throw new Error("You already have an active RSVP or waitlist entry for this event.");
    }

    const capRes = await client.query(
      `SELECT COALESCE(SUM(guest_count), 0)::int AS used
       FROM event_rsvps
       WHERE event_id = $1 AND status IN ('CONFIRMED', 'CHECKED_IN')`,
      [event.id]
    );
    const used = Number(capRes.rows[0]?.used ?? 0);
    const status: RsvpStatus = dbCapacity !== null && used + input.guestCount > dbCapacity ? "WAITLISTED" : "CONFIRMED";

    const ins = await client.query(
      `INSERT INTO event_rsvps (
         id, reference_code, event_id, organization_id, user_id, phone,
         guest_name, guest_email, guest_count, status, pass_code, qr_token, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
       RETURNING *`,
      [
        rsvpId,
        refCode,
        event.id,
        event.organizationId ?? null,
        actor.userId,
        actor.phone,
        guestName,
        guestEmail,
        input.guestCount,
        status,
        passCode,
        qrToken,
        nowIso
      ]
    );
    await client.query("COMMIT");
    return {
      ...mapRsvpRow(ins.rows[0]),
      eventSlug: event.slug,
      eventTitle: event.title,
      dateLabel: event.dateLabel,
      venueName: event.venueName
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    const pgCode = (err as { code?: string })?.code;
    if (pgCode === "23505") {
      throw new Error("You already have an active RSVP or waitlist entry for this event.");
    }
    throw err;
  } finally {
    client.release();
  }
}

export async function cancelEventRsvp(
  rsvpId: string,
  actor: { userId: string; phone?: string | null; isOrganiserAuthorized?: boolean; email?: string | null }
): Promise<{ cancelled: EventRsvpRecord; promoted: EventRsvpRecord[] }> {
  const nowIso = new Date().toISOString();
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const rsvp = store.eventRsvps.find((r) => r.id === rsvpId);
    if (!rsvp) throw new Error("RSVP not found.");
    const isOwner = rsvp.userId === actor.userId || (actor.phone && rsvp.phone === actor.phone);
    if (!isOwner && !actor.isOrganiserAuthorized) {
      throw new Error("Forbidden: cannot cancel another guest's RSVP.");
    }
    if (rsvp.status === "CANCELLED") throw new Error("RSVP is already cancelled.");
    if (rsvp.status === "CHECKED_IN") throw new Error("Checked-in RSVP cannot be cancelled.");
    const wasConfirmed = rsvp.status === "CONFIRMED";
    rsvp.status = "CANCELLED";
    rsvp.cancelledAt = nowIso;

    const promoted: EventRsvpRecord[] = [];
    if (wasConfirmed) {
      const evt = store.events.find((e) => e.id === rsvp.eventId);
      const cap = evt?.rsvpCapacity ?? null;
      let used = store.eventRsvps
        .filter((r) => r.eventId === rsvp.eventId && (r.status === "CONFIRMED" || r.status === "CHECKED_IN"))
        .reduce((s, r) => s + r.guestCount, 0);
      const waitlist = store.eventRsvps
        .filter((r) => r.eventId === rsvp.eventId && r.status === "WAITLISTED")
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      for (const w of waitlist) {
        if (cap === null || used + w.guestCount <= cap) {
          w.status = "CONFIRMED";
          w.promotedAt = nowIso;
          used += w.guestCount;
          promoted.push(w);
        }
      }
    }
    return { cancelled: rsvp, promoted };
  }

  await ensureSchemaBootstrapped(pool);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const rRes = await client.query("SELECT * FROM event_rsvps WHERE id = $1 FOR UPDATE", [rsvpId]);
    if (rRes.rowCount === 0) throw new Error("RSVP not found.");
    const row = rRes.rows[0];
    const eventId = String(row.event_id);
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`rsvp:${eventId}`]);

    const isOwner =
      String(row.user_id ?? "") === actor.userId ||
      (actor.phone && String(row.phone) === actor.phone);
    if (!isOwner && !actor.isOrganiserAuthorized) {
      throw new Error("Forbidden: cannot cancel another guest's RSVP.");
    }
    const prevStatus = String(row.status);
    if (prevStatus === "CANCELLED") throw new Error("RSVP is already cancelled.");
    if (prevStatus === "CHECKED_IN") throw new Error("Checked-in RSVP cannot be cancelled.");

    const upd = await client.query(
      `UPDATE event_rsvps SET status = 'CANCELLED', cancelled_at = NOW() WHERE id = $1 RETURNING *`,
      [rsvpId]
    );
    const cancelled = mapRsvpRow(upd.rows[0]);
    const promoted: EventRsvpRecord[] = [];

    if (prevStatus === "CONFIRMED") {
      const evtRes = await client.query("SELECT rsvp_capacity FROM events WHERE id = $1 LIMIT 1", [eventId]);
      const cap = evtRes.rows[0]?.rsvp_capacity !== null && evtRes.rows[0]?.rsvp_capacity !== undefined
        ? Number(evtRes.rows[0].rsvp_capacity)
        : null;
      const usedRes = await client.query(
        `SELECT COALESCE(SUM(guest_count), 0)::int AS used FROM event_rsvps
         WHERE event_id = $1 AND status IN ('CONFIRMED', 'CHECKED_IN')`,
        [eventId]
      );
      let used = Number(usedRes.rows[0]?.used ?? 0);
      const waitRes = await client.query(
        `SELECT * FROM event_rsvps WHERE event_id = $1 AND status = 'WAITLISTED'
         ORDER BY created_at ASC FOR UPDATE`,
        [eventId]
      );
      for (const w of waitRes.rows) {
        const gCount = Number(w.guest_count);
        if (cap === null || used + gCount <= cap) {
          const pUpd = await client.query(
            `UPDATE event_rsvps SET status = 'CONFIRMED', promoted_at = NOW() WHERE id = $1 RETURNING *`,
            [String(w.id)]
          );
          promoted.push(mapRsvpRow(pUpd.rows[0]));
          used += gCount;
        }
      }
    }

    await client.query("COMMIT");
    await recordAuditLog({
      actorUserId: actor.userId,
      actorEmail: actor.email ?? actor.phone ?? null,
      actorRole: actor.isOrganiserAuthorized ? "organiser" : "attendee",
      action: "RSVP_CANCELLED",
      targetType: "event_rsvp",
      targetId: rsvpId,
      afterJson: { promotedCount: promoted.length }
    });
    return { cancelled, promoted };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function listUserRsvps(params: { userId: string; phone?: string | null }): Promise<EventRsvpRecord[]> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    return store.eventRsvps
      .filter((r) => r.userId === params.userId || (params.phone && r.phone === params.phone))
      .map((r) => {
        const evt = store.events.find((e) => e.id === r.eventId);
        return {
          ...r,
          eventSlug: r.eventSlug ?? evt?.slug,
          eventTitle: r.eventTitle ?? evt?.title,
          dateLabel: r.dateLabel ?? evt?.dateLabel,
          venueName: r.venueName ?? evt?.venueName
        };
      });
  }
  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    `SELECT r.*, e.slug AS event_slug, e.title AS event_title, e.date_label, e.venue_name
     FROM event_rsvps r
     JOIN events e ON e.id = r.event_id
     WHERE r.user_id = $1 OR ($2::text IS NOT NULL AND r.phone = $2)
     ORDER BY r.created_at DESC`,
    [params.userId, params.phone ?? null]
  );
  return res.rows.map(mapRsvpRow);
}

export async function listEventRsvps(filters: { eventId?: string; organizationId?: string }): Promise<EventRsvpRecord[]> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    return store.eventRsvps.filter(
      (r) =>
        (!filters.eventId || r.eventId === filters.eventId) &&
        (!filters.organizationId || r.organizationId === filters.organizationId)
    );
  }
  await ensureSchemaBootstrapped(pool);
  const clauses: string[] = [];
  const params: unknown[] = [];
  if (filters.eventId) {
    params.push(filters.eventId);
    clauses.push(`r.event_id = $${params.length}`);
  }
  if (filters.organizationId) {
    params.push(filters.organizationId);
    clauses.push(`r.organization_id = $${params.length}`);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const res = await pool.query(
    `SELECT r.*, e.slug AS event_slug, e.title AS event_title, e.date_label, e.venue_name
     FROM event_rsvps r
     JOIN events e ON e.id = r.event_id
     ${where}
     ORDER BY r.created_at DESC LIMIT 1000`,
    params
  );
  return res.rows.map(mapRsvpRow);
}
