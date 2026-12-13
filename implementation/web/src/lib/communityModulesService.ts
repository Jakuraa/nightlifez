import crypto from "node:crypto";
import {
  CHECKOUT_HOLD_MINUTES,
  CHECKOUT_HOLD_MS,
  normalizeUtr,
  type DirectUpiPaymentInstructions,
  type MembershipPlan,
  type MembershipRecord,
  type TripBookingRecord,
  type TripListing,
  type TripPickupPoint
} from "@nightlifez/shared";
import { getPool } from "./db.ts";
import { getMemoryStore } from "./memoryStore.ts";
import {
  buildOrgDirectUpiInstructions,
  createUpiClaimToken,
  getOrganiserPaymentProfile,
  verifyUpiClaimToken
} from "./organiserPaymentService.ts";
import { recordAuditLog } from "./authStore.ts";
import { DUPLICATE_UTR_MESSAGE, findActiveUtrClaim, findActiveUtrClaimInMemory, lockUtrForOrg } from "./utrRegistry.ts";

function isoOrNull(v: unknown): string | null {
  return v ? new Date(String(v)).toISOString() : null;
}

/** Last 10 digits of a phone number (Indian mobile), for ownership comparison only. */
function phoneKey(raw: string | null | undefined): string {
  return String(raw ?? "").replace(/\D/g, "").slice(-10);
}

export type CommunityDecisionOutcome = "APPROVED" | "REJECTED" | "ALREADY_CONFIRMED" | "ALREADY_REJECTED";

export interface CommunityPaymentDecisionInput {
  decision: "APPROVE" | "REJECT";
  reason?: string;
  expectedAmountInr?: number;
  expectedReferenceCode?: string;
  expectedUtr?: string;
  organiserUtr?: string;
}

export interface CommunityDecisionOptions {
  /** Return the prior result instead of an error when the same decision was already applied. */
  idempotent?: boolean;
}

function assertReference(expected: string | undefined, actual: string): void {
  if (expected !== undefined && expected.trim().toUpperCase() !== actual.trim().toUpperCase()) {
    throw new Error(`Reference mismatch: you are approving ${expected} but this payment is ${actual}. Reload the inbox.`);
  }
}

function assertAmount(expected: number | undefined, actual: number): void {
  if (expected !== undefined && expected !== actual) {
    throw new Error(`Payment amount mismatch: expected ₹${actual}, got ₹${expected}.`);
  }
}

function assertUtrUnchanged(expected: string | undefined, stored: string): void {
  if (expected !== undefined && expected.trim() !== "" && normalizeUtr(expected) !== normalizeUtr(stored)) {
    throw new Error("The buyer's UTR changed since you opened this payment. Reload the inbox and check the credit again.");
  }
}

const UTR_REQUIRED_MESSAGE =
  "Enter the UTR shown in your bank statement for this credit before approving (the buyer has not submitted one).";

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
    paymentSubmittedAt: isoOrNull(r.payment_submitted_at),
    paymentVerifiedAt: isoOrNull(r.payment_verified_at),
    paymentVerifiedBy: r.payment_verified_by ? String(r.payment_verified_by) : null,
    paymentRejectionReason: r.payment_rejection_reason ? String(r.payment_rejection_reason) : null,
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
}): Promise<{
  booking: TripBookingRecord;
  paymentInstructions: DirectUpiPaymentInstructions | null;
  claimToken: string;
  upiUri: string | null;
  payeeName: string | null;
  upiId: string | null;
}> {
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

  // Build (and validate) the Direct UPI instructions before persisting, so an
  // invalid organiser UPI configuration never leaves an orphaned pending trip booking.
  const profile = await getOrganiserPaymentProfile(trip.organizationId);
  const paymentInstructions = await buildOrgDirectUpiInstructions(trip.organizationId, advanceInr, ref);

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
    paymentSubmittedAt: null,
    paymentVerifiedAt: null,
    paymentVerifiedBy: null,
    paymentRejectionReason: null,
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
    paymentInstructions,
    // Proves possession of this booking for the unauthenticated UTR claim.
    claimToken: createUpiClaimToken(booking.id, booking.referenceCode),
    upiUri: paymentInstructions?.qrPayload ?? null,
    payeeName: paymentInstructions?.payeeName ?? profile.payeeDisplayName,
    upiId: paymentInstructions?.upiId ?? profile.upiId
  };
}

export interface TripClaimAuth {
  /** HMAC token returned when the trip booking was created. */
  claimToken?: string | null;
  /** Traveller phone entered at booking time (fallback when the token is lost). */
  travellerPhone?: string | null;
}

function assertTripClaimOwnership(
  row: { id: string; referenceCode: string; travellerPhone: string },
  auth: TripClaimAuth | undefined
): void {
  const tokenOk = Boolean(auth?.claimToken && verifyUpiClaimToken(auth.claimToken, row.id, row.referenceCode));
  const phoneOk = Boolean(
    auth?.travellerPhone &&
      phoneKey(auth.travellerPhone).length === 10 &&
      phoneKey(auth.travellerPhone) === phoneKey(row.travellerPhone)
  );
  if (!tokenOk && !phoneOk) {
    throw new Error(
      "Forbidden: this trip booking's claim token or traveller phone number is required to submit a payment claim."
    );
  }
}

const TRIP_CLAIMABLE_PAYMENT_STATUSES = new Set(["PENDING", "AWAITING_VERIFICATION", "REJECTED"]);

