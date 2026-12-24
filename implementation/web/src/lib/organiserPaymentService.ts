import crypto from "node:crypto";
import { isMarketplaceMode } from "./marketplace/config.ts";
import {
  ROLE_PERMISSIONS,
  buildDirectUpiPaymentInstructions,
  buildUpiPaymentUri,
  canTransitionBookingStatus,
  hasPermission,
  isValidUpiVpa,
  normalizeUtr,
  submitUpiPaymentClaimSchema,
  upsertOrganiserPaymentProfileSchema,
  verifyOrganiserPaymentSchema,
  type AppRole,
  type BookingRecord,
  type DirectUpiPaymentInstructions,
  type OrganiserPaymentProfile,
  type PublicOrganiserPaymentInfo,
  type RoleAssignmentRecord,
  type TicketPass
} from "@nightlifez/shared";
import { signQrPayload } from "./auth.ts";
import { recordAuditLog } from "./authStore.ts";
import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import { getPool } from "./db.ts";
import { evaluateCommissionForBookingTx, reverseCommissionForBookingTx } from "./growthEngineService.ts";
import { getMemoryStore } from "./memoryStore.ts";
import { listBookings } from "./repository.ts";
import { getDemoAuthSecret, isCloudflareWorkersRuntime, isDemoMode, isProductionRuntime } from "./runtimeEnv.ts";
import { DUPLICATE_UTR_MESSAGE, findActiveUtrClaim, findActiveUtrClaimInMemory, lockUtrForOrg } from "./utrRegistry.ts";

export async function getOrganiserPaymentProfile(organizationId: string): Promise<OrganiserPaymentProfile> {
  const pool = getPool();
  if (!pool) {
    const existing = getMemoryStore().organiserPaymentProfiles.find((p) => p.organizationId === organizationId);
    if (existing) return existing;
    return {
      organizationId,
      upiEnabled: false,
      upiId: null,
      payeeDisplayName: null,
      paymentInstructions: null,
      providerMode: "DEMO_SANDBOX",
      updatedAt: new Date(0).toISOString(),
      updatedBy: null
    };
  }

  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    "SELECT * FROM organiser_payment_profiles WHERE organization_id = $1 LIMIT 1",
    [organizationId]
  );
  if (res.rowCount === 0) {
    return {
      organizationId,
      upiEnabled: false,
      upiId: null,
      payeeDisplayName: null,
      paymentInstructions: null,
      providerMode: "DEMO_SANDBOX",
      updatedAt: new Date(0).toISOString(),
      updatedBy: null
    };
  }
  const r = res.rows[0];
  const upiEnabled = Boolean(r.upi_enabled);
  return {
    organizationId: String(r.organization_id),
    upiEnabled,
    upiId: r.upi_id ? String(r.upi_id) : null,
    payeeDisplayName: r.payee_display_name ? String(r.payee_display_name) : null,
    paymentInstructions: r.payment_instructions ? String(r.payment_instructions) : null,
    providerMode: upiEnabled ? "DIRECT_UPI" : "DEMO_SANDBOX",
    updatedAt: new Date(String(r.updated_at)).toISOString(),
    updatedBy: r.updated_by ? String(r.updated_by) : null
  };
}

export async function getPublicOrganiserPaymentInfo(organizationId: string): Promise<PublicOrganiserPaymentInfo> {
  const profile = await getOrganiserPaymentProfile(organizationId);
  if (isMarketplaceMode() || !profile.upiEnabled || !isValidUpiVpa(profile.upiId)) {
    return {
      organizationId,
      upiEnabled: false,
      upiId: null,
      payeeDisplayName: null,
      paymentInstructions: null
    };
  }
  return {
    organizationId,
    upiEnabled: true,
    upiId: profile.upiId,
    payeeDisplayName: profile.payeeDisplayName,
    paymentInstructions: profile.paymentInstructions
  };
}

/**
 * Server-side Direct UPI instructions for one payment. The amount and reference
 * come from the server's own record (never from the browser), and the VPA and payee
 * name come from the payment's own organisation, so another organiser's details
 * can never be shown. Returns null when nothing is payable (₹0) or Direct UPI is
 * not configured. Throws `UpiPaymentRequestError` if the configuration or amount is
 * invalid, so callers fail closed.
 */
export async function buildOrgDirectUpiInstructions(
  organizationId: string,
  amountInr: number,
  referenceCode: string,
  payByIso: string | null = null
): Promise<DirectUpiPaymentInstructions | null> {
  if (!(amountInr > 0)) return null;
  const info = await getPublicOrganiserPaymentInfo(organizationId);
  if (!info.upiEnabled || !info.upiId || !info.payeeDisplayName) return null;
  return buildDirectUpiPaymentInstructions({
    upiId: info.upiId,
    payeeName: info.payeeDisplayName,
    amountInr,
    referenceCode,
    organiserInstructions: info.paymentInstructions,
    payByIso
  });
}

