/**
 * R2.5 creator programme: pure rules shared by the server, the portals and the tests.
 * DB/API names stay "promoter"; user-facing copy says "Creator".
 */

/** Handles: a-z, 0-9, "_" and "-", 3 to 30 characters, not a reserved word. */
export const CREATOR_HANDLE_PATTERN = /^[a-z0-9_-]{3,30}$/;

/** Words that would collide with routes, roles or impersonation targets. */
export const RESERVED_CREATOR_HANDLES: ReadonlySet<string> = new Set([
  "admin", "administrator", "api", "app", "auth", "account", "accounts", "billing", "book", "bookings",
  "checkout", "creator", "creators", "dashboard", "demo", "events", "event", "help", "home", "login",
  "logout", "me", "nightlifez", "nlz", "official", "organiser", "organizer", "owner", "pay", "payment",
  "payments", "promoter", "promoters", "r", "refund", "refunds", "root", "security", "settings",
  "signin", "signup", "staff", "static", "superadmin", "support", "system", "team", "test", "tickets",
  "upi", "venue", "venues", "verify", "www"
]);

export type CreatorHandleCheck = { ok: true; handle: string } | { ok: false; error: string };

export function validateCreatorHandle(raw: unknown): CreatorHandleCheck {
  if (typeof raw !== "string") return { ok: false, error: "Handle is required." };
  const handle = raw.trim().toLowerCase();
  if (handle.length < 3 || handle.length > 30) {
    return { ok: false, error: "Handle must be 3 to 30 characters." };
  }
  if (!CREATOR_HANDLE_PATTERN.test(handle)) {
    return { ok: false, error: "Handle may use only a-z, 0-9, _ and -." };
  }
  if (RESERVED_CREATOR_HANDLES.has(handle)) {
    return { ok: false, error: "That handle is reserved. Choose another." };
  }
  return { ok: true, handle };
}

/** Campaign slugs (the optional /r/<handle>/<campaign> segment) follow the same character rules. */
export function validateCampaignSlug(raw: unknown): CreatorHandleCheck {
  if (typeof raw !== "string") return { ok: false, error: "Campaign link name is required." };
  const slug = raw.trim().toLowerCase();
  if (!/^[a-z0-9_-]{2,40}$/.test(slug)) {
    return { ok: false, error: "Campaign link name may use only a-z, 0-9, _ and - (2 to 40 characters)." };
  }
  return { ok: true, handle: slug };
}

/** Attribution: 30-day window, last click (owner brief, R2.5). */
export const CREATOR_ATTRIBUTION_WINDOW_DAYS = 30;
/** Refund window after the event ends before an earned commission becomes payable. */
export const DEFAULT_CREATOR_REFUND_HOLD_HOURS = 48;

export type CreatorCommissionMode = "FLAT" | "PERCENTAGE";

export interface CreatorCommissionTerms {
  mode: CreatorCommissionMode;
  /** ₹ for FLAT (per order), whole percent for PERCENTAGE. */
  value: number;
}

/**
 * The rule that applies to one sale. Precedence: the creator's override for this campaign,
 * then the campaign rate. Returns null when the campaign defines no rate, in which case the
 * caller keeps the legacy promoter-level rule.
 */
export function resolveCreatorCommissionTerms(params: {
  campaign: { commissionMode: CreatorCommissionMode | null; commissionValue: number | null } | null;
  creatorOverride: { commissionMode: CreatorCommissionMode | null; commissionValue: number | null } | null;
}): (CreatorCommissionTerms & { source: "CREATOR_OVERRIDE" | "CAMPAIGN" }) | null {
  const o = params.creatorOverride;
  if (params.campaign?.commissionMode && params.campaign.commissionValue !== null) {
    if (o?.commissionMode && o.commissionValue !== null && o.commissionValue !== undefined) {
      return { mode: o.commissionMode, value: o.commissionValue, source: "CREATOR_OVERRIDE" };
    }
    return { mode: params.campaign.commissionMode, value: params.campaign.commissionValue, source: "CAMPAIGN" };
  }
  return null;
}

/** Commission on the net paid amount (ticket subtotal less discount; fees and GST excluded). */
export function computeCreatorCommissionInr(terms: CreatorCommissionTerms, netPaidInr: number): number {
  const net = Math.max(0, Math.trunc(netPaidInr));
  if (terms.mode === "FLAT") return Math.max(0, Math.trunc(terms.value));
  return Math.max(0, Math.round((net * Math.min(100, Math.max(0, terms.value))) / 100));
}