export async function submitTripAdvanceUpiClaim(
  referenceCode: string,
  upiTxRef: string,
  auth?: TripClaimAuth
): Promise<TripBookingRecord> {
  const ref = normalizeUtr(upiTxRef);
  const cleanReference = referenceCode.trim().toUpperCase();
  const nowIso = new Date().toISOString();
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const b = store.tripBookings.find((x) => x.referenceCode.toUpperCase() === cleanReference);
    if (!b) throw new Error("Trip booking not found.");
    assertTripClaimOwnership(b, auth);
    if (b.approvalStatus === "REJECTED" || !TRIP_CLAIMABLE_PAYMENT_STATUSES.has(b.paymentStatus)) {
      throw new Error(`Trip booking is in state ${b.approvalStatus}/${b.paymentStatus} and cannot accept a UPI claim.`);
    }
    if (findActiveUtrClaimInMemory(b.organizationId, ref, { kind: "TRIP_ADVANCE", id: b.id })) {
      throw new Error(DUPLICATE_UTR_MESSAGE);
    }
    b.upiTxRef = ref;
    b.paymentStatus = "AWAITING_VERIFICATION";
    b.paymentSubmittedAt = nowIso;
    b.paymentRejectionReason = null;
    await recordAuditLog({
      actorUserId: null,
      actorEmail: b.travellerEmail || null,
      actorRole: "guest",
      action: "PAYMENT_CLAIM_SUBMITTED",
      targetType: "trip_booking",
      targetId: b.id,
      afterJson: { referenceCode: b.referenceCode, organizationId: b.organizationId, submittedRef: ref, amountInr: b.advanceInr }
    });
    return b;
  }

  await ensureSchemaBootstrapped(pool);
  const client = await pool.connect();
  let updated: TripBookingRecord;
  try {
    await client.query("BEGIN");
    const res = await client.query("SELECT * FROM trip_bookings WHERE UPPER(reference_code) = $1 FOR UPDATE", [
      cleanReference
    ]);
    if (res.rowCount === 0) throw new Error("Trip booking not found.");
    const current = mapTripBookingRow(res.rows[0]);
    assertTripClaimOwnership(current, auth);
    if (current.approvalStatus === "REJECTED" || !TRIP_CLAIMABLE_PAYMENT_STATUSES.has(current.paymentStatus)) {
      throw new Error(
        `Trip booking is in state ${current.approvalStatus}/${current.paymentStatus} and cannot accept a UPI claim.`
      );
    }
    await lockUtrForOrg(client, current.organizationId, ref);
    if (await findActiveUtrClaim(client, current.organizationId, ref, { kind: "TRIP_ADVANCE", id: current.id })) {
      throw new Error(DUPLICATE_UTR_MESSAGE);
    }
    const upd = await client.query(
      `UPDATE trip_bookings
       SET upi_tx_ref = $2, payment_status = 'AWAITING_VERIFICATION', payment_submitted_at = $3, payment_rejection_reason = NULL
       WHERE id = $1 RETURNING *`,
      [current.id, ref, nowIso]
    );
    updated = mapTripBookingRow(upd.rows[0]);
    await client.query(
      `INSERT INTO notifications (id, user_id, audience, title, body, kind, is_read, created_at, organization_id)
       VALUES ($1,NULL,'ORGANISER',$2,$3,'BOOKING',FALSE,$4,$5)`,
      [
        `ntf_${crypto.randomUUID().slice(0, 10)}`,
        `Trip advance claim submitted: ${current.referenceCode}`,
        `${current.travellerName} marked ₹${current.advanceInr} as paid (Ref: ${ref}). Verify credit in your bank before approving.`,
        nowIso,
        current.organizationId ?? null
      ]
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    if ((err as { code?: string } | null)?.code === "23505") throw new Error(DUPLICATE_UTR_MESSAGE);
    throw err;
  } finally {
    client.release();
  }
  await recordAuditLog({
    actorUserId: null,
    actorEmail: updated.travellerEmail || null,
    actorRole: "guest",
    action: "PAYMENT_CLAIM_SUBMITTED",
    targetType: "trip_booking",
    targetId: updated.id,
    afterJson: {
      referenceCode: updated.referenceCode,
      organizationId: updated.organizationId,
      submittedRef: ref,
      amountInr: updated.advanceInr
    }
  });
  return updated;
}

/**
 * Organiser decision on a trip advance. Row-locked, org-scoped, idempotent when
 * asked, and audited. Approval requires the advance claim (or an organiser-entered
 * UTR) and marks exactly the advance amount as paid, once.
 */
