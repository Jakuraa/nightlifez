import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { getEventDetail } from "@/lib/repository";
import {
  checkEventRoomAccess,
  createPlusOneInvite,
  listMyPlusOneInvites,
  revokePlusOneInvite
} from "@/lib/socialStore";

const NO_STORE = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401, headers: NO_STORE });
  }
  const invites = await listMyPlusOneInvites(session.user.id);
  return NextResponse.json({ invites }, { headers: NO_STORE });
}

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Sign in to create a +1 invite." }, { status: 401, headers: NO_STORE });
  }
  try {
    const body = (await request.json()) as { eventSlug?: string; guestNote?: string };
    const eventSlug = String(body.eventSlug ?? "").trim();
    if (!eventSlug) {
      return NextResponse.json({ error: "eventSlug is required." }, { status: 400, headers: NO_STORE });
    }
    const detail = await getEventDetail(eventSlug, { includeNonPublished: true });
    if (!detail) {
      return NextResponse.json({ error: "Event not found." }, { status: 404, headers: NO_STORE });
    }
    const access = await checkEventRoomAccess(
      detail.event.id,
      detail.event.organizationId,
      session.user,
      session.assignments
    );
    if (!access.allowed) {
      return NextResponse.json(
        { error: "Confirm your own RSVP or ticket before generating a +1 pass." },
        { status: 403, headers: NO_STORE }
      );
    }
    const invite = await createPlusOneInvite({
      eventId: detail.event.id,
      eventSlug: detail.event.slug,
      inviterUserId: session.user.id,
      inviterName: session.user.fullName || session.user.phone || "NIGHTLIFEZ member",
      guestNote: body.guestNote
    });
    return NextResponse.json({ invite }, { status: 201, headers: NO_STORE });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not create +1 invite." },
      { status: 400, headers: NO_STORE }
    );
  }
}

export async function DELETE(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401, headers: NO_STORE });
  }
  const { searchParams } = new URL(request.url);
  const token = searchParams.get("token")?.trim() ?? "";
  if (!token) {
    return NextResponse.json({ error: "token is required." }, { status: 400, headers: NO_STORE });
  }
  const ok = await revokePlusOneInvite(token, session.user.id);
  return NextResponse.json({ revoked: ok }, { status: ok ? 200 : 404, headers: NO_STORE });
}
