import crypto from "node:crypto";
import {
  buildUpiPaymentUri,
  type MembershipPlan,
  type MembershipRecord,
  type TripBookingRecord,
  type TripListing,
  type TripPickupPoint
} from "@nightlifez/shared";
import { getPool } from "./db.ts";
import { getMemoryStore } from "./memoryStore.ts";
import { getOrganiserPaymentProfile } from "./organiserPaymentService.ts";
import { recordAuditLog } from "./authStore.ts";

function makeRef(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
}

function makeSlug(title: string): string {
  const base = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  return `${base || "listing"}-${crypto.randomBytes(2).toString("hex")}`;
}

export {
  createPromoter,
  listOrganiserPromoters,
  recordPromoterPayout
} from "./growthEngineService.ts";

// ============================================================================
// 2. TRIPS, PICKUP POINTS, BOARDING MANIFESTS & OUTSTANDING BALANCES
// ============================================================================

function mapTripRow(r: Record<string, unknown>): TripListing {
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    organizationName: r.org_name ? String(r.org_name) : undefined,
    slug: String(r.slug),
    title: String(r.title),
    destination: String(r.destination),
    citySlug: String(r.city_slug),
    departureLabel: String(r.departure_label),
    returnLabel: String(r.return_label),
    priceInr: Number(r.price_inr),
    advanceInr: Number(r.advance_inr),
    totalSeats: Number(r.total_seats),
    remainingSeats: Number(r.remaining_seats),
    pickupPoints: Array.isArray(r.pickup_points_json) ? (r.pickup_points_json as TripPickupPoint[]) : [],
    summary: String(r.summary),
    lifecycleStatus: String(r.lifecycle_status) as TripListing["lifecycleStatus"],
    createdAt: new Date(String(r.created_at)).toISOString()
  };
}

function mapTripBookingRow(r: Record<string, unknown>): TripBookingRecord {
  return {
    id: String(r.id),
    tripId: String(r.trip_id),
    tripTitle: r.trip_title ? String(r.trip_title) : undefined,
    organizationId: String(r.organization_id),
    referenceCode: String(r.reference_code),
    travellerName: String(r.traveller_name),
    travellerEmail: String(r.traveller_email),
    travellerPhone: String(r.traveller_phone),
    pickupPointId: String(r.pickup_point_id),
    pickupPointLabel: String(r.pickup_point_label),
    seats: Number(r.seats),
    totalInr: Number(r.total_inr),
    advanceInr: Number(r.advance_inr),
    paidInr: Number(r.paid_inr),
    balanceInr: Number(r.balance_inr),
    approvalStatus: String(r.approval_status) as TripBookingRecord["approvalStatus"],
    paymentStatus: String(r.payment_status) as TripBookingRecord["paymentStatus"],
    upiTxRef: r.upi_tx_ref ? String(r.upi_tx_ref) : null,
    boarded: Boolean(r.boarded),
    boardedAt: r.boarded_at ? new Date(String(r.boarded_at)).toISOString() : null,
    createdAt: new Date(String(r.created_at)).toISOString()
  };
}

export async function listPublishedTrips(city?: string): Promise<TripListing[]> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    return store.trips
      .filter((t) => t.lifecycleStatus === "PUBLISHED" && (!city || city === "all" || t.citySlug === city))
      .map((t) => ({
        ...t,
        organizationName: store.organizations.find((o) => o.id === t.organizationId)?.name
      }));
  }
  const res = await pool.query(
    `SELECT t.*, o.name AS org_name FROM trips t
     LEFT JOIN organizations o ON o.id = t.organization_id
     WHERE t.lifecycle_status = 'PUBLISHED'
       AND ($1::text IS NULL OR $1 = 'all' OR t.city_slug = $1)
     ORDER BY t.created_at DESC`,
    [city ?? null]
  );
  return res.rows.map(mapTripRow);
}

export async function listOrganiserTrips(organizationId: string): Promise<{
  trips: TripListing[];
  bookings: TripBookingRecord[];
}> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const trips = store.trips.filter((t) => t.organizationId === organizationId);
    const bookings = store.tripBookings
      .filter((b) => b.organizationId === organizationId)
      .map((b) => ({
        ...b,
        tripTitle: trips.find((t) => t.id === b.tripId)?.title
      }));
    return { trips, bookings };
  }
  const [tripsRes, bookRes] = await Promise.all([
    pool.query(`SELECT * FROM trips WHERE organization_id = $1 ORDER BY created_at DESC`, [organizationId]),
    pool.query(
      `SELECT tb.*, t.title AS trip_title FROM trip_bookings tb
       JOIN trips t ON t.id = tb.trip_id
       WHERE tb.organization_id = $1 ORDER BY tb.created_at DESC`,
      [organizationId]
    )
  ]);
  return {
    trips: tripsRes.rows.map(mapTripRow),
    bookings: bookRes.rows.map(mapTripBookingRow)
  };
}

export async function createTripListing(
  input: {
    organizationId: string;
    title: string;
    destination: string;
    citySlug: string;
    departureLabel: string;
    returnLabel: string;
    priceInr: number;
    advanceInr: number;
    totalSeats: number;
    pickupPoints: TripPickupPoint[];
    summary: string;
  },
  actor: { id: string; email: string | null; role: string }
): Promise<TripListing> {
  if (input.advanceInr > input.priceInr) {
    throw new Error("Advance amount cannot exceed total trip price.");
  }
  if (input.pickupPoints.length === 0) {
    throw new Error("At least one pickup point is required.");
  }
  const trip: TripListing = {
    id: `trp_${crypto.randomUUID().slice(0, 10)}`,
    organizationId: input.organizationId,
    slug: makeSlug(input.title),
    title: input.title.trim(),
    destination: input.destination.trim(),
    citySlug: input.citySlug,
    departureLabel: input.departureLabel.trim(),
    returnLabel: input.returnLabel.trim(),
    priceInr: input.priceInr,
    advanceInr: input.advanceInr,
    totalSeats: input.totalSeats,
    remainingSeats: input.totalSeats,
    pickupPoints: input.pickupPoints,
    summary: input.summary.trim(),
    lifecycleStatus: "PUBLISHED",
    createdAt: new Date().toISOString()
  };

  const pool = getPool();
  if (!pool) {
    getMemoryStore().trips.unshift(trip);
  } else {
    await pool.query(
      `INSERT INTO trips (id, organization_id, slug, title, destination, city_slug, departure_label, return_label, price_inr, advance_inr, total_seats, remaining_seats, pickup_points_json, summary, lifecycle_status, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,'PUBLISHED',$15)`,
      [
        trip.id,
        trip.organizationId,
        trip.slug,
        trip.title,
        trip.destination,
        trip.citySlug,
        trip.departureLabel,
        trip.returnLabel,
        trip.priceInr,
        trip.advanceInr,
        trip.totalSeats,
        trip.remainingSeats,
        JSON.stringify(trip.pickupPoints),
        trip.summary,
        trip.createdAt
      ]
    );
  }

  await recordAuditLog({
    actorUserId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: "TRIP_CREATED",
    targetType: "trip",
    targetId: trip.id,
    afterJson: { title: trip.title, destination: trip.destination }
  });
  return trip;
}