export async function decideTripAdvancePayment(
  bookingId: string,
  organizationId: string,
  input: CommunityPaymentDecisionInput,
  actor: { id: string; email: string | null; role: string },
  opts: CommunityDecisionOptions = {}
): Promise<{ booking: TripBookingRecord; outcome: CommunityDecisionOutcome }> {
  const nowIso = new Date().toISOString();
  const pool = getPool();

  const plan = (b: TripBookingRecord): { outcome: CommunityDecisionOutcome; organiserUtr: string | null } => {
    assertReference(input.expectedReferenceCode, b.referenceCode);
    const paid = b.paymentStatus === "ADVANCE_PAID" || b.paymentStatus === "FULLY_PAID";
    if (opts.idempotent && input.decision === "APPROVE" && paid) return { outcome: "ALREADY_CONFIRMED", organiserUtr: null };
    if (opts.idempotent && input.decision === "REJECT" && b.paymentStatus === "REJECTED") {
      return { outcome: "ALREADY_REJECTED", organiserUtr: null };
    }
    if (b.approvalStatus === "REJECTED") throw new Error("Trip booking was rejected; its advance cannot be verified.");
    if (b.paymentStatus !== "PENDING" && b.paymentStatus !== "AWAITING_VERIFICATION") {
      throw new Error(`Trip advance cannot be verified in state ${b.paymentStatus}.`);
    }
    if (input.decision === "REJECT") return { outcome: "REJECTED", organiserUtr: null };
    assertAmount(input.expectedAmountInr, b.advanceInr);
    if (b.paymentStatus === "AWAITING_VERIFICATION" && b.upiTxRef) {
      assertUtrUnchanged(input.expectedUtr, b.upiTxRef);
      return { outcome: "APPROVED", organiserUtr: null };
    }
    if (input.organiserUtr && input.organiserUtr.trim()) {
      return { outcome: "APPROVED", organiserUtr: normalizeUtr(input.organiserUtr) };
    }
    if (b.advanceInr > 0) throw new Error(UTR_REQUIRED_MESSAGE);
    return { outcome: "APPROVED", organiserUtr: null };
  };

  let result: { booking: TripBookingRecord; outcome: CommunityDecisionOutcome; before: TripBookingRecord };
  if (!pool) {
    const store = getMemoryStore();
    const b = store.tripBookings.find((x) => x.id === bookingId && x.organizationId === organizationId);
    if (!b) throw new Error("Trip booking not found.");
    const before = structuredClone(b);
    const { outcome, organiserUtr } = plan(b);
    if (outcome === "APPROVED") {
      if (organiserUtr) {
        if (findActiveUtrClaimInMemory(b.organizationId, organiserUtr, { kind: "TRIP_ADVANCE", id: b.id })) {
          throw new Error(DUPLICATE_UTR_MESSAGE);
        }
        b.upiTxRef = organiserUtr;
        b.paymentSubmittedAt = b.paymentSubmittedAt ?? nowIso;
      }
      b.approvalStatus = "APPROVED";
      b.paidInr = b.advanceInr;
      b.balanceInr = Math.max(0, b.totalInr - b.paidInr);
      b.paymentStatus = b.balanceInr === 0 ? "FULLY_PAID" : "ADVANCE_PAID";
      b.paymentVerifiedAt = nowIso;
      b.paymentVerifiedBy = actor.id;
    } else if (outcome === "REJECTED") {
      b.paymentStatus = "REJECTED";
      b.paymentVerifiedAt = nowIso;
      b.paymentVerifiedBy = actor.id;
      b.paymentRejectionReason = input.reason?.trim() || "Advance credit not found by organiser";
    }
    result = { booking: b, outcome, before };
  } else {
    await ensureSchemaBootstrapped(pool);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const res = await client.query(
        `SELECT tb.*, t.title AS trip_title FROM trip_bookings tb JOIN trips t ON t.id = tb.trip_id
         WHERE tb.id = $1 AND tb.organization_id = $2 FOR UPDATE OF tb`,
        [bookingId, organizationId]
      );
      if (res.rowCount === 0) throw new Error("Trip booking not found.");
      const before = mapTripBookingRow(res.rows[0]);
      const { outcome, organiserUtr } = plan(before);
      let after = before;
      if (outcome === "APPROVED") {
        if (organiserUtr) {
          await lockUtrForOrg(client, organizationId, organiserUtr);
          if (await findActiveUtrClaim(client, organizationId, organiserUtr, { kind: "TRIP_ADVANCE", id: bookingId })) {
            throw new Error(DUPLICATE_UTR_MESSAGE);
          }
        }
        const upd = await client.query(
          `UPDATE trip_bookings
           SET approval_status = 'APPROVED',
               upi_tx_ref = COALESCE($3, upi_tx_ref),
               payment_submitted_at = COALESCE(payment_submitted_at, $4),
               paid_inr = advance_inr,
               balance_inr = GREATEST(0, total_inr - advance_inr),
               payment_status = CASE WHEN total_inr - advance_inr <= 0 THEN 'FULLY_PAID' ELSE 'ADVANCE_PAID' END,
               payment_verified_at = $4,
               payment_verified_by = $5
           WHERE id = $1 AND organization_id = $2
             AND payment_status IN ('PENDING', 'AWAITING_VERIFICATION')
           RETURNING *`,
          [bookingId, organizationId, organiserUtr, nowIso, actor.id]
        );
        if (upd.rowCount !== 1) throw new Error("Trip advance state changed concurrently; reload and retry.");
        after = mapTripBookingRow({ ...upd.rows[0], trip_title: res.rows[0].trip_title });
      } else if (outcome === "REJECTED") {
        const upd = await client.query(
          `UPDATE trip_bookings
           SET payment_status = 'REJECTED', payment_verified_at = $3, payment_verified_by = $4, payment_rejection_reason = $5
           WHERE id = $1 AND organization_id = $2 RETURNING *`,
          [bookingId, organizationId, nowIso, actor.id, input.reason?.trim() || "Advance credit not found by organiser"]
        );
        after = mapTripBookingRow({ ...upd.rows[0], trip_title: res.rows[0].trip_title });
      }
      await client.query("COMMIT");
      result = { booking: after, outcome, before };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      if ((err as { code?: string } | null)?.code === "23505") throw new Error(DUPLICATE_UTR_MESSAGE);
      throw err;
    } finally {
      client.release();
    }
  }

  if (result.outcome === "APPROVED" || result.outcome === "REJECTED") {
    await recordAuditLog({
      actorUserId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: result.outcome === "APPROVED" ? "PAYMENT_VERIFIED_APPROVED" : "PAYMENT_VERIFIED_REJECTED",
      targetType: "trip_booking",
      targetId: bookingId,
      beforeJson: {
        paymentStatus: result.before.paymentStatus,
        approvalStatus: result.before.approvalStatus,
        upiTxRef: result.before.upiTxRef
      },
      afterJson: {
        referenceCode: result.booking.referenceCode,
        amountInr: result.booking.advanceInr,
        paymentStatus: result.booking.paymentStatus,
        upiTxRef: result.booking.upiTxRef,
        reason: result.outcome === "REJECTED" ? result.booking.paymentRejectionReason : null,
        verifiedBy: actor.id,
        verifiedAt: nowIso
      }
    });
  }
  return { booking: result.booking, outcome: result.outcome };
}

