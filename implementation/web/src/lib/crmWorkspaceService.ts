/**
 * Organiser customer workspace (Phase 2 R2, workstream A).
 * Spec: docs/PHASE2_MASTER_SPEC.md Part II.
 *
 * Every query reads the additive VIEW `crm_org_purchases` with
 * `organization_id = $1` bound first, plus an optional event allow-list for
 * event-scoped roles. Nothing is filtered in JS after loading wider data.
 */
import {
  hasPermission,
  isPlatformRole,
  maskPhoneNumber,
  ROLE_PERMISSIONS,
  type AppRole,
  type AuthSessionView
} from "@nightlifez/shared";
import { assertAuthorized } from "./auth.ts";
import { recordAuditLog } from "./authStore.ts";
import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import { maskEmailAddress } from "./crmCommsService.ts";
import { getPool } from "./db.ts";

export const CRM_PAYMENT_STATES = [
  "VERIFIED",
  "FREE",
  "DEMO",
  "AWAITING_VERIFICATION",
  "PENDING",
  "REJECTED",
  "EXPIRED",
  "CANCELLED",
  "REFUND_PENDING",
  "REFUNDED"
] as const;
export type CrmPaymentState = (typeof CRM_PAYMENT_STATES)[number];
export const CRM_PRODUCT_KINDS = ["TICKET", "PASS", "TRIP"] as const;
export type CrmProductKind = (typeof CRM_PRODUCT_KINDS)[number];
export const CRM_SORTS = ["last_activity", "value", "name", "first_seen"] as const;
export type CrmSort = (typeof CRM_SORTS)[number];

export const CRM_MAX_PAGE_SIZE = 100;
export const CRM_DEFAULT_PAGE_SIZE = 25;
export const CRM_MAX_PAGE = 400;
export const CRM_EXPORT_ROW_CAP = 10_000;
export const CRM_DETAIL_PURCHASE_CAP = 200;
export const CRM_DETAIL_MESSAGE_CAP = 50;
export const CRM_TIMELINE_CAP = 300;
export const CRM_MAX_RANGE_DAYS = 731;
const LAPSED_DAYS = 90;

export interface CrmAccessScope {
  organizationId: string;
  /** null = whole organisation; otherwise only TICKET purchases of these events. */
  eventIds: string[] | null;
  canViewContact: boolean;
  canViewPaymentRef: boolean;
  canExport: boolean;
  isPlatform: boolean;
  role: AppRole;
  actor: { id: string; email: string; role: AppRole };
}

export type CrmAccessResult =
  | { ok: true; scope: CrmAccessScope }
  | { ok: false; response: Response };