export async function upsertOrganiserPaymentProfile(
  organizationId: string,
  rawInput: unknown,
  actor: { id: string; email: string | null; role: string }
): Promise<OrganiserPaymentProfile> {
  if (isMarketplaceMode()) throw new Error("Buyers pay NIGHTLIFEZ, and we settle to your bank account the day after the sale.");
  const input = upsertOrganiserPaymentProfileSchema.parse(rawInput);
  const nowIso = new Date().toISOString();
  const next: OrganiserPaymentProfile = {
    organizationId,
    upiEnabled: input.upiEnabled,
    upiId: input.upiId?.trim() || null,
    payeeDisplayName: input.payeeDisplayName?.trim() || null,
    paymentInstructions: input.paymentInstructions?.trim() || null,
    providerMode: input.upiEnabled ? "DIRECT_UPI" : "DEMO_SANDBOX",
    updatedAt: nowIso,
    updatedBy: actor.id
  };

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    if (!store.organizations.some((o) => o.id === organizationId)) {
      throw new Error("Organization not found.");
    }
    const idx = store.organiserPaymentProfiles.findIndex((p) => p.organizationId === organizationId);
    const before = idx >= 0 ? structuredClone(store.organiserPaymentProfiles[idx]) : null;
    if (idx >= 0) store.organiserPaymentProfiles[idx] = next;
    else store.organiserPaymentProfiles.push(next);

    await recordAuditLog({
      actorUserId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: "PAYMENT_PROFILE_UPDATED",
      targetType: "organization_payment_profile",
      targetId: organizationId,
      beforeJson: before,
      afterJson: next
    });
    return next;
  }

  await ensureSchemaBootstrapped(pool);
  const orgCheck = await pool.query("SELECT id FROM organizations WHERE id = $1 LIMIT 1", [organizationId]);
  if (orgCheck.rowCount === 0) throw new Error("Organization not found.");

  await pool.query(
    `INSERT INTO organiser_payment_profiles (organization_id, upi_enabled, upi_id, payee_display_name, payment_instructions, updated_by, updated_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7)
     ON CONFLICT (organization_id) DO UPDATE SET
       upi_enabled = EXCLUDED.upi_enabled,
       upi_id = EXCLUDED.upi_id,
       payee_display_name = EXCLUDED.payee_display_name,
       payment_instructions = EXCLUDED.payment_instructions,
       updated_by = EXCLUDED.updated_by,
       updated_at = EXCLUDED.updated_at`,
    [organizationId, next.upiEnabled, next.upiId, next.payeeDisplayName, next.paymentInstructions, actor.id, nowIso]
  );

  await recordAuditLog({
    actorUserId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: "PAYMENT_PROFILE_UPDATED",
    targetType: "organization_payment_profile",
    targetId: organizationId,
    afterJson: next
  });
  return next;
}

export async function expireStaleUpiBookings(): Promise<number> {
  const nowMs = Date.now();
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    let count = 0;
    for (const b of store.bookings) {
      if (
        b.status === "AWAITING_PAYMENT_VERIFICATION" &&
        // A booking whose buyer already submitted a UTR is waiting on the organiser,
        // not on the buyer: it must never expire out of the verification queue.
        !b.paymentSubmittedAt &&
        b.paymentExpiresAt &&
        new Date(b.paymentExpiresAt).getTime() <= nowMs
      ) {
        b.status = "EXPIRED";
        b.paymentStatus = "CANCELLED";
        const evt = store.events.find((e) => e.id === b.eventId);
        if (evt) {
          for (const item of b.items) {
            const tier = evt.tiers.find((t) => t.id === item.tierId);
            if (tier) tier.remainingQuota += item.quantity;
          }
        }
        count++;
      }
    }
    return count;
  }

  await ensureSchemaBootstrapped(pool);
  // One atomic statement (one round trip): expire the unpaid holds, then return their stock.
  // It runs on the checkout and quote polls, so it must stay cheap: the partial index
  // idx_bookings_upi_unpaid_expiry covers the WHERE. A concurrent sweep blocks on the
  // booking row lock, re-checks status = AWAITING_PAYMENT_VERIFICATION and skips the row, so
  // stock is never returned twice.
  const res = await pool.query(
    `WITH expired AS (
       UPDATE bookings SET status = 'EXPIRED', payment_status = 'CANCELLED'
        WHERE status = 'AWAITING_PAYMENT_VERIFICATION'
          AND payment_submitted_at IS NULL
          AND payment_expires_at IS NOT NULL
          AND payment_expires_at <= NOW()
       RETURNING id
     ),
     released AS (
       SELECT bi.tier_id, SUM(bi.quantity)::int AS qty
         FROM booking_items bi JOIN expired e ON e.id = bi.booking_id
        GROUP BY bi.tier_id
     ),
     restocked AS (
       UPDATE ticket_tiers t SET remaining_quota = t.remaining_quota + r.qty
         FROM released r WHERE t.id = r.tier_id
       RETURNING t.id
     )
     SELECT (SELECT COUNT(*) FROM expired)::int AS expired, (SELECT COUNT(*) FROM restocked)::int AS restocked`
  );
  return Number(res.rows[0]?.expired ?? 0);
}

export async function listOrganiserPaymentVerifications(organizationId: string): Promise<BookingRecord[]> {
  await expireStaleUpiBookings();
  const bookings = await listBookings({ organizationId });
  return bookings.filter(
    (b) =>
      b.paymentChannel === "ORGANISER_UPI" ||
      b.status === "AWAITING_PAYMENT_VERIFICATION" ||
      Boolean(b.paymentSubmittedAt)
  );
}

export async function buildBookingUpiPayload(booking: BookingRecord): Promise<{
  upiId: string;
  payeeDisplayName: string;
  paymentInstructions: string | null;
  upiUri: string;
} | null> {
  if (!booking.organizationId) return null;
  const info = await getPublicOrganiserPaymentInfo(booking.organizationId);
  if (!info.upiEnabled || !info.upiId || !info.payeeDisplayName || !(booking.totalInr > 0)) return null;
  const upiUri = buildUpiPaymentUri({
    upiId: info.upiId,
    payeeName: info.payeeDisplayName,
    amountInr: booking.totalInr,
    referenceCode: booking.referenceCode
  });
  return {
    upiId: info.upiId,
    payeeDisplayName: info.payeeDisplayName,
    paymentInstructions: info.paymentInstructions,
    upiUri
  };
}

