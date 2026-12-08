import crypto from "node:crypto";
import {
  creatorApplicationSchema,
  reviewCreatorApplicationSchema,
  type CreatorApplication,
  type CreatorApplicationStatus
} from "@nightlifez/shared";
import { recordAuditLog } from "./authStore.ts";
import { ensureSchemaBootstrapped } from "./bootstrapDb.ts";
import { getPool } from "./db.ts";
import {
  isPromoterActive,
  listOwnActivePromoters,
  revokePromoterPortalRoleIfInactive,
  upsertPromoter
} from "./growthEngineService.ts";
import { getMemoryStore } from "./memoryStore.ts";

function mapCreatorAppRow(r: Record<string, unknown>): CreatorApplication {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    organizationId: r.organization_id ? String(r.organization_id) : null,
    phone: String(r.phone),
    displayName: String(r.display_name),
    email: r.email ? String(r.email) : null,
    primaryPlatform: String(r.primary_platform) as CreatorApplication["primaryPlatform"],
    instagramUrl: r.instagram_url ? String(r.instagram_url) : null,
    youtubeUrl: r.youtube_url ? String(r.youtube_url) : null,
    otherUrls: Array.isArray(r.other_urls_json) ? r.other_urls_json.map(String) : [],
    followerCount: Number(r.follower_count ?? 0),
    avgViews: Number(r.avg_views ?? 0),
    niche: r.niche ? String(r.niche) : null,
    bio: r.bio ? String(r.bio) : null,
    termsAccepted: Boolean(r.terms_accepted),
    termsVersion: String(r.terms_version ?? "2026-12-v1"),
    status: String(r.status) as CreatorApplicationStatus,
    reviewNotes: r.review_notes ? String(r.review_notes) : null,
    reviewedBy: r.reviewed_by ? String(r.reviewed_by) : null,
    reviewedAt: r.reviewed_at ? new Date(String(r.reviewed_at)).toISOString() : null,
    promoterId: r.promoter_id ? String(r.promoter_id) : null,
    createdAt: new Date(String(r.created_at)).toISOString(),
    updatedAt: new Date(String(r.updated_at)).toISOString()
  };
}

