import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { derivePromoterPortalAccess, promoterOrganizationIdsForUser } from "@/lib/creatorService";
import { getPool } from "@/lib/db";
import { getPromoterPortalData } from "@/lib/growthEngineService";
import { getMemoryStore } from "@/lib/memoryStore";

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  const auth = assertAuthorized(session, "promoter:portal:read");
  if (!auth.ok) {
    // Promoters added directly by an organiser (POST /api/organiser/promoters)
    // never went through creator approval, so they hold no promoter_partner role.
    // The organiser's promoter record (matched by account id or OTP-verified
    // phone) is the server-side proof: derive the org-scoped portal role from it.
    const user = session.user;
    if (user && (await derivePromoterPortalAccess(user)).length > 0) {
      const data = await getPromoterPortalData(user);
      return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
    }
    return auth.response;
  }

  const data = await getPromoterPortalData(session.user!);
  if (data.promoters.length === 0) {
    // Holding a (stale) promoter_partner role is not enough: the account must own
    // an ACTIVE promoter record. Suspended promoters get nothing.
    return NextResponse.json({ error: "Promoter access is suspended or inactive." }, { status: 403 });
  }
  return NextResponse.json(data, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  const auth = assertAuthorized(session, "promoter:portal:support");
  if (!auth.ok) return auth.response;

  try {
    const body = (await request.json()) as { eventId?: string; message?: string };
    const message = typeof body?.message === "string" ? body.message.trim() : "";
    if (message.length < 5 || message.length > 600) {
      return NextResponse.json({ error: "Support message must be 5 to 600 characters." }, { status: 400 });
    }
    const orgIds = await promoterOrganizationIdsForUser(session.user!);
    if (orgIds.length === 0) {
      return NextResponse.json({ error: "No organiser is linked to your promoter account yet." }, { status: 400 });
    }
    const nowIso = new Date().toISOString();
    const title = `Promoter assistance request from ${session.user!.fullName}`;
    const pool = getPool();
    const ids: string[] = [];
    // One row per organisation, tagged with organization_id, so the request
    // reaches that organiser's team and no other tenant.
    for (const orgId of orgIds) {
      const id = `ntf_${crypto.randomUUID().slice(0, 10)}`;
      ids.push(id);
      if (!pool) {
        getMemoryStore().notifications.unshift({
          id,
          userId: null,
          audience: "ORGANISER",
          organizationId: orgId,
          title,
          body: message,
          kind: "OPERATIONS",
          isRead: false,
          createdAt: nowIso
        });
      } else {
        await pool.query(
          `INSERT INTO notifications (id, user_id, audience, title, body, kind, is_read, created_at, organization_id)
           VALUES ($1, NULL, 'ORGANISER', $2, $3, 'OPERATIONS', FALSE, $4, $5)`,
          [id, title, message, nowIso, orgId]
        );
      }
    }
    return NextResponse.json({ ok: true, id: ids[0], ids }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not send support request" },
      { status: 400 }
    );
  }
}
