import {
  normalizeEventBookingPaymentStatus,
  normalizeMembershipPaymentStatus,
  normalizeTripPaymentStatus,
  paymentDecisionSchema,
  paymentInboxQuerySchema,
  type PaymentClaimKind,
  type PaymentInboxItem,
  type PaymentInboxPage,
  type PaymentInboxProductFacet,
  type PaymentInboxQuery,
  type PaymentInboxSummary
} from "@nightlifez/shared";
import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import { decideMembershipPayment, decideTripAdvancePayment } from "./communityModulesService.ts";
import { getPool } from "./db.ts";
import { getMemoryStore } from "./memoryStore.ts";
import {
  expireStaleUpiBookings,
  verifyOrganiserUpiPaymentDetailed,
  type PaymentVerificationActor
} from "./organiserPaymentService.ts";

/**
 * Unified organiser payment inbox (Phase 1 direct UPI).
 *
 * One reconciliation view over every paid module of an organisation: event
 * ticket bookings paid by Direct UPI, Exclusive Access memberships and trip
 * advances. Rows are normalised to the shared lifecycle
 * (PENDING_PAYMENT / AWAITING_ORGANISER_VERIFICATION / CONFIRMED / REJECTED /
 * EXPIRED / CANCELLED). Every query is scoped to one organisation id: callers
 * must have checked `org:payments:manage` for that organisation first.
 */

const CLAIMS_CTE = `
  SELECT 'EVENT_TICKET'::text AS kind, b.id, b.organization_id, b.reference_code,
         b.attendee_name AS buyer_name, NULLIF(b.attendee_email, '') AS buyer_email, b.attendee_phone AS buyer_phone,
         b.event_title AS product_title, b.event_id AS product_id, b.total_inr AS amount_inr,
         NULLIF(BTRIM(b.payment_submitted_ref), '') AS utr, b.payment_submitted_at AS submitted_at, b.created_at,
         b.status AS native_status,
         CASE
           WHEN b.status = 'AWAITING_PAYMENT_VERIFICATION' AND b.payment_submitted_at IS NOT NULL THEN 'AWAITING_ORGANISER_VERIFICATION'
           WHEN b.status IN ('AWAITING_PAYMENT_VERIFICATION', 'PENDING_APPROVAL', 'APPROVED_AWAITING_PAYMENT') THEN 'PENDING_PAYMENT'
           WHEN b.status IN ('CONFIRMED', 'CONFIRMED_DEMO') THEN 'CONFIRMED'
           WHEN b.status = 'REJECTED' THEN 'REJECTED'
           WHEN b.status = 'EXPIRED' THEN 'EXPIRED'
           ELSE 'CANCELLED'
         END AS status,
         b.payment_expires_at AS pay_by, b.payment_verified_at AS verified_at, b.payment_verified_by AS verified_by,
         b.payment_rejection_reason AS rejection_reason
    FROM bookings b
   WHERE b.organization_id = $1
     AND b.payment_channel = 'ORGANISER_UPI'
     AND b.total_inr > 0
  UNION ALL
  SELECT 'EXCLUSIVE_ACCESS'::text, m.id, m.organization_id, m.reference_code,
         m.member_name, NULLIF(m.member_email, ''), m.member_phone,
         mp.name, m.plan_id, COALESCE(m.amount_inr, mp.price_inr),
         NULLIF(BTRIM(m.upi_tx_ref), ''), m.payment_submitted_at, m.created_at,
         m.status,
         CASE
           WHEN m.status = 'PENDING_PAYMENT' AND m.revoked_at IS NULL THEN 'PENDING_PAYMENT'
           WHEN m.status = 'AWAITING_VERIFICATION' AND m.revoked_at IS NULL THEN 'AWAITING_ORGANISER_VERIFICATION'
           WHEN m.status = 'ACTIVE' AND m.revoked_at IS NULL THEN 'CONFIRMED'
           WHEN m.status = 'EXPIRED' THEN CASE WHEN m.starts_at IS NOT NULL THEN 'CONFIRMED' ELSE 'EXPIRED' END
           WHEN m.status = 'REJECTED' OR m.revoked_at IS NOT NULL THEN CASE WHEN m.starts_at IS NOT NULL THEN 'CANCELLED' ELSE 'REJECTED' END
           ELSE 'CANCELLED'
         END,
         NULL::timestamptz, m.payment_verified_at, m.payment_verified_by, m.payment_rejection_reason
    FROM memberships m
    JOIN membership_plans mp ON mp.id = m.plan_id
   WHERE m.organization_id = $1
     AND COALESCE(m.amount_inr, mp.price_inr) > 0
     AND (m.upi_tx_ref IS NULL OR m.upi_tx_ref NOT LIKE 'DEMO-%')
  UNION ALL
  SELECT 'TRIP_ADVANCE'::text, tb.id, tb.organization_id, tb.reference_code,
         tb.traveller_name, NULLIF(tb.traveller_email, ''), tb.traveller_phone,
         t.title, tb.trip_id, tb.advance_inr,
         NULLIF(BTRIM(tb.upi_tx_ref), ''), tb.payment_submitted_at, tb.created_at,
         tb.approval_status || '/' || tb.payment_status,
         CASE
           WHEN tb.payment_status IN ('ADVANCE_PAID', 'FULLY_PAID') THEN 'CONFIRMED'
           WHEN tb.approval_status = 'REJECTED' THEN 'CANCELLED'
           WHEN tb.payment_status = 'AWAITING_VERIFICATION' THEN 'AWAITING_ORGANISER_VERIFICATION'
           WHEN tb.payment_status = 'REJECTED' THEN 'REJECTED'
           ELSE 'PENDING_PAYMENT'
         END,
         NULL::timestamptz, tb.payment_verified_at, tb.payment_verified_by, tb.payment_rejection_reason
    FROM trip_bookings tb
    JOIN trips t ON t.id = tb.trip_id
   WHERE tb.organization_id = $1
     AND tb.advance_inr > 0
`;