export async function submitCreatorApplication(
  rawInput: unknown,
  actor: { userId: string; phone: string; email?: string | null }
): Promise<CreatorApplication> {
  const input = creatorApplicationSchema.parse(rawInput);
  if (input.primaryPlatform === "INSTAGRAM" && !input.instagramUrl?.trim()) {
    throw new Error("Instagram profile URL is required when Instagram is your primary platform.");
  }
  if (input.primaryPlatform === "YOUTUBE" && !input.youtubeUrl?.trim()) {
    throw new Error("YouTube channel URL is required when YouTube is your primary platform.");
  }

  const nowIso = new Date().toISOString();
  const appId = `capp_${crypto.randomUUID().slice(0, 12)}`;
  const email = input.email?.trim().toLowerCase() || actor.email || null;

  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const existing = store.creatorApplications.find(
      (a) => a.userId === actor.userId && (a.status === "APPLIED" || a.status === "UNDER_REVIEW" || a.status === "APPROVED")
    );
    if (existing) {
      existing.displayName = input.displayName.trim();
      existing.email = email;
      existing.primaryPlatform = input.primaryPlatform;
      existing.instagramUrl = input.instagramUrl?.trim() || null;
      existing.youtubeUrl = input.youtubeUrl?.trim() || null;
      existing.otherUrls = input.otherUrls ?? [];
      existing.followerCount = input.followerCount;
      existing.avgViews = input.avgViews;
      existing.niche = input.niche?.trim() || null;
      existing.bio = input.bio?.trim() || null;
      existing.updatedAt = nowIso;
      return existing;
    }

    const app: CreatorApplication = {
      id: appId,
      userId: actor.userId,
      organizationId: input.organizationId ?? null,
      phone: actor.phone,
      displayName: input.displayName.trim(),
      email,
      primaryPlatform: input.primaryPlatform,
      instagramUrl: input.instagramUrl?.trim() || null,
      youtubeUrl: input.youtubeUrl?.trim() || null,
      otherUrls: input.otherUrls ?? [],
      followerCount: input.followerCount,
      avgViews: input.avgViews,
      niche: input.niche?.trim() || null,
      bio: input.bio?.trim() || null,
      termsAccepted: true,
      termsVersion: "2026-12-v1",
      status: "APPLIED",
      reviewNotes: null,
      reviewedBy: null,
      reviewedAt: null,
      promoterId: null,
      createdAt: nowIso,
      updatedAt: nowIso
    };
    store.creatorApplications.unshift(app);
    return app;
  }

  await ensureSchemaBootstrapped(pool);
  const existingRes = await pool.query(
    `SELECT * FROM creator_applications
     WHERE user_id = $1 AND status IN ('APPLIED', 'UNDER_REVIEW', 'APPROVED')
     ORDER BY created_at DESC LIMIT 1`,
    [actor.userId]
  );
  if ((existingRes.rowCount ?? 0) > 0) {
    const existingId = String(existingRes.rows[0].id);
    const upd = await pool.query(
      `UPDATE creator_applications
       SET display_name = $2, email = $3, primary_platform = $4, instagram_url = $5,
           youtube_url = $6, other_urls_json = $7::jsonb, follower_count = $8,
           avg_views = $9, niche = $10, bio = $11, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [
        existingId,
        input.displayName.trim(),
        email,
        input.primaryPlatform,
        input.instagramUrl?.trim() || null,
        input.youtubeUrl?.trim() || null,
        JSON.stringify(input.otherUrls ?? []),
        input.followerCount,
        input.avgViews,
        input.niche?.trim() || null,
        input.bio?.trim() || null
      ]
    );
    return mapCreatorAppRow(upd.rows[0]);
  }

  const ins = await pool.query(
    `INSERT INTO creator_applications (
       id, user_id, organization_id, phone, display_name, email, primary_platform,
       instagram_url, youtube_url, other_urls_json, follower_count, avg_views,
       niche, bio, terms_accepted, terms_version, status, created_at, updated_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,TRUE,'2026-12-v1','APPLIED',$15,$15)
     RETURNING *`,
    [
      appId,
      actor.userId,
      input.organizationId ?? null,
      actor.phone,
      input.displayName.trim(),
      email,
      input.primaryPlatform,
      input.instagramUrl?.trim() || null,
      input.youtubeUrl?.trim() || null,
      JSON.stringify(input.otherUrls ?? []),
      input.followerCount,
      input.avgViews,
      input.niche?.trim() || null,
      input.bio?.trim() || null,
      nowIso
    ]
  );
  await recordAuditLog({
    actorUserId: actor.userId,
    actorEmail: email ?? actor.phone,
    actorRole: "attendee",
    action: "CREATOR_APPLICATION_SUBMITTED",
    targetType: "creator_application",
    targetId: appId,
    afterJson: { primaryPlatform: input.primaryPlatform, followerCount: input.followerCount }
  });
  return mapCreatorAppRow(ins.rows[0]);
}

export async function getUserCreatorApplication(userId: string): Promise<CreatorApplication | null> {
  const pool = getPool();
  if (!pool) {
    return getMemoryStore().creatorApplications.find((a) => a.userId === userId) ?? null;
  }
  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    `SELECT * FROM creator_applications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [userId]
  );
  return res.rowCount ? mapCreatorAppRow(res.rows[0]) : null;
}

function maskPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 4 ? `••••••${digits.slice(-4)}` : "••••";
}

function maskEmail(email: string | null): string | null {
  if (!email) return null;
  const [local, domain] = email.split("@");
  return domain ? `${(local ?? "").slice(0, 1)}•••@${domain}` : "•••";
}

/**
 * Unclaimed applications (organization_id NULL) are visible to every organiser
 * so any of them can approve the creator; their contact details are masked
 * until an organisation claims the applicant by reviewing it.
 */
export function redactUnclaimedApplication(app: CreatorApplication): CreatorApplication {
  if (app.organizationId) return app;
  return { ...app, phone: maskPhone(app.phone), email: maskEmail(app.email) };
}

export async function listCreatorApplicationsForOrganiser(organizationId: string): Promise<CreatorApplication[]> {
  const pool = getPool();
  if (!pool) {
    return getMemoryStore()
      .creatorApplications.filter((a) => !a.organizationId || a.organizationId === organizationId)
      .map(redactUnclaimedApplication);
  }
  await ensureSchemaBootstrapped(pool);
  const res = await pool.query(
    `SELECT * FROM creator_applications
     WHERE organization_id IS NULL OR organization_id = $1
     ORDER BY created_at DESC LIMIT 250`,
    [organizationId]
  );
  return res.rows.map(mapCreatorAppRow).map(redactUnclaimedApplication);
}