export async function createTripBookingRequest(input: {
  tripSlug: string;
  travellerName: string;
  travellerEmail: string;
  travellerPhone: string;
  pickupPointId: string;
  seats: number;
}): Promise<{ booking: TripBookingRecord; upiUri: string | null; payeeName: string | null; upiId: string | null }> {
  const pool = getPool();
  let trip: TripListing | null = null;
  if (!pool) {
    trip = getMemoryStore().trips.find((t) => t.slug === input.tripSlug && t.lifecycleStatus === "PUBLISHED") ?? null;
  } else {
    const res = await pool.query(`SELECT * FROM trips WHERE slug = $1 AND lifecycle_status = 'PUBLISHED'`, [input.tripSlug]);
    if (res.rowCount && res.rowCount > 0) trip = mapTripRow(res.rows[0]);
  }
  if (!trip) throw new Error("Trip not found.");
  if (input.seats < 1 || input.seats > trip.remainingSeats) {
    throw new Error("Insufficient seats available.");
  }
  const pickup = trip.pickupPoints.find((p) => p.id === input.pickupPointId) ?? trip.pickupPoints[0];
  if (!pickup) throw new Error("Invalid pickup point.");

  const totalInr = trip.priceInr * input.seats;
  const advanceInr = trip.advanceInr * input.seats;
  const ref = makeRef("TRP");

  // Build (and validate) the UPI request before persisting, so an invalid organiser
  // UPI configuration never leaves an orphaned pending trip booking behind.
  const profile = await getOrganiserPaymentProfile(trip.organizationId);
  const upiUri =
    profile.upiEnabled && profile.upiId && profile.payeeDisplayName && advanceInr > 0
      ? buildUpiPaymentUri({
          upiId: profile.upiId,
          payeeName: profile.payeeDisplayName,
          amountInr: advanceInr,
          referenceCode: ref
        })
      : null;

  const booking: TripBookingRecord = {
    id: `trpb_${crypto.randomUUID().slice(0, 10)}`,
    tripId: trip.id,
    tripTitle: trip.title,
    organizationId: trip.organizationId,
    referenceCode: ref,
    travellerName: input.travellerName.trim(),
    travellerEmail: input.travellerEmail.trim().toLowerCase(),
    travellerPhone: input.travellerPhone.trim(),
    pickupPointId: pickup.id,
    pickupPointLabel: `${pickup.label} (${pickup.timeLabel})`,
    seats: input.seats,
    totalInr,
    advanceInr,
    paidInr: 0,
    balanceInr: totalInr,
    approvalStatus: "PENDING_APPROVAL",
    paymentStatus: "PENDING",
    upiTxRef: null,
    boarded: false,
    boardedAt: null,
    createdAt: new Date().toISOString()
  };

  if (!pool) {
    const store = getMemoryStore();
    const t = store.trips.find((x) => x.id === trip!.id)!;
    t.remainingSeats -= input.seats;
    store.tripBookings.unshift(booking);
  } else {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const upd = await client.query(
        `UPDATE trips SET remaining_seats = remaining_seats - $2 WHERE id = $1 AND remaining_seats >= $2 RETURNING remaining_seats`,
        [trip.id, input.seats]
      );
      if (upd.rowCount === 0) throw new Error("Insufficient seats available.");
      await client.query(
        `INSERT INTO trip_bookings (id, trip_id, organization_id, reference_code, traveller_name, traveller_email, traveller_phone, pickup_point_id, pickup_point_label, seats, total_inr, advance_inr, paid_inr, balance_inr, approval_status, payment_status, boarded, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,0,$11,'PENDING_APPROVAL','PENDING',FALSE,$13)`,
        [
          booking.id,
          booking.tripId,
          booking.organizationId,
          booking.referenceCode,
          booking.travellerName,
          booking.travellerEmail,
          booking.travellerPhone,
          booking.pickupPointId,
          booking.pickupPointLabel,
          booking.seats,
          booking.totalInr,
          booking.advanceInr,
          booking.createdAt
        ]
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }

  return {
    booking,
    upiUri,
    payeeName: profile.payeeDisplayName,
    upiId: profile.upiId
  };
}

export async function submitTripAdvanceUpiClaim(referenceCode: string, upiTxRef: string): Promise<TripBookingRecord> {
  const ref = upiTxRef.trim();
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(ref)) throw new Error("Enter a valid 6–64 character alphanumeric UPI transaction reference / UTR.");
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const b = store.tripBookings.find((x) => x.referenceCode === referenceCode);
    if (!b) throw new Error("Trip booking not found.");
    const dup = store.tripBookings.find((x) => x.id !== b.id && x.upiTxRef?.toLowerCase() === ref.toLowerCase() && x.paymentStatus !== "REJECTED");
    if (dup) throw new Error("Duplicate UTR: this UPI transaction reference is already used.");
    b.upiTxRef = ref;
    b.paymentStatus = "AWAITING_VERIFICATION";
    return b;
  }
  const dupRes = await pool.query(
    `SELECT id FROM trip_bookings WHERE reference_code <> $1 AND LOWER(upi_tx_ref) = LOWER($2) AND payment_status <> 'REJECTED' LIMIT 1`,
    [referenceCode, ref]
  );
  if ((dupRes.rowCount ?? 0) > 0) throw new Error("Duplicate UTR: this UPI transaction reference is already used.");
  const res = await pool.query(
    `UPDATE trip_bookings SET upi_tx_ref = $2, payment_status = 'AWAITING_VERIFICATION'
     WHERE reference_code = $1 RETURNING *`,
    [referenceCode, ref]
  );
  if (res.rowCount === 0) throw new Error("Trip booking not found.");
  return mapTripBookingRow(res.rows[0]);
}