const EPHEMERAL_DEV_SECRET = crypto.randomBytes(32).toString("hex");
const DEFAULT_WALLET_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days
const CURRENT_WALLET_TOKEN_VERSION = 1;

export function getClaimTokenSecret(): string {
  const configured = isDemoMode()
    ? getDemoAuthSecret()
    : (process.env.NIGHTLIFEZ_AUTH_SECRET || process.env.AUTH_SECRET || "").trim();
  const isDeployedOrProd =
    process.env.VERCEL === "1" ||
    Boolean(process.env.VERCEL_ENV) ||
    isCloudflareWorkersRuntime() ||
    isProductionRuntime();
  if (configured) {
    if (Buffer.byteLength(configured, "utf8") < 32) {
      throw new Error("NIGHTLIFEZ_AUTH_SECRET must be at least 32 bytes.");
    }
    return configured;
  }
  if (isDeployedOrProd) {
    throw new Error("NIGHTLIFEZ_AUTH_SECRET is required in deployed and production environments.");
  }
  return EPHEMERAL_DEV_SECRET;
}

export function createUpiClaimToken(bookingId: string, referenceCode: string): string {
  const payload = `upi-claim:${bookingId}:${referenceCode}`;
  return crypto.createHmac("sha256", getClaimTokenSecret()).update(payload).digest("hex");
}

