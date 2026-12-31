import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { getPool } from "@/lib/db";
import { getMemoryStore } from "@/lib/memoryStore";

const NO_STORE = { "Cache-Control": "no-store" };

let orgFollowsReady = false;

async function ensureOrgFollowsTable() {
  if (orgFollowsReady) return;
  const pool = getPool();
  if (!pool) return;
  await pool.query(`
    CREATE TABLE IF NOT EXISTS org_follows (
      user_id TEXT NOT NULL,
      organization_id TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (user_id, organization_id)
    )
  `);
  orgFollowsReady = true;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ orgId: string }> }
) {
  const { orgId } = await params;
  const cleanOrgId = decodeURIComponent(orgId).trim();
  if (!cleanOrgId || cleanOrgId.length > 120) {
    return NextResponse.json({ error: "Invalid organiser identifier." }, { status: 400, headers: NO_STORE });
  }

  const session = await getSessionFromRequest(request);
  const userId = session.user?.id ?? null;
  const pool = getPool();

  if (!pool) {
    const store = getMemoryStore();
    const followerCount = store.orgFollows.filter((f) => f.organizationId === cleanOrgId).length;
    const following = Boolean(
      userId && store.orgFollows.some((f) => f.organizationId === cleanOrgId && f.userId === userId)
    );
    return NextResponse.json({ organizationId: cleanOrgId, followerCount, following }, { headers: NO_STORE });
  }

  try {
    await ensureOrgFollowsTable();
    const countRes = await pool.query(
      "SELECT COUNT(*)::int AS cnt FROM org_follows WHERE organization_id = $1",
      [cleanOrgId]
    );
    let following = false;
    if (userId) {
      const meRes = await pool.query(
        "SELECT 1 FROM org_follows WHERE organization_id = $1 AND user_id = $2 LIMIT 1",
        [cleanOrgId, userId]
      );
      following = Boolean(meRes.rowCount && meRes.rowCount > 0);
    }
    return NextResponse.json(
      {
        organizationId: cleanOrgId,
        followerCount: Number(countRes.rows[0]?.cnt ?? 0),
        following
      },
      { headers: NO_STORE }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not load follow state." },
      { status: 500, headers: NO_STORE }
    );
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ orgId: string }> }
) {
  const { orgId } = await params;
  const cleanOrgId = decodeURIComponent(orgId).trim();
  if (!cleanOrgId || cleanOrgId.length > 120) {
    return NextResponse.json({ error: "Invalid organiser identifier." }, { status: 400, headers: NO_STORE });
  }

  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json(
      { error: "Verify your mobile number to follow this organiser." },
      { status: 401, headers: NO_STORE }
    );
  }

  const body = (await request.json().catch(() => ({}))) as { desired?: boolean };
  const userId = session.user.id;
  const pool = getPool();

  if (!pool) {
    const store = getMemoryStore();
    const existingIdx = store.orgFollows.findIndex(
      (f) => f.organizationId === cleanOrgId && f.userId === userId
    );
    let following: boolean;
    if (body.desired === true) {
      if (existingIdx < 0) {
        store.orgFollows.push({
          userId,
          organizationId: cleanOrgId,
          createdAt: new Date().toISOString()
        });
      }
      following = true;
    } else if (body.desired === false) {
      if (existingIdx >= 0) store.orgFollows.splice(existingIdx, 1);
      following = false;
    } else if (existingIdx >= 0) {
      store.orgFollows.splice(existingIdx, 1);
      following = false;
    } else {
      store.orgFollows.push({
        userId,
        organizationId: cleanOrgId,
        createdAt: new Date().toISOString()
      });
      following = true;
    }
    const followerCount = store.orgFollows.filter((f) => f.organizationId === cleanOrgId).length;
    return NextResponse.json({ organizationId: cleanOrgId, followerCount, following }, { headers: NO_STORE });
  }

  try {
    await ensureOrgFollowsTable();
    const existingRes = await pool.query(
      "SELECT 1 FROM org_follows WHERE organization_id = $1 AND user_id = $2 LIMIT 1",
      [cleanOrgId, userId]
    );
    const alreadyFollowing = Boolean(existingRes.rowCount && existingRes.rowCount > 0);
    const nextFollowing = typeof body.desired === "boolean" ? body.desired : !alreadyFollowing;

    if (nextFollowing && !alreadyFollowing) {
      await pool.query(
        "INSERT INTO org_follows (user_id, organization_id) VALUES ($1, $2) ON CONFLICT DO NOTHING",
        [userId, cleanOrgId]
      );
    } else if (!nextFollowing && alreadyFollowing) {
      await pool.query(
        "DELETE FROM org_follows WHERE user_id = $1 AND organization_id = $2",
        [userId, cleanOrgId]
      );
    }

    const countRes = await pool.query(
      "SELECT COUNT(*)::int AS cnt FROM org_follows WHERE organization_id = $1",
      [cleanOrgId]
    );
    return NextResponse.json(
      {
        organizationId: cleanOrgId,
        followerCount: Number(countRes.rows[0]?.cnt ?? 0),
        following: nextFollowing
      },
      { headers: NO_STORE }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not update follow state." },
      { status: 500, headers: NO_STORE }
    );
  }
}