export async function updateTripBookingByOrganiser(
  input: {
    bookingId: string;
    organizationId: string;
    action: "APPROVE_TRAVELLER" | "REJECT_TRAVELLER" | "VERIFY_ADVANCE" | "REJECT_ADVANCE" | "MARK_BOARDED" | "COLLECT_BALANCE";
    amountInr?: number;
  },
  actor: { id: string; email: string | null; role: string }
): Promise<TripBookingRecord> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const b = store.tripBookings.find((x) => x.id === input.bookingId && x.organizationId === input.organizationId);
    if (!b) throw new Error("Trip booking not found.");
    if (input.action === "APPROVE_TRAVELLER") b.approvalStatus = "APPROVED";
    if (input.action === "REJECT_TRAVELLER") {
      b.approvalStatus = "REJECTED";
      b.paymentStatus = "REJECTED";
      const t = store.trips.find((x) => x.id === b.tripId);
      if (t) t.remainingSeats += b.seats;
    }
    if (input.action === "VERIFY_ADVANCE") {
      b.approvalStatus = "APPROVED";
      b.paidInr = b.advanceInr;
      b.balanceInr = Math.max(0, b.totalInr - b.paidInr);
      b.paymentStatus = b.balanceInr === 0 ? "FULLY_PAID" : "ADVANCE_PAID";
    }
    if (input.action === "REJECT_ADVANCE") {
      b.paymentStatus = "REJECTED";
    }
    if (input.action === "MARK_BOARDED") {
      b.boarded = true;
      b.boardedAt = new Date().toISOString();
    }
    if (input.action === "COLLECT_BALANCE") {
      const add = input.amountInr ?? b.balanceInr;
      b.paidInr = Math.min(b.totalInr, b.paidInr + add);
      b.balanceInr = Math.max(0, b.totalInr - b.paidInr);
      b.paymentStatus = b.balanceInr === 0 ? "FULLY_PAID" : "ADVANCE_PAID";
    }
    return b;
  }

  let res;
  if (input.action === "APPROVE_TRAVELLER") {
    res = await pool.query(
      `UPDATE trip_bookings SET approval_status = 'APPROVED' WHERE id = $1 AND organization_id = $2 RETURNING *`,
      [input.bookingId, input.organizationId]
    );
  } else if (input.action === "REJECT_TRAVELLER") {
    res = await pool.query(
      `UPDATE trip_bookings SET approval_status = 'REJECTED', payment_status = 'REJECTED' WHERE id = $1 AND organization_id = $2 RETURNING *`,
      [input.bookingId, input.organizationId]
    );
    if (res.rowCount && res.rowCount > 0) {
      await pool.query(`UPDATE trips SET remaining_seats = remaining_seats + $2 WHERE id = $1`, [
        res.rows[0].trip_id,
        res.rows[0].seats
      ]);
    }
  } else if (input.action === "VERIFY_ADVANCE") {
    res = await pool.query(
      `UPDATE trip_bookings
       SET approval_status = 'APPROVED',
           paid_inr = advance_inr,
           balance_inr = GREATEST(0, total_inr - advance_inr),
           payment_status = CASE WHEN total_inr - advance_inr <= 0 THEN 'FULLY_PAID' ELSE 'ADVANCE_PAID' END
       WHERE id = $1 AND organization_id = $2 RETURNING *`,
      [input.bookingId, input.organizationId]
    );
  } else if (input.action === "REJECT_ADVANCE") {
    res = await pool.query(
      `UPDATE trip_bookings SET payment_status = 'REJECTED' WHERE id = $1 AND organization_id = $2 RETURNING *`,
      [input.bookingId, input.organizationId]
    );
  } else if (input.action === "MARK_BOARDED") {
    res = await pool.query(
      `UPDATE trip_bookings SET boarded = TRUE, boarded_at = NOW() WHERE id = $1 AND organization_id = $2 RETURNING *`,
      [input.bookingId, input.organizationId]
    );
  } else {
    res = await pool.query(
      `UPDATE trip_bookings
       SET paid_inr = LEAST(total_inr, paid_inr + COALESCE($3, balance_inr)),
           balance_inr = GREATEST(0, total_inr - LEAST(total_inr, paid_inr + COALESCE($3, balance_inr))),
           payment_status = CASE WHEN total_inr - LEAST(total_inr, paid_inr + COALESCE($3, balance_inr)) <= 0 THEN 'FULLY_PAID' ELSE 'ADVANCE_PAID' END
       WHERE id = $1 AND organization_id = $2 RETURNING *`,
      [input.bookingId, input.organizationId, input.amountInr ?? null]
    );
  }
  if (!res || res.rowCount === 0) throw new Error("Trip booking not found.");
  await recordAuditLog({
    actorUserId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: `TRIP_${input.action}`,
    targetType: "trip_booking",
    targetId: input.bookingId
  });
  return mapTripBookingRow(res.rows[0]);
}

// ============================================================================
// 3. EXCLUSIVE ACCESS (MEMBERSHIPS), MULTI-LINK DESTINATIONS & PASS WALLET
// ============================================================================

import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import {
  membershipAccessLinkInputSchema,
  membershipPlanInputSchema,
  type ExclusiveAccessLinkPlatform,
  type MembershipAccessLink
} from "@nightlifez/shared";
import { isDemoMode, isProductionRuntime } from "./runtimeEnv.ts";
import { recordOpsEvent } from "./opsService.ts";

function mapAccessLinkRow(r: Record<string, unknown>): MembershipAccessLink {
  return {
    id: String(r.id),
    planId: String(r.plan_id),
    organizationId: String(r.organization_id),
    platform: String(r.platform) as ExclusiveAccessLinkPlatform,
    label: String(r.label),
    inviteUrl: String(r.invite_url),
    isActive: Boolean(r.is_active),
    rotatedAt: r.rotated_at ? new Date(String(r.rotated_at)).toISOString() : null,
    createdAt: new Date(String(r.created_at)).toISOString()
  };
}

function mapPlanRow(r: Record<string, unknown>, links: MembershipAccessLink[] = []): MembershipPlan {
  const status = (r.status ? String(r.status) : Boolean(r.is_active) ? "PUBLISHED" : "DRAFT") as
    | "DRAFT"
    | "PUBLISHED"
    | "ARCHIVED";
  return {
    id: String(r.id),
    organizationId: String(r.organization_id),
    organizationName: r.org_name ? String(r.org_name) : undefined,
    slug: String(r.slug),
    name: String(r.name),
    description: String(r.description),
    category: r.category ? String(r.category) : "Nightlife & Social",
    colourTag: r.colour_tag ? String(r.colour_tag) : "#5B3DF5",
    capacity: r.capacity !== null && r.capacity !== undefined ? Number(r.capacity) : null,
    status,
    priceInr: Number(r.price_inr),
    durationDays: Number(r.duration_days),
    perks: Array.isArray(r.perks_json) ? r.perks_json.map(String) : [],
    privateInviteUrl: String(r.private_invite_url),
    accessLinks: links,
    isActive: Boolean(r.is_active) && status === "PUBLISHED",
    createdAt: new Date(String(r.created_at)).toISOString()
  };
}