export function verifyUpiClaimToken(token: string, bookingId: string, referenceCode: string): boolean {
  const expected = createUpiClaimToken(bookingId, referenceCode);
  const a = Buffer.from(token, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createWalletAccessToken(
  bookingId: string,
  referenceCode: string,
  options?: { ttlSeconds?: number; version?: number }
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const ttlSec = options?.ttlSeconds ?? DEFAULT_WALLET_TTL_SECONDS;
  const body = Buffer.from(
    JSON.stringify({
      b: bookingId,
      r: referenceCode,
      p: "wallet-access",
      iat: nowSec,
      exp: nowSec + ttlSec,
      v: options?.version ?? CURRENT_WALLET_TOKEN_VERSION
    }),
    "utf8"
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", getClaimTokenSecret())
    .update(`wallet-access:${body}`)
    .digest("hex");
  return `${body}.${sig}`;
}

export function verifyWalletAccessToken(
  token: string,
  options?: { minVersion?: number }
): { bookingId: string; referenceCode: string; iat: number; exp: number; version: number } | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;
  const expected = crypto
    .createHmac("sha256", getClaimTokenSecret())
    .update(`wallet-access:${body}`)
    .digest("hex");
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
      b?: string;
      r?: string;
      p?: string;
      iat?: number;
      exp?: number;
      v?: number;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    const minVersion = options?.minVersion ?? CURRENT_WALLET_TOKEN_VERSION;
    if (
      parsed.p !== "wallet-access" ||
      !parsed.b ||
      !parsed.r ||
      typeof parsed.iat !== "number" ||
      typeof parsed.exp !== "number" ||
      typeof parsed.v !== "number" ||
      parsed.exp <= nowSec ||
      parsed.v < minVersion
    ) {
      return null;
    }
    return {
      bookingId: parsed.b,
      referenceCode: parsed.r,
      iat: parsed.iat,
      exp: parsed.exp,
      version: parsed.v
    };
  } catch {
    return null;
  }
}

/** Single UTR rule shared by every module (see `normalizeUtr` in @nightlifez/shared). */
export function normalizeUtrReference(raw: string): string {
  return normalizeUtr(raw);
}

/** Blank → null ("not given"); anything else must be a well-formed UTR. */
function optionalUtr(raw: string | null | undefined): string | null {
  return raw && raw.trim() ? normalizeUtrReference(raw) : null;
}

export interface PaymentVerificationActor {
  id: string;
  email: string | null;
  role: string;
  roles?: readonly AppRole[];
  roleAssignments?: readonly Pick<RoleAssignmentRecord, "role" | "organizationId" | "venueSlug" | "eventId">[];
}

function assertPaymentManagePermission(actor: PaymentVerificationActor, organizationId: string | null | undefined): void {
  if (actor.roleAssignments && actor.roleAssignments.length > 0) {
    if (!hasPermission(actor.roleAssignments, "org:payments:manage", { organizationId: organizationId ?? null })) {
      throw new Error("Forbidden: missing org:payments:manage permission for this organization.");
    }
    return;
  }
  const roleList = actor.roles && actor.roles.length > 0 ? actor.roles : [actor.role as AppRole];
  const allowed = roleList.some((r) => (ROLE_PERMISSIONS[r] ?? []).includes("org:payments:manage"));
  if (!allowed) {
    throw new Error("Forbidden: missing org:payments:manage permission.");
  }
}

export async function submitAttendeeUpiClaim(
  bookingId: string,
  rawInput: unknown,
  actorUserId?: string | null
): Promise<BookingRecord> {
  await expireStaleUpiBookings();
  const input = submitUpiPaymentClaimSchema.parse(rawInput);
  const nowIso = new Date().toISOString();

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const booking = store.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new Error("Booking not found.");
    if (booking.userId) {
      if (!actorUserId) {
        throw new Error("Unauthorized: sign in to submit a payment claim for this booking.");
      }
      if (booking.userId !== actorUserId) {
        throw new Error("Forbidden: cannot update another attendee's booking.");
      }
    } else if (!input.claimToken || !verifyUpiClaimToken(input.claimToken, booking.id, booking.referenceCode)) {
      throw new Error("Forbidden: valid booking claim token is required for guest payment claims.");
    }
    if (booking.status !== "AWAITING_PAYMENT_VERIFICATION") {
      throw new Error(`Booking is in state ${booking.status} and cannot accept a UPI claim.`);
    }
    if (
      !booking.paymentSubmittedAt &&
      booking.paymentExpiresAt &&
      Date.parse(booking.paymentExpiresAt) <= Date.now()
    ) {
      throw new Error("Booking payment hold has expired. Please start a new checkout.");
    }
    if (input.expectedAmountInr !== undefined && input.expectedAmountInr !== booking.totalInr) {
      throw new Error(`Amount mismatch: expected ₹${booking.totalInr}, got ₹${input.expectedAmountInr}.`);
    }
    const cleanRef = optionalUtr(input.transactionRef);
    if (cleanRef && findActiveUtrClaimInMemory(booking.organizationId, cleanRef, { kind: "EVENT_TICKET", id: booking.id })) {
      throw new Error(DUPLICATE_UTR_MESSAGE);
    }
    booking.paymentSubmittedAt = nowIso;
    booking.paymentSubmittedRef = cleanRef;

    store.notifications.unshift({
      id: `ntf_${crypto.randomUUID().slice(0, 10)}`,
      userId: null,
      audience: "ORGANISER",
      organizationId: booking.organizationId ?? null,
      title: `UPI claim submitted: ${booking.referenceCode}`,
      body: `${booking.attendeeName} marked ₹${booking.totalInr} as paid${
        booking.paymentSubmittedRef ? ` (Ref: ${booking.paymentSubmittedRef})` : ""
      }. Verify credit in your UPI app before approving.`,
      kind: "BOOKING",
      isRead: false,
      createdAt: nowIso
    });
    await recordAuditLog({
      actorUserId: actorUserId ?? null,
      actorEmail: booking.attendeeEmail || null,
      actorRole: actorUserId ? "attendee" : "guest",
      action: "PAYMENT_CLAIM_SUBMITTED",
      targetType: "booking",
      targetId: booking.id,
      afterJson: {
        referenceCode: booking.referenceCode,
        organizationId: booking.organizationId ?? null,
        submittedRef: cleanRef,
        payerName: input.payerName ?? null,
        totalInr: booking.totalInr
      }
    });
    return booking;
  }

  await ensureSchemaBootstrapped(pool);
  const submittedRef = optionalUtr(input.transactionRef);
  const client = await pool.connect();
  let eventIdForReload = "";
  try {
    await client.query("BEGIN");
    const res = await client.query("SELECT * FROM bookings WHERE id = $1 FOR UPDATE", [bookingId]);
    if (res.rowCount === 0) throw new Error("Booking not found.");
    const row = res.rows[0];
    if (row.user_id) {
      if (!actorUserId) {
        throw new Error("Unauthorized: sign in to submit a payment claim for this booking.");
      }
      if (String(row.user_id) !== actorUserId) {
        throw new Error("Forbidden: cannot update another attendee's booking.");
      }
    } else if (
      !input.claimToken ||
      !verifyUpiClaimToken(input.claimToken, String(row.id), String(row.reference_code))
    ) {
      throw new Error("Forbidden: valid booking claim token is required for guest payment claims.");
    }
    if (String(row.status) !== "AWAITING_PAYMENT_VERIFICATION") {
      throw new Error(`Booking is in state ${String(row.status)} and cannot accept a UPI claim.`);
    }
    if (
      !row.payment_submitted_at &&
      row.payment_expires_at &&
      new Date(String(row.payment_expires_at)).getTime() <= Date.now()
    ) {
      throw new Error("Booking payment hold has expired. Please start a new checkout.");
    }
    if (input.expectedAmountInr !== undefined && input.expectedAmountInr !== Number(row.total_inr)) {
      throw new Error(`Amount mismatch: expected ₹${Number(row.total_inr)}, got ₹${input.expectedAmountInr}.`);
    }

    const orgId = row.organization_id ? String(row.organization_id) : "";
    // Cross-module: the same UTR may not back an event booking AND a membership/trip claim.
    if (submittedRef) {
      await lockUtrForOrg(client, orgId, submittedRef);
      if (await findActiveUtrClaim(client, orgId, submittedRef, { kind: "EVENT_TICKET", id: bookingId })) {
        throw new Error(DUPLICATE_UTR_MESSAGE);
      }
    }

    await client.query(
      "UPDATE bookings SET payment_submitted_at = $2, payment_submitted_ref = $3 WHERE id = $1",
      [bookingId, nowIso, submittedRef]
    );
    await client.query(
      `INSERT INTO notifications (id, user_id, audience, title, body, kind, is_read, created_at, organization_id)
       VALUES ($1,NULL,'ORGANISER',$2,$3,'BOOKING',FALSE,$4,$5)`,
      [
        `ntf_${crypto.randomUUID().slice(0, 10)}`,
        `UPI claim submitted: ${String(row.reference_code)}`,
        `${input.payerName ?? String(row.attendee_name)} marked ₹${Number(row.total_inr)} as paid${
          submittedRef ? ` (Ref: ${submittedRef})` : ""
        }. Verify credit in your UPI app before approving.`,
        nowIso,
        orgId || null
      ]
    );
    eventIdForReload = String(row.event_id);
    // Written in the claim transaction: the organiser inbox reads the payer name from here.
    await recordAuditLog(
      {
        actorUserId: actorUserId ?? null,
        actorEmail: row.attendee_email ? String(row.attendee_email) : null,
        actorRole: actorUserId ? "attendee" : "guest",
        action: "PAYMENT_CLAIM_SUBMITTED",
        targetType: "booking",
        targetId: bookingId,
        afterJson: {
          referenceCode: String(row.reference_code),
          organizationId: row.organization_id ? String(row.organization_id) : null,
          submittedRef,
          payerName: input.payerName ?? null,
          totalInr: Number(row.total_inr)
        }
      },
      client
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    const pgCode = (err as { code?: string } | null)?.code;
    if (pgCode === "23505") {
      throw new Error(DUPLICATE_UTR_MESSAGE);
    }
    throw err;
  } finally {
    client.release();
  }

  const all = await listBookings({ eventId: eventIdForReload });
  return all.find((b) => b.id === bookingId)!;
}

export type VerifyPaymentOutcome = "APPROVED" | "REJECTED" | "ALREADY_CONFIRMED" | "ALREADY_REJECTED";

export interface VerifyPaymentOptions {
  /** Return the existing result instead of an error when the same decision was already applied. */
  idempotent?: boolean;
}

function assertExpectedReference(expected: string | undefined, actual: string): void {
  if (expected !== undefined && expected.trim().toUpperCase() !== actual.trim().toUpperCase()) {
    throw new Error(`Reference mismatch: you are approving ${expected} but this payment is ${actual}. Reload the inbox.`);
  }
}

function assertExpectedUtr(expected: string | undefined, stored: string): void {
  if (expected !== undefined && expected.trim() !== "" && normalizeUtrReference(expected) !== stored) {
    throw new Error("The buyer's UTR changed since you opened this payment. Reload the inbox and check the credit again.");
  }
}

/**
 * WhatsApp PDF pass delivery after a committed approval. Loaded lazily to keep
 * the payment module free of a static import cycle; never throws, so delivery
 * can't affect the verified payment.
 */
async function deliverPassesAfterVerifiedPayment(bookingId: string): Promise<void> {
  try {
    // A WhatsApp catalog checkout for this booking moves to PAYMENT_VERIFIED (no-op otherwise).
    const { markCheckoutPaymentVerified } = await import("./waCommerce/checkoutSync.ts");
    await markCheckoutPaymentVerified(bookingId);
  } catch (err) {
    console.error("[wa-checkout] payment-verified sync failed", err instanceof Error ? err.message : err);
  }
  try {
    const { onBookingPaymentVerified } = await import("./passDeliveryService.ts");
    await onBookingPaymentVerified(bookingId);
  } catch {
    // onBookingPaymentVerified already records ops events; a failed import must not undo the payment.
  }
}

export async function verifyOrganiserUpiPayment(
  bookingId: string,
  rawInput: unknown,
  actor: PaymentVerificationActor
): Promise<BookingRecord> {
  return (await verifyOrganiserUpiPaymentDetailed(bookingId, rawInput, actor)).booking;
}

export async function verifyOrganiserUpiPaymentDetailed(
  bookingId: string,
  rawInput: unknown,
  actor: PaymentVerificationActor,
  opts: VerifyPaymentOptions = {}
): Promise<{ booking: BookingRecord; outcome: VerifyPaymentOutcome }> {
  await expireStaleUpiBookings();
  const input = verifyOrganiserPaymentSchema.parse(rawInput);
  const nowIso = new Date().toISOString();

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const booking = store.bookings.find((b) => b.id === bookingId);
    if (!booking) throw new Error("Booking not found.");
    assertPaymentManagePermission(actor, booking.organizationId);
    assertExpectedReference(input.expectedReferenceCode, booking.referenceCode);
    if (opts.idempotent && input.decision === "APPROVE" && booking.status === "CONFIRMED") {
      return {
        booking: {
          ...booking,
          attendees: store.bookingAttendees.filter((a) => a.bookingId === booking.id),
          tickets: store.tickets.filter((t) => t.bookingId === booking.id)
        },
        outcome: "ALREADY_CONFIRMED"
      };
    }
    if (opts.idempotent && input.decision === "REJECT" && booking.status === "REJECTED") {
      return { booking, outcome: "ALREADY_REJECTED" };
    }
    if (booking.status !== "AWAITING_PAYMENT_VERIFICATION") {
      throw new Error(`Booking cannot be verified in state ${booking.status}.`);
    }
    if (input.expectedAmountInr !== undefined && input.expectedAmountInr !== booking.totalInr) {
      throw new Error(`Payment amount mismatch: expected ₹${booking.totalInr}, got ₹${input.expectedAmountInr}.`);
    }

    if (input.decision === "APPROVE") {
      if (booking.paymentSubmittedRef) {
        assertExpectedUtr(input.expectedUtr, normalizeUtrReference(booking.paymentSubmittedRef));
      } else if (input.organiserUtr && input.organiserUtr.trim()) {
        const organiserUtr = normalizeUtrReference(input.organiserUtr);
        if (findActiveUtrClaimInMemory(booking.organizationId, organiserUtr, { kind: "EVENT_TICKET", id: booking.id })) {
          throw new Error(DUPLICATE_UTR_MESSAGE);
        }
        booking.paymentSubmittedRef = organiserUtr;
        booking.paymentSubmittedAt = booking.paymentSubmittedAt ?? nowIso;
      }
      if (!canTransitionBookingStatus(booking.status, "CONFIRMED")) {
        throw new Error("Invalid booking state transition.");
      }
      const existingTickets = store.tickets.filter((t) => t.bookingId === booking.id);
      if (existingTickets.length > 0) {
        throw new Error("Tickets already issued for this booking.");
      }

      const attendees = store.bookingAttendees.filter((a) => a.bookingId === booking.id);
      const tickets: TicketPass[] = [];
      let attCursor = 0;
      for (const item of booking.items) {
        for (let i = 0; i < item.quantity; i++) {
          const att = attendees[attCursor++];
          const ticketId = `tkt_${crypto.randomUUID().slice(0, 12)}`;
          const ticketCode = `NLZ-TKT-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
          const tkt: TicketPass = {
            id: ticketId,
            bookingId: booking.id,
            eventId: booking.eventId,
            eventTitle: booking.eventTitle,
            tierId: item.tierId,
            tierName: item.tierName,
            holderName: att?.fullName ?? booking.attendeeName,
            holderEmail: att?.email ?? booking.attendeeEmail,
            ticketCode,
            qrToken: signQrPayload(ticketId, booking.eventId, ticketCode),
            seatLabel: item.seatLabels?.[i] ?? null,
            status: "VALID",
            checkedInAt: null,
            checkedInBy: null
          };
          tickets.push(tkt);
          if (att) att.ticketId = ticketId;
        }
      }

      booking.status = "CONFIRMED";
      booking.paymentStatus = "CONFIRMED";
      booking.paymentChannel = booking.paymentChannel ?? "ORGANISER_UPI";
      booking.paymentMode = "DIRECT_ORGANISER_UPI";
      booking.paymentVerifiedAt = nowIso;
      booking.paymentVerifiedBy = actor.id;
      booking.paymentRef = booking.paymentSubmittedRef || `DIRECT-UPI-${Date.now()}`;
      store.tickets.push(...tickets);

      const netSale = Math.max(0, booking.subtotalInr - booking.discountInr);
      const ledgerMode = isDemoMode() ? "DEMO_LEDGER" : "DIRECT_ORGANISER_UPI";
      store.ledger.unshift(
        {
          id: `led_${crypto.randomUUID().slice(0, 10)}`,
          organizationId: booking.organizationId ?? null,
          bookingId: booking.id,
          refundId: null,
          settlementId: null,
          entryType: "TICKET_SALE",
          amountInr: netSale,
          currency: "INR",
          mode: ledgerMode,
          note: `Direct UPI verified sale ${booking.referenceCode}`,
          createdAt: nowIso
        },
        {
          id: `led_${crypto.randomUUID().slice(0, 10)}`,
          organizationId: booking.organizationId ?? null,
          bookingId: booking.id,
          refundId: null,
          settlementId: null,
          entryType: "PLATFORM_FEE",
          amountInr: booking.convenienceFeeInr,
          currency: "INR",
          mode: ledgerMode,
          note: `Platform convenience fee ${booking.referenceCode}`,
          createdAt: nowIso
        },
        {
          id: `led_${crypto.randomUUID().slice(0, 10)}`,
          organizationId: booking.organizationId ?? null,
          bookingId: booking.id,
          refundId: null,
          settlementId: null,
          entryType: "GST",
          amountInr: booking.gstInr,
          currency: "INR",
          mode: ledgerMode,
          note: `GST on platform fee ${booking.referenceCode}`,
          createdAt: nowIso
        }
      );

      await evaluateCommissionForBookingTx(booking);

      store.notifications.unshift({
        id: `ntf_${crypto.randomUUID().slice(0, 10)}`,
        userId: booking.userId ?? null,
        audience: "USER",
        title: `Payment verified: ${booking.eventTitle}`,
        body: `Organiser confirmed your direct UPI payment for ${booking.referenceCode}. Your QR passes are ready.`,
        kind: "BOOKING",
        isRead: false,
        createdAt: nowIso
      });

      await recordAuditLog({
        actorUserId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: "PAYMENT_VERIFIED_APPROVED",
        targetType: "booking",
        targetId: booking.id,
        afterJson: {
          referenceCode: booking.referenceCode,
          totalInr: booking.totalInr,
          paymentChannel: booking.paymentChannel,
          paymentStatus: booking.paymentStatus,
          paymentRef: booking.paymentRef,
          verifiedBy: actor.id,
          verifiedAt: nowIso
        }
      });

      await deliverPassesAfterVerifiedPayment(booking.id);
      return { booking: { ...booking, attendees, tickets }, outcome: "APPROVED" };
    }

    // REJECT -> release inventory once
    booking.status = "REJECTED";
    booking.paymentStatus = "FAILED";
    booking.paymentVerifiedAt = nowIso;
    booking.paymentVerifiedBy = actor.id;
    booking.paymentRejectionReason = input.reason ?? "Payment not received by organiser";
    await reverseCommissionForBookingTx(booking.id, booking.paymentRejectionReason);

    const evt = store.events.find((e) => e.id === booking.eventId);
    if (evt) {
      for (const item of booking.items) {
        const tier = evt.tiers.find((t) => t.id === item.tierId);
        if (tier) tier.remainingQuota += item.quantity;
      }
    }

    store.notifications.unshift({
      id: `ntf_${crypto.randomUUID().slice(0, 10)}`,
      userId: booking.userId ?? null,
      audience: "USER",
      title: `Payment not verified: ${booking.eventTitle}`,
      body: `Organiser rejected payment verification for ${booking.referenceCode}: ${booking.paymentRejectionReason}.`,
      kind: "BOOKING",
      isRead: false,
      createdAt: nowIso
    });

    await recordAuditLog({
      actorUserId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: "PAYMENT_VERIFIED_REJECTED",
      targetType: "booking",
      targetId: booking.id,
      afterJson: {
        referenceCode: booking.referenceCode,
        reason: booking.paymentRejectionReason
      }
    });

    return { booking, outcome: "REJECTED" };
  }

  await ensureSchemaBootstrapped(pool);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const bRes = await client.query("SELECT * FROM bookings WHERE id = $1 FOR UPDATE", [bookingId]);
    if (bRes.rowCount === 0) throw new Error("Booking not found.");
    const row = bRes.rows[0];
    assertPaymentManagePermission(actor, row.organization_id ? String(row.organization_id) : null);
    assertExpectedReference(input.expectedReferenceCode, String(row.reference_code));
    const currentStatus = String(row.status);
    if (
      opts.idempotent &&
      ((input.decision === "APPROVE" && currentStatus === "CONFIRMED") ||
        (input.decision === "REJECT" && currentStatus === "REJECTED"))
    ) {
      await client.query("COMMIT");
      const existing = (await listBookings({ eventId: String(row.event_id) })).find((b) => b.id === bookingId)!;
      return { booking: existing, outcome: currentStatus === "CONFIRMED" ? "ALREADY_CONFIRMED" : "ALREADY_REJECTED" };
    }
    if (currentStatus !== "AWAITING_PAYMENT_VERIFICATION") {
      throw new Error(`Booking cannot be verified in state ${currentStatus}.`);
    }
    const totalInr = Number(row.total_inr);
    if (input.expectedAmountInr !== undefined && input.expectedAmountInr !== totalInr) {
      throw new Error(`Payment amount mismatch: expected ₹${totalInr}, got ₹${input.expectedAmountInr}.`);
    }
    const pgOrgId = row.organization_id ? String(row.organization_id) : "";
    let resolvedUtr: string | null = row.payment_submitted_ref
      ? normalizeUtrReference(String(row.payment_submitted_ref))
      : null;
    if (input.decision === "APPROVE") {
      if (resolvedUtr) {
        assertExpectedUtr(input.expectedUtr, resolvedUtr);
      } else if (input.organiserUtr && input.organiserUtr.trim()) {
        const organiserUtr = normalizeUtrReference(input.organiserUtr);
        await lockUtrForOrg(client, pgOrgId, organiserUtr);
        if (await findActiveUtrClaim(client, pgOrgId, organiserUtr, { kind: "EVENT_TICKET", id: bookingId })) {
          throw new Error(DUPLICATE_UTR_MESSAGE);
        }
        await client.query(
          "UPDATE bookings SET payment_submitted_ref = $2, payment_submitted_at = COALESCE(payment_submitted_at, $3) WHERE id = $1",
          [bookingId, organiserUtr, nowIso]
        );
        resolvedUtr = organiserUtr;
      }
    }

    const itemRes = await client.query("SELECT * FROM booking_items WHERE booking_id = $1", [bookingId]);

    if (input.decision === "APPROVE") {
      const existingTicketsRes = await client.query("SELECT id FROM tickets WHERE booking_id = $1 LIMIT 1", [bookingId]);
      if ((existingTicketsRes.rowCount ?? 0) > 0) {
        throw new Error("Tickets already issued for this booking.");
      }

      const attRes = await client.query(
        "SELECT * FROM booking_attendees WHERE booking_id = $1 ORDER BY attendee_index ASC",
        [bookingId]
      );
      let attCursor = 0;
      for (const item of itemRes.rows) {
        const qty = Number(item.quantity);
        const seatLabels = (item.seat_labels_json as string[]) ?? [];
        for (let i = 0; i < qty; i++) {
          const att = attRes.rows[attCursor++];
          const ticketId = `tkt_${crypto.randomUUID().slice(0, 12)}`;
          const ticketCode = `NLZ-TKT-${crypto.randomBytes(3).toString("hex").toUpperCase()}`;
          const qrToken = signQrPayload(ticketId, String(row.event_id), ticketCode);
          await client.query(
            `INSERT INTO tickets (id, booking_id, event_id, tier_id, tier_name, holder_name, holder_email, ticket_code, qr_token, seat_label, status)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'VALID')`,
            [
              ticketId,
              bookingId,
              String(row.event_id),
              String(item.tier_id),
              String(item.tier_name),
              att ? String(att.full_name) : String(row.attendee_name),
              att ? String(att.email) : String(row.attendee_email),
              ticketCode,
              qrToken,
              seatLabels[i] ?? null
            ]
          );
          if (att) {
            await client.query("UPDATE booking_attendees SET ticket_id = $1 WHERE id = $2", [
              ticketId,
              String(att.id)
            ]);
          }
        }
      }

      const paymentRef = resolvedUtr ?? `DIRECT-UPI-${Date.now()}`;
      await client.query(
        `UPDATE bookings SET
           status = 'CONFIRMED',
           payment_status = 'CONFIRMED',
           payment_mode = 'DIRECT_ORGANISER_UPI',
           payment_channel = COALESCE(payment_channel, 'ORGANISER_UPI'),
           payment_verified_at = $2,
           payment_verified_by = $3,
           payment_ref = $4
         WHERE id = $1`,
        [bookingId, nowIso, actor.id, paymentRef]
      );
      await client.query(
        `INSERT INTO payment_records (id, booking_id, provider, mode, amount_inr, state, transaction_ref)
         VALUES ($1,$2,'DIRECT_UPI','DIRECT_ORGANISER_UPI',$3,'CONFIRMED',$4)`,
        [`pay_${crypto.randomUUID().slice(0, 10)}`, bookingId, totalInr, paymentRef]
      );
      const netSale = Math.max(0, Number(row.subtotal_inr) - Number(row.discount_inr));
      const pgLedgerMode = isDemoMode() ? "DEMO_LEDGER" : "DIRECT_ORGANISER_UPI";
      await client.query(
        `INSERT INTO ledger_entries (id, organization_id, booking_id, entry_type, amount_inr, mode, note)
         VALUES ($1,$2,$3,'TICKET_SALE',$4,$5,$6), ($7,$2,$3,'PLATFORM_FEE',$8,$5,$9), ($10,$2,$3,'GST',$11,$5,$12)`,
        [
          `led_${crypto.randomUUID().slice(0, 10)}`,
          row.organization_id ? String(row.organization_id) : null,
          bookingId,
          netSale,
          pgLedgerMode,
          `Direct UPI verified sale ${String(row.reference_code)}`,
          `led_${crypto.randomUUID().slice(0, 10)}`,
          Number(row.convenience_fee_inr ?? 0),
          `Platform convenience fee ${String(row.reference_code)}`,
          `led_${crypto.randomUUID().slice(0, 10)}`,
          Number(row.gst_inr ?? 0),
          `GST on platform fee ${String(row.reference_code)}`
        ]
      );

      await evaluateCommissionForBookingTx(
        {
          id: bookingId,
          referenceCode: String(row.reference_code),
          organizationId: row.organization_id ? String(row.organization_id) : null,
          eventId: String(row.event_id),
          subtotalInr: Number(row.subtotal_inr),
          discountInr: Number(row.discount_inr),
          items: itemRes.rows.map((it) => ({
            tierId: String(it.tier_id),
            tierName: String(it.tier_name),
            quantity: Number(it.quantity),
            unitPriceInr: Number(it.unit_price_inr)
          })),
          status: "CONFIRMED",
          paymentStatus: "CONFIRMED",
          paymentChannel: (row.payment_channel as BookingRecord["paymentChannel"]) ?? "ORGANISER_UPI",
          paymentSubmittedRef: resolvedUtr ?? (row.payment_submitted_ref ? String(row.payment_submitted_ref) : null),
          paymentRef: row.payment_ref ? String(row.payment_ref) : null
        },
        client
      );
      await client.query(
        `INSERT INTO notifications (id, user_id, audience, title, body, kind, is_read, created_at)
         VALUES ($1,$2,'USER',$3,$4,'BOOKING',FALSE,$5)`,
        [
          `ntf_${crypto.randomUUID().slice(0, 10)}`,
          row.user_id ? String(row.user_id) : null,
          `Payment verified: ${String(row.event_title)}`,
          `Organiser confirmed your direct UPI payment for ${String(row.reference_code)}. Your QR passes are ready.`,
          nowIso
        ]
      );
    } else {
      const reason = input.reason ?? "Payment not received by organiser";
      await client.query(
        `UPDATE bookings SET
           status = 'REJECTED',
           payment_status = 'FAILED',
           payment_verified_at = $2,
           payment_verified_by = $3,
           payment_rejection_reason = $4
         WHERE id = $1`,
        [bookingId, nowIso, actor.id, reason]
      );
      await reverseCommissionForBookingTx(bookingId, reason, client);
      for (const item of itemRes.rows) {
        await client.query(
          "UPDATE ticket_tiers SET remaining_quota = remaining_quota + $1 WHERE id = $2",
          [Number(item.quantity), String(item.tier_id)]
        );
      }
      await client.query(
        `INSERT INTO notifications (id, user_id, audience, title, body, kind, is_read, created_at)
         VALUES ($1,$2,'USER',$3,$4,'BOOKING',FALSE,$5)`,
        [
          `ntf_${crypto.randomUUID().slice(0, 10)}`,
          row.user_id ? String(row.user_id) : null,
          `Payment not verified: ${String(row.event_title)}`,
          `Organiser rejected payment verification for ${String(row.reference_code)}: ${reason}.`,
          nowIso
        ]
      );
    }

    await client.query("COMMIT");
    await recordAuditLog({
      actorUserId: actor.id,
      actorEmail: actor.email,
      actorRole: actor.role,
      action: input.decision === "APPROVE" ? "PAYMENT_VERIFIED_APPROVED" : "PAYMENT_VERIFIED_REJECTED",
      targetType: "booking",
      targetId: bookingId,
      afterJson: {
        referenceCode: String(row.reference_code),
        totalInr,
        reason: input.reason ?? null
      }
    });

    // Only a fresh, committed organiser approval issues and delivers the pass.
    if (input.decision === "APPROVE") await deliverPassesAfterVerifiedPayment(bookingId);

    const all = await listBookings({ eventId: String(row.event_id) });
    return {
      booking: all.find((b) => b.id === bookingId)!,
      outcome: input.decision === "APPROVE" ? "APPROVED" : "REJECTED"
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    if ((err as { code?: string } | null)?.code === "23505") {
      throw new Error(DUPLICATE_UTR_MESSAGE);
    }
    throw err;
  } finally {
    client.release();
  }
}
