/**
 * HTTP handlers for the organiser customer workspace (R2). Route files under
 * src/app/api/organiser/customers/** are thin wrappers so these can be tested
 * directly against PostgreSQL. Spec: docs/PHASE2_MASTER_SPEC.md §7, §9, §11.
 */
import { getSessionFromRequest } from "./authStore.ts";
import { csvRow } from "./csv.ts";
import {
  auditCrm,
  CRM_DEFAULT_PAGE_SIZE,
  CRM_EXPORT_ROW_CAP,
  CRM_MAX_PAGE,
  CRM_MAX_PAGE_SIZE,
  CRM_MAX_RANGE_DAYS,
  CRM_METRIC_DEFINITIONS,
  CRM_PAYMENT_STATES,
  CRM_PRODUCT_KINDS,
  CRM_SORTS,
  getCrmCustomerDetail,
  getCrmMetrics,
  listCrmCustomers,
  listCrmCustomersForExport,
  listCrmPurchasesForExport,
  resolveCrmAccess,
  type CrmAccessScope,
  type CrmFilters,
  type CrmSort
} from "./crmWorkspaceService.ts";

const NO_STORE = { "Cache-Control": "no-store" };

function json(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

class BadRequest extends Error {}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^[A-Za-z0-9_.:-]{1,120}$/;
const STATUS_RE = /^[A-Z_/]{2,64}$/;

function validDate(s: string): boolean {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function dayDiff(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

function istToday(): string {
  return new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

function addDays(day: string, n: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}

function oneOf<T extends string>(raw: string | null, allowed: readonly T[], name: string): T | undefined {
  if (raw === null || raw === "") return undefined;
  if (!(allowed as readonly string[]).includes(raw)) throw new BadRequest(`Invalid ${name}.`);
  return raw as T;
}

function parseOrg(sp: URLSearchParams): string {
  const org = sp.get("organizationId")?.trim() ?? "";
  if (!org) throw new BadRequest("organizationId is required.");
  if (!ID_RE.test(org)) throw new BadRequest("Invalid organizationId.");
  return org;
}

export function parseCrmFilters(sp: URLSearchParams): CrmFilters {
  const f: CrmFilters = {};
  const q = sp.get("q")?.trim();
  if (q) {
    if (q.length < 2 || q.length > 100) throw new BadRequest("Search must be 2–100 characters.");
    f.q = q;
  }
  const from = sp.get("from")?.trim();
  const to = sp.get("to")?.trim();
  if (from) {
    if (!validDate(from)) throw new BadRequest("Invalid from date (YYYY-MM-DD).");
    f.from = from;
  }
  if (to) {
    if (!validDate(to)) throw new BadRequest("Invalid to date (YYYY-MM-DD).");
    f.to = to;
  }
  if (f.from && f.to) {
    const days = dayDiff(f.from, f.to);
    if (days < 0) throw new BadRequest("from must be on or before to.");
    if (days > CRM_MAX_RANGE_DAYS) throw new BadRequest(`Date range is limited to ${CRM_MAX_RANGE_DAYS} days.`);
  }
  const eventId = sp.get("eventId")?.trim();
  if (eventId) {
    if (!ID_RE.test(eventId)) throw new BadRequest("Invalid eventId.");
    f.eventId = eventId;
  }
  f.productKind = oneOf(sp.get("productKind"), CRM_PRODUCT_KINDS, "productKind");
  f.paymentState = oneOf(sp.get("paymentState"), CRM_PAYMENT_STATES, "paymentState");
  const bs = sp.get("bookingStatus")?.trim();
  if (bs) {
    if (!STATUS_RE.test(bs)) throw new BadRequest("Invalid bookingStatus.");
    f.bookingStatus = bs;
  }
  return f;
}

function parsePositiveInt(raw: string | null, fallback: number, name: string, max: number): number {
  if (raw === null || raw === "") return fallback;
  if (!/^\d{1,6}$/.test(raw)) throw new BadRequest(`Invalid ${name}.`);
  const n = Number(raw);
  if (n < 1) throw new BadRequest(`Invalid ${name}.`);
  if (n > max) throw new BadRequest(`${name} must be at most ${max}.`);
  return n;
}

function capabilities(scope: CrmAccessScope) {
  return {
    canViewContact: scope.canViewContact,
    canViewPaymentRef: scope.canViewPaymentRef,
    canExport: scope.canExport,
    eventScoped: scope.eventIds !== null
  };
}

async function auditPlatformAccess(scope: CrmAccessScope, endpoint: string, details: Record<string, unknown>) {
  if (scope.isPlatform) {
    await auditCrm(scope, "CRM_PLATFORM_ACCESS", "organization", scope.organizationId, { endpoint, ...details });
  }
}

async function run(fn: () => Promise<Response>): Promise<Response> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof BadRequest) return json(400, { error: err.message });
    console.error("[crm-workspace]", err instanceof Error ? err.message : err);
    return json(500, { error: "Customer data could not be loaded." });
  }
}

export function handleCustomersList(request: Request): Promise<Response> {
  return run(async () => {
    const sp = new URL(request.url).searchParams;
    const session = await getSessionFromRequest(request);
    if (!session.user) return json(401, { error: "Authentication required." });
    const organizationId = parseOrg(sp);
    const access = await resolveCrmAccess(session, organizationId);
    if (!access.ok) return access.response;
    const { scope } = access;
    const filters = parseCrmFilters(sp);
    const sort = (oneOf(sp.get("sort"), CRM_SORTS, "sort") ?? "last_activity") as CrmSort;
    const page = parsePositiveInt(sp.get("page"), 1, "page", CRM_MAX_PAGE);
    const pageSize = parsePositiveInt(sp.get("pageSize"), CRM_DEFAULT_PAGE_SIZE, "pageSize", CRM_MAX_PAGE_SIZE);
    const result = await listCrmCustomers(scope, filters, { sort, page, pageSize });
    await auditPlatformAccess(scope, "customers.list", { filters, page });
    return json(200, {
      organizationId,
      asOf: new Date().toISOString(),
      page,
      pageSize,
      total: result.total,
      capabilities: capabilities(scope),
      customers: result.customers
    });
  });
}

export function handleCustomerDetail(request: Request, customerId: string): Promise<Response> {
  return run(async () => {
    const sp = new URL(request.url).searchParams;
    const session = await getSessionFromRequest(request);
    if (!session.user) return json(401, { error: "Authentication required." });
    const organizationId = parseOrg(sp);
    const access = await resolveCrmAccess(session, organizationId);
    if (!access.ok) return access.response;
    const { scope } = access;
    const detail = await getCrmCustomerDetail(scope, customerId);
    if (!detail) return json(404, { error: "Customer not found." });
    await auditCrm(scope, "CRM_CUSTOMER_VIEWED", "crm_customer", `${organizationId}:${customerId}`, {
      purchases: detail.purchases.length,
      contactVisible: scope.canViewContact,
      platform: scope.isPlatform
    });
    return json(200, { organizationId, asOf: new Date().toISOString(), capabilities: capabilities(scope), ...detail });
  });
}

export function handleCustomerMetrics(request: Request): Promise<Response> {
  return run(async () => {
    const sp = new URL(request.url).searchParams;
    const session = await getSessionFromRequest(request);
    if (!session.user) return json(401, { error: "Authentication required." });
    const organizationId = parseOrg(sp);
    const access = await resolveCrmAccess(session, organizationId);
    if (!access.ok) return access.response;
    const { scope } = access;
    const today = istToday();
    const to = sp.get("to")?.trim() || today;
    const from = sp.get("from")?.trim() || addDays(to, -29);
    if (!validDate(from) || !validDate(to)) throw new BadRequest("Invalid date (YYYY-MM-DD).");
    const days = dayDiff(from, to);
    if (days < 0) throw new BadRequest("from must be on or before to.");
    if (days > CRM_MAX_RANGE_DAYS) throw new BadRequest(`Date range is limited to ${CRM_MAX_RANGE_DAYS} days.`);
    const metrics = await getCrmMetrics(scope, from, to);
    await auditPlatformAccess(scope, "customers.metrics", { from, to });
    return json(200, {
      organizationId,
      capabilities: capabilities(scope),
      ...metrics,
      definitions: CRM_METRIC_DEFINITIONS
    });
  });
}

function stamp(): string {
  return istToday().replace(/-/g, "");
}

export function handleCustomersExport(request: Request): Promise<Response> {
  return run(async () => {
    const sp = new URL(request.url).searchParams;
    const session = await getSessionFromRequest(request);
    if (!session.user) return json(401, { error: "Authentication required." });
    const organizationId = parseOrg(sp);
    const access = await resolveCrmAccess(session, organizationId, "org:crm:export");
    if (!access.ok) return access.response;
    const { scope } = access;
    const filters = parseCrmFilters(sp);
    const type = oneOf(sp.get("type"), ["customers", "purchases"] as const, "type") ?? "customers";

    let lines: string[];
    let rowCount: number;
    if (type === "customers") {
      const { total, customers } = await listCrmCustomersForExport(scope, filters);
      if (total > CRM_EXPORT_ROW_CAP) {
        return json(422, { error: `Too many rows (${total}). Narrow the filters to export.`, total, cap: CRM_EXPORT_ROW_CAP });
      }
      rowCount = customers.length;
      lines = [
        csvRow([
          "CustomerId",
          "Name",
          "Phone",
          "Email",
          "Registered",
          "FirstSeenAt",
          "LastActivityAt",
          "VerifiedPurchases",
          "VerifiedValueInr",
          "ValueUnavailablePurchases",
          "RefundedPurchases",
          "Products"
        ]),
        ...customers.map((c) =>
          csvRow([
            c.customerId,
            c.name,
            c.phone,
            c.email,
            c.registered ? "yes" : "no",
            c.firstSeenAt,
            c.lastActivityAt,
            c.verifiedPurchases,
            c.verifiedValueInr,
            c.valueUnavailablePurchases,
            c.refundedPurchases,
            c.productKinds.join("|")
          ])
        )
      ];
    } else {
      const { total, purchases } = await listCrmPurchasesForExport(scope, filters);
      if (total > CRM_EXPORT_ROW_CAP) {
        return json(422, { error: `Too many rows (${total}). Narrow the filters to export.`, total, cap: CRM_EXPORT_ROW_CAP });
      }
      rowCount = purchases.length;
      const withRef = scope.canViewPaymentRef;
      lines = [
        csvRow([
          "Reference",
          "Kind",
          "Product",
          "CustomerId",
          "Name",
          "Phone",
          "Email",
          "CreatedAt",
          "AmountInr",
          "PaymentState",
          "RawStatus",
          "PaymentChannel",
          ...(withRef ? ["PaymentRef"] : []),
          "PaymentSubmittedAt",
          "PaymentVerifiedAt",
          "Promoter"
        ]),
        ...purchases.map((p) =>
          csvRow([
            p.reference,
            p.kind,
            p.product,
            p.customerId,
            p.name,
            p.phone,
            p.email,
            p.createdAt,
            p.amountInr,
            p.paymentState,
            p.rawStatus,
            p.paymentChannel,
            ...(withRef ? [p.paymentRef] : []),
            p.paymentSubmittedAt,
            p.paymentVerifiedAt,
            p.promoter
          ])
        )
      ];
    }

    // Audit before the data leaves the server.
    await auditCrm(
      scope,
      type === "customers" ? "CRM_CUSTOMERS_EXPORTED" : "CRM_PURCHASES_EXPORTED",
      "organization",
      organizationId,
      { filters, rows: rowCount, contactVisible: scope.canViewContact, paymentRef: type === "purchases" && scope.canViewPaymentRef, platform: scope.isPlatform }
    );
    return new Response(lines.join("\r\n") + "\r\n", {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="nightlifez-${organizationId}-${type}-${stamp()}.csv"`,
        ...NO_STORE
      }
    });
  });
}
