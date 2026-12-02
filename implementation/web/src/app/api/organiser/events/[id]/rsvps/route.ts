import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { getEventDetail } from "@/lib/repository";
import { cancelEventRsvp, getEventRsvpAvailability, listEventRsvps } from "@/lib/rsvpService";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getSessionFromRequest(request);
  const detail = await getEventDetail(id, { includeNonPublished: true });
  if (!detail) {
    return NextResponse.json({ error: "Event not found." }, { status: 404 });
  }
  const auth = assertAuthorized(session, "org:guests:manage", {
    organizationId: detail.event.organizationId ?? undefined,
    eventId: detail.event.id,
    venueSlug: detail.event.venueSlug
  });
  if (!auth.ok) return auth.response;

  const [rsvps, availability] = await Promise.all([
    listEventRsvps({ eventId: detail.event.id }),
    getEventRsvpAvailability(detail.event.id)
  ]);
  return NextResponse.json({ rsvps, availability });
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getSessionFromRequest(request);
  const detail = await getEventDetail(id, { includeNonPublished: true });
  if (!detail) {
    return NextResponse.json({ error: "Event not found." }, { status: 404 });
  }
  const auth = assertAuthorized(session, "org:guests:manage", {
    organizationId: detail.event.organizationId ?? undefined,
    eventId: detail.event.id,
    venueSlug: detail.event.venueSlug
  });
  if (!auth.ok) return auth.response;

  try {
    const body = (await request.json()) as { rsvpId?: string; action?: string };
    if (!body?.rsvpId || body.action !== "CANCEL") {
      return NextResponse.json({ error: "rsvpId and action='CANCEL' are required." }, { status: 400 });
    }
    const result = await cancelEventRsvp(body.rsvpId, {
      userId: session.user!.id,
      email: session.user!.email,
      isOrganiserAuthorized: true
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not update RSVP" },
      { status: 400 }
    );
  }
}