function mapMembershipRow(
  r: Record<string, unknown>,
  includeInvite = false,
  links: MembershipAccessLink[] = []
): MembershipRecord {
  const status = String(r.status) as MembershipRecord["status"];
  const expiresAt = r.expires_at ? new Date(String(r.expires_at)).toISOString() : null;
  const isExpired = expiresAt ? new Date(expiresAt).getTime() < Date.now() : false;
  const isRevoked = Boolean(r.revoked_at);
  const effectiveStatus: MembershipRecord["status"] =
    isRevoked ? "REJECTED" : status === "ACTIVE" && isExpired ? "EXPIRED" : status;
  const canUnlock = includeInvite && effectiveStatus === "ACTIVE" && !isRevoked;

  const activeLinks = canUnlock ? links.filter((l) => l.isActive) : [];
  const primaryInvite =
    canUnlock && (activeLinks[0]?.inviteUrl || r.private_invite_url)
      ? activeLinks[0]?.inviteUrl || String(r.private_invite_url)
      : null;

  return {
    id: String(r.id),
    planId: String(r.plan_id),
    planName: r.plan_name ? String(r.plan_name) : undefined,
    planCategory: r.plan_category ? String(r.plan_category) : undefined,
    planColourTag: r.plan_colour_tag ? String(r.plan_colour_tag) : undefined,
    organizationId: String(r.organization_id),
    userId: r.user_id ? String(r.user_id) : null,
    referenceCode: String(r.reference_code),
    passCode: r.pass_code ? String(r.pass_code) : null,
    memberName: String(r.member_name),
    memberEmail: String(r.member_email),
    memberPhone: String(r.member_phone),
    status: effectiveStatus,
    upiTxRef: r.upi_tx_ref ? String(r.upi_tx_ref) : null,
    startsAt: r.starts_at ? new Date(String(r.starts_at)).toISOString() : null,
    expiresAt,
    reminderSentAt: r.reminder_sent_at ? new Date(String(r.reminder_sent_at)).toISOString() : null,
    revokedAt: r.revoked_at ? new Date(String(r.revoked_at)).toISOString() : null,
    revokedReason: r.revoked_reason ? String(r.revoked_reason) : null,
    privateInviteUrl: primaryInvite,
    accessLinks: activeLinks,
    createdAt: new Date(String(r.created_at)).toISOString()
  };
}

export async function listActiveMembershipPlans(filters?: {
  category?: string;
  colourTag?: string;
}): Promise<Omit<MembershipPlan, "privateInviteUrl" | "accessLinks">[]> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    return store.membershipPlans
      .filter((p) => {
        const status = p.status ?? (p.isActive ? "PUBLISHED" : "DRAFT");
        if (!p.isActive || status !== "PUBLISHED") return false;
        if (filters?.category && filters.category !== "all" && (p.category ?? "") !== filters.category) return false;
        if (filters?.colourTag && filters.colourTag !== "all" && (p.colourTag ?? "").toLowerCase() !== filters.colourTag.toLowerCase()) return false;
        return true;
      })
      .map(({ privateInviteUrl: _hidden, accessLinks: _hiddenLinks, ...rest }) => {
        const prof = store.organiserPaymentProfiles.find((pp) => pp.organizationId === rest.organizationId);
        return {
          ...rest,
          organizationName: store.organizations.find((o) => o.id === rest.organizationId)?.name,
          directUpiConfigured: Boolean(prof?.upiEnabled && prof?.upiId && prof?.payeeDisplayName)
        };
      });
  }
  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    `SELECT mp.*, o.name AS org_name,
            COALESCE(opp.upi_enabled AND opp.upi_id IS NOT NULL AND opp.payee_display_name IS NOT NULL, FALSE) AS direct_upi_configured
     FROM membership_plans mp
     LEFT JOIN organizations o ON o.id = mp.organization_id
     LEFT JOIN organiser_payment_profiles opp ON opp.organization_id = mp.organization_id
     WHERE mp.is_active = TRUE AND COALESCE(mp.status, 'PUBLISHED') = 'PUBLISHED'
     ORDER BY mp.created_at DESC`
  );
  return res.rows
    .map((r) => {
      const { privateInviteUrl: _hidden, accessLinks: _hiddenLinks, ...rest } = mapPlanRow(r);
      return {
        ...rest,
        directUpiConfigured: Boolean(r.direct_upi_configured)
      };
    })
    .filter((p) => {
      if (filters?.category && filters.category !== "all" && (p.category ?? "") !== filters.category) return false;
      if (filters?.colourTag && filters.colourTag !== "all" && (p.colourTag ?? "").toLowerCase() !== filters.colourTag.toLowerCase()) return false;
      return true;
    });
}

export async function listOrganiserMemberships(organizationId: string): Promise<{
  plans: MembershipPlan[];
  members: MembershipRecord[];
}> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const plans = store.membershipPlans
      .filter((p) => p.organizationId === organizationId)
      .map((p) => ({
        ...p,
        accessLinks: store.membershipAccessLinks.filter((l) => l.planId === p.id)
      }));
    const members = store.memberships
      .filter((m) => m.organizationId === organizationId)
      .map((m) => {
        const plan = plans.find((p) => p.id === m.planId);
        const activeLinks =
          m.status === "ACTIVE" ? (plan?.accessLinks ?? []).filter((l) => l.isActive) : [];
        return {
          ...m,
          planName: plan?.name,
          planCategory: plan?.category,
          planColourTag: plan?.colourTag,
          accessLinks: activeLinks,
          privateInviteUrl: m.status === "ACTIVE" ? activeLinks[0]?.inviteUrl ?? plan?.privateInviteUrl ?? null : null
        };
      });
    return { plans, members };
  }
  await ensureSchemaBootstrapped(pool);
  const [plansRes, linksRes, memRes] = await Promise.all([
    pool.query(`SELECT * FROM membership_plans WHERE organization_id = $1 ORDER BY created_at DESC`, [organizationId]),
    pool.query(`SELECT * FROM membership_access_links WHERE organization_id = $1 ORDER BY created_at ASC`, [organizationId]),
    pool.query(
      `SELECT m.*, mp.name AS plan_name, mp.category AS plan_category, mp.colour_tag AS plan_colour_tag, mp.private_invite_url
       FROM memberships m
       JOIN membership_plans mp ON mp.id = m.plan_id
       WHERE m.organization_id = $1 ORDER BY m.created_at DESC`,
      [organizationId]
    )
  ]);
  const linksByPlan = new Map<string, MembershipAccessLink[]>();
  for (const row of linksRes.rows) {
    const l = mapAccessLinkRow(row);
    const arr = linksByPlan.get(l.planId) ?? [];
    arr.push(l);
    linksByPlan.set(l.planId, arr);
  }
  return {
    plans: plansRes.rows.map((r) => mapPlanRow(r, linksByPlan.get(String(r.id)) ?? [])),
    members: memRes.rows.map((r) => mapMembershipRow(r, true, linksByPlan.get(String(r.plan_id)) ?? []))
  };
}