async function findOrgCreatorForApplicant(
  organizationId: string,
  userId: string,
  phone: string | null
): Promise<{ id: string; referralCode: string; status: string } | null> {
  const pool = getPool();
  if (!pool) {
    const p = getMemoryStore()
      .promoters.filter((x) => x.organizationId === organizationId && (x.userId === userId || (!!phone && x.phone === phone)))
      .sort((a, b) => String(a.createdAt ?? "").localeCompare(String(b.createdAt ?? "")))[0];
    return p ? { id: p.id, referralCode: p.referralCode, status: String(p.status ?? "ACTIVE") } : null;
  }
  const r = await pool.query(
    `SELECT id, referral_code, status FROM promoters
      WHERE organization_id = $1 AND (user_id = $2 OR ($3::text IS NOT NULL AND phone = $3))
      ORDER BY created_at ASC LIMIT 1`,
    [organizationId, userId, phone]
  );
  if (!r.rowCount) return null;
  return { id: String(r.rows[0].id), referralCode: String(r.rows[0].referral_code), status: String(r.rows[0].status) };
}

export async function reviewCreatorApplication(
  rawInput: unknown,
  actor: { id: string; email: string | null; role: string }
): Promise<{ application: CreatorApplication; promoterId: string | null }> {
  const input = reviewCreatorApplicationSchema.parse(rawInput);
  const nowIso = new Date().toISOString();

  const pool = getPool();
  let app: CreatorApplication | null = null;
  if (!pool) {
    app = getMemoryStore().creatorApplications.find((a) => a.id === input.applicationId) ?? null;
  } else {
    await ensureSchemaBootstrapped(pool);
    const res = await pool.query(`SELECT * FROM creator_applications WHERE id = $1 LIMIT 1`, [input.applicationId]);
    if (res.rowCount) app = mapCreatorAppRow(res.rows[0]);
  }
  if (!app) throw new Error("Creator application not found.");
  if (app.organizationId && app.organizationId !== input.organizationId) {
    throw new Error("Forbidden: application belongs to another organization.");
  }

  let promoterId = app.promoterId;
  if (input.decision === "APPROVED") {
    // One creator record per person per organisation: if this person was already invited (or
    // approved before) here, approve into that record and keep their code instead of creating a
    // second creator with a second code. Matches the invite path's (organisation, phone) rule.
    let existingCode: string | null = null;
    if (!promoterId) {
      const existing = await findOrgCreatorForApplicant(input.organizationId, app.userId, app.phone);
      if (existing) {
        if (existing.status === "SUSPENDED") {
          throw new Error("This creator is suspended in your organisation. Reactivate them first.");
        }
        promoterId = existing.id;
        existingCode = existing.referralCode;
      }
    }
    const cleanBase = app.displayName.replace(/[^A-Za-z0-9]/g, "").toUpperCase().slice(0, 6) || "CRTR";
    const referralCode = (
      input.referralCode?.trim() ||
      existingCode ||
      `${cleanBase}${crypto.randomBytes(2).toString("hex").toUpperCase()}`
    ).toUpperCase();
    const promoter = await upsertPromoter(
      {
        id: promoterId ?? undefined,
        organizationId: input.organizationId,
        eventId: input.eventIds[0] ?? null,
        userId: app.userId,
        promoterType: "INFLUENCER",
        name: app.displayName,
        email: app.email || `${app.userId}@creator.nightlifez.local`,
        phone: app.phone,
        handle: app.instagramUrl || app.youtubeUrl || null,
        referralCode,
        commissionMode: input.commissionFlatInr > 0 && input.commissionPercent > 0 ? "HYBRID" : input.commissionFlatInr > 0 ? "FLAT" : "PERCENTAGE",
        commissionPercent: input.commissionPercent,
        commissionFlatInr: input.commissionFlatInr,
        status: "ACTIVE",
        agreementSummary: `Creator self-onboarding approved (${app.primaryPlatform})`
      },
      actor
    );
    promoterId = promoter.id;

    // The promoter portal requires promoter:portal:read, which only the
    // promoter_partner role carries. Approval must grant it (scoped to this
    // organisation) or every approved influencer gets 403 on /promoter.
    await grantPromoterPortalRole(app.userId, input.organizationId, actor.id);

    // Assign to selected events without deleting any historical records
    for (const evtId of input.eventIds) {
      await assignPromoterToEvent({
        promoterId: promoter.id,
        organizationId: input.organizationId,
        eventId: evtId,
        commissionMode: promoter.commissionMode ?? "PERCENTAGE",
        commissionPercent: input.commissionPercent,
        commissionFlatInr: input.commissionFlatInr
      });
    }
  } else if (input.decision === "SUSPENDED" && promoterId) {
    // Suspend promoter without deleting historical earnings
    if (!pool) {
      const p = getMemoryStore().promoters.find((x) => x.id === promoterId);
      if (p) {
        p.status = "SUSPENDED";
        p.isActive = false;
      }
    } else {
      await pool.query(
        `UPDATE promoters SET status = 'SUSPENDED', is_active = FALSE WHERE id = $1 AND organization_id = $2`,
        [promoterId, input.organizationId]
      );
    }
    // Immediate, server-side: existing sessions lose the portal on their next request.
    await revokePromoterPortalRoleIfInactive(promoterId, actor);
  }

  if (!pool) {
    const store = getMemoryStore();
    const target = store.creatorApplications.find((a) => a.id === input.applicationId)!;
    target.status = input.decision;
    target.reviewNotes = input.reviewNotes?.trim() || null;
    target.reviewedBy = actor.id;
    target.reviewedAt = nowIso;
    target.promoterId = promoterId;
    target.organizationId = input.organizationId;
    target.updatedAt = nowIso;
    return { application: target, promoterId };
  }

  const upd = await pool.query(
    `UPDATE creator_applications
     SET status = $2, review_notes = $3, reviewed_by = $4, reviewed_at = $5,
         promoter_id = $6, organization_id = COALESCE(organization_id, $7), updated_at = $5
     WHERE id = $1 RETURNING *`,
    [
      input.applicationId,
      input.decision,
      input.reviewNotes?.trim() || null,
      actor.id,
      nowIso,
      promoterId,
      input.organizationId
    ]
  );
  await recordAuditLog({
    actorUserId: actor.id,
    actorEmail: actor.email,
    actorRole: actor.role,
    action: `CREATOR_APPLICATION_${input.decision}`,
    targetType: "creator_application",
    targetId: input.applicationId,
    afterJson: { promoterId, reviewNotes: input.reviewNotes ?? null }
  });
  return { application: mapCreatorAppRow(upd.rows[0]), promoterId };
}