const SORT_SQL: Record<PaymentInboxQuery["sort"], string> = {
  submitted_desc: "COALESCE(f.submitted_at, f.created_at) DESC, f.id ASC",
  submitted_asc: "COALESCE(f.submitted_at, f.created_at) ASC, f.id ASC",
  amount_desc: "f.amount_inr DESC, COALESCE(f.submitted_at, f.created_at) DESC, f.id ASC",
  amount_asc: "f.amount_inr ASC, COALESCE(f.submitted_at, f.created_at) DESC, f.id ASC"
};

function iso(v: unknown): string | null {
  return v ? new Date(String(v)).toISOString() : null;
}

function mapRow(r: Record<string, unknown>): PaymentInboxItem {
  return {
    kind: String(r.kind) as PaymentClaimKind,
    id: String(r.id),
    organizationId: String(r.organization_id),
    referenceCode: String(r.reference_code),
    buyerName: String(r.buyer_name ?? ""),
    buyerEmail: r.buyer_email ? String(r.buyer_email) : null,
    buyerPhone: r.buyer_phone ? String(r.buyer_phone) : null,
    productTitle: String(r.product_title ?? ""),
    productId: String(r.product_id),
    amountInr: Number(r.amount_inr),
    utr: r.utr ? String(r.utr) : null,
    payerName: null,
    submittedAt: iso(r.submitted_at),
    createdAt: iso(r.created_at)!,
    status: String(r.status) as PaymentInboxItem["status"],
    nativeStatus: String(r.native_status),
    payByIso: iso(r.pay_by),
    verifiedAt: iso(r.verified_at),
    verifiedBy: r.verified_by ? String(r.verified_by) : null,
    rejectionReason: r.rejection_reason ? String(r.rejection_reason) : null,
    duplicateUtrCount: Number(r.duplicate_utr_count ?? 0)
  };
}