export async function createMembershipPlan(
  rawInput: {
    id?: string;
    organizationId: string;
    name: string;
    description: string;
    category?: string;
    colourTag?: string;
    capacity?: number | null;
    status?: "DRAFT" | "PUBLISHED" | "ARCHIVED";
    priceInr: number;
    durationDays: number;
    perks: string[];
    privateInviteUrl?: string;
    accessLinks?: { id?: string; platform: ExclusiveAccessLinkPlatform; label: string; inviteUrl: string; isActive?: boolean }[];
  },
  actor: { id: string; email: string | null; role: string }
): Promise<MembershipPlan> {
  const input = membershipPlanInputSchema.parse(rawInput);
  const nowIso = new Date().toISOString();
  const planId = input.id || `mpl_${crypto.randomUUID().slice(0, 10)}`;
  const isNew = !input.id;
  const primaryUrl = input.accessLinks[0]?.inviteUrl || input.privateInviteUrl;
  const isActive = input.status === "PUBLISHED";

  const linkRecords: MembershipAccessLink[] = (
    input.accessLinks.length > 0
      ? input.accessLinks
      : [
          {
            platform: "WHATSAPP_GROUP" as const,
            label: "Primary Community Group",
            inviteUrl: primaryUrl,
            isActive: true
          }
        ]
  ).map((l) => ({
    id: l.id || `mal_${crypto.randomUUID().slice(0, 10)}`,
    planId,
    organizationId: input.organizationId,
    platform: l.platform,
    label: l.label.trim(),
    inviteUrl: l.inviteUrl.trim(),
    isActive: l.isActive ?? true,
    rotatedAt: null,
    createdAt: nowIso
  }));

  const plan: MembershipPlan = {
    id: planId,
    organizationId: input.organizationId,
    slug: makeSlug(input.name),
    name: input.name.trim(),
    description: input.description.trim(),
    category: input.category,
    colourTag: input.colourTag,
    capacity: input.capacity ?? null,
    status: input.status,
    priceInr: input.priceInr,
    durationDays: input.durationDays,
    perks: input.perks,
    privateInviteUrl: primaryUrl.trim(),
    accessLinks: linkRecords,
    isActive,
    createdAt: nowIso
  };

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    if (isNew) {
      store.membershipPlans.unshift(plan);
      store.membershipAccessLinks.push(...linkRecords);
    } else {
      const idx = store.membershipPlans.findIndex((p) => p.id === planId && p.organizationId === input.organizationId);
      if (idx === -1) throw new Error("Exclusive Access plan not found.");
      const prev = store.membershipPlans[idx]!;
      store.membershipPlans[idx] = { ...plan, slug: prev.slug, createdAt: prev.createdAt };
      if (input.accessLinks.length > 0) {
        store.membershipAccessLinks = store.membershipAccessLinks.filter((l) => l.planId !== planId);
        store.membershipAccessLinks.push(...linkRecords);
      }
    }
  } else {
    await ensureSchemaBootstrapped(pool);
    if (isNew) {
      await pool.query(
        `INSERT INTO membership_plans (
           id, organization_id, slug, name, description, category, colour_tag, capacity,
           status, price_inr, duration_days, perks_json, private_invite_url, is_active, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14,$15,$15)`,
        [
          plan.id,
          plan.organizationId,
          plan.slug,
          plan.name,
          plan.description,
          plan.category,
          plan.colourTag,
          plan.capacity,
          plan.status,
          plan.priceInr,
          plan.durationDays,
          JSON.stringify(plan.perks),
          plan.privateInviteUrl,
          plan.isActive,
          plan.createdAt
        ]
      );
      for (const l of linkRecords) {
        await pool.query(
          `INSERT INTO membership_access_links (id, plan_id, organization_id, platform, label, invite_url, is_active, created_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [l.id, l.planId, l.organizationId, l.platform, l.label, l.inviteUrl, l.isActive, l.createdAt]
        );
      }
    } else {
      const upd = await pool.query(
        `UPDATE membership_plans
         SET name = $3, description = $4, category = $5, colour_tag = $6, capacity = $7,
             status = $8, price_inr = $9, duration_days = $10, perks_json = $11::jsonb,
             private_invite_url = $12, is_active = $13, updated_at = NOW()
         WHERE id = $1 AND organization_id = $2 RETURNING *`,
        [
          plan.id,
          plan.organizationId,
          plan.name,
          plan.description,
          plan.category,
          plan.colourTag,
          plan.capacity,
          plan.status,
          plan.priceInr,
          plan.durationDays,
          JSON.stringify(plan.perks),
          plan.privateInviteUrl,
          plan.isActive
        ]
      );
      if (upd.rowCount === 0) throw new Error("Exclusive Access plan not found.");
    }
  }

  await recordAuditLog({
    actorUserId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: isNew ? "MEMBERSHIP_PLAN_CREATED" : "MEMBERSHIP_PLAN_UPDATED",
    targetType: "membership_plan",
    targetId: plan.id
  });
  return plan;
}

export async function updateMembershipPlanLifecycle(params: {
  planId: string;
  organizationId: string;
  action: "PUBLISH" | "UNPUBLISH" | "ARCHIVE" | "DELETE";
  actor: { id: string; email: string | null; role: string };
}): Promise<{ status: string; deleted: boolean }> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const plan = store.membershipPlans.find((p) => p.id === params.planId && p.organizationId === params.organizationId);
    if (!plan) throw new Error("Exclusive Access plan not found.");
    const hasMembers = store.memberships.some((m) => m.planId === params.planId);
    if (params.action === "DELETE") {
      if (hasMembers) {
        throw new Error("Plans with active or historical members cannot be deleted. Archive the plan instead.");
      }
      store.membershipPlans = store.membershipPlans.filter((p) => p.id !== params.planId);
      store.membershipAccessLinks = store.membershipAccessLinks.filter((l) => l.planId !== params.planId);
      return { status: "DELETED", deleted: true };
    }
    const nextStatus = params.action === "PUBLISH" ? "PUBLISHED" : params.action === "ARCHIVE" ? "ARCHIVED" : "DRAFT";
    plan.status = nextStatus;
    plan.isActive = nextStatus === "PUBLISHED";
    return { status: nextStatus, deleted: false };
  }

  await ensureSchemaBootstrapped(pool);
  if (params.action === "DELETE") {
    const mRes = await pool.query("SELECT id FROM memberships WHERE plan_id = $1 LIMIT 1", [params.planId]);
    if ((mRes.rowCount ?? 0) > 0) {
      throw new Error("Plans with active or historical members cannot be deleted. Archive the plan instead.");
    }
    const del = await pool.query(
      "DELETE FROM membership_plans WHERE id = $1 AND organization_id = $2 RETURNING id",
      [params.planId, params.organizationId]
    );
    if (del.rowCount === 0) throw new Error("Exclusive Access plan not found.");
    return { status: "DELETED", deleted: true };
  }

  const nextStatus = params.action === "PUBLISH" ? "PUBLISHED" : params.action === "ARCHIVE" ? "ARCHIVED" : "DRAFT";
  const upd = await pool.query(
    `UPDATE membership_plans SET status = $3, is_active = $4, updated_at = NOW()
     WHERE id = $1 AND organization_id = $2 RETURNING id`,
    [params.planId, params.organizationId, nextStatus, nextStatus === "PUBLISHED"]
  );
  if (upd.rowCount === 0) throw new Error("Exclusive Access plan not found.");
  await recordAuditLog({
    actorUserId: params.actor.id,
    actorEmail: params.actor.email,
    actorRole: params.actor.role,
    action: `MEMBERSHIP_PLAN_${params.action}`,
    targetType: "membership_plan",
    targetId: params.planId
  });
  return { status: nextStatus, deleted: false };
}

export async function manageMembershipAccessLink(params: {
  planId: string;
  organizationId: string;
  action: "ADD" | "ROTATE" | "TOGGLE" | "REMOVE";
  linkId?: string;
  linkInput?: unknown;
  actor: { id: string; email: string | null; role: string };
}): Promise<MembershipAccessLink[]> {
  const nowIso = new Date().toISOString();
  const pool = getPool();

  if (!pool) {
    const store = getMemoryStore();
    const plan = store.membershipPlans.find((p) => p.id === params.planId && p.organizationId === params.organizationId);
    if (!plan) throw new Error("Exclusive Access plan not found.");

    if (params.action === "ADD") {
      const parsed = membershipAccessLinkInputSchema.parse(params.linkInput);
      store.membershipAccessLinks.push({
        id: `mal_${crypto.randomUUID().slice(0, 10)}`,
        planId: params.planId,
        organizationId: params.organizationId,
        platform: parsed.platform,
        label: parsed.label,
        inviteUrl: parsed.inviteUrl,
        isActive: parsed.isActive ?? true,
        rotatedAt: null,
        createdAt: nowIso
      });
    } else if (params.action === "ROTATE" && params.linkId) {
      const parsed = membershipAccessLinkInputSchema.pick({ inviteUrl: true }).parse(params.linkInput);
      const target = store.membershipAccessLinks.find((l) => l.id === params.linkId && l.planId === params.planId);
      if (!target) throw new Error("Access link not found.");
      target.inviteUrl = parsed.inviteUrl;
      target.rotatedAt = nowIso;
    } else if (params.action === "TOGGLE" && params.linkId) {
      const target = store.membershipAccessLinks.find((l) => l.id === params.linkId && l.planId === params.planId);
      if (!target) throw new Error("Access link not found.");
      target.isActive = !target.isActive;
    } else if (params.action === "REMOVE" && params.linkId) {
      store.membershipAccessLinks = store.membershipAccessLinks.filter(
        (l) => !(l.id === params.linkId && l.planId === params.planId)
      );
    }
    return store.membershipAccessLinks.filter((l) => l.planId === params.planId);
  }

  await ensureSchemaBootstrapped(pool);
  const planCheck = await pool.query(
    "SELECT id FROM membership_plans WHERE id = $1 AND organization_id = $2 LIMIT 1",
    [params.planId, params.organizationId]
  );
  if (planCheck.rowCount === 0) throw new Error("Exclusive Access plan not found.");

  if (params.action === "ADD") {
    const parsed = membershipAccessLinkInputSchema.parse(params.linkInput);
    await pool.query(
      `INSERT INTO membership_access_links (id, plan_id, organization_id, platform, label, invite_url, is_active, created_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        `mal_${crypto.randomUUID().slice(0, 10)}`,
        params.planId,
        params.organizationId,
        parsed.platform,
        parsed.label,
        parsed.inviteUrl,
        parsed.isActive ?? true,
        nowIso
      ]
    );
  } else if (params.action === "ROTATE" && params.linkId) {
    const parsed = membershipAccessLinkInputSchema.pick({ inviteUrl: true }).parse(params.linkInput);
    await pool.query(
      `UPDATE membership_access_links SET invite_url = $3, rotated_at = $4 WHERE id = $1 AND plan_id = $2`,
      [params.linkId, params.planId, parsed.inviteUrl, nowIso]
    );
  } else if (params.action === "TOGGLE" && params.linkId) {
    await pool.query(
      `UPDATE membership_access_links SET is_active = NOT is_active WHERE id = $1 AND plan_id = $2`,
      [params.linkId, params.planId]
    );
  } else if (params.action === "REMOVE" && params.linkId) {
    await pool.query(
      `DELETE FROM membership_access_links WHERE id = $1 AND plan_id = $2`,
      [params.linkId, params.planId]
    );
  }

  await recordAuditLog({
    actorUserId: params.actor.id,
    actorEmail: params.actor.email,
    actorRole: params.actor.role,
    action: `MEMBERSHIP_LINK_${params.action}`,
    targetType: "membership_plan",
    targetId: params.planId
  });

  const linksRes = await pool.query(
    "SELECT * FROM membership_access_links WHERE plan_id = $1 ORDER BY created_at ASC",
    [params.planId]
  );
  return linksRes.rows.map(mapAccessLinkRow);
}

export async function createMembershipRequest(input: {
  planId: string;
  userId?: string | null;
  memberName?: string;
  memberEmail?: string;
  memberPhone: string;
  simulateDemoSuccess?: boolean;
}): Promise<{
  membership: MembershipRecord;
  upiUri: string | null;
  payeeName: string | null;
  upiId: string | null;
  demoMode: boolean;
}> {
  const cleanPhone = input.memberPhone.trim();
  if (!cleanPhone) throw new Error("Verified mobile number is required.");
  const cleanName = input.memberName?.trim() || "Verified Member";
  const cleanEmail = input.memberEmail?.trim().toLowerCase() || "";

  const pool = getPool();
  let plan: MembershipPlan | null = null;
  let activeCount = 0;

  if (!pool) {
    const store = getMemoryStore();
    const found = store.membershipPlans.find(
      (p) => p.id === input.planId && p.isActive && (p.status ?? "PUBLISHED") === "PUBLISHED"
    );
    if (found) {
      plan = {
        ...found,
        accessLinks: store.membershipAccessLinks.filter((l) => l.planId === found.id)
      };
      activeCount = store.memberships.filter((m) => m.planId === found.id && m.status === "ACTIVE").length;
    }
  } else {
    await ensureSchemaBootstrapped(pool);
    const res = await pool.query(
      `SELECT * FROM membership_plans WHERE id = $1 AND is_active = TRUE AND COALESCE(status, 'PUBLISHED') = 'PUBLISHED'`,
      [input.planId]
    );
    if (res.rowCount && res.rowCount > 0) {
      const linksRes = await pool.query(
        "SELECT * FROM membership_access_links WHERE plan_id = $1 ORDER BY created_at ASC",
        [input.planId]
      );
      plan = mapPlanRow(res.rows[0], linksRes.rows.map(mapAccessLinkRow));
      const cntRes = await pool.query(
        "SELECT COUNT(*)::int AS cnt FROM memberships WHERE plan_id = $1 AND status = 'ACTIVE'",
        [input.planId]
      );
      activeCount = Number(cntRes.rows[0]?.cnt ?? 0);
    }
  }
  if (!plan) throw new Error("Exclusive Access plan not found or unpublished.");
  if (plan.capacity !== null && plan.capacity !== undefined && activeCount >= plan.capacity) {
    throw new Error("This Exclusive Access plan has reached full capacity.");
  }

  const ref = makeRef("MEM");
  const passCode = `NLZ-PASS-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const now = new Date();
  const nowIso = now.toISOString();
  const demoConfirm = isDemoMode() && Boolean(input.simulateDemoSuccess);
  const expIso = demoConfirm ? new Date(now.getTime() + plan.durationDays * 86_400_000).toISOString() : null;

  const membership: MembershipRecord = {
    id: `mem_${crypto.randomUUID().slice(0, 10)}`,
    planId: plan.id,
    planName: plan.name,
    planCategory: plan.category,
    planColourTag: plan.colourTag,
    organizationId: plan.organizationId,
    userId: input.userId ?? null,
    referenceCode: ref,
    passCode,
    memberName: cleanName,
    memberEmail: cleanEmail,
    memberPhone: cleanPhone,
    status: demoConfirm ? "ACTIVE" : "PENDING_PAYMENT",
    upiTxRef: demoConfirm ? `DEMO-MEM-${Date.now()}` : null,
    startsAt: demoConfirm ? nowIso : null,
    expiresAt: expIso,
    reminderSentAt: null,
    revokedAt: null,
    revokedReason: null,
    privateInviteUrl: demoConfirm
      ? plan.accessLinks?.find((l) => l.isActive)?.inviteUrl ?? plan.privateInviteUrl
      : null,
    accessLinks: demoConfirm ? (plan.accessLinks ?? []).filter((l) => l.isActive) : [],
    createdAt: nowIso
  };

  const profile = await getOrganiserPaymentProfile(plan.organizationId);
  if (
    isProductionRuntime() &&
    !demoConfirm &&
    plan.priceInr > 0 &&
    (!profile.upiEnabled || !profile.upiId || !profile.payeeDisplayName)
  ) {
    await recordOpsEvent({
      category: "PAYMENT_FAILURE",
      severity: "WARN",
      message: `Exclusive Access checkout blocked: organiser ${plan.organizationId} lacks configured Direct UPI`,
      metadata: { planId: plan.id }
    });
    throw new Error("Organiser Direct UPI is not configured for this Exclusive Access circle yet.");
  }
  // Build (and validate) the UPI request before persisting the membership.
  const upiUri =
    !isDemoMode() && profile.upiEnabled && profile.upiId && profile.payeeDisplayName && plan.priceInr > 0
      ? buildUpiPaymentUri({
          upiId: profile.upiId,
          payeeName: profile.payeeDisplayName,
          amountInr: plan.priceInr,
          referenceCode: ref
        })
      : null;

  if (!pool) {
    getMemoryStore().memberships.unshift(membership);
  } else {
    await pool.query(
      `INSERT INTO memberships (
         id, plan_id, organization_id, user_id, reference_code, pass_code,
         member_name, member_email, member_phone, status, upi_tx_ref, starts_at, expires_at, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        membership.id,
        membership.planId,
        membership.organizationId,
        membership.userId,
        membership.referenceCode,
        membership.passCode,
        membership.memberName,
        membership.memberEmail,
        membership.memberPhone,
        membership.status,
        membership.upiTxRef,
        membership.startsAt,
        membership.expiresAt,
        membership.createdAt
      ]
    );
  }

  return {
    membership,
    upiUri,
    payeeName: profile.payeeDisplayName,
    upiId: profile.upiId,
    demoMode: isDemoMode()
  };
}