/**
 * When an earned commission becomes payable: `holdHours` after the event ends (or after
 * verification, if that is later or there is no event, e.g. a pass).
 */
export function computeCreatorPayableAt(params: {
  verifiedAt: Date;
  eventEndsAt: Date | null;
  holdHours?: number;
}): Date {
  const hours = params.holdHours ?? DEFAULT_CREATOR_REFUND_HOLD_HOURS;
  const anchor =
    params.eventEndsAt && params.eventEndsAt.getTime() > params.verifiedAt.getTime() ? params.eventEndsAt : params.verifiedAt;
  return new Date(anchor.getTime() + Math.max(0, hours) * 3600 * 1000);
}

/**
 * Creator-facing state. pending = attributed but not yet verified (no commission row exists yet);
 * earned = verified, event not over; held = inside the refund window after the event;
 * payable; paid; reversed; review = flagged, kept out of payable until the organiser clears it.
 */
export type CreatorCommissionState = "pending" | "earned" | "held" | "payable" | "paid" | "reversed" | "review";

export function creatorCommissionState(
  c: { status: string; eligibleAt: string | null; holdAnchorAt?: string | null },
  now: Date = new Date()
): CreatorCommissionState {
  switch (c.status) {
    case "PAID":
      return "paid";
    case "REVERSED":
    case "NON_PAYABLE_DEMO":
      return "reversed";
    case "HELD_REVIEW":
      return "review";
    case "PENDING_PAYMENT":
      return "pending";
    case "ELIGIBLE":
      return "payable";
    case "ON_HOLD": {
      if (c.eligibleAt && Date.parse(c.eligibleAt) <= now.getTime()) return "payable";
      if (c.holdAnchorAt && Date.parse(c.holdAnchorAt) <= now.getTime()) return "held";
      return c.holdAnchorAt ? "earned" : "held";
    }
    default:
      return "pending";
  }
}

/** TDS u/s 194H: warn when one payer's commission to a creator in a financial year passes this. */
export const TDS_194H_THRESHOLD_INR = 20000;
export const TDS_194H_WARNING = "TDS u/s 194H may apply; check with your CA.";

/** Indian financial year (1 April to 31 March, IST) containing `at`. */
export function indianFinancialYear(at: Date): { label: string; startsAt: Date; endsAt: Date } {
  const ist = new Date(at.getTime() + 330 * 60 * 1000);
  const y = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  const startsAt = new Date(Date.UTC(y, 3, 1) - 330 * 60 * 1000);
  const endsAt = new Date(Date.UTC(y + 1, 3, 1) - 330 * 60 * 1000);
  return { label: `FY ${y}-${String((y + 1) % 100).padStart(2, "0")}`, startsAt, endsAt };
}

export function tdsWarningFor(paidInFinancialYearInr: number): string | null {
  return paidInFinancialYearInr > TDS_194H_THRESHOLD_INR ? TDS_194H_WARNING : null;
}

/** "Priya ••42": first name and the last 2 phone digits; nothing else about the buyer. */
export function maskCreatorBuyer(name: string | null | undefined, phone: string | null | undefined): string {
  const first = (name ?? "").trim().split(/\s+/)[0] ?? "";
  const safeFirst = first.replace(/[^\p{L}\p{M}'-]/gu, "").slice(0, 20) || "Buyer";
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 2 ? `${safeFirst} ••${digits.slice(-2)}` : safeFirst;
}

/** Fraud-flag kinds (flag only; never auto-reject). */
export const CREATOR_FRAUD_KINDS = [
  "SELF_REFERRAL",
  "BUYER_MANY_CODES",
  "CLICK_SPIKE_NO_CHECKOUT",
  "DUPLICATE_UTR",
  "MATCHING_PROMOTER_SESSION_IP",
  "HIGH_VELOCITY_SAME_ATTENDEE"
] as const;
export type CreatorFraudKind = (typeof CREATOR_FRAUD_KINDS)[number];

/** A buyer attributed to this many distinct creators within 30 days is flagged. */
export const BUYER_MANY_CODES_THRESHOLD = 3;
/** Clicks in 24h with zero checkouts started that count as a spike. */
export const CLICK_SPIKE_THRESHOLD = 50;

export function normalizeIndianPhoneDigits(phone: string | null | undefined): string | null {
  const d = (phone ?? "").replace(/\D/g, "");
  if (d.length < 10) return null;
  return d.slice(-10);
}