function json(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/**
 * Authorise a CRM request for one organisation and derive what the caller may see.
 * 401/403 come from assertAuthorized (unauthenticated, suspended user, missing permission);
 * this adds 404 (unknown organisation), 403 (suspended organisation, non-platform) and 503.
 */
export async function resolveCrmAccess(
  session: AuthSessionView,
  organizationId: string,
  permission: "org:crm:read" | "org:crm:export" = "org:crm:read"
): Promise<CrmAccessResult> {
  const auth = assertAuthorized(session, permission, { organizationId });
  if (!auth.ok) return auth;
  const pool = getPool();
  if (!pool) return { ok: false, response: json(503, { error: "Customer data is temporarily unavailable." }) };
  await ensureSchemaBootstrapped(pool);
  const org = await pool.query<{ approval_status: string }>(
    "SELECT approval_status FROM organizations WHERE id = $1",
    [organizationId]
  );
  if (org.rowCount === 0) return { ok: false, response: json(404, { error: "Organisation not found." }) };
  const isPlatform = isPlatformRole(auth.role);
  if (!isPlatform && org.rows[0].approval_status === "SUSPENDED") {
    return { ok: false, response: json(403, { error: "This organisation is suspended." }) };
  }

  // Event scoping: if every assignment that grants CRM read for this org is pinned to an
  // event, the caller only sees those events' ticket purchases.
  let eventIds: string[] | null = [];
  for (const a of session.assignments) {
    if (!ROLE_PERMISSIONS[a.role]?.includes("org:crm:read")) continue;
    if (isPlatformRole(a.role)) {
      eventIds = null;
      break;
    }
    if (a.organizationId !== organizationId) continue;
    if (!a.eventId) {
      eventIds = null;
      break;
    }
    eventIds.push(a.eventId);
  }
  if (eventIds && eventIds.length === 0) {
    // assertAuthorized passed, so this cannot happen; fail closed anyway.
    return { ok: false, response: json(403, { error: "Forbidden." }) };
  }

  const user = session.user!;
  return {
    ok: true,
    scope: {
      organizationId,
      eventIds,
      canViewContact: hasPermission(session.assignments, "org:crm:pii", { organizationId }),
      canViewPaymentRef: hasPermission(session.assignments, "org:payments:manage", { organizationId }),
      canExport: hasPermission(session.assignments, "org:crm:export", { organizationId }),
      isPlatform,
      role: auth.role,
      actor: { id: user.id, email: user.email ?? "", role: auth.role }
    }
  };
}

export async function auditCrm(
  scope: CrmAccessScope,
  action: string,
  targetType: string,
  targetId: string,
  details: Record<string, unknown>
): Promise<void> {
  await recordAuditLog({
    actorUserId: scope.actor.id,
    actorEmail: scope.actor.email,
    actorRole: scope.actor.role,
    action,
    targetType,
    targetId,
    afterJson: { organizationId: scope.organizationId, ...details }
  });
}

// ── Filters ─────────────────────────────────────────────────────────────────

export interface CrmFilters {
  q?: string;
  from?: string; // YYYY-MM-DD, Asia/Kolkata, inclusive
  to?: string; // YYYY-MM-DD, Asia/Kolkata, inclusive
  eventId?: string;
  productKind?: CrmProductKind;
  paymentState?: CrmPaymentState;
  bookingStatus?: string;
}

class SqlParams {
  values: unknown[] = [];
  add(v: unknown): string {
    this.values.push(v);
    return `$${this.values.length}`;
  }
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** `scoped` CTE: the caller's purchases for this organisation, nothing else. */
function scopedCte(p: SqlParams, scope: CrmAccessScope): string {
  const org = p.add(scope.organizationId);
  const ev = p.add(scope.eventIds);
  return `scoped AS (
    SELECT * FROM crm_org_purchases
    WHERE organization_id = ${org}
      AND (${ev}::text[] IS NULL OR (purchase_kind = 'TICKET' AND product_id = ANY(${ev}::text[])))
  )`;
}

/** Purchase-level filter conditions (no search) over alias `s`. */
function purchaseFilterSql(p: SqlParams, f: CrmFilters): string[] {
  const c: string[] = [];
  if (f.from) c.push(`s.created_at >= (${p.add(f.from)}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`);
  if (f.to) c.push(`s.created_at < ((${p.add(f.to)}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`);
  if (f.eventId) c.push(`(s.purchase_kind = 'TICKET' AND s.product_id = ${p.add(f.eventId)})`);
  if (f.productKind) c.push(`s.purchase_kind = ${p.add(f.productKind)}`);
  if (f.paymentState) c.push(`s.payment_state = ${p.add(f.paymentState)}`);
  if (f.bookingStatus) c.push(`s.raw_status = ${p.add(f.bookingStatus)}`);
  return c;
}

/** Search condition over alias `s` (name, email, reference, ≥4 phone digits). */
/**
 * Digits to match against normalised phones, or null. Only a query that is entirely phone-shaped
 * (digits, spaces, +, -, parentheses) searches phones: "E2E 2024 VIP" must not phone-match "2224".
 */
export function phoneSearchDigits(q: string): string | null {
  if (!/^[0-9\s+()-]+$/.test(q)) return null;
  const digits = q.replace(/\D/g, "");
  return digits.length >= 4 ? digits : null;
}

function searchSql(p: SqlParams, q: string): string {
  const like = p.add(`%${escapeLike(q)}%`);
  const parts = [
    `s.contact_name ILIKE ${like}`,
    `s.contact_email ILIKE ${like}`,
    `s.reference_code ILIKE ${like}`
  ];
  const digits = phoneSearchDigits(q);
  if (digits) {
    parts.push(`regexp_replace(COALESCE(s.contact_phone, ''), '[^0-9]', '', 'g') LIKE ${p.add(`%${digits}%`)}`);
  }
  return `(${parts.join(" OR ")})`;
}

function customerMatchSql(p: SqlParams, f: CrmFilters): string {
  const conds: string[] = [];
  const pf = purchaseFilterSql(p, f);
  if (pf.length) conds.push(`a.customer_id IN (SELECT s.customer_id FROM scoped s WHERE ${pf.join(" AND ")})`);
  if (f.q) conds.push(`a.customer_id IN (SELECT s.customer_id FROM scoped s WHERE ${searchSql(p, f.q)})`);
  return conds.length ? `WHERE ${conds.join(" AND ")}` : "";
}

const AGG_SQL = `agg AS (
    SELECT customer_id,
      (array_agg(contact_name ORDER BY created_at DESC))[1] AS name,
      (array_agg(contact_phone ORDER BY created_at DESC) FILTER (WHERE contact_phone IS NOT NULL))[1] AS phone,
      (array_agg(contact_email ORDER BY created_at DESC) FILTER (WHERE contact_email IS NOT NULL))[1] AS email,
      (array_agg(user_id ORDER BY created_at DESC) FILTER (WHERE user_id IS NOT NULL))[1] AS user_id,
      (array_agg(payment_state ORDER BY created_at DESC))[1] AS latest_payment_state,
      MIN(created_at) AS first_seen_at,
      MAX(created_at) AS last_activity_at,
      (COUNT(*) FILTER (WHERE is_verified_paid))::int AS verified_purchases,
      COALESCE(SUM(amount_inr) FILTER (WHERE is_verified_paid), 0)::bigint AS verified_value_inr,
      (COUNT(*) FILTER (WHERE is_verified_paid AND amount_inr IS NULL))::int AS value_unavailable,
      (COUNT(*) FILTER (WHERE payment_state = 'REFUNDED'))::int AS refunded_purchases,
      array_agg(DISTINCT purchase_kind ORDER BY purchase_kind) AS product_kinds
    FROM scoped GROUP BY customer_id
  )`;

const SORT_SQL: Record<CrmSort, string> = {
  last_activity: "a.last_activity_at DESC, a.customer_id",
  value: "a.verified_value_inr DESC, a.last_activity_at DESC, a.customer_id",
  name: "lower(a.name) ASC, a.customer_id",
  first_seen: "a.first_seen_at DESC, a.customer_id"
};

export interface CrmCustomerRow {
  customerId: string;
  name: string;
  phone: string | null;
  email: string | null;
  registered: boolean;
  firstSeenAt: string;
  lastActivityAt: string;
  verifiedPurchases: number;
  verifiedValueInr: number;
  valueUnavailablePurchases: number;
  refundedPurchases: number;
  productKinds: CrmProductKind[];
  latestPaymentState: CrmPaymentState;
}

function iso(v: unknown): string | null {
  return v ? new Date(String(v)).toISOString() : null;
}

function contactPhone(scope: CrmAccessScope, raw: unknown): string | null {
  if (!raw) return null;
  const s = String(raw);
  return scope.canViewContact ? s : maskPhoneNumber(s);
}

function contactEmail(scope: CrmAccessScope, raw: unknown): string | null {
  if (!raw) return null;
  const s = String(raw);
  return scope.canViewContact ? s : maskEmailAddress(s);
}

function mapCustomerRow(scope: CrmAccessScope, r: Record<string, unknown>): CrmCustomerRow {
  return {
    customerId: String(r.customer_id),
    name: String(r.name ?? "Guest"),
    phone: contactPhone(scope, r.phone),
    email: contactEmail(scope, r.email),
    registered: r.user_id != null,
    firstSeenAt: iso(r.first_seen_at)!,
    lastActivityAt: iso(r.last_activity_at)!,
    verifiedPurchases: Number(r.verified_purchases),
    verifiedValueInr: Number(r.verified_value_inr),
    valueUnavailablePurchases: Number(r.value_unavailable),
    refundedPurchases: Number(r.refunded_purchases),
    productKinds: (r.product_kinds as CrmProductKind[]) ?? [],
    latestPaymentState: String(r.latest_payment_state) as CrmPaymentState
  };
}

function requirePool() {
  const pool = getPool();
  if (!pool) throw new Error("CRM requires PostgreSQL");
  return pool;
}

export async function listCrmCustomers(
  scope: CrmAccessScope,
  filters: CrmFilters,
  opts: { sort: CrmSort; page: number; pageSize: number }
): Promise<{ total: number; customers: CrmCustomerRow[] }> {
  const p = new SqlParams();
  const cte = scopedCte(p, scope);
  const where = customerMatchSql(p, filters);
  const limit = p.add(opts.pageSize);
  const offset = p.add((opts.page - 1) * opts.pageSize);
  const sql = `WITH ${cte}, ${AGG_SQL}
    SELECT a.*, COUNT(*) OVER()::int AS total_count
    FROM agg a ${where}
    ORDER BY ${SORT_SQL[opts.sort]}
    LIMIT ${limit} OFFSET ${offset}`;
  const res = await requirePool().query(sql, p.values);
  let total = res.rows[0] ? Number(res.rows[0].total_count) : 0;
  if (res.rows.length === 0 && opts.page > 1) {
    // Past the last page: report the real total without returning rows.
    const c = new SqlParams();
    const countSql = `WITH ${scopedCte(c, scope)}, ${AGG_SQL} SELECT COUNT(*)::int AS n FROM agg a ${customerMatchSql(c, filters)}`;
    total = Number((await requirePool().query(countSql, c.values)).rows[0].n);
  }
  return { total, customers: res.rows.map((r) => mapCustomerRow(scope, r)) };
}

/** For export: all matching customers, up to cap+1 rows so the caller can detect overflow. */
export async function listCrmCustomersForExport(
  scope: CrmAccessScope,
  filters: CrmFilters
): Promise<{ total: number; customers: CrmCustomerRow[] }> {
  const p = new SqlParams();
  const cte = scopedCte(p, scope);
  const where = customerMatchSql(p, filters);
  const sql = `WITH ${cte}, ${AGG_SQL}
    SELECT a.*, COUNT(*) OVER()::int AS total_count FROM agg a ${where}
    ORDER BY ${SORT_SQL.last_activity} LIMIT ${p.add(CRM_EXPORT_ROW_CAP + 1)}`;
  const res = await requirePool().query(sql, p.values);
  return {
    total: res.rows[0] ? Number(res.rows[0].total_count) : 0,
    customers: res.rows.map((r) => mapCustomerRow(scope, r))
  };
}

export interface CrmPurchaseExportRow {
  reference: string;
  kind: CrmProductKind;
  product: string;
  customerId: string;
  name: string;
  phone: string | null;
  email: string | null;
  createdAt: string;
  amountInr: number | null;
  paymentState: CrmPaymentState;
  rawStatus: string;
  paymentChannel: string | null;
  paymentRef?: string | null;
  paymentSubmittedAt: string | null;
  paymentVerifiedAt: string | null;
  promoter: string | null;
}

export async function listCrmPurchasesForExport(
  scope: CrmAccessScope,
  filters: CrmFilters
): Promise<{ total: number; purchases: CrmPurchaseExportRow[] }> {
  const p = new SqlParams();
  const cte = scopedCte(p, scope);
  const conds = purchaseFilterSql(p, filters);
  if (filters.q) {
    conds.push(`s.customer_id IN (SELECT s.customer_id FROM scoped s WHERE ${searchSql(p, filters.q)})`);
  }
  const org = p.add(scope.organizationId);
  const sql = `WITH ${cte}
    SELECT s.*, pr.name AS promoter_name, COUNT(*) OVER()::int AS total_count
    FROM scoped s
    LEFT JOIN promoters pr ON pr.id = s.promoter_id AND pr.organization_id = ${org}
    ${conds.length ? `WHERE ${conds.join(" AND ")}` : ""}
    ORDER BY s.created_at DESC, s.purchase_id
    LIMIT ${p.add(CRM_EXPORT_ROW_CAP + 1)}`;
  const res = await requirePool().query(sql, p.values);
  return {
    total: res.rows[0] ? Number(res.rows[0].total_count) : 0,
    purchases: res.rows.map((r) => ({
      reference: String(r.reference_code),
      kind: r.purchase_kind as CrmProductKind,
      product: String(r.product_title ?? ""),
      customerId: String(r.customer_id),
      name: String(r.contact_name),
      phone: contactPhone(scope, r.contact_phone),
      email: contactEmail(scope, r.contact_email),
      createdAt: iso(r.created_at)!,
      amountInr: r.amount_inr == null ? null : Number(r.amount_inr),
      paymentState: r.payment_state as CrmPaymentState,
      rawStatus: String(r.raw_status),
      paymentChannel: r.payment_channel ? String(r.payment_channel) : null,
      ...(scope.canViewPaymentRef ? { paymentRef: r.payment_ref ? String(r.payment_ref) : null } : {}),
      paymentSubmittedAt: iso(r.payment_submitted_at),
      paymentVerifiedAt: iso(r.payment_verified_at),
      promoter: r.promoter_name ? String(r.promoter_name) : r.referral_code ? String(r.referral_code) : null
    }))
  };
}

// ── Detail ──────────────────────────────────────────────────────────────────

export interface CrmTimelineEntry {
  at: string;
  type:
    | "PURCHASE_CREATED"
    | "PAYMENT_SUBMITTED"
    | "PAYMENT_VERIFIED"
    | "PAYMENT_REJECTED"
    | "CANCELLED"
    | "REFUND_REQUESTED"
    | "REFUND_UPDATED"
    | "CHECKED_IN"
    | "TRIP_BOARDED"
    | "MESSAGE_SENT"
    | "CONSENT";
  label: string;
  reference?: string;
}

export interface CrmCustomerDetail {
  customer: CrmCustomerRow & {
    registeredAt: string | null;
    consent: { channel: string; purpose: string; status: string; at: string | null }[];
  };
  purchases: Array<{
    kind: CrmProductKind;
    purchaseId: string;
    reference: string;
    productId: string;
    productTitle: string;
    createdAt: string;
    amountInr: number | null;
    paymentState: CrmPaymentState;
    rawStatus: string;
    paymentChannel: string | null;
    paymentRef?: string | null;
    paymentSubmittedAt: string | null;
    paymentVerifiedAt: string | null;
    quantity: number | null;
    tickets: { code: string; tier: string; status: string; checkedInAt: string | null }[];
    boardedAt: string | null;
    refunds: { amountInr: number; status: string; reason: string; createdAt: string; updatedAt: string | null }[];
    cancellation: { at: string; reason: string | null } | null;
    attribution: {
      promoterName: string | null;
      referralCode: string | null;
      campaignId: string | null;
      utmSource: string | null;
      utmMedium: string | null;
      utmCampaign: string | null;
    } | null;
  }>;
  purchasesTruncated: boolean;
  communications: { purpose: string; status: string; createdAt: string; sentAt: string | null; deliveredAt: string | null }[];
  timeline: CrmTimelineEntry[];
}

export const CUSTOMER_ID_PATTERN = /^c_[0-9a-f]{20}$/;

export async function getCrmCustomerDetail(
  scope: CrmAccessScope,
  customerId: string
): Promise<CrmCustomerDetail | null> {
  if (!CUSTOMER_ID_PATTERN.test(customerId)) return null;
  const pool = requirePool();
  const p = new SqlParams();
  const cte = scopedCte(p, scope);
  const cid = p.add(customerId);
  const purchasesRes = await pool.query(
    `WITH ${cte}
     SELECT s.*, COUNT(*) OVER()::int AS total_count FROM scoped s
     WHERE s.customer_id = ${cid}
     ORDER BY s.created_at DESC, s.purchase_id
     LIMIT ${p.add(CRM_DETAIL_PURCHASE_CAP)}`,
    p.values
  );
  if (purchasesRes.rowCount === 0) return null;
  const rows = purchasesRes.rows as Record<string, unknown>[];
  const org = scope.organizationId;
  const bookingIds = rows.filter((r) => r.purchase_kind === "TICKET").map((r) => String(r.purchase_id));
  const promoterIds = [...new Set(rows.map((r) => r.promoter_id).filter(Boolean).map(String))];
  const key = String(rows[0].customer_key);
  const phoneKey = key.startsWith("p:") ? key.slice(2) : null;
  const userId = rows.find((r) => r.user_id)?.user_id ?? null;

  const [ticketsRes, itemsRes, refundsRes, promotersRes, outboxRes, consentRes, userRes] = await Promise.all([
    bookingIds.length
      ? pool.query(
          `SELECT booking_id, ticket_code, tier_name, status, checked_in_at FROM tickets
           WHERE booking_id = ANY($1::text[]) ORDER BY ticket_code`,
          [bookingIds]
        )
      : null,
    bookingIds.length
      ? pool.query(
          `SELECT booking_id, SUM(quantity)::int AS qty FROM booking_items
           WHERE booking_id = ANY($1::text[]) GROUP BY booking_id`,
          [bookingIds]
        )
      : null,
    bookingIds.length
      ? pool.query(
          `SELECT booking_id, amount_inr, status, reason, created_at, updated_at FROM refund_requests
           WHERE booking_id = ANY($1::text[]) ORDER BY created_at`,
          [bookingIds]
        )
      : null,
    promoterIds.length
      ? pool.query(`SELECT id, name FROM promoters WHERE organization_id = $1 AND id = ANY($2::text[])`, [
          org,
          promoterIds
        ])
      : null,
    phoneKey
      ? pool.query(
          `SELECT purpose, status, created_at, sent_at, delivered_at FROM communication_outbox
           WHERE organization_id = $1 AND crm_normalize_phone(recipient_phone) = $2
             AND ($3::text[] IS NULL OR event_id = ANY($3::text[]))
           ORDER BY created_at DESC LIMIT ${CRM_DETAIL_MESSAGE_CAP}`,
          [org, phoneKey, scope.eventIds]
        )
      : null,
    phoneKey
      ? pool.query(
          `SELECT channel, purpose, status, consented_at, withdrawn_at FROM communication_consents
           WHERE organization_id = $1 AND crm_normalize_phone(phone) = $2 ORDER BY channel, purpose`,
          [org, phoneKey]
        )
      : null,
    userId ? pool.query(`SELECT created_at FROM users WHERE id = $1`, [userId]) : null
  ]);

  const ticketsBy = new Map<string, CrmCustomerDetail["purchases"][number]["tickets"]>();
  for (const t of ticketsRes?.rows ?? []) {
    const list = ticketsBy.get(String(t.booking_id)) ?? [];
    list.push({
      code: String(t.ticket_code),
      tier: String(t.tier_name),
      status: String(t.status),
      checkedInAt: iso(t.checked_in_at)
    });
    ticketsBy.set(String(t.booking_id), list);
  }
  const qtyBy = new Map((itemsRes?.rows ?? []).map((r) => [String(r.booking_id), Number(r.qty)]));
  const refundsBy = new Map<string, CrmCustomerDetail["purchases"][number]["refunds"]>();
  for (const r of refundsRes?.rows ?? []) {
    const list = refundsBy.get(String(r.booking_id)) ?? [];
    list.push({
      amountInr: Number(r.amount_inr),
      status: String(r.status),
      reason: String(r.reason),
      createdAt: iso(r.created_at)!,
      updatedAt: iso(r.updated_at)
    });
    refundsBy.set(String(r.booking_id), list);
  }
  const promoterName = new Map((promotersRes?.rows ?? []).map((r) => [String(r.id), String(r.name)]));

  const purchases: CrmCustomerDetail["purchases"] = rows.map((r) => {
    const id = String(r.purchase_id);
    const kind = r.purchase_kind as CrmProductKind;
    const hasAttribution = r.promoter_id || r.referral_code || r.campaign_id || r.utm_source;
    return {
      kind,
      purchaseId: id,
      reference: String(r.reference_code),
      productId: String(r.product_id),
      productTitle: String(r.product_title ?? ""),
      createdAt: iso(r.created_at)!,
      amountInr: r.amount_inr == null ? null : Number(r.amount_inr),
      paymentState: r.payment_state as CrmPaymentState,
      rawStatus: String(r.raw_status),
      paymentChannel: r.payment_channel ? String(r.payment_channel) : null,
      ...(scope.canViewPaymentRef ? { paymentRef: r.payment_ref ? String(r.payment_ref) : null } : {}),
      paymentSubmittedAt: iso(r.payment_submitted_at),
      paymentVerifiedAt: iso(r.payment_verified_at),
      quantity: kind === "TICKET" ? (qtyBy.get(id) ?? 0) : kind === "PASS" ? 1 : null,
      tickets: ticketsBy.get(id) ?? [],
      boardedAt: iso(r.boarded_at),
      refunds: refundsBy.get(id) ?? [],
      cancellation: r.cancelled_at
        ? { at: iso(r.cancelled_at)!, reason: r.cancellation_reason ? String(r.cancellation_reason) : null }
        : null,
      attribution: hasAttribution
        ? {
            promoterName: r.promoter_id ? (promoterName.get(String(r.promoter_id)) ?? null) : null,
            referralCode: r.referral_code ? String(r.referral_code) : null,
            campaignId: r.campaign_id ? String(r.campaign_id) : null,
            utmSource: r.utm_source ? String(r.utm_source) : null,
            utmMedium: r.utm_medium ? String(r.utm_medium) : null,
            utmCampaign: r.utm_campaign ? String(r.utm_campaign) : null
          }
        : null
    };
  });

  const communications = (outboxRes?.rows ?? []).map((m) => ({
    purpose: String(m.purpose),
    status: String(m.status),
    createdAt: iso(m.created_at)!,
    sentAt: iso(m.sent_at),
    deliveredAt: iso(m.delivered_at)
  }));
  const consent = (consentRes?.rows ?? []).map((c) => ({
    channel: String(c.channel),
    purpose: String(c.purpose),
    status: String(c.status),
    at: iso(c.withdrawn_at ?? c.consented_at)
  }));

  // Summary row from the same rows (all purchases if not truncated).
  const total = Number(rows[0].total_count);
  const verified = rows.filter((r) => r.payment_state === "VERIFIED" || r.payment_state === "REFUND_PENDING");
  const latest = rows[0];
  const pick = (k: string) => rows.find((r) => r[k] != null && r[k] !== "")?.[k];
  const customer: CrmCustomerDetail["customer"] = {
    customerId,
    name: String(latest.contact_name),
    phone: contactPhone(scope, pick("contact_phone")),
    email: contactEmail(scope, pick("contact_email")),
    registered: userId != null,
    registeredAt: iso(userRes?.rows[0]?.created_at),
    firstSeenAt: iso(rows[rows.length - 1].created_at)!,
    lastActivityAt: iso(latest.created_at)!,
    verifiedPurchases: verified.length,
    verifiedValueInr: verified.reduce((s, r) => s + (r.amount_inr == null ? 0 : Number(r.amount_inr)), 0),
    valueUnavailablePurchases: verified.filter((r) => r.amount_inr == null).length,
    refundedPurchases: rows.filter((r) => r.payment_state === "REFUNDED").length,
    productKinds: [...new Set(rows.map((r) => r.purchase_kind as CrmProductKind))].sort(),
    latestPaymentState: latest.payment_state as CrmPaymentState,
    consent
  };

  return {
    customer,
    purchases,
    purchasesTruncated: total > rows.length,
    communications,
    timeline: buildTimeline(purchases, communications, consent)
  };
}

const KIND_LABEL: Record<CrmProductKind, string> = { TICKET: "Tickets", PASS: "Pass", TRIP: "Trip" };

function buildTimeline(
  purchases: CrmCustomerDetail["purchases"],
  communications: CrmCustomerDetail["communications"],
  consent: CrmCustomerDetail["customer"]["consent"]
): CrmTimelineEntry[] {
  const t: CrmTimelineEntry[] = [];
  for (const p of purchases) {
    const ref = p.reference;
    t.push({ at: p.createdAt, type: "PURCHASE_CREATED", label: `${KIND_LABEL[p.kind]}: ${p.productTitle}`, reference: ref });
    if (p.paymentSubmittedAt) {
      t.push({ at: p.paymentSubmittedAt, type: "PAYMENT_SUBMITTED", label: "UTR submitted — not verified", reference: ref });
    }
    if (p.paymentVerifiedAt) {
      const rejected = p.paymentState === "REJECTED";
      t.push({
        at: p.paymentVerifiedAt,
        type: rejected ? "PAYMENT_REJECTED" : "PAYMENT_VERIFIED",
        label: rejected ? "Payment rejected by organiser" : "Payment verified by organiser",
        reference: ref
      });
    }
    if (p.cancellation) {
      t.push({ at: p.cancellation.at, type: "CANCELLED", label: p.cancellation.reason ?? "Cancelled", reference: ref });
    }
    for (const r of p.refunds) {
      t.push({ at: r.createdAt, type: "REFUND_REQUESTED", label: `Refund requested: ₹${r.amountInr}`, reference: ref });
      if (r.updatedAt && r.updatedAt !== r.createdAt && r.status !== "REQUESTED") {
        t.push({ at: r.updatedAt, type: "REFUND_UPDATED", label: `Refund ${r.status.toLowerCase()}`, reference: ref });
      }
    }
    for (const tk of p.tickets) {
      if (tk.checkedInAt) t.push({ at: tk.checkedInAt, type: "CHECKED_IN", label: `Checked in (${tk.tier})`, reference: ref });
    }
    if (p.boardedAt) t.push({ at: p.boardedAt, type: "TRIP_BOARDED", label: "Boarded trip", reference: ref });
  }
  for (const m of communications) {
    t.push({ at: m.sentAt ?? m.createdAt, type: "MESSAGE_SENT", label: `WhatsApp ${m.purpose.toLowerCase()}: ${m.status.toLowerCase()}` });
  }
  for (const c of consent) {
    if (c.at) t.push({ at: c.at, type: "CONSENT", label: `${c.channel} ${c.purpose.toLowerCase()} consent ${c.status.toLowerCase()}` });
  }
  t.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  return t.slice(0, CRM_TIMELINE_CAP);
}

// ── Metrics ─────────────────────────────────────────────────────────────────

export interface CrmMetrics {
  asOf: string;
  period: { from: string; to: string; previousFrom: string };
  payingCustomersAllTime: number;
  payingCustomersInPeriod: number;
  firstTimeCustomers: number;
  returningCustomers: number;
  repeatCustomers: number;
  repeatRate: number | null;
  averageOrderValueInr: number | null;
  purchaseFrequency: number | null;
  historicalValuePerCustomerInr: number | null;
  retentionRate: number | null;
  refundRate: number | null;
  attendanceRate: number | null;
  eventsAttendedPerCustomer: number | null;
  valueUnavailablePurchases: number;
  totalCustomers: number;
  segments: { key: string; count: number }[];
}

function ratio(n: number, d: number, digits = 4): number | null {
  if (!d) return null;
  const f = 10 ** digits;
  return Math.round((n / d) * f) / f;
}

/** Period is [from 00:00, to+1 00:00) Asia/Kolkata. The previous period has the same length. */
export async function getCrmMetrics(scope: CrmAccessScope, from: string, to: string): Promise<CrmMetrics> {
  const p = new SqlParams();
  const cte = scopedCte(p, scope);
  const f = p.add(from);
  const t = p.add(to);
  const pStart = `(${f}::date::timestamp AT TIME ZONE 'Asia/Kolkata')`;
  const pEnd = `((${t}::date + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')`;
  const prevStart = `((${f}::date - ((${t}::date + 1) - ${f}::date))::timestamp AT TIME ZONE 'Asia/Kolkata')`;
  const inP = (col: string) => `${col} >= ${pStart} AND ${col} < ${pEnd}`;
  const sql = `WITH ${cte},
    v AS (SELECT customer_id, created_at, amount_inr FROM scoped WHERE is_verified_paid),
    per_cust AS (SELECT customer_id, COUNT(*) AS n, MIN(created_at) AS first_at, MAX(created_at) AS last_at FROM v GROUP BY customer_id),
    allc AS (
      SELECT customer_id, bool_or(user_id IS NOT NULL) AS registered,
             bool_or(payment_state = 'REFUNDED') AS refunded, bool_or(is_verified_paid) AS paid
      FROM scoped GROUP BY customer_id
    ),
    cur AS (SELECT DISTINCT customer_id FROM v WHERE ${inP("created_at")}),
    prev AS (SELECT DISTINCT customer_id FROM v WHERE created_at >= ${prevStart} AND created_at < ${pStart}),
    att AS (
      SELECT s.customer_id, t.event_id, (t.checked_in_at IS NOT NULL OR t.status = 'USED') AS checked
      FROM scoped s
      JOIN tickets t ON t.booking_id = s.purchase_id
      JOIN events e ON e.id = t.event_id
      WHERE s.purchase_kind = 'TICKET' AND s.is_verified_paid AND e.starts_at < NOW()
        AND t.status NOT IN ('CANCELLED', 'REVOKED')
    )
    SELECT
      (SELECT COUNT(*) FROM per_cust)::int AS paying_all,
      (SELECT COUNT(*) FROM cur)::int AS paying_period,
      (SELECT COUNT(*) FROM per_cust WHERE ${inP("first_at")})::int AS first_time,
      -- Paid in the period and first paid before it (equivalent to an EXISTS, without the n*m scan).
      (SELECT COUNT(*) FROM cur JOIN per_cust pc USING (customer_id) WHERE pc.first_at < ${pStart})::int AS returning,
      (SELECT COUNT(*) FROM per_cust WHERE n >= 2)::int AS repeat,
      (SELECT COUNT(*) FROM v WHERE ${inP("created_at")})::int AS period_verified,
      (SELECT COUNT(*) FROM v WHERE ${inP("created_at")} AND amount_inr IS NOT NULL)::int AS period_known,
      (SELECT COALESCE(SUM(amount_inr), 0) FROM v WHERE ${inP("created_at")} AND amount_inr IS NOT NULL)::bigint AS period_value,
      (SELECT COALESCE(SUM(amount_inr), 0) FROM v WHERE amount_inr IS NOT NULL)::bigint AS all_value,
      (SELECT COUNT(*) FROM v WHERE amount_inr IS NULL)::int AS value_unavailable,
      (SELECT COUNT(*) FROM prev)::int AS prev_paying,
      (SELECT COUNT(*) FROM prev WHERE customer_id IN (SELECT customer_id FROM cur))::int AS retained,
      (SELECT COUNT(*) FROM scoped WHERE purchase_kind = 'TICKET' AND raw_status = 'REFUNDED' AND ${inP("created_at")})::int AS refunded_period,
      (SELECT COUNT(*) FROM scoped WHERE purchase_kind = 'TICKET' AND (is_verified_paid OR raw_status = 'REFUNDED') AND ${inP("created_at")})::int AS refund_den,
      (SELECT COUNT(*) FROM att)::int AS issued,
      (SELECT COUNT(*) FROM att WHERE checked)::int AS checked,
      (SELECT COUNT(DISTINCT (customer_id, event_id)) FROM att WHERE checked)::int AS attended_pairs,
      (SELECT COUNT(DISTINCT customer_id) FROM att)::int AS holders,
      (SELECT COUNT(*) FROM per_cust WHERE n = 1)::int AS seg_first_time,
      (SELECT COUNT(*) FROM per_cust WHERE n >= 2)::int AS seg_repeat,
      (SELECT COUNT(*) FROM per_cust WHERE last_at < NOW() - INTERVAL '${LAPSED_DAYS} days')::int AS seg_lapsed,
      (SELECT COUNT(*) FROM allc WHERE NOT paid)::int AS seg_never_paid,
      (SELECT COUNT(*) FROM allc WHERE refunded)::int AS seg_refunded,
      (SELECT COUNT(*) FROM allc WHERE registered)::int AS seg_registered,
      (SELECT COUNT(*) FROM allc WHERE NOT registered)::int AS seg_guest,
      (SELECT COUNT(*) FROM allc)::int AS total_customers,
      to_char((${f}::date - ((${t}::date + 1) - ${f}::date)), 'YYYY-MM-DD') AS previous_from`;
  const r = (await requirePool().query(sql, p.values)).rows[0];
  const n = (k: string) => Number(r[k]);
  const segments = [
    { key: "first_time", count: n("seg_first_time") },
    { key: "repeat", count: n("seg_repeat") },
    { key: "lapsed", count: n("seg_lapsed") },
    { key: "never_paid", count: n("seg_never_paid") },
    { key: "refunded", count: n("seg_refunded") },
    { key: "registered", count: n("seg_registered") },
    { key: "guest", count: n("seg_guest") }
  ].sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
  const aov = n("period_known") ? Math.round(n("period_value") / n("period_known")) : null;
  const hv = n("paying_all") ? Math.round(n("all_value") / n("paying_all")) : null;
  return {
    asOf: new Date().toISOString(),
    period: { from, to, previousFrom: String(r.previous_from) },
    payingCustomersAllTime: n("paying_all"),
    payingCustomersInPeriod: n("paying_period"),
    firstTimeCustomers: n("first_time"),
    returningCustomers: n("returning"),
    repeatCustomers: n("repeat"),
    repeatRate: ratio(n("repeat"), n("paying_all")),
    averageOrderValueInr: aov,
    purchaseFrequency: ratio(n("period_verified"), n("paying_period"), 2),
    historicalValuePerCustomerInr: hv,
    retentionRate: ratio(n("retained"), n("prev_paying")),
    refundRate: ratio(n("refunded_period"), n("refund_den")),
    attendanceRate: ratio(n("checked"), n("issued")),
    eventsAttendedPerCustomer: ratio(n("attended_pairs"), n("holders"), 2),
    valueUnavailablePurchases: n("value_unavailable"),
    totalCustomers: n("total_customers"),
    segments
  };
}

/** Exact definitions shipped with every metrics response (spec §10). */
export const CRM_METRIC_DEFINITIONS: Record<string, string> = {
  payingCustomersAllTime: "Distinct customers with ≥1 organiser-verified purchase (all time).",
  payingCustomersInPeriod: "Distinct customers with ≥1 verified purchase created in the period.",
  firstTimeCustomers: "Customers whose earliest verified purchase falls in the period.",
  returningCustomers: "Customers with a verified purchase in the period and one before it.",
  repeatCustomers: "Customers with ≥2 verified purchases (all time).",
  repeatRate: "Repeat customers ÷ paying customers (all time).",
  averageOrderValueInr: "Sum ÷ count of verified purchases in the period with a recorded amount.",
  purchaseFrequency: "Verified purchases in the period ÷ paying customers in the period.",
  historicalValuePerCustomerInr: "All-time verified value ÷ paying customers. Historical, not a prediction.",
  retentionRate: "Share of the previous equal-length period's paying customers who paid again in this period.",
  refundRate: "Refunded ÷ (verified + refunded) ticket purchases created in the period.",
  attendanceRate: "Checked-in ÷ issued tickets for started events, verified purchases only.",
  eventsAttendedPerCustomer: "Distinct (customer, event) check-ins ÷ customers holding a ticket for a started event.",
  valueUnavailablePurchases: "Verified purchases with no recorded amount (legacy passes); excluded from value metrics."
};