export async function listUserMemberships(params: {
  userId: string;
  phone?: string | null;
}): Promise<MembershipRecord[]> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    return store.memberships
      .filter((m) => m.userId === params.userId || (params.phone && m.memberPhone === params.phone))
      .map((m) => {
        const plan = store.membershipPlans.find((p) => p.id === m.planId);
        const links = store.membershipAccessLinks.filter((l) => l.planId === m.planId);
        const isExpired = m.expiresAt ? new Date(m.expiresAt).getTime() < Date.now() : false;
        const isRevoked = Boolean(m.revokedAt);
        const status = isRevoked ? "REJECTED" : m.status === "ACTIVE" && isExpired ? "EXPIRED" : m.status;
        const activeLinks = status === "ACTIVE" ? links.filter((l) => l.isActive) : [];
        return {
          ...m,
          status,
          planName: plan?.name,
          planCategory: plan?.category,
          planColourTag: plan?.colourTag,
          accessLinks: activeLinks,
          privateInviteUrl: status === "ACTIVE" ? activeLinks[0]?.inviteUrl ?? plan?.privateInviteUrl ?? null : null
        };
      });
  }

  await ensureSchemaBootstrapped(pool);
  const [memRes, linksRes] = await Promise.all([
    pool.query(
      `SELECT m.*, mp.name AS plan_name, mp.category AS plan_category, mp.colour_tag AS plan_colour_tag, mp.private_invite_url
       FROM memberships m
       JOIN membership_plans mp ON mp.id = m.plan_id
       WHERE m.user_id = $1 OR ($2::text IS NOT NULL AND m.member_phone = $2)
       ORDER BY m.created_at DESC`,
      [params.userId, params.phone ?? null]
    ),
    pool.query(`SELECT * FROM membership_access_links WHERE is_active = TRUE`)
  ]);
  const linksByPlan = new Map<string, MembershipAccessLink[]>();
  for (const row of linksRes.rows) {
    const l = mapAccessLinkRow(row);
    const arr = linksByPlan.get(l.planId) ?? [];
    arr.push(l);
    linksByPlan.set(l.planId, arr);
  }
  return memRes.rows.map((r) => mapMembershipRow(r, true, linksByPlan.get(String(r.plan_id)) ?? []));
}