export async function updateTripBookingByOrganiser(
  input: {
    bookingId: string;
    organizationId: string;
    action: "APPROVE_TRAVELLER" | "REJECT_TRAVELLER" | "VERIFY_ADVANCE" | "REJECT_ADVANCE" | "MARK_BOARDED" | "COLLECT_BALANCE";
    amountInr?: number;
    reason?: string;
    organiserUtr?: string;
  },
  actor: { id: string; email: string | null; role: string }
): Promise<TripBookingRecord> {
  // Payment actions go through the single guarded decision path.
  if (input.action === "VERIFY_ADVANCE" || input.action === "REJECT_ADVANCE") {
    const { booking } = await decideTripAdvancePayment(
      input.bookingId,
      input.organizationId,
      input.action === "VERIFY_ADVANCE"
        ? { decision: "APPROVE", organiserUtr: input.organiserUtr }
        : { decision: "REJECT", reason: input.reason },
      actor,
      { idempotent: true }
    );
    return booking;
  }
  if (input.action === "COLLECT_BALANCE" && input.amountInr !== undefined) {
    if (!Number.isInteger(input.amountInr) || input.amountInr <= 0) {
      throw new Error("Balance amount must be a positive whole number of rupees.");
    }
  }

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const b = store.tripBookings.find((x) => x.id === input.bookingId && x.organizationId === input.organizationId);
    if (!b) throw new Error("Trip booking not found.");
    if (input.action === "APPROVE_TRAVELLER") b.approvalStatus = "APPROVED";
    if (input.action === "REJECT_TRAVELLER" && b.approvalStatus !== "REJECTED") {
      b.approvalStatus = "REJECTED";
      b.paymentStatus = "REJECTED";
      const t = store.trips.find((x) => x.id === b.tripId);
      if (t) t.remainingSeats += b.seats;
    }
    if (input.action === "MARK_BOARDED") {
      b.boarded = true;
      b.boardedAt = new Date().toISOString();
    }
    if (input.action === "COLLECT_BALANCE") {
      if (b.paymentStatus !== "ADVANCE_PAID") throw new Error("Verify the advance before collecting the balance.");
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
      `UPDATE trip_bookings SET approval_status = 'REJECTED', payment_status = 'REJECTED'
       WHERE id = $1 AND organization_id = $2 AND approval_status <> 'REJECTED' RETURNING *`,
      [input.bookingId, input.organizationId]
    );
    if (res.rowCount && res.rowCount > 0) {
      await pool.query(`UPDATE trips SET remaining_seats = remaining_seats + $2 WHERE id = $1`, [
        res.rows[0].trip_id,
        res.rows[0].seats
      ]);
    }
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
       WHERE id = $1 AND organization_id = $2 AND payment_status = 'ADVANCE_PAID' RETURNING *`,
      [input.bookingId, input.organizationId, input.amountInr ?? null]
    );
  }
  if (!res || res.rowCount === 0) throw new Error("Trip booking not found or not in a valid state for this action.");
  await recordAuditLog({
    actorUserId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: `TRIP_${input.action}`,
    targetType: "trip_booking",
    targetId: input.bookingId,
    afterJson: input.action === "COLLECT_BALANCE" ? { amountInr: input.amountInr ?? null } : undefined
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
    organizationSlug: r.org_slug ? String(r.org_slug) : null,
    organizationLogoUrl: r.org_logo_url ? String(r.org_logo_url) : null,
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
    planDurationDays: r.plan_duration_days !== null && r.plan_duration_days !== undefined ? Number(r.plan_duration_days) : null,
    planPerks: Array.isArray(r.plan_perks_json) ? r.plan_perks_json.map(String) : undefined,
    organizationId: String(r.organization_id),
    organizationName: r.org_name ? String(r.org_name) : undefined,
    organizationSlug: r.org_slug ? String(r.org_slug) : null,
    organizationLogoUrl: r.org_logo_url ? String(r.org_logo_url) : null,
    userId: r.user_id ? String(r.user_id) : null,
    referenceCode: String(r.reference_code),
    passCode: r.pass_code ? String(r.pass_code) : null,
    memberName: String(r.member_name),
    memberEmail: String(r.member_email),
    memberPhone: String(r.member_phone),
    status: effectiveStatus,
    upiTxRef: r.upi_tx_ref ? String(r.upi_tx_ref) : null,
    paymentSubmittedAt: isoOrNull(r.payment_submitted_at),
    paymentVerifiedAt: isoOrNull(r.payment_verified_at),
    paymentVerifiedBy: r.payment_verified_by ? String(r.payment_verified_by) : null,
    paymentRejectionReason: r.payment_rejection_reason ? String(r.payment_rejection_reason) : null,
    amountInr: r.amount_inr !== null && r.amount_inr !== undefined ? Number(r.amount_inr) : null,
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
        const org = store.organizations.find((o) => o.id === rest.organizationId);
        return {
          ...rest,
          organizationName: org?.name,
          organizationSlug: org?.slug ?? null,
          organizationLogoUrl: org?.coverArtworkUrl ?? null,
          directUpiConfigured: Boolean(prof?.upiEnabled && prof?.upiId && prof?.payeeDisplayName)
        };
      });
  }
  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    `SELECT mp.*, o.name AS org_name, o.slug AS org_slug, o.cover_artwork_url AS org_logo_url,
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

/** A pass request that still takes a capacity spot: active, claimed, or unpaid within the hold. */
function holdsPassSpot(m: MembershipRecord): boolean {
  if (m.revokedAt) return false;
  if (m.status === "ACTIVE" || m.status === "AWAITING_VERIFICATION") return true;
  return m.status === "PENDING_PAYMENT" && Date.parse(m.createdAt) + CHECKOUT_HOLD_MS > Date.now();
}

/**
 * Releases pass requests whose buyer never said "I've paid" within the hold. A request
 * the buyer has claimed waits for the organiser and never expires here.
 */
export async function expireStalePassRequests(): Promise<number> {
  const pool = getPool();
  if (!pool) {
    let n = 0;
    for (const m of getMemoryStore().memberships) {
      if (m.status === "PENDING_PAYMENT" && !m.revokedAt && Date.parse(m.createdAt) + CHECKOUT_HOLD_MS <= Date.now()) {
        m.status = "EXPIRED";
        n++;
      }
    }
    return n;
  }
  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    `UPDATE memberships SET status = 'EXPIRED'
      WHERE status = 'PENDING_PAYMENT' AND revoked_at IS NULL
        AND created_at <= NOW() - make_interval(mins => $1)`,
    [CHECKOUT_HOLD_MINUTES]
  );
  return res.rowCount ?? 0;
}