/** Idempotently grant the org-scoped promoter_partner role (portal access). */
export async function grantPromoterPortalRole(userId: string, organizationId: string, grantedBy: string): Promise<void> {
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const exists = store.roleAssignments.some(
      (r) => r.userId === userId && r.role === "promoter_partner" && r.organizationId === organizationId
    );
    if (!exists) {
      store.roleAssignments.push({
        id: `ra_${crypto.randomUUID().slice(0, 12)}`,
        userId,
        role: "promoter_partner",
        organizationId,
        venueSlug: null,
        eventId: null,
        grantedBy,
        createdAt: new Date().toISOString()
      });
    }
    return;
  }
  await ensureSchemaBootstrapped(pool);
  await pool.query(
    `INSERT INTO role_assignments (id, user_id, role, organization_id, granted_by)
     SELECT $1, $2, 'promoter_partner', $3, $4
     WHERE NOT EXISTS (
       SELECT 1 FROM role_assignments
       WHERE user_id = $2 AND role = 'promoter_partner' AND organization_id = $3
     )`,
    [`ra_${crypto.randomUUID().slice(0, 12)}`, userId, organizationId, grantedBy]
  );
}

/**
 * Organisations in which this account is a promoter. Ownership is the account id
 * or an OTP-verified phone only (never self-asserted email).
 */
export async function promoterOrganizationIdsForUser(user: {
  id: string;
  phone?: string | null;
  phoneVerifiedAt?: string | null;
}): Promise<string[]> {
  // ACTIVE promoter records only: a suspended promoter proves nothing, so the
  // portal role is never re-derived for it.
  return [...new Set((await listOwnActivePromoters(user)).map((p) => p.organizationId))];
}

/**
 * Promoters added directly by an organiser (POST /api/organiser/promoters) never
 * went through creator approval, so they hold no promoter_partner role and got
 * 403 on the portal. The organiser's promoter record, matched by account id or
 * OTP-verified phone, is the server-side proof: grant the org-scoped portal role
 * for exactly those organisations. Suspended accounts never qualify.
 */
export async function derivePromoterPortalAccess(user: {
  id: string;
  phone?: string | null;
  phoneVerifiedAt?: string | null;
  status: string;
}): Promise<string[]> {
  if (user.status !== "ACTIVE") return [];
  const orgIds = await promoterOrganizationIdsForUser(user);
  for (const orgId of orgIds) {
    await grantPromoterPortalRole(user.id, orgId, "system:organiser-promoter-record");
  }
  return orgIds;
}