export async function submitMembershipUpiClaim(
  referenceCode: string,
  upiTxRef: string,
  actor?: { userId?: string | null; phone?: string | null }
): Promise<MembershipRecord> {
  const ref = upiTxRef.trim();
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(ref)) throw new Error("Enter a valid 6–64 character alphanumeric UPI transaction reference / UTR.");
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const m = store.memberships.find((x) => x.referenceCode === referenceCode);
    if (!m) throw new Error("Membership request not found.");
    if (actor) {
      const ownsByUser = Boolean(actor.userId && m.userId && m.userId === actor.userId);
      const ownsByPhone = Boolean(actor.phone && m.memberPhone && m.memberPhone === actor.phone);
      if (!ownsByUser && !ownsByPhone) {
        throw new Error("Forbidden: cannot submit payment claim for another user's Exclusive Access pass.");
      }
    }
    const dup = store.memberships.find((x) => x.id !== m.id && x.upiTxRef?.toLowerCase() === ref.toLowerCase() && x.status !== "REJECTED");
    if (dup) throw new Error("Duplicate UTR: this UPI transaction reference is already used.");
    m.upiTxRef = ref;
    m.status = "AWAITING_VERIFICATION";
    return m;
  }
  await ensureSchemaBootstrapped(pool);
  const targetRes = await pool.query("SELECT * FROM memberships WHERE reference_code = $1 LIMIT 1", [referenceCode]);
  if (targetRes.rowCount === 0) throw new Error("Membership request not found.");
  const target = targetRes.rows[0];
  if (actor) {
    const ownsByUser = Boolean(actor.userId && target.user_id && String(target.user_id) === actor.userId);
    const ownsByPhone = Boolean(actor.phone && target.member_phone && String(target.member_phone) === actor.phone);
    if (!ownsByUser && !ownsByPhone) {
      throw new Error("Forbidden: cannot submit payment claim for another user's Exclusive Access pass.");
    }
  }
  const dupRes = await pool.query(
    `SELECT id FROM memberships WHERE reference_code <> $1 AND LOWER(upi_tx_ref) = LOWER($2) AND status <> 'REJECTED' LIMIT 1`,
    [referenceCode, ref]
  );
  if ((dupRes.rowCount ?? 0) > 0) throw new Error("Duplicate UTR: this UPI transaction reference is already used.");
  const res = await pool.query(
    `UPDATE memberships SET upi_tx_ref = $2, status = 'AWAITING_VERIFICATION' WHERE reference_code = $1 RETURNING *`,
    [referenceCode, ref]
  );
  if (res.rowCount === 0) throw new Error("Membership request not found.");
  return mapMembershipRow(res.rows[0], false);
}

