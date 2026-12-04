import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { getPool } from "@/lib/db";
import { getPromoterPortalData } from "@/lib/growthEngineService";
import { getMemoryStore } from "@/lib/memoryStore";

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  const auth = assertAuthorized(session, "promoter:portal:read");
  if (!auth.ok) return auth.response;

  const data = await getPromoterPortalData(session.user!);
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
    const nowIso = new Date().toISOString();
    const id = `ntf_${crypto.randomUUID().slice(0, 10)}`;
    const title = `Promoter assistance request from ${session.user!.fullName}`;
    const pool = getPool();
    if (!pool) {
      getMemoryStore().notifications.unshift({
        id,
        userId: null,
        audience: "ORGANISER",
        title,
        body: message,
        kind: "OPERATIONS",
        isRead: false,
        createdAt: nowIso
      });
    } else {
      await pool.query(
        `INSERT INTO notifications (id, user_id, audience, title, body, kind, is_read, created_at)
         VALUES ($1, NULL, 'ORGANISER', $2, $3, 'OPERATIONS', FALSE, $4)`,
        [id, title, message, nowIso]
      );
    }
    return NextResponse.json({ ok: true, id }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not send support request" },
      { status: 400 }
    );
  }
}