/** Spots left on a pass plan (null = no capacity limit). Advisory: the request re-checks under lock. */
export async function getPassSpotsLeft(planId: string): Promise<{ capacity: number | null; spotsLeft: number | null } | null> {
  // Read-only (polled every 15s by the pass picker): lapsed requests are already excluded
  // by the time filter below, so no expiry sweep is needed here.
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const plan = store.membershipPlans.find((p) => p.id === planId);
    if (!plan) return null;
    const capacity = plan.capacity ?? null;
    if (capacity === null) return { capacity, spotsLeft: null };
    const taken = store.memberships.filter((m) => m.planId === planId && holdsPassSpot(m)).length;
    return { capacity, spotsLeft: Math.max(0, capacity - taken) };
  }
  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    `SELECT mp.capacity,
            (SELECT COUNT(*)::int FROM memberships m
              WHERE m.plan_id = mp.id AND m.revoked_at IS NULL
                AND (m.status IN ('ACTIVE', 'AWAITING_VERIFICATION')
                     OR (m.status = 'PENDING_PAYMENT' AND m.created_at > NOW() - make_interval(mins => $2)))) AS taken
       FROM membership_plans mp WHERE mp.id = $1`,
    [planId, CHECKOUT_HOLD_MINUTES]
  );
  if (!res.rowCount) return null;
  const capacity = res.rows[0].capacity === null || res.rows[0].capacity === undefined ? null : Number(res.rows[0].capacity);
  return { capacity, spotsLeft: capacity === null ? null : Math.max(0, capacity - Number(res.rows[0].taken ?? 0)) };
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
  paymentInstructions: DirectUpiPaymentInstructions | null;
  upiUri: string | null;
  payeeName: string | null;
  upiId: string | null;
  demoMode: boolean;
}> {
  const cleanPhone = input.memberPhone.trim();
  if (!cleanPhone) throw new Error("Verified mobile number is required.");
  const cleanName = input.memberName?.trim() || "Verified Member";
  const cleanEmail = input.memberEmail?.trim().toLowerCase() || "";

  await expireStalePassRequests();
  const pool = getPool();
  let plan: MembershipPlan | null = null;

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
    }
  }
  if (!plan) throw new Error("Exclusive Access plan not found or unpublished.");

  const ref = makeRef("MEM");
  const passCode = `NLZ-PASS-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
  const now = new Date();
  const nowIso = now.toISOString();
  const demoConfirm = isDemoMode() && Boolean(input.simulateDemoSuccess);
  const expIso = demoConfirm ? new Date(now.getTime() + plan.durationDays * 86_400_000).toISOString() : null;
  // The pass request holds one spot for CHECKOUT_HOLD_MINUTES until the buyer says "I've paid".
  const payByIso = demoConfirm ? null : new Date(now.getTime() + CHECKOUT_HOLD_MS).toISOString();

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
    amountInr: plan.priceInr,
    paymentSubmittedAt: null,
    paymentVerifiedAt: null,
    paymentVerifiedBy: null,
    paymentRejectionReason: null,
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
  // Build (and validate) the Direct UPI instructions before persisting the membership.
  const paymentInstructions = !isDemoMode()
    ? await buildOrgDirectUpiInstructions(plan.organizationId, plan.priceInr, ref, payByIso)
    : null;
  if (isProductionRuntime() && !demoConfirm && plan.priceInr > 0 && !paymentInstructions) {
    throw new Error("Organiser Direct UPI is not configured for this Exclusive Access circle yet.");
  }

  const capacity = plan.capacity ?? null;
  const fullMessage = "This Exclusive Access plan has reached full capacity.";
  if (!pool) {
    const store = getMemoryStore();
    // No await between the count and the insert: atomic on the single-threaded store.
    if (capacity !== null && store.memberships.filter((m) => m.planId === plan!.id && holdsPassSpot(m)).length >= capacity) {
      throw new Error(fullMessage);
    }
    store.memberships.unshift(membership);
  } else {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      // Serialise requests for one plan, then count every spot that is taken or held.
      await client.query("SELECT id FROM membership_plans WHERE id = $1 FOR UPDATE", [plan.id]);
      if (capacity !== null) {
        const cntRes = await client.query(
          `SELECT COUNT(*)::int AS cnt FROM memberships
            WHERE plan_id = $1 AND revoked_at IS NULL
              AND (status IN ('ACTIVE', 'AWAITING_VERIFICATION')
                   OR (status = 'PENDING_PAYMENT' AND created_at > NOW() - make_interval(mins => $2)))`,
          [plan.id, CHECKOUT_HOLD_MINUTES]
        );
        if (Number(cntRes.rows[0]?.cnt ?? 0) >= capacity) throw new Error(fullMessage);
      }
      await client.query(
      `INSERT INTO memberships (
         id, plan_id, organization_id, user_id, reference_code, pass_code,
         member_name, member_email, member_phone, status, upi_tx_ref, starts_at, expires_at, created_at, amount_inr
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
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
        membership.createdAt,
        plan.priceInr
      ]
      );
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  return {
    membership,
    paymentInstructions,
    upiUri: paymentInstructions?.qrPayload ?? null,
    payeeName: paymentInstructions?.payeeName ?? profile.payeeDisplayName,
    upiId: paymentInstructions?.upiId ?? profile.upiId,
    demoMode: isDemoMode()
  };
}