export async function lookupMembershipAccess(referenceCode: string, identifier: string): Promise<MembershipRecord | null> {
  const cleanRef = referenceCode.trim().toUpperCase();
  const cleanIdent = identifier.trim().toLowerCase();
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const m = store.memberships.find(
      (x) =>
        x.referenceCode.toUpperCase() === cleanRef &&
        (x.memberEmail.toLowerCase() === cleanIdent || x.memberPhone.toLowerCase() === cleanIdent)
    );
    if (!m) return null;
    const plan = store.membershipPlans.find((p) => p.id === m.planId);
    const links = store.membershipAccessLinks.filter((l) => l.planId === m.planId);
    const isExpired = m.expiresAt ? new Date(m.expiresAt).getTime() < Date.now() : false;
    const isRevoked = Boolean(m.revokedAt);
    const status = isRevoked ? "REJECTED" : m.status === "ACTIVE" && isExpired ? "EXPIRED" : m.status;
    const activeLinks = status === "ACTIVE" ? links.filter((l) => l.isActive) : [];
    return {
      ...m,
      status,
      planName: plan?.name,
      planCategory: plan?.category,
      planColourTag: plan?.colourTag,
      accessLinks: activeLinks,
      privateInviteUrl: status === "ACTIVE" ? activeLinks[0]?.inviteUrl ?? plan?.privateInviteUrl ?? null : null
    };
  }
  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    `SELECT m.*, mp.name AS plan_name, mp.category AS plan_category, mp.colour_tag AS plan_colour_tag, mp.private_invite_url
     FROM memberships m
     JOIN membership_plans mp ON mp.id = m.plan_id
     WHERE UPPER(m.reference_code) = $1
       AND (LOWER(m.member_email) = $2 OR LOWER(m.member_phone) = $2)`,
    [cleanRef, cleanIdent]
  );
  if (res.rowCount === 0) return null;
  const row = res.rows[0];
  const linksRes = await pool.query(
    `SELECT * FROM membership_access_links WHERE plan_id = $1 AND is_active = TRUE ORDER BY created_at ASC`,
    [String(row.plan_id)]
  );
  return mapMembershipRow(row, true, linksRes.rows.map(mapAccessLinkRow));
}

export async function updateMembershipByOrganiser(
  input: {
    membershipId: string;
    organizationId: string;
    action: "ACTIVATE" | "REJECT" | "SEND_REMINDER" | "EXPIRE" | "REVOKE";
    reason?: string;
  },
  actor: { id: string; email: string | null; role: string }
): Promise<MembershipRecord> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const m = store.memberships.find((x) => x.id === input.membershipId && x.organizationId === input.organizationId);
    if (!m) throw new Error("Membership not found.");
    const plan = store.membershipPlans.find((p) => p.id === m.planId);
    const links = store.membershipAccessLinks.filter((l) => l.planId === m.planId && l.isActive);
    if (input.action === "ACTIVATE") {
      const now = new Date();
      const exp = new Date(now.getTime() + (plan?.durationDays ?? 30) * 86_400_000);
      m.status = "ACTIVE";
      m.startsAt = now.toISOString();
      m.expiresAt = exp.toISOString();
      m.revokedAt = null;
      m.revokedReason = null;
    } else if (input.action === "REJECT" || input.action === "REVOKE") {
      m.status = "REJECTED";
      m.revokedAt = new Date().toISOString();
      m.revokedReason = input.reason ?? "Access revoked by organiser";
    } else if (input.action === "SEND_REMINDER") {
      m.reminderSentAt = new Date().toISOString();
    } else if (input.action === "EXPIRE") {
      m.status = "EXPIRED";
    }
    return {
      ...m,
      accessLinks: m.status === "ACTIVE" ? links : [],
      privateInviteUrl: m.status === "ACTIVE" ? links[0]?.inviteUrl ?? plan?.privateInviteUrl ?? null : null
    };
  }

  await ensureSchemaBootstrapped(pool);
  let res;
  if (input.action === "ACTIVATE") {
    res = await pool.query(
      `UPDATE memberships m
       SET status = 'ACTIVE',
           starts_at = NOW(),
           expires_at = NOW() + (mp.duration_days || ' days')::interval,
           revoked_at = NULL,
           revoked_reason = NULL
       FROM membership_plans mp
       WHERE m.id = $1 AND m.organization_id = $2 AND mp.id = m.plan_id
       RETURNING m.*, mp.name AS plan_name, mp.private_invite_url`,
      [input.membershipId, input.organizationId]
    );
  } else if (input.action === "REJECT" || input.action === "REVOKE") {
    res = await pool.query(
      `UPDATE memberships
       SET status = 'REJECTED', revoked_at = NOW(), revoked_reason = $3
       WHERE id = $1 AND organization_id = $2 RETURNING *`,
      [input.membershipId, input.organizationId, input.reason ?? "Access revoked by organiser"]
    );
  } else if (input.action === "SEND_REMINDER") {
    res = await pool.query(
      `UPDATE memberships SET reminder_sent_at = NOW() WHERE id = $1 AND organization_id = $2 RETURNING *`,
      [input.membershipId, input.organizationId]
    );
  } else {
    res = await pool.query(
      `UPDATE memberships SET status = 'EXPIRED' WHERE id = $1 AND organization_id = $2 RETURNING *`,
      [input.membershipId, input.organizationId]
    );
  }
  if (!res || res.rowCount === 0) throw new Error("Membership not found.");
  await recordAuditLog({
    actorUserId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: `MEMBERSHIP_${input.action}`,
    targetType: "membership",
    targetId: input.membershipId
  });
  return mapMembershipRow(res.rows[0], true);
}
