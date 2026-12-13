/**
 * R2.5 creator programme (Postgres only). User-facing copy says "Creator"; tables keep their
 * promoter_* names. Every function is tenant-scoped by an organisation id the caller has already
 * authorised, or by the signed-in creator's own promoter rows.
 */
import crypto from "node:crypto";
import type { Pool, PoolClient } from "pg";
import {
  campaignCreatorSchema,
  CLICK_SPIKE_THRESHOLD,
  creatorCommissionState,
  creatorInviteSchema,
  indianFinancialYear,
  maskCreatorBuyer,
  normalizePhoneNumber,
  tdsWarningFor,
  TDS_194H_THRESHOLD_INR,
  validateCampaignSlug,
  validateCreatorHandle,
  type CreatorCommissionState,
  type UserAccount
} from "@nightlifez/shared";
import { recordAuditLog } from "./authStore.ts";
import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import { deliverViaMetaWhatsApp } from "./crmCommsService.ts";
import { csvRow } from "./csv.ts";
import { getPool } from "./db.ts";
import { revokePromoterPortalRoleIfInactive } from "./growthEngineService.ts";

export class CreatorProgramError extends Error {
  readonly status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

type Actor = { id: string; email: string | null; role: string };

async function requirePool(): Promise<Pool> {
  const pool = getPool();
  if (!pool) throw new CreatorProgramError("The creator programme needs the database.", 503);
  await ensureSchemaBootstrapped(pool);
  return pool;
}

const n = (v: unknown): number => Number(v ?? 0);
const iso = (v: unknown): string | null => (v ? new Date(String(v)).toISOString() : null);

// ---------------------------------------------------------------------------------------------
// Links: /r/<handle>[/<campaign>]
// ---------------------------------------------------------------------------------------------

export interface ResolvedCreatorLink {
  promoterId: string;
  organizationId: string;
  referralCode: string;
  campaignId: string | null;
  eventId: string | null;
  destinationPath: string;
}

/**
 * Resolves a creator handle (and optional campaign slug) to a destination. Only an ACTIVE creator
 * resolves; a campaign must be ACTIVE, live now (server clock) and include the creator.
 * Returns null for unknown or suspended handles (the route then sends the visitor to /events).
 */
export async function resolveCreatorHandleLink(
  rawHandle: string,
  rawCampaignSlug: string | null
): Promise<ResolvedCreatorLink | null> {
  const handleCheck = validateCreatorHandle(rawHandle);
  if (!handleCheck.ok) return null;
  const pool = getPool();
  if (!pool) return null;
  await ensureSchemaBootstrapped(pool);

  const pRes = await pool.query(
    `SELECT id, organization_id, referral_code, event_id FROM promoters
      WHERE LOWER(creator_handle) = $1 AND is_active = TRUE AND status = 'ACTIVE' LIMIT 1`,
    [handleCheck.handle]
  );
  if (pRes.rowCount === 0) return null;
  const p = pRes.rows[0];
  const promoterId = String(p.id);
  const organizationId = String(p.organization_id);

  let campaignRow: Record<string, unknown> | undefined;
  if (rawCampaignSlug) {
    const slugCheck = validateCampaignSlug(rawCampaignSlug);
    if (!slugCheck.ok) return null;
    const cRes = await pool.query(
      `SELECT c.* FROM marketing_campaigns c
         JOIN campaign_creators cc ON cc.campaign_id = c.id AND cc.promoter_id = $3 AND cc.status = 'ACTIVE'
        WHERE c.organization_id = $1 AND LOWER(c.slug) = $2
          AND c.status = 'ACTIVE' AND c.starts_at <= NOW() AND c.ends_at > NOW()
        LIMIT 1`,
      [organizationId, slugCheck.handle, promoterId]
    );
    campaignRow = cRes.rows[0];
    if (!campaignRow) return null;
  } else {
    const cRes = await pool.query(
      `SELECT c.* FROM marketing_campaigns c
         JOIN campaign_creators cc ON cc.campaign_id = c.id AND cc.promoter_id = $2 AND cc.status = 'ACTIVE'
        WHERE c.organization_id = $1 AND c.status = 'ACTIVE' AND c.starts_at <= NOW() AND c.ends_at > NOW()
        ORDER BY c.starts_at DESC, c.id LIMIT 1`,
      [organizationId, promoterId]
    );
    campaignRow = cRes.rows[0];
  }

  const eventIds: string[] = campaignRow
    ? ((campaignRow.event_ids_json as string[]) ?? [])
    : p.event_id
    ? [String(p.event_id)]
    : [];
  const eRes = await pool.query(
    `SELECT id, slug FROM events
      WHERE organization_id = $1 AND lifecycle_status = 'PUBLISHED' AND ends_at > NOW()
        AND (cardinality($2::text[]) = 0 OR id = ANY($2::text[]))
      ORDER BY starts_at ASC, id LIMIT 1`,
    [organizationId, eventIds]
  );
  const ev = eRes.rows[0];
  const qs = new URLSearchParams({ ref: String(p.referral_code) });
  if (campaignRow) qs.set("campaignId", String(campaignRow.id));
  return {
    promoterId,
    organizationId,
    referralCode: String(p.referral_code),
    campaignId: campaignRow ? String(campaignRow.id) : null,
    eventId: ev ? String(ev.id) : null,
    destinationPath: `${ev ? `/events/${String(ev.slug)}` : "/events"}?${qs.toString()}`
  };
}

export function creatorLinkPath(handle: string, campaignSlug?: string | null): string {
  return campaignSlug ? `/r/${handle}/${campaignSlug}` : `/r/${handle}`;
}

// ---------------------------------------------------------------------------------------------
// Campaign membership, handles and creator codes
// ---------------------------------------------------------------------------------------------

async function setHandleTx(client: PoolClient, promoterId: string, rawHandle: string): Promise<string> {
  const check = validateCreatorHandle(rawHandle);
  if (!check.ok) throw new CreatorProgramError(check.error);
  const taken = await client.query(
    "SELECT 1 FROM promoters WHERE LOWER(creator_handle) = $1 AND id <> $2 LIMIT 1",
    [check.handle, promoterId]
  );
  if ((taken.rowCount ?? 0) > 0) throw new CreatorProgramError("That handle is already taken.", 409);
  // /r/<x> resolves legacy link codes, vanity slugs and referral codes first; a handle must not shadow one.
  const shadow = await client.query(
    `SELECT 1 FROM referral_links WHERE LOWER(code) = $1 OR LOWER(vanity_slug) = $1
     UNION ALL SELECT 1 FROM promoters WHERE LOWER(referral_code) = $1 AND id <> $2
     LIMIT 1`,
    [check.handle, promoterId]
  );
  if ((shadow.rowCount ?? 0) > 0) throw new CreatorProgramError("That handle is already taken.", 409);
  await client.query("UPDATE promoters SET creator_handle = $2 WHERE id = $1", [promoterId, check.handle]);
  return check.handle;
}

/** Per-user redemption limit for creator codes (a buyer may buy more than once). */
export const CREATOR_CODE_PER_USER_LIMIT = 5;

/**
 * Keeps one offer per (creator, event) for a campaign so the checkout applies the campaign's buyer
 * discount server-side and the code attributes the sale. FLAT is capped at the ticket subtotal and
 * PERCENT at 100% by the existing pricing engine. "NONE" is a ₹0 offer: the code still attributes.
 * An organiser offer that already uses the same code on an event is never overwritten.
 */
export async function syncCreatorCampaignOffersTx(client: PoolClient, campaignId: string): Promise<number> {
  const cRes = await client.query("SELECT * FROM marketing_campaigns WHERE id = $1", [campaignId]);
  if (cRes.rowCount === 0) return 0;
  const c = cRes.rows[0];
  const eventIds = (c.event_ids_json as string[]) ?? [];
  const creators = await client.query(
    `SELECT p.id, p.referral_code, p.is_active, p.status, cc.status AS cc_status
       FROM campaign_creators cc JOIN promoters p ON p.id = cc.promoter_id
      WHERE cc.campaign_id = $1`,
    [campaignId]
  );
  const mode = String(c.discount_mode ?? "NONE");
  const kind = mode === "PERCENT" ? "PERCENT_CAP" : "FLAT";
  const value = mode === "NONE" ? 0 : Math.max(0, n(c.discount_value));
  const campaignLive = String(c.status) === "ACTIVE";
  let written = 0;
  for (const cr of creators.rows) {
    const active = campaignLive && cr.is_active === true && String(cr.status) === "ACTIVE" && String(cr.cc_status) === "ACTIVE";
    for (const eventId of eventIds) {
      const offerId = `off_cr_${crypto.createHash("sha256").update(`${cr.id}:${eventId}`).digest("hex").slice(0, 16)}`;
      const clash = await client.query(
        "SELECT 1 FROM offers WHERE event_id = $1 AND LOWER(code) = LOWER($2) AND id <> $3 LIMIT 1",
        [eventId, String(cr.referral_code), offerId]
      );
      if ((clash.rowCount ?? 0) > 0) continue;
      const title = value > 0 ? `Creator code ${String(cr.referral_code)}` : `Creator code ${String(cr.referral_code)} (no discount)`;
      const res = await client.query(
        `INSERT INTO offers (id, event_id, organization_id, campaign_id, promoter_id, tier_ids_json, max_redemptions,
                             per_user_limit, code, title, description, kind, discount_value, max_discount_inr,
                             min_order_inr, min_qty, expires_at, is_active)
         VALUES ($1,$2,$3,$4,$5,'[]'::jsonb,NULL,$6,$7,$8,$9,$10,$11,NULL,0,1,$12,$13)
         ON CONFLICT (id) DO UPDATE SET
           campaign_id = EXCLUDED.campaign_id, kind = EXCLUDED.kind, discount_value = EXCLUDED.discount_value,
           title = EXCLUDED.title, description = EXCLUDED.description, expires_at = EXCLUDED.expires_at,
           is_active = EXCLUDED.is_active
         WHERE offers.promoter_id = EXCLUDED.promoter_id`,
        [
          offerId,
          eventId,
          String(c.organization_id),
          campaignId,
          String(cr.id),
          CREATOR_CODE_PER_USER_LIMIT,
          String(cr.referral_code),
          title,
          `Creator code for ${String(c.name)}`,
          kind,
          value,
          new Date(String(c.ends_at)).toISOString(),
          active
        ]
      );
      written += res.rowCount ?? 0;
    }
  }
  return written;
}

export async function syncCreatorCampaignOffers(organizationId: string, campaignId: string): Promise<number> {
  const pool = await requirePool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const own = await client.query("SELECT 1 FROM marketing_campaigns WHERE id = $1 AND organization_id = $2", [
      campaignId,
      organizationId
    ]);
    if (own.rowCount === 0) throw new CreatorProgramError("Campaign not found.", 404);
    const written = await syncCreatorCampaignOffersTx(client, campaignId);
    await client.query("COMMIT");
    return written;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

function codeFromHandle(handle: string): string {
  return handle.replace(/[^a-z0-9]/g, "").toUpperCase().slice(0, 12) || "CREATOR";
}

async function uniqueReferralCodeTx(client: PoolClient, base: string): Promise<string> {
  for (let i = 0; i < 50; i++) {
    const candidate = i === 0 ? base : `${base.slice(0, 10)}${i + 1}`;
    const r = await client.query("SELECT 1 FROM promoters WHERE LOWER(referral_code) = LOWER($1) LIMIT 1", [candidate]);
    if (r.rowCount === 0) return candidate;
  }
  return `${base.slice(0, 8)}${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
}

/** Adds (or updates) a creator on a campaign, optionally setting their handle and override. */
export async function upsertCampaignCreator(
  rawInput: unknown,
  actor: Actor,
  origin?: string
): Promise<{ handle: string | null; referralCode: string; whatsapp: CreatorMessageOutcome | null }> {
  const input = campaignCreatorSchema.parse(rawInput);
  const pool = await requirePool();
  const client = await pool.connect();
  let inserted = false;
  let campaignSlug: string | null = null;
  let phone: string | null = null;
  let name = "";
  let handle: string | null = null;
  let referralCode = "";
  try {
    await client.query("BEGIN");
    const own = await client.query(
      `SELECT p.id, p.referral_code, p.creator_handle, p.status, p.is_active,
              (SELECT 1 FROM marketing_campaigns c WHERE c.id = $2 AND c.organization_id = $3) AS campaign_ok
         FROM promoters p WHERE p.id = $1 AND p.organization_id = $3`,
      [input.promoterId, input.campaignId, input.organizationId]
    );
    if (own.rowCount === 0 || !own.rows[0].campaign_ok) {
      throw new CreatorProgramError("Creator and campaign must belong to this organisation.", 403);
    }
    const row = own.rows[0];
    referralCode = String(row.referral_code);
    handle = row.creator_handle ? String(row.creator_handle) : null;
    if (input.handle) handle = await setHandleTx(client, input.promoterId, input.handle);
    if (input.status === "ACTIVE" && !handle) throw new CreatorProgramError("Set the creator's handle first.");
    if (input.commissionMode && (input.commissionValue === null || input.commissionValue === undefined)) {
      throw new CreatorProgramError("Set an override value, or clear the override.");
    }
    if (input.commissionMode === "PERCENTAGE" && (input.commissionValue ?? 0) > 100) {
      throw new CreatorProgramError("Percentage commission cannot exceed 100.");
    }
    const ins = await client.query(
      `INSERT INTO campaign_creators (campaign_id, promoter_id, organization_id, commission_mode, commission_value, status, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       ON CONFLICT (campaign_id, promoter_id) DO UPDATE SET
         commission_mode = EXCLUDED.commission_mode, commission_value = EXCLUDED.commission_value,
         status = EXCLUDED.status, updated_at = NOW()
       RETURNING (xmax = 0) AS inserted,
         (SELECT slug FROM marketing_campaigns WHERE id = $1) AS slug,
         (SELECT phone FROM promoters WHERE id = $2) AS phone,
         (SELECT name FROM promoters WHERE id = $2) AS name`,
      [
        input.campaignId,
        input.promoterId,
        input.organizationId,
        input.commissionMode ?? null,
        input.commissionMode ? input.commissionValue ?? null : null,
        input.status,
        actor.id
      ]
    );
    inserted = ins.rows[0]?.inserted === true && input.status === "ACTIVE";
    campaignSlug = ins.rows[0]?.slug ? String(ins.rows[0].slug) : null;
    phone = ins.rows[0]?.phone ? String(ins.rows[0].phone) : null;
    name = String(ins.rows[0]?.name ?? "");
    await syncCreatorCampaignOffersTx(client, input.campaignId);
    await recordAuditLog(
      {
        actorUserId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: "CREATOR_CAMPAIGN_TERMS_SAVED",
        targetType: "campaign_creator",
        targetId: `${input.campaignId}:${input.promoterId}`,
        afterJson: { ...input, handle }
      },
      client
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw translatePgError(err);
  } finally {
    client.release();
  }
  // A creator joining a campaign for the first time gets creator_approved (link + code).
  let whatsapp: CreatorMessageOutcome | null = null;
  if (inserted && phone && handle && origin) {
    whatsapp = await sendCreatorApprovedMessage(
      {
        organizationId: input.organizationId,
        promoterId: input.promoterId,
        phone,
        name,
        linkUrl: `${origin}${creatorLinkPath(handle, campaignSlug)}`,
        code: referralCode
      },
      actor
    );
  }
  return { handle, referralCode, whatsapp };
}

function translatePgError(err: unknown): unknown {
  const code = (err as { code?: string })?.code;
  if (code === "23505") return new CreatorProgramError("That handle or code is already taken.", 409);
  return err;
}

/**
 * Organiser invites a creator by WhatsApp number: creates an ACTIVE creator record (the creator
 * signs in with WhatsApp OTP on that number), sets the handle and code, adds them to the campaign
 * and sends the creator_approved template (test-recipient mode only).
 */
export async function inviteCreator(
  rawInput: unknown,
  actor: Actor,
  origin: string
): Promise<{ promoterId: string; handle: string; referralCode: string; linkUrl: string; whatsapp: CreatorMessageOutcome }> {
  const input = creatorInviteSchema.parse(rawInput);
  let phone: string;
  try {
    phone = normalizePhoneNumber(input.phone);
  } catch (err) {
    throw new CreatorProgramError(err instanceof Error ? err.message : "Enter a valid phone number.");
  }
  const handleCheck = validateCreatorHandle(input.handle);
  if (!handleCheck.ok) throw new CreatorProgramError(handleCheck.error);

  const pool = await requirePool();
  const client = await pool.connect();
  let promoterId: string;
  let referralCode: string;
  let campaignSlug: string | null;
  try {
    await client.query("BEGIN");
    const cRes = await client.query("SELECT id, slug FROM marketing_campaigns WHERE id = $1 AND organization_id = $2", [
      input.campaignId,
      input.organizationId
    ]);
    if (cRes.rowCount === 0) throw new CreatorProgramError("Campaign not found in this organisation.", 403);
    campaignSlug = cRes.rows[0].slug ? String(cRes.rows[0].slug) : null;

    const existing = await client.query(
      "SELECT id, referral_code, status FROM promoters WHERE organization_id = $1 AND phone = $2 ORDER BY created_at ASC LIMIT 1",
      [input.organizationId, phone]
    );
    if ((existing.rowCount ?? 0) > 0) {
      if (String(existing.rows[0].status) === "SUSPENDED") {
        throw new CreatorProgramError("This creator is suspended. Reactivate them first.", 409);
      }
      promoterId = String(existing.rows[0].id);
      referralCode = String(existing.rows[0].referral_code);
    } else {
      promoterId = `prm_${crypto.randomUUID().slice(0, 10)}`;
      referralCode = await uniqueReferralCodeTx(client, codeFromHandle(handleCheck.handle));
      await client.query(
        `INSERT INTO promoters (id, organization_id, event_id, name, email, phone, referral_code, promoter_type,
                                commission_percent, commission_flat_inr, commission_mode, hold_days, status, is_active,
                                invited_at, invited_by)
         VALUES ($1,$2,NULL,$3,'',$4,$5,'INFLUENCER',0,0,'PERCENTAGE',2,'ACTIVE',TRUE,NOW(),$6)`,
        [promoterId, input.organizationId, input.name, phone, referralCode, actor.id]
      );
    }
    await setHandleTx(client, promoterId, handleCheck.handle);
    await client.query(
      `INSERT INTO campaign_creators (campaign_id, promoter_id, organization_id, commission_mode, commission_value, status, created_by)
       VALUES ($1,$2,$3,$4,$5,'ACTIVE',$6)
       ON CONFLICT (campaign_id, promoter_id) DO UPDATE SET status = 'ACTIVE',
         commission_mode = EXCLUDED.commission_mode, commission_value = EXCLUDED.commission_value, updated_at = NOW()`,
      [
        input.campaignId,
        promoterId,
        input.organizationId,
        input.commissionMode ?? null,
        input.commissionMode ? input.commissionValue ?? null : null,
        actor.id
      ]
    );
    await syncCreatorCampaignOffersTx(client, input.campaignId);
    await recordAuditLog(
      {
        actorUserId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: "CREATOR_INVITED",
        targetType: "promoter",
        targetId: promoterId,
        afterJson: { campaignId: input.campaignId, handle: handleCheck.handle, referralCode }
      },
      client
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw translatePgError(err);
  } finally {
    client.release();
  }
  const linkUrl = `${origin}${creatorLinkPath(handleCheck.handle, campaignSlug)}`;
  const whatsapp = await sendCreatorApprovedMessage(
    { organizationId: input.organizationId, promoterId, phone, name: input.name, linkUrl, code: referralCode },
    actor
  );
  return { promoterId, handle: handleCheck.handle, referralCode, linkUrl, whatsapp };
}

// ---------------------------------------------------------------------------------------------
// WhatsApp creator_approved (test-recipient mode only)
// ---------------------------------------------------------------------------------------------

export type CreatorMessageOutcome = "DRY_RUN" | "SENT_TEST_RECIPIENT" | "SENT_LIVE" | "FAILED";

export const CREATOR_APPROVED_TEMPLATE = "creator_approved";

/**
 * NIGHTLIFEZ_CREATOR_WHATSAPP_MODE: "off" (default) logs a dry run; "test" sends only to numbers in
 * WHATSAPP_TEST_RECIPIENTS (comma-separated E.164) and dry-runs everyone else; "live" is reserved for
 * the owner to enable once Meta approves the template.
 */
export function creatorWhatsAppDecision(phone: string, env: Record<string, string | undefined> = process.env): "dry_run" | "test" | "live" {
  const mode = (env.NIGHTLIFEZ_CREATOR_WHATSAPP_MODE ?? "off").trim().toLowerCase();
  if (mode === "live") return "live";
  if (mode === "test") {
    const allow = (env.WHATSAPP_TEST_RECIPIENTS ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    return allow.includes(phone) ? "test" : "dry_run";
  }
  return "dry_run";
}

export async function sendCreatorApprovedMessage(
  params: { organizationId: string; promoterId: string; phone: string; name: string; linkUrl: string; code: string },
  actor: Actor
): Promise<CreatorMessageOutcome> {
  const decision = creatorWhatsAppDecision(params.phone);
  let outcome: CreatorMessageOutcome = "DRY_RUN";
  let error: string | null = null;
  if (decision !== "dry_run") {
    const res = await deliverViaMetaWhatsApp({
      phone: params.phone,
      templateName: CREATOR_APPROVED_TEMPLATE,
      language: "en",
      variables: { name: params.name.split(/\s+/)[0] ?? "", link: params.linkUrl, code: params.code }
    });
    outcome = res.ok ? (decision === "live" ? "SENT_LIVE" : "SENT_TEST_RECIPIENT") : "FAILED";
    error = res.error;
  }
  await recordAuditLog({
    actorUserId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: "CREATOR_APPROVED_WHATSAPP",
    targetType: "promoter",
    targetId: params.promoterId,
    afterJson: { template: CREATOR_APPROVED_TEMPLATE, outcome, error, phoneLast2: params.phone.slice(-2) }
  });
  return outcome;
}

// ---------------------------------------------------------------------------------------------
// Commission maturity and fraud flags
// ---------------------------------------------------------------------------------------------

/** ON_HOLD R2.5 commissions whose refund window has passed become payable (ELIGIBLE). */
export async function releaseMaturedCreatorCommissions(
  db: Pool | PoolClient,
  scope: { organizationId?: string; promoterIds?: string[] }
): Promise<number> {
  const res = await db.query(
    `UPDATE promoter_commissions pc
        SET status = 'ELIGIBLE', approved_by = 'system-hold-release', approved_at = NOW()
      WHERE pc.status = 'ON_HOLD' AND pc.hold_anchor_at IS NOT NULL AND pc.eligible_at <= NOW()
        AND ($1::text IS NULL OR pc.organization_id = $1)
        AND ($2::text[] IS NULL OR pc.promoter_id = ANY($2::text[]))
        AND NOT EXISTS (SELECT 1 FROM creator_fraud_flags f WHERE f.commission_id = pc.id AND f.status = 'OPEN')`,
    [scope.organizationId ?? null, scope.promoterIds ?? null]
  );
  return res.rowCount ?? 0;
}

/** Records a creator-level flag when clicks spike with zero checkouts started in the last 24h. */
export async function detectClickSpikes(organizationId: string): Promise<number> {
  const pool = await requirePool();
  const res = await pool.query(
    `INSERT INTO creator_fraud_flags (id, organization_id, promoter_id, kind, detail, dedupe_key)
     SELECT 'cff_' || substr(md5(t.promoter_id || to_char(NOW(), 'YYYY-MM-DD')), 1, 12), $1, t.promoter_id,
            'CLICK_SPIKE_NO_CHECKOUT', t.clicks || ' clicks, 0 checkouts started in 24h',
            'spike:' || t.promoter_id || ':' || to_char(NOW(), 'YYYY-MM-DD')
       FROM (
         SELECT promoter_id,
                COUNT(*) FILTER (WHERE touch_type = 'CLICK') AS clicks,
                COUNT(*) FILTER (WHERE touch_type = 'CHECKOUT_START') AS starts
           FROM referral_touchpoints
          WHERE organization_id = $1 AND created_at >= NOW() - INTERVAL '24 hours'
          GROUP BY promoter_id
       ) t
      WHERE t.clicks >= $2 AND t.starts = 0
     ON CONFLICT (organization_id, dedupe_key) DO NOTHING`,
    [organizationId, CLICK_SPIKE_THRESHOLD]
  );
  return res.rowCount ?? 0;
}

export interface CreatorFlagRow {
  id: string;
  promoterId: string;
  creatorHandle: string | null;
  creatorName: string;
  commissionId: string | null;
  bookingRef: string | null;
  kind: string;
  detail: string | null;
  status: "OPEN" | "CLEARED";
  createdAt: string;
  clearedAt: string | null;
  clearNote: string | null;
}

export async function listCreatorFlags(organizationId: string | null): Promise<CreatorFlagRow[]> {
  const pool = await requirePool();
  const res = await pool.query(
    `SELECT f.*, p.creator_handle, p.name AS creator_name, b.reference_code
       FROM creator_fraud_flags f
       JOIN promoters p ON p.id = f.promoter_id
       LEFT JOIN bookings b ON b.id = f.booking_id
      WHERE ($1::text IS NULL OR f.organization_id = $1)
      ORDER BY (f.status = 'OPEN') DESC, f.created_at DESC
      LIMIT 500`,
    [organizationId]
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    promoterId: String(r.promoter_id),
    creatorHandle: r.creator_handle ? String(r.creator_handle) : null,
    creatorName: String(r.creator_name),
    commissionId: r.commission_id ? String(r.commission_id) : null,
    bookingRef: r.reference_code ? String(r.reference_code) : null,
    kind: String(r.kind),
    detail: r.detail ? String(r.detail) : null,
    status: r.status === "CLEARED" ? "CLEARED" : "OPEN",
    createdAt: iso(r.created_at)!,
    clearedAt: iso(r.cleared_at),
    clearNote: r.clear_note ? String(r.clear_note) : null
  }));
}

/**
 * The organiser clears a flag. When a commission has no open flags left and its creator is active,
 * it returns to the hold (or becomes payable if the refund window has passed). Never auto-rejects.
 */
export async function clearCreatorFlag(
  organizationId: string,
  flagId: string,
  note: string,
  actor: Actor
): Promise<{ commissionStatus: string | null }> {
  const pool = await requirePool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const fRes = await client.query(
      `UPDATE creator_fraud_flags SET status = 'CLEARED', cleared_by = $3, cleared_at = NOW(), clear_note = $4
        WHERE id = $1 AND organization_id = $2 AND status = 'OPEN'
        RETURNING commission_id`,
      [flagId, organizationId, actor.id, note.slice(0, 300) || null]
    );
    if (fRes.rowCount === 0) throw new CreatorProgramError("Flag not found or already cleared.", 404);
    const commissionId = fRes.rows[0].commission_id ? String(fRes.rows[0].commission_id) : null;
    let commissionStatus: string | null = null;
    if (commissionId) {
      const upd = await client.query(
        `UPDATE promoter_commissions pc
            SET status = CASE WHEN pc.eligible_at IS NOT NULL AND pc.eligible_at > NOW() THEN 'ON_HOLD' ELSE 'ELIGIBLE' END,
                approved_by = $3, approved_at = NOW()
          WHERE pc.id = $1 AND pc.organization_id = $2 AND pc.status = 'HELD_REVIEW'
            AND NOT EXISTS (SELECT 1 FROM creator_fraud_flags f WHERE f.commission_id = pc.id AND f.status = 'OPEN')
            AND EXISTS (SELECT 1 FROM promoters p WHERE p.id = pc.promoter_id AND p.is_active = TRUE AND p.status = 'ACTIVE')
          RETURNING status`,
        [commissionId, organizationId, actor.id]
      );
      commissionStatus = upd.rows[0]?.status ? String(upd.rows[0].status) : null;
    }
    await recordAuditLog(
      {
        actorUserId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: "CREATOR_FLAG_CLEARED",
        targetType: "creator_fraud_flag",
        targetId: flagId,
        afterJson: { commissionId, commissionStatus, note }
      },
      client
    );
    await client.query("COMMIT");
    return { commissionStatus };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// ---------------------------------------------------------------------------------------------
// KPIs
// ---------------------------------------------------------------------------------------------

/** Every figure is a number; `null` means "no data" (e.g. no link exists yet), never 0. */
export interface CreatorKpis {
  clicks: number | null;
  uniqueVisitors: number | null;
  checkoutsStarted: number | null;
  verifiedSales: number;
  ticketsSold: number;
  grossAttributedInr: number;
  pendingSales: number;
  commission: Record<Exclude<CreatorCommissionState, "pending">, number> & { pendingEstimateInr: number };
}

type KpiKey = string; // `${promoterId}` or `${promoterId}|${campaignId}`

function emptyKpis(hasLink: boolean): CreatorKpis {
  return {
    clicks: hasLink ? 0 : null,
    uniqueVisitors: hasLink ? 0 : null,
    checkoutsStarted: hasLink ? 0 : null,
    verifiedSales: 0,
    ticketsSold: 0,
    grossAttributedInr: 0,
    pendingSales: 0,
    commission: { earned: 0, held: 0, payable: 0, paid: 0, reversed: 0, review: 0, pendingEstimateInr: 0 }
  };
}

/**
 * KPIs per creator and per (creator, campaign), for the given creators, in one pass per source.
 * Verified = organiser-verified (bookings.payment_status = 'CONFIRMED' on a direct-UPI/cash channel).
 * Gross attributed = ticket subtotal less discount of verified sales (fees and GST excluded).
 */
export async function computeCreatorKpis(
  db: Pool | PoolClient,
  promoterIds: string[]
): Promise<Map<KpiKey, CreatorKpis>> {
  const out = new Map<KpiKey, CreatorKpis>();
  if (promoterIds.length === 0) return out;
  const linkRes = await db.query(
    `SELECT p.id,
            (p.creator_handle IS NOT NULL
             OR EXISTS (SELECT 1 FROM referral_links l WHERE l.promoter_id = p.id)
             OR EXISTS (SELECT 1 FROM referral_touchpoints t WHERE t.promoter_id = p.id)) AS has_link
       FROM promoters p WHERE p.id = ANY($1::text[])`,
    [promoterIds]
  );
  const hasLink = new Map(linkRes.rows.map((r) => [String(r.id), r.has_link === true]));
  const get = (pid: string, cid: string | null): CreatorKpis => {
    const key = cid ? `${pid}|${cid}` : pid;
    let k = out.get(key);
    if (!k) {
      k = emptyKpis(hasLink.get(pid) ?? false);
      out.set(key, k);
    }
    return k;
  };
  for (const pid of promoterIds) get(pid, null);

  // GROUPING(campaign_id) = 1 marks the per-creator total; 0 with a NULL campaign is "no campaign".
  const touch2 = await db.query(
    `SELECT promoter_id, campaign_id, GROUPING(campaign_id) AS is_total,
            COUNT(*) FILTER (WHERE touch_type = 'CLICK')::int AS clicks,
            COUNT(DISTINCT visitor_token_hash)::int AS visitors,
            COUNT(DISTINCT visitor_token_hash) FILTER (WHERE touch_type = 'CHECKOUT_START')::int AS starts
       FROM referral_touchpoints WHERE promoter_id = ANY($1::text[])
      GROUP BY GROUPING SETS ((promoter_id), (promoter_id, campaign_id))`,
    [promoterIds]
  );
  for (const r of touch2.rows) {
    if (n(r.is_total) === 0 && !r.campaign_id) continue;
    const k = get(String(r.promoter_id), n(r.is_total) === 1 ? null : String(r.campaign_id));
    k.clicks = n(r.clicks);
    k.uniqueVisitors = n(r.visitors);
    k.checkoutsStarted = n(r.starts);
  }

  const sales = await db.query(
    `SELECT ra.promoter_id, ra.campaign_id, GROUPING(ra.campaign_id) AS is_total,
            COUNT(*) FILTER (WHERE b.payment_status = 'CONFIRMED' AND b.payment_channel IN ('ORGANISER_UPI','ORGANISER_CASH')
                               AND b.status = 'CONFIRMED')::int AS verified,
            COALESCE(SUM(q.qty) FILTER (WHERE b.payment_status = 'CONFIRMED' AND b.payment_channel IN ('ORGANISER_UPI','ORGANISER_CASH')
                               AND b.status = 'CONFIRMED'), 0)::int AS tickets,
            COALESCE(SUM(GREATEST(0, b.subtotal_inr - b.discount_inr)) FILTER (WHERE b.payment_status = 'CONFIRMED'
                               AND b.payment_channel IN ('ORGANISER_UPI','ORGANISER_CASH')
                               AND b.status = 'CONFIRMED'), 0)::int AS gross,
            COUNT(*) FILTER (WHERE b.payment_status = 'PENDING'
                               AND b.status IN ('PENDING_APPROVAL','APPROVED_AWAITING_PAYMENT','AWAITING_PAYMENT_VERIFICATION'))::int AS pending,
            COALESCE(SUM(
              CASE WHEN b.payment_status = 'PENDING'
                        AND b.status IN ('PENDING_APPROVAL','APPROVED_AWAITING_PAYMENT','AWAITING_PAYMENT_VERIFICATION') AND c.commission_mode IS NOT NULL THEN
                CASE COALESCE(cc.commission_mode, c.commission_mode)
                  WHEN 'FLAT' THEN COALESCE(cc.commission_value, c.commission_value)
                  ELSE ROUND(GREATEST(0, b.subtotal_inr - b.discount_inr) * COALESCE(cc.commission_value, c.commission_value) / 100.0)
                END
              END), 0)::int AS pending_est
       FROM referral_attributions ra
       JOIN bookings b ON b.id = ra.booking_id
       LEFT JOIN LATERAL (SELECT SUM(quantity)::int AS qty FROM booking_items bi WHERE bi.booking_id = b.id) q ON TRUE
       LEFT JOIN marketing_campaigns c ON c.id = ra.campaign_id
       LEFT JOIN campaign_creators cc ON cc.campaign_id = ra.campaign_id AND cc.promoter_id = ra.promoter_id
      WHERE ra.promoter_id = ANY($1::text[])
      GROUP BY GROUPING SETS ((ra.promoter_id), (ra.promoter_id, ra.campaign_id))`,
    [promoterIds]
  );
  for (const r of sales.rows) {
    if (n(r.is_total) === 0 && !r.campaign_id) continue;
    const k = get(String(r.promoter_id), n(r.is_total) === 1 ? null : String(r.campaign_id));
    k.verifiedSales = n(r.verified);
    k.ticketsSold = n(r.tickets);
    k.grossAttributedInr = n(r.gross);
    k.pendingSales = n(r.pending);
    k.commission.pendingEstimateInr = n(r.pending_est);
  }

  const comm = await db.query(
    `SELECT promoter_id, campaign_id, status, eligible_at, hold_anchor_at,
            total_commission_inr, reversed_commission_inr
       FROM promoter_commissions WHERE promoter_id = ANY($1::text[])`,
    [promoterIds]
  );
  const now = new Date();
  for (const r of comm.rows) {
    const state = creatorCommissionState(
      { status: String(r.status), eligibleAt: iso(r.eligible_at), holdAnchorAt: iso(r.hold_anchor_at) },
      now
    );
    if (state === "pending") continue;
    const total = n(r.total_commission_inr);
    const reversed = String(r.status) === "REVERSED" ? total : Math.min(total, n(r.reversed_commission_inr));
    const net = total - reversed;
    for (const k of [get(String(r.promoter_id), null), ...(r.campaign_id ? [get(String(r.promoter_id), String(r.campaign_id))] : [])]) {
      if (state === "reversed") {
        k.commission.reversed += total;
      } else {
        k.commission[state] += net;
        k.commission.reversed += reversed;
      }
    }
  }
  return out;
}

async function payoutTotals(
  db: Pool | PoolClient,
  promoterIds: string[]
): Promise<Map<string, { paidAllTimeInr: number; paidThisFyInr: number }>> {
  const fy = indianFinancialYear(new Date());
  const res = await db.query(
    `SELECT promoter_id,
            COALESCE(SUM(amount_inr), 0)::int AS paid_all,
            COALESCE(SUM(amount_inr) FILTER (WHERE COALESCE(paid_on::timestamptz, paid_at) >= $2 AND COALESCE(paid_on::timestamptz, paid_at) < $3), 0)::int AS paid_fy
       FROM promoter_payouts WHERE promoter_id = ANY($1::text[]) AND status <> 'REVERSED'
      GROUP BY promoter_id`,
    [promoterIds, fy.startsAt.toISOString(), fy.endsAt.toISOString()]
  );
  return new Map(res.rows.map((r) => [String(r.promoter_id), { paidAllTimeInr: n(r.paid_all), paidThisFyInr: n(r.paid_fy) }]));
}

async function payableBalances(db: Pool | PoolClient, promoterIds: string[]): Promise<Map<string, number>> {
  const res = await db.query(
    `SELECT p.id,
            GREATEST(0,
              COALESCE((SELECT SUM(total_commission_inr - reversed_commission_inr) FROM promoter_commissions c
                         WHERE c.promoter_id = p.id AND c.status IN ('ELIGIBLE','PAID')), 0)
            - COALESCE((SELECT SUM(amount_inr) FROM promoter_payouts po
                         WHERE po.promoter_id = p.id AND po.status <> 'REVERSED'), 0))::int AS payable
       FROM promoters p WHERE p.id = ANY($1::text[])`,
    [promoterIds]
  );
  return new Map(res.rows.map((r) => [String(r.id), n(r.payable)]));
}

function campaignState(c: { status: string; startsAt: string; endsAt: string }, now = new Date()): "active" | "upcoming" | "ended" | "paused" {
  if (c.status === "PAUSED") return "paused";
  if (c.status === "ENDED" || Date.parse(c.endsAt) <= now.getTime()) return "ended";
  if (Date.parse(c.startsAt) > now.getTime()) return "upcoming";
  return "active";
}

// ---------------------------------------------------------------------------------------------
// Creator portal
// ---------------------------------------------------------------------------------------------

export interface CreatorPortalView {
  creators: Array<{
    promoterId: string;
    organizationName: string;
    name: string;
    handle: string | null;
    code: string;
    status: "active";
    firstRun: boolean;
    primaryLinkUrl: string | null;
    kpis: CreatorKpis;
    payableBalanceInr: number;
    paidThisFyInr: number;
    campaigns: Array<{
      id: string;
      name: string;
      state: "active" | "upcoming" | "ended" | "paused";
      startsAt: string;
      endsAt: string;
      linkUrl: string | null;
      brief: string | null;
      discount: string;
      commission: string;
      assets: Array<{ title: string; type: string; url: string | null; copyText: string | null }>;
      events: Array<{ title: string; startsAt: string }>;
      kpis: CreatorKpis;
    }>;
    recentSales: Array<{
      ref: string;
      buyer: string;
      eventTitle: string;
      tickets: number;
      amountInr: number;
      source: string;
      state: CreatorCommissionState;
      commissionInr: number | null;
      createdAt: string;
    }>;
    payouts: Array<{ amountInr: number; utr: string; upiId: string | null; paidOn: string }>;
  }>;
}

function describeDiscount(mode: string, value: number): string {
  if (mode === "FLAT" && value > 0) return `₹${value} off for buyers`;
  if (mode === "PERCENT" && value > 0) return `${value}% off for buyers`;
  return "No buyer discount (code still credits you)";
}

function describeCommission(mode: string | null, value: number | null, oMode: string | null, oValue: number | null): string {
  const m = oMode ?? mode;
  const v = oMode ? oValue : value;
  if (!m || v === null) return "Set by the organiser";
  return m === "FLAT" ? `₹${v} per verified order` : `${v}% of the net paid amount`;
}

export async function getCreatorPortalView(
  user: Pick<UserAccount, "id" | "phone" | "phoneVerifiedAt">,
  origin: string
): Promise<CreatorPortalView | { suspended: true }> {
  const pool = await requirePool();
  const verifiedPhone = user.phoneVerifiedAt && user.phone ? user.phone : null;
  const pRes = await pool.query(
    `SELECT p.*, o.name AS organization_name FROM promoters p
       LEFT JOIN organizations o ON o.id = p.organization_id
      WHERE (p.user_id = $1 OR ($2::text IS NOT NULL AND p.phone = $2))
      ORDER BY p.created_at ASC`,
    [user.id, verifiedPhone]
  );
  const active = pRes.rows.filter((r) => r.is_active === true && String(r.status) === "ACTIVE");
  if (active.length === 0) {
    if (pRes.rows.length > 0) return { suspended: true };
    throw new CreatorProgramError("No creator profile is linked to this account.", 403);
  }
  const ids = active.map((r) => String(r.id));
  await releaseMaturedCreatorCommissions(pool, { promoterIds: ids });
  const [kpis, paid, payable, camp, sales, payouts, assets] = await Promise.all([
    computeCreatorKpis(pool, ids),
    payoutTotals(pool, ids),
    payableBalances(pool, ids),
    pool.query(
      `SELECT cc.promoter_id, cc.commission_mode AS o_mode, cc.commission_value AS o_value, c.*
         FROM campaign_creators cc JOIN marketing_campaigns c ON c.id = cc.campaign_id
        WHERE cc.promoter_id = ANY($1::text[]) AND cc.status = 'ACTIVE'
        ORDER BY c.starts_at DESC`,
      [ids]
    ),
    pool.query(
      `SELECT ra.promoter_id, ra.attribution_source, b.reference_code, b.attendee_name, b.attendee_phone,
              b.subtotal_inr, b.discount_inr, b.created_at, b.payment_status, b.status AS booking_status,
              e.title AS event_title,
              (SELECT SUM(quantity)::int FROM booking_items bi WHERE bi.booking_id = b.id) AS tickets,
              pc.status AS c_status, pc.eligible_at, pc.hold_anchor_at, pc.total_commission_inr, pc.reversed_commission_inr
         FROM referral_attributions ra
         JOIN bookings b ON b.id = ra.booking_id
         LEFT JOIN events e ON e.id = b.event_id
         LEFT JOIN promoter_commissions pc ON pc.booking_id = b.id
        WHERE ra.promoter_id = ANY($1::text[])
        ORDER BY b.created_at DESC LIMIT 100`,
      [ids]
    ),
    pool.query(
      `SELECT promoter_id, amount_inr, payment_ref, upi_id, paid_on::text AS paid_on, paid_at FROM promoter_payouts
        WHERE promoter_id = ANY($1::text[]) AND status <> 'REVERSED' ORDER BY paid_at DESC LIMIT 100`,
      [ids]
    ),
    pool.query(
      `SELECT campaign_id, title, asset_type, url, copy_text FROM campaign_assets
        WHERE campaign_id IN (SELECT campaign_id FROM campaign_creators WHERE promoter_id = ANY($1::text[]))
        ORDER BY created_at ASC`,
      [ids]
    )
  ]);
  const eventIds = [...new Set(camp.rows.flatMap((c) => (c.event_ids_json as string[]) ?? []))];
  const evRes = eventIds.length
    ? await pool.query("SELECT id, title, starts_at FROM events WHERE id = ANY($1::text[])", [eventIds])
    : { rows: [] as Record<string, unknown>[] };
  const evById = new Map(evRes.rows.map((e) => [String(e.id), e]));
  const now = new Date();

  return {
    creators: active.map((p) => {
      const pid = String(p.id);
      const handle = p.creator_handle ? String(p.creator_handle) : null;
      const myCampaigns = camp.rows.filter((c) => String(c.promoter_id) === pid);
      const live = myCampaigns.find((c) => campaignState(mapCamp(c), now) === "active");
      return {
        promoterId: pid,
        organizationName: p.organization_name ? String(p.organization_name) : "Organiser",
        name: String(p.name),
        handle,
        code: String(p.referral_code),
        status: "active" as const,
        firstRun: !p.onboarded_at,
        primaryLinkUrl: handle ? `${origin}${creatorLinkPath(handle, live?.slug ? String(live.slug) : null)}` : null,
        kpis: kpis.get(pid) ?? emptyKpis(Boolean(handle)),
        payableBalanceInr: payable.get(pid) ?? 0,
        paidThisFyInr: paid.get(pid)?.paidThisFyInr ?? 0,
        campaigns: myCampaigns.map((c) => {
          const mc = mapCamp(c);
          return {
            id: String(c.id),
            name: String(c.name),
            state: campaignState(mc, now),
            startsAt: mc.startsAt,
            endsAt: mc.endsAt,
            linkUrl: handle ? `${origin}${creatorLinkPath(handle, c.slug ? String(c.slug) : null)}` : null,
            brief: c.brief_text ? String(c.brief_text) : null,
            discount: describeDiscount(String(c.discount_mode ?? "NONE"), n(c.discount_value)),
            commission: describeCommission(
              c.commission_mode ? String(c.commission_mode) : null,
              c.commission_value === null ? null : n(c.commission_value),
              c.o_mode ? String(c.o_mode) : null,
              c.o_value === null ? null : n(c.o_value)
            ),
            assets: assets.rows
              .filter((a) => String(a.campaign_id) === String(c.id))
              .map((a) => ({
                title: String(a.title),
                type: String(a.asset_type),
                url: a.url ? String(a.url) : null,
                copyText: a.copy_text ? String(a.copy_text) : null
              })),
            events: ((c.event_ids_json as string[]) ?? [])
              .map((id) => evById.get(id))
              .filter((e): e is Record<string, unknown> => Boolean(e))
              .map((e) => ({ title: String(e.title), startsAt: iso(e.starts_at)! })),
            kpis: kpis.get(`${pid}|${String(c.id)}`) ?? emptyKpis(Boolean(handle))
          };
        }),
        recentSales: sales.rows
          .filter((s) => String(s.promoter_id) === pid)
          .slice(0, 20)
          .map((s) => {
            const state: CreatorCommissionState = s.c_status
              ? creatorCommissionState(
                  { status: String(s.c_status), eligibleAt: iso(s.eligible_at), holdAnchorAt: iso(s.hold_anchor_at) },
                  now
                )
              : ["CANCELLED", "REJECTED", "EXPIRED", "REFUNDED", "REFUND_PENDING"].includes(String(s.booking_status))
              ? "reversed"
              : "pending";
            const total = s.c_status ? n(s.total_commission_inr) : null;
            return {
              ref: String(s.reference_code),
              buyer: maskCreatorBuyer(s.attendee_name ? String(s.attendee_name) : null, s.attendee_phone ? String(s.attendee_phone) : null),
              eventTitle: s.event_title ? String(s.event_title) : "Event",
              tickets: n(s.tickets),
              amountInr: Math.max(0, n(s.subtotal_inr) - n(s.discount_inr)),
              source: String(s.attribution_source),
              state,
              commissionInr: total === null ? null : String(s.c_status) === "REVERSED" ? total : total - Math.min(total, n(s.reversed_commission_inr)),
              createdAt: iso(s.created_at)!
            };
          }),
        payouts: payouts.rows
          .filter((po) => String(po.promoter_id) === pid)
          .map((po) => ({
            amountInr: n(po.amount_inr),
            utr: String(po.payment_ref),
            upiId: po.upi_id ? String(po.upi_id) : null,
            paidOn: po.paid_on ? String(po.paid_on instanceof Date ? po.paid_on.toISOString().slice(0, 10) : po.paid_on).slice(0, 10) : iso(po.paid_at)!.slice(0, 10)
          }))
      };
    })
  };
}

function mapCamp(c: Record<string, unknown>): { status: string; startsAt: string; endsAt: string } {
  return { status: String(c.status), startsAt: iso(c.starts_at)!, endsAt: iso(c.ends_at)! };
}

export async function markCreatorOnboarded(user: Pick<UserAccount, "id" | "phone" | "phoneVerifiedAt">): Promise<number> {
  const pool = await requirePool();
  const verifiedPhone = user.phoneVerifiedAt && user.phone ? user.phone : null;
  const res = await pool.query(
    `UPDATE promoters SET onboarded_at = NOW(), user_id = COALESCE(user_id, $1)
      WHERE onboarded_at IS NULL AND is_active = TRUE AND status = 'ACTIVE'
        AND (user_id = $1 OR ($2::text IS NOT NULL AND phone = $2))`,
    [user.id, verifiedPhone]
  );
  return res.rowCount ?? 0;
}

// ---------------------------------------------------------------------------------------------
// Organiser and super-admin views
// ---------------------------------------------------------------------------------------------

export interface OrganiserCreatorRow {
  rank: number;
  promoterId: string;
  name: string;
  handle: string | null;
  code: string;
  status: string;
  invitedAt: string | null;
  onboardedAt: string | null;
  kpis: CreatorKpis;
  payableBalanceInr: number;
  paidThisFyInr: number;
  tdsWarning: string | null;
  openFlags: number;
  campaigns: Array<{ campaignId: string; name: string; overrideMode: string | null; overrideValue: number | null; status: string }>;
}

async function creatorRows(pool: Pool, organizationId: string | null): Promise<OrganiserCreatorRow[]> {
  const pRes = await pool.query(
    `SELECT p.id, p.name, p.creator_handle, p.referral_code, p.status, p.is_active, p.invited_at, p.onboarded_at,
            p.organization_id,
            (SELECT COUNT(*)::int FROM creator_fraud_flags f WHERE f.promoter_id = p.id AND f.status = 'OPEN') AS open_flags
       FROM promoters p
      WHERE ($1::text IS NULL OR p.organization_id = $1)
      ORDER BY p.created_at ASC
      LIMIT 2000`,
    [organizationId]
  );
  const ids = pRes.rows.map((r) => String(r.id));
  if (ids.length === 0) return [];
  await releaseMaturedCreatorCommissions(pool, { organizationId: organizationId ?? undefined, promoterIds: ids });
  const [kpis, paid, payable, cc] = await Promise.all([
    computeCreatorKpis(pool, ids),
    payoutTotals(pool, ids),
    payableBalances(pool, ids),
    pool.query(
      `SELECT cc.promoter_id, cc.campaign_id, cc.commission_mode, cc.commission_value, cc.status, c.name
         FROM campaign_creators cc JOIN marketing_campaigns c ON c.id = cc.campaign_id
        WHERE cc.promoter_id = ANY($1::text[])`,
      [ids]
    )
  ]);
  const rows = pRes.rows.map((p) => {
    const pid = String(p.id);
    const fy = paid.get(pid)?.paidThisFyInr ?? 0;
    return {
      rank: 0,
      promoterId: pid,
      name: String(p.name),
      handle: p.creator_handle ? String(p.creator_handle) : null,
      code: String(p.referral_code),
      status: p.is_active === true ? String(p.status) : "SUSPENDED",
      invitedAt: iso(p.invited_at),
      onboardedAt: iso(p.onboarded_at),
      kpis: kpis.get(pid) ?? emptyKpis(false),
      payableBalanceInr: payable.get(pid) ?? 0,
      paidThisFyInr: fy,
      tdsWarning: tdsWarningFor(fy),
      openFlags: n(p.open_flags),
      campaigns: cc.rows
        .filter((r) => String(r.promoter_id) === pid)
        .map((r) => ({
          campaignId: String(r.campaign_id),
          name: String(r.name),
          overrideMode: r.commission_mode ? String(r.commission_mode) : null,
          overrideValue: r.commission_value === null ? null : n(r.commission_value),
          status: String(r.status)
        })),
      organizationId: String(p.organization_id)
    };
  });
  rows.sort(
    (a, b) =>
      b.kpis.verifiedSales - a.kpis.verifiedSales ||
      b.kpis.grossAttributedInr - a.kpis.grossAttributedInr ||
      (b.kpis.clicks ?? -1) - (a.kpis.clicks ?? -1) ||
      a.name.localeCompare(b.name)
  );
  rows.forEach((r, i) => (r.rank = i + 1));
  return rows;
}

export async function listOrganiserCreators(organizationId: string): Promise<{
  creators: OrganiserCreatorRow[];
  flags: CreatorFlagRow[];
  tdsThresholdInr: number;
  financialYear: string;
}> {
  const pool = await requirePool();
  await detectClickSpikes(organizationId);
  const [creators, flags] = await Promise.all([creatorRows(pool, organizationId), listCreatorFlags(organizationId)]);
  return {
    creators: creators.map(({ ...r }) => {
      delete (r as { organizationId?: string }).organizationId;
      return r;
    }),
    flags,
    tdsThresholdInr: TDS_194H_THRESHOLD_INR,
    financialYear: indianFinancialYear(new Date()).label
  };
}

/** CSV of creator performance: creator-level figures only, no buyer data of any kind. */
export async function exportOrganiserCreatorsCsv(organizationId: string, actor: Actor): Promise<{ csv: string; rows: number }> {
  const { creators, financialYear } = await listOrganiserCreators(organizationId);
  const header = [
    "rank", "creator", "handle", "code", "status", "clicks", "unique_visitors", "checkouts_started", "verified_sales",
    "tickets_sold", "gross_attributed_inr", "pending_sales", "commission_earned_inr", "commission_held_inr",
    "commission_payable_inr", "commission_paid_inr", "commission_reversed_inr", "commission_in_review_inr",
    "payable_balance_inr", `paid_${financialYear.replace(/\s+/g, "_")}_inr`, "open_flags"
  ];
  const lines = [csvRow(header)];
  for (const c of creators) {
    lines.push(
      csvRow([
        c.rank, c.name, c.handle ?? "", c.code, c.status,
        c.kpis.clicks ?? "", c.kpis.uniqueVisitors ?? "", c.kpis.checkoutsStarted ?? "",
        c.kpis.verifiedSales, c.kpis.ticketsSold, c.kpis.grossAttributedInr, c.kpis.pendingSales,
        c.kpis.commission.earned, c.kpis.commission.held, c.kpis.commission.payable, c.kpis.commission.paid,
        c.kpis.commission.reversed, c.kpis.commission.review, c.payableBalanceInr, c.paidThisFyInr, c.openFlags
      ])
    );
  }
  await recordAuditLog({
    actorUserId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: "CREATORS_CSV_EXPORTED",
    targetType: "organization",
    targetId: organizationId,
    afterJson: { rows: creators.length, columns: header.length }
  });
  return { csv: `${lines.join("\n")}\n`, rows: creators.length };
}

/** Super admin: read-only, cross-organisation. No phone numbers or buyer data. */
export async function listAllCreatorsForAdmin(actor: Actor): Promise<{
  creators: Array<OrganiserCreatorRow & { organizationId: string; organizationName: string }>;
  flags: Array<CreatorFlagRow & { organizationId: string }>;
}> {
  const pool = await requirePool();
  const rows = (await creatorRows(pool, null)) as Array<OrganiserCreatorRow & { organizationId: string }>;
  const orgIds = [...new Set(rows.map((r) => r.organizationId))];
  const orgRes = orgIds.length
    ? await pool.query("SELECT id, name FROM organizations WHERE id = ANY($1::text[])", [orgIds])
    : { rows: [] as Record<string, unknown>[] };
  const orgName = new Map(orgRes.rows.map((o) => [String(o.id), String(o.name)]));
  const flagRes = await pool.query(
    `SELECT f.id, f.organization_id FROM creator_fraud_flags f ORDER BY f.created_at DESC LIMIT 500`
  );
  const flagOrg = new Map(flagRes.rows.map((f) => [String(f.id), String(f.organization_id)]));
  const flags = (await listCreatorFlags(null)).map((f) => ({ ...f, organizationId: flagOrg.get(f.id) ?? "" }));
  await recordAuditLog({
    actorUserId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: "PLATFORM_CREATORS_VIEWED",
    targetType: "platform",
    targetId: "creators",
    afterJson: { creators: rows.length, flags: flags.length }
  });
  return {
    creators: rows.map((r) => ({ ...r, organizationName: orgName.get(r.organizationId) ?? r.organizationId })),
    flags
  };
}

// ---------------------------------------------------------------------------------------------
// Payouts
// ---------------------------------------------------------------------------------------------

/** FY total paid to a creator by this organisation, and the TDS warning it triggers. */
export async function creatorFinancialYearPaid(organizationId: string, promoterId: string): Promise<{ paidThisFyInr: number; tdsWarning: string | null; financialYear: string }> {
  const pool = await requirePool();
  const own = await pool.query("SELECT 1 FROM promoters WHERE id = $1 AND organization_id = $2", [promoterId, organizationId]);
  if (own.rowCount === 0) throw new CreatorProgramError("Creator not found in this organisation.", 404);
  const totals = await payoutTotals(pool, [promoterId]);
  const paid = totals.get(promoterId)?.paidThisFyInr ?? 0;
  return { paidThisFyInr: paid, tdsWarning: tdsWarningFor(paid), financialYear: indianFinancialYear(new Date()).label };
}

/**
 * Suspend or reactivate a creator. Suspension reuses PR #18's path: portal role revoked, links stop
 * resolving, no new attribution, and any commission verified while suspended is held for review.
 * The creator's codes are deactivated (or reactivated) with them.
 */
export async function setCreatorStatus(
  organizationId: string,
  promoterId: string,
  status: "ACTIVE" | "SUSPENDED",
  actor: Actor
): Promise<{ status: "ACTIVE" | "SUSPENDED"; revokedUsers: number }> {
  const pool = await requirePool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const upd = await client.query(
      `UPDATE promoters SET status = $3, is_active = ($3 = 'ACTIVE')
        WHERE id = $1 AND organization_id = $2 RETURNING id`,
      [promoterId, organizationId, status]
    );
    if (upd.rowCount === 0) throw new CreatorProgramError("Creator not found in this organisation.", 404);
    const camps = await client.query("SELECT campaign_id FROM campaign_creators WHERE promoter_id = $1", [promoterId]);
    for (const c of camps.rows) await syncCreatorCampaignOffersTx(client, String(c.campaign_id));
    await recordAuditLog(
      {
        actorUserId: actor.id,
        actorEmail: actor.email,
        actorRole: actor.role,
        action: status === "SUSPENDED" ? "CREATOR_SUSPENDED" : "CREATOR_REACTIVATED",
        targetType: "promoter",
        targetId: promoterId,
        afterJson: { status }
      },
      client
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
  const revoked = status === "SUSPENDED" ? await revokePromoterPortalRoleIfInactive(promoterId, actor) : [];
  return { status, revokedUsers: revoked.length };
}

export async function releaseBeforePayout(organizationId: string, promoterId: string): Promise<void> {
  const pool = await requirePool();
  await releaseMaturedCreatorCommissions(pool, { organizationId, promoterIds: [promoterId] });
}
