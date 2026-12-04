import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import {
  assignPromoterToEvent,
  listCreatorApplicationsForOrganiser,
  removePromoterEventAssignment,
  reviewCreatorApplication
} from "@/lib/creatorService";

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  const { searchParams } = new URL(request.url);
  const organizationId = searchParams.get("organizationId")?.trim() ?? "";
  if (!organizationId) {
    return NextResponse.json({ error: "organizationId is required." }, { status: 400 });
  }
  const auth = assertAuthorized(session, "org:promoters:read", { organizationId });
  if (!auth.ok) return auth.response;

  const applications = await listCreatorApplicationsForOrganiser(organizationId);
  return NextResponse.json({ applications });
}

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  try {
    const body = await request.json();
    const organizationId = typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    const auth = assertAuthorized(session, "org:promoters:write", { organizationId });
    if (!auth.ok) return auth.response;

    const result = await reviewCreatorApplication(body, {
      id: session.user!.id,
      email: session.user!.email,
      role: session.roles[0] ?? "organiser_owner"
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not review creator application" },
      { status: 400 }
    );
  }
}

export async function PATCH(request: Request) {
  const session = await getSessionFromRequest(request);
  try {
    const body = (await request.json()) as {
      action?: "ASSIGN" | "REMOVE";
      organizationId?: string;
      promoterId?: string;
      eventId?: string;
      commissionMode?: string;
      commissionPercent?: number;
      commissionFlatInr?: number;
    };
    const organizationId = typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    const auth = assertAuthorized(session, "org:promoters:write", { organizationId });
    if (!auth.ok) return auth.response;

    if (!body.promoterId || !body.eventId) {
      return NextResponse.json({ error: "promoterId and eventId are required." }, { status: 400 });
    }
    const actor = {
      id: session.user!.id,
      email: session.user!.email,
      role: session.roles[0] ?? "organiser_owner"
    };

    if (body.action === "REMOVE") {
      await removePromoterEventAssignment({
        promoterId: body.promoterId,
        organizationId,
        eventId: body.eventId,
        actor
      });
    } else {
      await assignPromoterToEvent({
        promoterId: body.promoterId,
        organizationId,
        eventId: body.eventId,
        commissionMode: body.commissionMode,
        commissionPercent: body.commissionPercent,
        commissionFlatInr: body.commissionFlatInr
      });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not update assignment" },
      { status: 400 }
    );
  }
}
