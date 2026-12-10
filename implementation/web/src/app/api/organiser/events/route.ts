import { NextResponse } from "next/server";
import { invalidatePublicCatalog } from "@/lib/publicCatalog";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { upsertOrganiserEvent } from "@/lib/operationsStore";
import { getEventDetail } from "@/lib/repository";

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const body = await request.json();
    const orgId = typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    if (!orgId) {
      return NextResponse.json({ error: "organizationId is required." }, { status: 400 });
    }

    const eventId = typeof body?.id === "string" ? body.id.trim() : undefined;
    if (eventId) {
      const existing = await getEventDetail(eventId, { includeNonPublished: true });
      if (!existing) {
        return NextResponse.json({ error: "Event not found." }, { status: 404 });
      }
      if (existing.event.organizationId && existing.event.organizationId !== orgId) {
        return NextResponse.json(
          { error: "Forbidden: event belongs to another organization." },
          { status: 403 }
        );
      }
    }

    const auth = assertAuthorized(session, "org:events:write", {
      organizationId: orgId,
      ...(eventId ? { eventId } : {})
    });
    if (!auth.ok) return auth.response;

    if (body?.lifecycleStatus === "PUBLISHED") {
      const pubAuth = assertAuthorized(session, "org:events:publish", {
        organizationId: orgId,
        ...(eventId ? { eventId } : {})
      });
      if (!pubAuth.ok) return pubAuth.response;
    }

    const event = await upsertOrganiserEvent(body, {
      id: session.user!.id,
      email: session.user!.email,
      role: session.roles[0] ?? "organiser_owner"
    });
    invalidatePublicCatalog();
    return NextResponse.json({ event }, { status: eventId ? 200 : 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not save event";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