function escapeLike(q: string): string {
  return q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`);
}

function emptySummary(): PaymentInboxSummary {
  return {
    awaitingCount: 0,
    awaitingAmountInr: 0,
    pendingPaymentCount: 0,
    confirmedCount: 0,
    rejectedCount: 0,
    duplicateUtrCount: 0
  };
}

/** All claim rows for one organisation from the in-memory store (dev / unit tests). */
function memoryClaims(organizationId: string): PaymentInboxItem[] {
  const store = getMemoryStore();
  const items: PaymentInboxItem[] = [];
  for (const b of store.bookings) {
    if ((b.organizationId ?? "") !== organizationId || b.paymentChannel !== "ORGANISER_UPI" || !(b.totalInr > 0)) continue;
    items.push({
      kind: "EVENT_TICKET",
      id: b.id,
      organizationId,
      referenceCode: b.referenceCode,
      buyerName: b.attendeeName,
      buyerEmail: b.attendeeEmail || null,
      buyerPhone: b.attendeePhone ?? null,
      productTitle: b.eventTitle,
      productId: b.eventId,
      amountInr: b.totalInr,
      utr: b.paymentSubmittedRef?.trim() || null,
      payerName: null,
      submittedAt: b.paymentSubmittedAt ?? null,
      createdAt: b.createdAt,
      status: normalizeEventBookingPaymentStatus({ status: b.status, paymentSubmittedAt: b.paymentSubmittedAt }),
      nativeStatus: b.status,
      payByIso: b.paymentExpiresAt ?? null,
      verifiedAt: b.paymentVerifiedAt ?? null,
      verifiedBy: b.paymentVerifiedBy ?? null,
      rejectionReason: b.paymentRejectionReason ?? null,
      duplicateUtrCount: 0
    });
  }
  for (const m of store.memberships) {
    if (m.organizationId !== organizationId) continue;
    const plan = store.membershipPlans.find((p) => p.id === m.planId);
    const amountInr = m.amountInr ?? plan?.priceInr ?? 0;
    if (!(amountInr > 0) || (m.upiTxRef ?? "").startsWith("DEMO-")) continue;
    const status = m.revokedAt
      ? m.startsAt
        ? "CANCELLED"
        : "REJECTED"
      : normalizeMembershipPaymentStatus({ status: m.status, startsAt: m.startsAt });
    items.push({
      kind: "EXCLUSIVE_ACCESS",
      id: m.id,
      organizationId,
      referenceCode: m.referenceCode,
      buyerName: m.memberName,
      buyerEmail: m.memberEmail || null,
      buyerPhone: m.memberPhone || null,
      productTitle: plan?.name ?? m.planName ?? m.planId,
      productId: m.planId,
      amountInr,
      utr: m.upiTxRef?.trim() || null,
      payerName: null,
      submittedAt: m.paymentSubmittedAt ?? null,
      createdAt: m.createdAt,
      status,
      nativeStatus: m.status,
      payByIso: null,
      verifiedAt: m.paymentVerifiedAt ?? null,
      verifiedBy: m.paymentVerifiedBy ?? null,
      rejectionReason: m.paymentRejectionReason ?? null,
      duplicateUtrCount: 0
    });
  }
  for (const t of store.tripBookings) {
    if (t.organizationId !== organizationId || !(t.advanceInr > 0)) continue;
    const trip = store.trips.find((x) => x.id === t.tripId);
    items.push({
      kind: "TRIP_ADVANCE",
      id: t.id,
      organizationId,
      referenceCode: t.referenceCode,
      buyerName: t.travellerName,
      buyerEmail: t.travellerEmail || null,
      buyerPhone: t.travellerPhone || null,
      productTitle: trip?.title ?? t.tripTitle ?? t.tripId,
      productId: t.tripId,
      amountInr: t.advanceInr,
      utr: t.upiTxRef?.trim() || null,
      payerName: null,
      submittedAt: t.paymentSubmittedAt ?? null,
      createdAt: t.createdAt,
      status: normalizeTripPaymentStatus({ paymentStatus: t.paymentStatus, approvalStatus: t.approvalStatus }),
      nativeStatus: `${t.approvalStatus}/${t.paymentStatus}`,
      payByIso: null,
      verifiedAt: t.paymentVerifiedAt ?? null,
      verifiedBy: t.paymentVerifiedBy ?? null,
      rejectionReason: t.paymentRejectionReason ?? null,
      duplicateUtrCount: 0
    });
  }
  const counts = new Map<string, number>();
  for (const it of items) {
    if (it.utr) counts.set(it.utr.toLowerCase(), (counts.get(it.utr.toLowerCase()) ?? 0) + 1);
  }
  for (const it of items) {
    if (it.utr) it.duplicateUtrCount = (counts.get(it.utr.toLowerCase()) ?? 1) - 1;
  }
  return items;
}

const AUDIT_TARGET_TYPE: Record<PaymentClaimKind, string> = {
  EVENT_TICKET: "booking",
  EXCLUSIVE_ACCESS: "membership",
  TRIP_ADVANCE: "trip_booking"
};

/**
 * Fills `payerName` from each claim's latest "I've paid" audit record (written in the
 * claim transaction). Bounded to the rows being returned, never the whole inbox.
 */
async function withPayerNames(items: PaymentInboxItem[]): Promise<PaymentInboxItem[]> {
  const claimed = items.filter((it) => it.submittedAt);
  if (claimed.length === 0) return items;
  const names = new Map<string, string>();
  const key = (type: string, id: string) => `${type}:${id}`;
  const pool = getPool();
  if (!pool) {
    // auditLogs is newest-first: keep the first hit per target.
    for (const a of getMemoryStore().auditLogs) {
      if (a.action !== "PAYMENT_CLAIM_SUBMITTED") continue;
      const k = key(a.targetType, a.targetId);
      const name = (a.afterJson as { payerName?: unknown } | null)?.payerName;
      if (!names.has(k) && typeof name === "string" && name.trim()) names.set(k, name.trim());
    }
  } else {
    const res = await pool.query(
      `SELECT DISTINCT ON (target_type, target_id) target_type, target_id, after_json->>'payerName' AS payer_name
         FROM audit_logs
        WHERE action = 'PAYMENT_CLAIM_SUBMITTED' AND target_id = ANY($1::text[])
        ORDER BY target_type, target_id, created_at DESC`,
      [claimed.map((it) => it.id)]
    );
    for (const r of res.rows) {
      if (r.payer_name) names.set(key(String(r.target_type), String(r.target_id)), String(r.payer_name));
    }
  }
  return items.map((it) => ({ ...it, payerName: names.get(key(AUDIT_TARGET_TYPE[it.kind], it.id)) ?? null }));
}

function summarise(items: PaymentInboxItem[]): PaymentInboxSummary {
  const s = emptySummary();
  for (const it of items) {
    if (it.status === "AWAITING_ORGANISER_VERIFICATION") {
      s.awaitingCount++;
      s.awaitingAmountInr += it.amountInr;
    } else if (it.status === "PENDING_PAYMENT") s.pendingPaymentCount++;
    else if (it.status === "CONFIRMED") s.confirmedCount++;
    else if (it.status === "REJECTED") s.rejectedCount++;
    if (it.duplicateUtrCount > 0) s.duplicateUtrCount++;
  }
  return s;
}

function productFacets(items: PaymentInboxItem[]): PaymentInboxProductFacet[] {
  const map = new Map<string, PaymentInboxProductFacet>();
  for (const it of items) {
    const key = `${it.kind}:${it.productId}`;
    const f = map.get(key);
    if (f) f.count++;
    else map.set(key, { kind: it.kind, productId: it.productId, productTitle: it.productTitle, count: 1 });
  }
  return [...map.values()].sort((a, b) => b.count - a.count || a.productTitle.localeCompare(b.productTitle));
}

export async function listPaymentInbox(rawQuery: unknown): Promise<PaymentInboxPage> {
  const query = paymentInboxQuerySchema.parse(rawQuery);
  await expireStaleUpiBookings();
  const offset = (query.page - 1) * query.pageSize;

  const pool = getPool();
  if (!pool) {
    const all = memoryClaims(query.organizationId);
    const needle = query.q?.toLowerCase();
    const fromMs = query.from ? Date.parse(query.from) : null;
    const toMs = query.to ? Date.parse(query.to) : null;
    const filtered = all.filter((it) => {
      if (query.kind && it.kind !== query.kind) return false;
      if (query.status && it.status !== query.status) return false;
      if (query.productId && it.productId !== query.productId) return false;
      if (query.duplicatesOnly && it.duplicateUtrCount === 0) return false;
      const at = Date.parse(it.submittedAt ?? it.createdAt);
      if (fromMs !== null && at < fromMs) return false;
      if (toMs !== null && at > toMs) return false;
      if (needle) {
        const hay = [it.utr, it.referenceCode, it.buyerName, it.buyerEmail, it.buyerPhone]
          .filter(Boolean)
          .map((v) => String(v).toLowerCase());
        if (!hay.some((h) => h.includes(needle))) return false;
      }
      return true;
    });
    const time = (it: PaymentInboxItem) => Date.parse(it.submittedAt ?? it.createdAt);
    filtered.sort((a, b) => {
      switch (query.sort) {
        case "submitted_asc":
          return time(a) - time(b) || a.id.localeCompare(b.id);
        case "amount_desc":
          return b.amountInr - a.amountInr || time(b) - time(a) || a.id.localeCompare(b.id);
        case "amount_asc":
          return a.amountInr - b.amountInr || time(b) - time(a) || a.id.localeCompare(b.id);
        default:
          return time(b) - time(a) || a.id.localeCompare(b.id);
      }
    });
    return {
      items: await withPayerNames(filtered.slice(offset, offset + query.pageSize)),
      total: filtered.length,
      page: query.page,
      pageSize: query.pageSize,
      summary: summarise(all),
      products: productFacets(all)
    };
  }

  await ensureSchemaBootstrapped(pool);
  const like = query.q ? `%${escapeLike(query.q)}%` : null;
  const params = [
    query.organizationId,
    query.kind ?? null,
    query.status ?? null,
    query.productId ?? null,
    like,
    query.from ?? null,
    query.to ?? null,
    query.duplicatesOnly === true,
    query.pageSize,
    offset
  ];
  const pageSql = `
    WITH claims AS (${CLAIMS_CTE}),
    dups AS (
      SELECT LOWER(utr) AS k, COUNT(*)::int AS n FROM claims WHERE utr IS NOT NULL GROUP BY 1 HAVING COUNT(*) > 1
    ),
    f AS (
      SELECT c.*, COALESCE(d.n - 1, 0) AS duplicate_utr_count
        FROM claims c LEFT JOIN dups d ON d.k = LOWER(c.utr)
       WHERE ($2::text IS NULL OR c.kind = $2)
         AND ($3::text IS NULL OR c.status = $3)
         AND ($4::text IS NULL OR c.product_id = $4)
         AND ($5::text IS NULL OR (
               LOWER(COALESCE(c.utr, '')) LIKE $5 ESCAPE '\\'
            OR LOWER(c.reference_code) LIKE $5 ESCAPE '\\'
            OR LOWER(c.buyer_name) LIKE $5 ESCAPE '\\'
            OR LOWER(COALESCE(c.buyer_email, '')) LIKE $5 ESCAPE '\\'
            OR LOWER(COALESCE(c.buyer_phone, '')) LIKE $5 ESCAPE '\\'))
         AND ($6::timestamptz IS NULL OR COALESCE(c.submitted_at, c.created_at) >= $6::timestamptz)
         AND ($7::timestamptz IS NULL OR COALESCE(c.submitted_at, c.created_at) <= $7::timestamptz)
         AND ($8::boolean IS NOT TRUE OR d.n IS NOT NULL)
    )
    SELECT f.*, COUNT(*) OVER () AS total_count
      FROM f
     ORDER BY ${SORT_SQL[query.sort]}
     LIMIT $9 OFFSET $10`;
  const summarySql = `
    WITH claims AS (${CLAIMS_CTE}),
    dups AS (SELECT LOWER(utr) AS k FROM claims WHERE utr IS NOT NULL GROUP BY 1 HAVING COUNT(*) > 1)
    SELECT
      COUNT(*) FILTER (WHERE status = 'AWAITING_ORGANISER_VERIFICATION')::int AS awaiting_count,
      COALESCE(SUM(amount_inr) FILTER (WHERE status = 'AWAITING_ORGANISER_VERIFICATION'), 0)::bigint AS awaiting_amount,
      COUNT(*) FILTER (WHERE status = 'PENDING_PAYMENT')::int AS pending_count,
      COUNT(*) FILTER (WHERE status = 'CONFIRMED')::int AS confirmed_count,
      COUNT(*) FILTER (WHERE status = 'REJECTED')::int AS rejected_count,
      COUNT(*) FILTER (WHERE utr IS NOT NULL AND LOWER(utr) IN (SELECT k FROM dups))::int AS dup_count
    FROM claims`;
  const facetSql = `
    WITH claims AS (${CLAIMS_CTE})
    SELECT kind, product_id, MAX(product_title) AS product_title, COUNT(*)::int AS n
      FROM claims GROUP BY kind, product_id ORDER BY n DESC, MAX(product_title) ASC LIMIT 200`;
  const [pageRes, summaryRes, facetRes] = await Promise.all([
    pool.query(pageSql, params),
    pool.query(summarySql, [query.organizationId]),
    pool.query(facetSql, [query.organizationId])
  ]);
  let total = Number(pageRes.rows[0]?.total_count ?? 0);
  if (pageRes.rowCount === 0 && offset > 0) {
    // Page beyond the end: report the real total so the UI can step back.
    const countRes = await pool.query(
      `WITH claims AS (${CLAIMS_CTE}),
       dups AS (SELECT LOWER(utr) AS k, COUNT(*)::int AS n FROM claims WHERE utr IS NOT NULL GROUP BY 1 HAVING COUNT(*) > 1)
       SELECT COUNT(*)::int AS n FROM claims c LEFT JOIN dups d ON d.k = LOWER(c.utr)
        WHERE ($2::text IS NULL OR c.kind = $2) AND ($3::text IS NULL OR c.status = $3)
          AND ($4::text IS NULL OR c.product_id = $4)
          AND ($5::text IS NULL OR (LOWER(COALESCE(c.utr, '')) LIKE $5 ESCAPE '\\' OR LOWER(c.reference_code) LIKE $5 ESCAPE '\\'
               OR LOWER(c.buyer_name) LIKE $5 ESCAPE '\\' OR LOWER(COALESCE(c.buyer_email, '')) LIKE $5 ESCAPE '\\'
               OR LOWER(COALESCE(c.buyer_phone, '')) LIKE $5 ESCAPE '\\'))
          AND ($6::timestamptz IS NULL OR COALESCE(c.submitted_at, c.created_at) >= $6::timestamptz)
          AND ($7::timestamptz IS NULL OR COALESCE(c.submitted_at, c.created_at) <= $7::timestamptz)
          AND ($8::boolean IS NOT TRUE OR d.n IS NOT NULL)`,
      params.slice(0, 8)
    );
    total = Number(countRes.rows[0]?.n ?? 0);
  }
  const sr = summaryRes.rows[0] ?? {};
  return {
    items: await withPayerNames(pageRes.rows.map(mapRow)),
    total,
    page: query.page,
    pageSize: query.pageSize,
    summary: {
      awaitingCount: Number(sr.awaiting_count ?? 0),
      awaitingAmountInr: Number(sr.awaiting_amount ?? 0),
      pendingPaymentCount: Number(sr.pending_count ?? 0),
      confirmedCount: Number(sr.confirmed_count ?? 0),
      rejectedCount: Number(sr.rejected_count ?? 0),
      duplicateUtrCount: Number(sr.dup_count ?? 0)
    },
    products: facetRes.rows.map((r) => ({
      kind: String(r.kind) as PaymentClaimKind,
      productId: String(r.product_id),
      productTitle: String(r.product_title ?? ""),
      count: Number(r.n)
    }))
  };
}

/** Organisation that owns a payment claim, or null if the record does not exist. */
export async function getPaymentClaimOrganization(kind: PaymentClaimKind, id: string): Promise<string | null> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    if (kind === "EVENT_TICKET") return store.bookings.find((b) => b.id === id)?.organizationId ?? null;
    if (kind === "EXCLUSIVE_ACCESS") return store.memberships.find((m) => m.id === id)?.organizationId ?? null;
    return store.tripBookings.find((t) => t.id === id)?.organizationId ?? null;
  }
  await ensureSchemaBootstrapped(pool);
  const table = kind === "EVENT_TICKET" ? "bookings" : kind === "EXCLUSIVE_ACCESS" ? "memberships" : "trip_bookings";
  const res = await pool.query(`SELECT organization_id FROM ${table} WHERE id = $1 LIMIT 1`, [id]);
  if ((res.rowCount ?? 0) === 0) return null;
  return res.rows[0].organization_id ? String(res.rows[0].organization_id) : null;
}

/** One normalised inbox row (for the detail view and decision responses). */
export async function getPaymentInboxItem(
  organizationId: string,
  kind: PaymentClaimKind,
  id: string
): Promise<PaymentInboxItem | null> {
  const pool = getPool();
  if (!pool) {
    const found = memoryClaims(organizationId).find((it) => it.kind === kind && it.id === id);
    return found ? (await withPayerNames([found]))[0]! : null;
  }
  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    `WITH claims AS (${CLAIMS_CTE}),
     dups AS (SELECT LOWER(utr) AS k, COUNT(*)::int AS n FROM claims WHERE utr IS NOT NULL GROUP BY 1 HAVING COUNT(*) > 1)
     SELECT c.*, COALESCE(d.n - 1, 0) AS duplicate_utr_count
       FROM claims c LEFT JOIN dups d ON d.k = LOWER(c.utr)
      WHERE c.kind = $2 AND c.id = $3`,
    [organizationId, kind, id]
  );
  return res.rowCount ? (await withPayerNames([mapRow(res.rows[0])]))[0]! : null;
}

export type PaymentDecisionOutcome = "APPROVED" | "REJECTED" | "ALREADY_CONFIRMED" | "ALREADY_REJECTED";

/**
 * Applies an organiser decision to one claim. The caller must have authorised
 * `org:payments:manage` for `organizationId`. Every module path re-checks the
 * organisation inside its own row-locked transaction. APPROVE needs the explicit
 * bank-credit confirmation and the expected amount/reference (schema-enforced).
 * A UTR is optional for event tickets and passes (the buyer may not have one); when
 * given (buyer's or organiser-entered) it must be unique in the organisation. Repeating the
 * same decision is idempotent: nothing is issued twice.
 */
export async function decidePaymentClaim(
  organizationId: string,
  kind: PaymentClaimKind,
  id: string,
  rawInput: unknown,
  actor: PaymentVerificationActor
): Promise<{ outcome: PaymentDecisionOutcome; item: PaymentInboxItem | null }> {
  const input = paymentDecisionSchema.parse(rawInput);
  const common =
    input.decision === "APPROVE"
      ? {
          decision: "APPROVE" as const,
          expectedAmountInr: input.expectedAmountInr,
          expectedReferenceCode: input.expectedReferenceCode,
          expectedUtr: input.expectedUtr,
          organiserUtr: input.organiserUtr
        }
      : { decision: "REJECT" as const, reason: input.reason, expectedReferenceCode: input.expectedReferenceCode };

  let outcome: PaymentDecisionOutcome;
  if (kind === "EVENT_TICKET") {
    const owner = await getPaymentClaimOrganization(kind, id);
    if (owner !== organizationId) throw new Error("Booking not found.");
    const res = await verifyOrganiserUpiPaymentDetailed(id, common, actor, { idempotent: true });
    outcome = res.outcome;
  } else if (kind === "EXCLUSIVE_ACCESS") {
    const res = await decideMembershipPayment(id, organizationId, common, actor, { idempotent: true });
    outcome = res.outcome;
  } else {
    const res = await decideTripAdvancePayment(id, organizationId, common, actor, { idempotent: true });
    outcome = res.outcome;
  }
  return { outcome, item: await getPaymentInboxItem(organizationId, kind, id) };
}