export async function assignPromoterToEvent(params: {
  promoterId: string;
  organizationId: string;
  eventId: string;
  commissionMode?: string;
  commissionPercent?: number;
  commissionFlatInr?: number;
  maxRedemptions?: number | null;
}): Promise<void> {
  const id = `pea_${crypto.randomUUID().slice(0, 12)}`;
  const nowIso = new Date().toISOString();
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const promoterOk = store.promoters.some(
      (p) => p.id === params.promoterId && p.organizationId === params.organizationId && isPromoterActive(p)
    );
    const eventOk = store.events.some((e) => e.id === params.eventId && e.organizationId === params.organizationId);
    if (!promoterOk || !eventOk) {
      throw new Error("Forbidden: promoter and event must belong to this organization.");
    }
    const existing = store.promoterEventAssignments.find(
      (a) => a.promoterId === params.promoterId && a.eventId === params.eventId
    );
    if (existing) {
      existing.status = "ACTIVE";
      existing.removedAt = null;
      existing.commissionMode = params.commissionMode ?? existing.commissionMode;
      existing.commissionPercent = params.commissionPercent ?? existing.commissionPercent;
      existing.commissionFlatInr = params.commissionFlatInr ?? existing.commissionFlatInr;
      existing.maxRedemptions = params.maxRedemptions ?? existing.maxRedemptions;
      return;
    }
    store.promoterEventAssignments.push({
      id,
      promoterId: params.promoterId,
      organizationId: params.organizationId,
      eventId: params.eventId,
      commissionMode: params.commissionMode ?? "PERCENTAGE",
      commissionPercent: params.commissionPercent ?? 10,
      commissionFlatInr: params.commissionFlatInr ?? 0,
      maxRedemptions: params.maxRedemptions ?? null,
      status: "ACTIVE",
      createdAt: nowIso,
      removedAt: null
    });
    return;
  }
  await ensureSchemaBootstrapped(pool);
  // Tenant isolation: both ids must belong to the acting organisation, and an
  // existing assignment owned by another organisation is never rewritten.
  const own = await pool.query(
    `SELECT
       EXISTS(SELECT 1 FROM promoters WHERE id = $1 AND organization_id = $3
              AND is_active = TRUE AND status = 'ACTIVE') AS promoter_ok,
       EXISTS(SELECT 1 FROM events WHERE id = $2 AND organization_id = $3) AS event_ok`,
    [params.promoterId, params.eventId, params.organizationId]
  );
  if (!own.rows[0]?.promoter_ok || !own.rows[0]?.event_ok) {
    throw new Error("Forbidden: promoter and event must belong to this organization.");
  }
  await pool.query(
    `INSERT INTO promoter_event_assignments (
       id, promoter_id, organization_id, event_id, commission_mode, commission_percent,
       commission_flat_inr, max_redemptions, status, created_at
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'ACTIVE',$9)
     ON CONFLICT (promoter_id, event_id) DO UPDATE SET
       status = 'ACTIVE',
       removed_at = NULL,
       commission_mode = EXCLUDED.commission_mode,
       commission_percent = EXCLUDED.commission_percent,
       commission_flat_inr = EXCLUDED.commission_flat_inr,
       max_redemptions = EXCLUDED.max_redemptions
     WHERE promoter_event_assignments.organization_id = EXCLUDED.organization_id`,
    [
      id,
      params.promoterId,
      params.organizationId,
      params.eventId,
      params.commissionMode ?? "PERCENTAGE",
      params.commissionPercent ?? 10,
      params.commissionFlatInr ?? 0,
      params.maxRedemptions ?? null,
      nowIso
    ]
  );
}

export async function removePromoterEventAssignment(params: {
  promoterId: string;
  organizationId: string;
  eventId: string;
  actor: { id: string; email: string | null; role: string };
}): Promise<void> {
  // Soft-remove assignment while preserving 100% of historical commission/payout records
  const nowIso = new Date().toISOString();
  const pool = getPool();
  if (!pool) {
    const store = getMemoryStore();
    const row = store.promoterEventAssignments.find(
      (a) =>
        a.promoterId === params.promoterId &&
        a.organizationId === params.organizationId &&
        a.eventId === params.eventId
    );
    if (row) {
      row.status = "REMOVED";
      row.removedAt = nowIso;
    }
    return;
  }
  await ensureSchemaBootstrapped(pool);
  await pool.query(
    `UPDATE promoter_event_assignments
     SET status = 'REMOVED', removed_at = $4
     WHERE promoter_id = $1 AND organization_id = $2 AND event_id = $3`,
    [params.promoterId, params.organizationId, params.eventId, nowIso]
  );
  await recordAuditLog({
    actorUserId: params.actor.id,
    actorEmail: params.actor.email,
    actorRole: params.actor.role,
    action: "PROMOTER_EVENT_ASSIGNMENT_REMOVED",
    targetType: "promoter",
    targetId: params.promoterId,
    afterJson: { eventId: params.eventId }
  });
}