export async function listUserMemberships(params: {
  userId: string;
  phone?: string | null;
}): Promise<MembershipRecord[]> {
  await expireStalePassRequests();
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    return store.memberships
      .filter((m) => m.userId === params.userId || (params.phone && m.memberPhone === params.phone))
      .map((m) => {
        const plan = store.membershipPlans.find((p) => p.id === m.planId);
        const org = store.organizations.find((o) => o.id === m.organizationId);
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
          planDurationDays: plan?.durationDays ?? null,
          planPerks: plan?.perks,
          organizationName: org?.name,
          organizationSlug: org?.slug ?? null,
          organizationLogoUrl: org?.coverArtworkUrl ?? null,
          accessLinks: activeLinks,
          privateInviteUrl: status === "ACTIVE" ? activeLinks[0]?.inviteUrl ?? plan?.privateInviteUrl ?? null : null
        };
      });
  }

  await ensureSchemaBootstrapped(pool);
  const [memRes, linksRes] = await Promise.all([
    pool.query(
      `SELECT m.*, mp.name AS plan_name, mp.category AS plan_category, mp.colour_tag AS plan_colour_tag,
              mp.duration_days AS plan_duration_days, mp.perks_json AS plan_perks_json, mp.private_invite_url,
              o.name AS org_name, o.slug AS org_slug, o.cover_artwork_url AS org_logo_url
       FROM memberships m
       JOIN membership_plans mp ON mp.id = m.plan_id
       LEFT JOIN organizations o ON o.id = m.organization_id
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

const MEMBERSHIP_CLAIMABLE_STATUSES = new Set(["PENDING_PAYMENT", "AWAITING_VERIFICATION"]);

function assertMembershipOwner(
  m: { userId?: string | null; memberPhone: string },
  actor: { userId?: string | null; phone?: string | null }
): void {
  const ownsByUser = Boolean(actor.userId && m.userId && m.userId === actor.userId);
  const ownsByPhone = Boolean(
    actor.phone && m.memberPhone && phoneKey(actor.phone).length === 10 && phoneKey(m.memberPhone) === phoneKey(actor.phone)
  );
  if (!ownsByUser && !ownsByPhone) {
    throw new Error("Forbidden: cannot submit payment claim for another user's Exclusive Access pass.");
  }
}

/**
 * Member submits the UTR for an Exclusive Access payment. Requires the signed-in
 * owner, a claimable state (never downgrades an ACTIVE pass), and a UTR that is
 * not already backing another active claim in any module of the organisation.
 */
export async function submitMembershipUpiClaim(
  referenceCode: string,
  upiTxRef: string | null | undefined,
  actor: { userId?: string | null; phone?: string | null },
  opts: { payerName?: string | null } = {}
): Promise<MembershipRecord> {
  await expireStalePassRequests();
  // Optional: blank means the buyer did not give one.
  const ref = upiTxRef && upiTxRef.trim() ? normalizeUtr(upiTxRef) : null;
  const payerName = opts.payerName?.trim() || null;
  const cleanReference = referenceCode.trim().toUpperCase();
  const nowIso = new Date().toISOString();
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const m = store.memberships.find((x) => x.referenceCode.toUpperCase() === cleanReference);
    if (!m) throw new Error("Membership request not found.");
    assertMembershipOwner(m, actor);
    if (!MEMBERSHIP_CLAIMABLE_STATUSES.has(m.status) || m.revokedAt) {
      throw new Error(`Exclusive Access pass is in state ${m.status} and cannot accept a UPI claim.`);
    }
    if (
      m.status === "PENDING_PAYMENT" &&
      !m.paymentSubmittedAt &&
      Date.parse(m.createdAt) + CHECKOUT_HOLD_MS <= Date.now()
    ) {
      throw new Error("Exclusive Access pass hold expired. Please start checkout again.");
    }
    if (ref && findActiveUtrClaimInMemory(m.organizationId, ref, { kind: "EXCLUSIVE_ACCESS", id: m.id })) {
      throw new Error(DUPLICATE_UTR_MESSAGE);
    }
    m.upiTxRef = ref;
    m.status = "AWAITING_VERIFICATION";
    m.paymentSubmittedAt = nowIso;
    await recordAuditLog({
      actorUserId: actor.userId ?? null,
      actorEmail: m.memberEmail || null,
      actorRole: "attendee",
      action: "PAYMENT_CLAIM_SUBMITTED",
      targetType: "membership",
      targetId: m.id,
      afterJson: {
        referenceCode: m.referenceCode,
        organizationId: m.organizationId,
        submittedRef: ref,
        payerName,
        amountInr: m.amountInr ?? null
      }
    });
    return m;
  }

  await ensureSchemaBootstrapped(pool);
  const client = await pool.connect();
  let updated: MembershipRecord;
  try {
    await client.query("BEGIN");
    const res = await client.query(
      `SELECT m.*, mp.price_inr AS plan_price_inr, mp.name AS plan_name FROM memberships m
       JOIN membership_plans mp ON mp.id = m.plan_id
       WHERE UPPER(m.reference_code) = $1 FOR UPDATE OF m`,
      [cleanReference]
    );
    if (res.rowCount === 0) throw new Error("Membership request not found.");
    const row = res.rows[0];
    const current = mapMembershipRow(row, false);
    assertMembershipOwner(current, actor);
    // Raw stored status (mapMembershipRow derives EXPIRED/REJECTED for display).
    if (!MEMBERSHIP_CLAIMABLE_STATUSES.has(String(row.status)) || row.revoked_at) {
      throw new Error(`Exclusive Access pass is in state ${current.status} and cannot accept a UPI claim.`);
    }
    if (
      String(row.status) === "PENDING_PAYMENT" &&
      !row.payment_submitted_at &&
      Date.parse(current.createdAt) + CHECKOUT_HOLD_MS <= Date.now()
    ) {
      throw new Error("Exclusive Access pass hold expired. Please start checkout again.");
    }
    if (ref) {
      await lockUtrForOrg(client, current.organizationId, ref);
      if (await findActiveUtrClaim(client, current.organizationId, ref, { kind: "EXCLUSIVE_ACCESS", id: current.id })) {
        throw new Error(DUPLICATE_UTR_MESSAGE);
      }
    }
    const upd = await client.query(
      `UPDATE memberships
       SET upi_tx_ref = $2, status = 'AWAITING_VERIFICATION', payment_submitted_at = $3,
           amount_inr = COALESCE(amount_inr, $4)
       WHERE id = $1 RETURNING *`,
      [current.id, ref, nowIso, Number(row.plan_price_inr)]
    );
    updated = mapMembershipRow({ ...upd.rows[0], plan_name: row.plan_name }, false);
    await client.query(
      `INSERT INTO notifications (id, user_id, audience, title, body, kind, is_read, created_at, organization_id)
       VALUES ($1,NULL,'ORGANISER',$2,$3,'BOOKING',FALSE,$4,$5)`,
      [
        `ntf_${crypto.randomUUID().slice(0, 10)}`,
        `Exclusive Access claim submitted: ${current.referenceCode}`,
        `${payerName ?? current.memberName} marked ₹${updated.amountInr ?? Number(row.plan_price_inr)} as paid${ref ? ` (Ref: ${ref})` : ""}. Verify credit in your bank before approving.`,
        nowIso,
        current.organizationId ?? null
      ]
    );
    // Written in the claim transaction: the organiser inbox reads the payer name from here.
    await recordAuditLog(
      {
        actorUserId: actor.userId ?? null,
        actorEmail: updated.memberEmail || null,
        actorRole: "attendee",
        action: "PAYMENT_CLAIM_SUBMITTED",
        targetType: "membership",
        targetId: updated.id,
        afterJson: {
          referenceCode: updated.referenceCode,
          organizationId: updated.organizationId,
          submittedRef: ref,
          payerName,
          amountInr: updated.amountInr ?? null
        }
      },
      client
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    if ((err as { code?: string } | null)?.code === "23505") throw new Error(DUPLICATE_UTR_MESSAGE);
    throw err;
  } finally {
    client.release();
  }
  return updated;
}

/**
 * Organiser decision on an Exclusive Access payment. Row-locked, org-scoped,
 * idempotent when asked, audited. Approval activates the pass exactly once (a
 * repeat never re-extends the term); rejection closes the request.
 */
export async function decideMembershipPayment(
  membershipId: string,
  organizationId: string,
  input: CommunityPaymentDecisionInput,
  actor: { id: string; email: string | null; role: string },
  opts: CommunityDecisionOptions = {}
): Promise<{ membership: MembershipRecord; outcome: CommunityDecisionOutcome }> {
  const nowIso = new Date().toISOString();
  const pool = getPool();

  const plan = (
    m: { status: string; referenceCode: string; upiTxRef: string | null; revoked: boolean },
    amountInr: number
  ): { outcome: CommunityDecisionOutcome; organiserUtr: string | null } => {
    assertReference(input.expectedReferenceCode, m.referenceCode);
    if (opts.idempotent && input.decision === "APPROVE" && m.status === "ACTIVE" && !m.revoked) {
      return { outcome: "ALREADY_CONFIRMED", organiserUtr: null };
    }
    if (opts.idempotent && input.decision === "REJECT" && m.status === "REJECTED") {
      return { outcome: "ALREADY_REJECTED", organiserUtr: null };
    }
    if (!MEMBERSHIP_CLAIMABLE_STATUSES.has(m.status) || m.revoked) {
      throw new Error(
        input.decision === "REJECT" && m.status === "ACTIVE"
          ? "This pass is already active. Use Revoke to remove access."
          : `Exclusive Access payment cannot be verified in state ${m.status}.`
      );
    }
    if (input.decision === "REJECT") return { outcome: "REJECTED", organiserUtr: null };
    assertAmount(input.expectedAmountInr, amountInr);
    if (m.status === "AWAITING_VERIFICATION" && m.upiTxRef) {
      assertUtrUnchanged(input.expectedUtr, m.upiTxRef);
      return { outcome: "APPROVED", organiserUtr: null };
    }
    if (input.organiserUtr && input.organiserUtr.trim()) {
      return { outcome: "APPROVED", organiserUtr: normalizeUtr(input.organiserUtr) };
    }
    // No UTR on record: the organiser's bank-credit confirmation is the evidence.
    return { outcome: "APPROVED", organiserUtr: null };
  };

  let result: {
    membership: MembershipRecord;
    outcome: CommunityDecisionOutcome;
    before: { status: string; upiTxRef: string | null };
    amountInr: number;
  };

  if (!pool) {
    const store = getMemoryStore();
    const m = store.memberships.find((x) => x.id === membershipId && x.organizationId === organizationId);
    if (!m) throw new Error("Membership not found.");
    const planRow = store.membershipPlans.find((p) => p.id === m.planId);
    const amountInr = m.amountInr ?? planRow?.priceInr ?? 0;
    const before = { status: m.status, upiTxRef: m.upiTxRef };
    const { outcome, organiserUtr } = plan(
      { status: m.status, referenceCode: m.referenceCode, upiTxRef: m.upiTxRef, revoked: Boolean(m.revokedAt) },
      amountInr
    );
    if (outcome === "APPROVED") {
      if (organiserUtr) {
        if (findActiveUtrClaimInMemory(m.organizationId, organiserUtr, { kind: "EXCLUSIVE_ACCESS", id: m.id })) {
          throw new Error(DUPLICATE_UTR_MESSAGE);
        }
        m.upiTxRef = organiserUtr;
        m.paymentSubmittedAt = m.paymentSubmittedAt ?? nowIso;
      }
      const now = new Date();
      m.status = "ACTIVE";
      m.startsAt = now.toISOString();
      m.expiresAt = new Date(now.getTime() + (planRow?.durationDays ?? 30) * 86_400_000).toISOString();
      m.revokedAt = null;
      m.revokedReason = null;
      m.amountInr = amountInr;
      m.paymentVerifiedAt = nowIso;
      m.paymentVerifiedBy = actor.id;
    } else if (outcome === "REJECTED") {
      m.status = "REJECTED";
      m.revokedAt = nowIso;
      m.revokedReason = input.reason?.trim() || "Payment not received by organiser";
      m.paymentRejectionReason = m.revokedReason;
      m.paymentVerifiedAt = nowIso;
      m.paymentVerifiedBy = actor.id;
    }
    const links = store.membershipAccessLinks.filter((l) => l.planId === m.planId && l.isActive);
    result = {
      membership: {
        ...m,
        accessLinks: m.status === "ACTIVE" ? links : [],
        privateInviteUrl: m.status === "ACTIVE" ? links[0]?.inviteUrl ?? planRow?.privateInviteUrl ?? null : null
      },
      outcome,
      before,
      amountInr
    };
  } else {
    await ensureSchemaBootstrapped(pool);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const res = await client.query(
        `SELECT m.*, mp.name AS plan_name, mp.price_inr AS plan_price_inr, mp.duration_days, mp.private_invite_url
         FROM memberships m JOIN membership_plans mp ON mp.id = m.plan_id
         WHERE m.id = $1 AND m.organization_id = $2 FOR UPDATE OF m`,
        [membershipId, organizationId]
      );
      if (res.rowCount === 0) throw new Error("Membership not found.");
      const row = res.rows[0];
      const amountInr =
        row.amount_inr !== null && row.amount_inr !== undefined ? Number(row.amount_inr) : Number(row.plan_price_inr);
      const before = { status: String(row.status), upiTxRef: row.upi_tx_ref ? String(row.upi_tx_ref) : null };
      const { outcome, organiserUtr } = plan(
        {
          status: String(row.status),
          referenceCode: String(row.reference_code),
          upiTxRef: before.upiTxRef,
          revoked: Boolean(row.revoked_at)
        },
        amountInr
      );
      let afterRow: Record<string, unknown> = row;
      if (outcome === "APPROVED") {
        if (organiserUtr) {
          await lockUtrForOrg(client, organizationId, organiserUtr);
          if (
            await findActiveUtrClaim(client, organizationId, organiserUtr, { kind: "EXCLUSIVE_ACCESS", id: membershipId })
          ) {
            throw new Error(DUPLICATE_UTR_MESSAGE);
          }
        }
        const upd = await client.query(
          `UPDATE memberships
           SET status = 'ACTIVE',
               starts_at = NOW(),
               expires_at = NOW() + ($3::int * INTERVAL '1 day'),
               revoked_at = NULL,
               revoked_reason = NULL,
               upi_tx_ref = COALESCE($4, upi_tx_ref),
               payment_submitted_at = COALESCE(payment_submitted_at, $5),
               amount_inr = $6,
               payment_verified_at = $5,
               payment_verified_by = $7
           WHERE id = $1 AND organization_id = $2 AND status IN ('PENDING_PAYMENT', 'AWAITING_VERIFICATION')
           RETURNING *`,
          [membershipId, organizationId, Number(row.duration_days), organiserUtr, nowIso, amountInr, actor.id]
        );
        if (upd.rowCount !== 1) throw new Error("Exclusive Access state changed concurrently; reload and retry.");
        afterRow = { ...upd.rows[0], plan_name: row.plan_name, private_invite_url: row.private_invite_url };
        await client.query(
          `INSERT INTO notifications (id, user_id, audience, title, body, kind, is_read, created_at)
           VALUES ($1,$2,'USER',$3,$4,'BOOKING',FALSE,$5)`,
          [
            `ntf_${crypto.randomUUID().slice(0, 10)}`,
            row.user_id ? String(row.user_id) : null,
            `Payment verified: ${String(row.plan_name)}`,
            `Organiser confirmed your direct UPI payment for ${String(row.reference_code)}. Your Exclusive Access pass is active.`,
            nowIso
          ]
        );
      } else if (outcome === "REJECTED") {
        const reason = input.reason?.trim() || "Payment not received by organiser";
        const upd = await client.query(
          `UPDATE memberships
           SET status = 'REJECTED', revoked_at = $3, revoked_reason = $4, payment_rejection_reason = $4,
               payment_verified_at = $3, payment_verified_by = $5
           WHERE id = $1 AND organization_id = $2 RETURNING *`,
          [membershipId, organizationId, nowIso, reason, actor.id]
        );
        afterRow = { ...upd.rows[0], plan_name: row.plan_name };
        await client.query(
          `INSERT INTO notifications (id, user_id, audience, title, body, kind, is_read, created_at)
           VALUES ($1,$2,'USER',$3,$4,'BOOKING',FALSE,$5)`,
          [
            `ntf_${crypto.randomUUID().slice(0, 10)}`,
            row.user_id ? String(row.user_id) : null,
            `Payment not verified: ${String(row.plan_name)}`,
            `Organiser rejected payment verification for ${String(row.reference_code)}: ${reason}.`,
            nowIso
          ]
        );
      }
      await client.query("COMMIT");
      const linksRes = await pool.query(
        "SELECT * FROM membership_access_links WHERE plan_id = $1 AND is_active = TRUE ORDER BY created_at ASC",
        [String(row.plan_id)]
      );
      result = {
        membership: mapMembershipRow(afterRow, true, linksRes.rows.map(mapAccessLinkRow)),
        outcome,
        before,
        amountInr
      };
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      if ((err as { code?: string } | null)?.code === "23505") throw new Error(DUPLICATE_UTR_MESSAGE);
      throw err;
    } finally {
      client.release();
    }
  }

  if (result.outcome === "APPROVED" || result.outcome === "REJECTED") {
    await recordAuditLog({
      actorUserId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: result.outcome === "APPROVED" ? "PAYMENT_VERIFIED_APPROVED" : "PAYMENT_VERIFIED_REJECTED",
      targetType: "membership",
      targetId: membershipId,
      beforeJson: result.before,
      afterJson: {
        referenceCode: result.membership.referenceCode,
        amountInr: result.amountInr,
        status: result.membership.status,
        upiTxRef: result.membership.upiTxRef,
        reason: result.outcome === "REJECTED" ? result.membership.paymentRejectionReason ?? null : null,
        verifiedBy: actor.id,
        verifiedAt: nowIso
      }
    });
  }
  return { membership: result.membership, outcome: result.outcome };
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
    organiserUtr?: string;
  },
  actor: { id: string; email: string | null; role: string }
): Promise<MembershipRecord> {
  // Payment decisions go through the single guarded, idempotent path.
  if (input.action === "ACTIVATE" || input.action === "REJECT") {
    const { membership } = await decideMembershipPayment(
      input.membershipId,
      input.organizationId,
      input.action === "ACTIVATE"
        ? { decision: "APPROVE", organiserUtr: input.organiserUtr }
        : { decision: "REJECT", reason: input.reason },
      actor,
      { idempotent: true }
    );
    return membership;
  }
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const m = store.memberships.find((x) => x.id === input.membershipId && x.organizationId === input.organizationId);
    if (!m) throw new Error("Membership not found.");
    const plan = store.membershipPlans.find((p) => p.id === m.planId);
    const links = store.membershipAccessLinks.filter((l) => l.planId === m.planId && l.isActive);
    if (input.action === "REVOKE") {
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
  if (input.action === "REVOKE") {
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
