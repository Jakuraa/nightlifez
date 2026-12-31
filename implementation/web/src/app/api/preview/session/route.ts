import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { SYNTHETIC_QA_IDENTITIES } from "@nightlifez/shared";
import { getSessionCookieName, hashSessionToken } from "@/lib/auth";
import { getPool } from "@/lib/db";
import { getMemoryStore } from "@/lib/memoryStore";
import { isProductionRuntime, shouldUseSecureCookie } from "@/lib/runtimeEnv";
import { setSignedInHint } from "@/lib/signedInHint";

const NO_STORE = { "Cache-Control": "no-store" };
const SESSION_MAX_AGE_S = 60 * 60 * 24 * 7;

function previewAuthAllowed(): boolean {
  return !isProductionRuntime() && process.env.NIGHTLIFEZ_ENV?.trim().toLowerCase() === "preview";
}

export async function GET() {
  if (!previewAuthAllowed()) {
    return NextResponse.json({ error: "Not available in production." }, { status: 404, headers: NO_STORE });
  }
  return NextResponse.json(
    {
      enabled: true,
      personas: SYNTHETIC_QA_IDENTITIES.slice(0, 6).map((p) => ({
        id: p.id,
        fullName: p.fullName,
        email: p.email,
        preferredCitySlug: p.preferredCitySlug,
        roles: p.roles.map((r) => r.role)
      }))
    },
    { headers: NO_STORE }
  );
}

export async function POST(request: Request) {
  if (!previewAuthAllowed()) {
    return NextResponse.json({ error: "Not available in production." }, { status: 404, headers: NO_STORE });
  }
  try {
    const body = (await request.json()) as { personaId?: string };
    const persona = SYNTHETIC_QA_IDENTITIES.find((p) => p.id === body.personaId);
    if (!persona) {
      return NextResponse.json({ error: "Unknown preview persona." }, { status: 400, headers: NO_STORE });
    }

    const rawToken = crypto.randomBytes(24).toString("base64url");
    const tokenHash = hashSessionToken(rawToken);
    const sessionId = `ses_${crypto.randomUUID().slice(0, 12)}`;
    const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_S * 1000).toISOString();

    const pool = getPool();
    if (!pool) {
      getMemoryStore().sessions.push({
        id: sessionId,
        userId: persona.id,
        tokenHash,
        expiresAt,
        createdAt: new Date().toISOString()
      });
    } else {
      await pool.query(
        `INSERT INTO users (id, email, full_name, phone, phone_verified_at, preferred_city_slug, favorite_categories_json, status)
         VALUES ($1,$2,$3,$4,NOW(),$5,$6::jsonb,'ACTIVE')
         ON CONFLICT (id) DO UPDATE SET status = 'ACTIVE', phone_verified_at = COALESCE(users.phone_verified_at, NOW())`,
        [
          persona.id,
          persona.email,
          persona.fullName,
          persona.phone,
          persona.preferredCitySlug,
          JSON.stringify(persona.favoriteCategories)
        ]
      );
      for (const ra of persona.roles) {
        await pool.query(
          `INSERT INTO role_assignments (id, user_id, role, organization_id, venue_slug, event_id, granted_by)
           VALUES ($1,$2,$3,$4,$5,$6,'preview-bootstrap')
           ON CONFLICT (id) DO UPDATE SET
             user_id = EXCLUDED.user_id,
             role = EXCLUDED.role,
             organization_id = EXCLUDED.organization_id,
             venue_slug = EXCLUDED.venue_slug,
             event_id = EXCLUDED.event_id`,
          [ra.id, persona.id, ra.role, ra.organizationId, ra.venueSlug, ra.eventId]
        );
      }
      await pool.query(
        "INSERT INTO sessions (id, user_id, token_hash, expires_at) VALUES ($1,$2,$3,$4)",
        [sessionId, persona.id, tokenHash, expiresAt]
      );
    }

    const res = NextResponse.json(
      { ok: true, user: { id: persona.id, fullName: persona.fullName, roles: persona.roles.map((r) => r.role) } },
      { headers: NO_STORE }
    );
    const secure = shouldUseSecureCookie(request);
    res.cookies.set(getSessionCookieName(), rawToken, {
      httpOnly: true,
      sameSite: "lax",
      secure,
      path: "/",
      maxAge: SESSION_MAX_AGE_S
    });
    setSignedInHint(res, secure);
    return res;
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not sign into preview persona." },
      { status: 500, headers: NO_STORE }
    );
  }
}
