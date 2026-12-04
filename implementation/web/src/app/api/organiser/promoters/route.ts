import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import {
  approvePromoterCommission,
  listOrganiserPromoters,
  recordPromoterPayout,
  upsertPromoter
} from "@/lib/growthEngineService";

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  const { searchParams } = new URL(request.url);
  const organizationId = searchParams.get("organizationId")?.trim() ?? "";
  const eventId = searchParams.get("eventId")?.trim() || undefined;
  if (!organizationId) {
    return NextResponse.json({ error: "organizationId is required." }, { status: 400 });
  }
  const auth = assertAuthorized(session, "org:promoters:read", { organizationId, eventId });
  if (!auth.ok) return auth.response;

  const data = await listOrganiserPromoters(organizationId, eventId);
  return NextResponse.json(data);
}

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const body = await request.json();
    const organizationId = typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    if (!organizationId) {
      return NextResponse.json({ error: "organizationId is required." }, { status: 400 });
    }
    const auth = assertAuthorized(session, "org:promoters:write", { organizationId });
    if (!auth.ok) return auth.response;

    const promoter = await upsertPromoter(body, {
      id: session.user.id,
      email: session.user.email,
      role: session.roles[0] ?? "organiser_owner"
    });
    return NextResponse.json({ promoter }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not save promoter" },
      { status: 400 }
    );
  }
}

export async function PUT(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const body = await request.json();
    const organizationId = typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    const commissionId = typeof body?.commissionId === "string" ? body.commissionId.trim() : "";
    if (!organizationId || !commissionId) {
      return NextResponse.json({ error: "organizationId and commissionId are required." }, { status: 400 });
    }
    const auth = assertAuthorized(session, "org:commissions:approve", { organizationId });
    if (!auth.ok) return auth.response;

    const commission = await approvePromoterCommission(organizationId, commissionId, {
      id: session.user.id,
      email: session.user.email,
      role: session.roles[0] ?? "organiser_owner"
    });
    return NextResponse.json({ commission });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not approve commission" },
      { status: 400 }
    );
  }
}

export async function PATCH(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const body = await request.json();
    const organizationId = typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    if (!organizationId) {
      return NextResponse.json({ error: "organizationId is required." }, { status: 400 });
    }
    const auth = assertAuthorized(session, "org:commissions:pay", { organizationId });
    if (!auth.ok) return auth.response;

    const payout = await recordPromoterPayout(body, {
      id: session.user.id,
      email: session.user.email,
      role: session.roles[0] ?? "organiser_owner"
    });
    return NextResponse.json({ payout }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not record payout" },
      { status: 400 }
    );
  }
}
