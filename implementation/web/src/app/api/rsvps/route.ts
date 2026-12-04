import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { checkSharedRateLimit, getTrustedClientIp } from "@/lib/rateLimit";
import { createEventRsvp, getEventRsvpAvailability, listUserRsvps } from "@/lib/rsvpService";

const SECURITY_HEADERS = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const eventId = searchParams.get("eventId")?.trim();
  if (eventId) {
    const availability = await getEventRsvpAvailability(eventId);
    return NextResponse.json({ availability }, { headers: SECURITY_HEADERS });
  }

  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401, headers: SECURITY_HEADERS });
  }
  const rsvps = await listUserRsvps({ userId: session.user.id, phone: session.user.phone });
  return NextResponse.json({ rsvps }, { headers: SECURITY_HEADERS });
}

export async function POST(request: Request) {
  const ip = getTrustedClientIp(request);
  const allowed = await checkSharedRateLimit(`rsvp:${ip}`, 25, 60_000);
  if (!allowed) {
    return NextResponse.json(
      { error: "Too many RSVP requests. Please wait a moment." },
      { status: 429, headers: SECURITY_HEADERS }
    );
  }

  const session = await getSessionFromRequest(request);
  if (!session.user || !session.user.phone || !session.user.phoneVerifiedAt) {
    return NextResponse.json(
      { error: "Verify your mobile number via OTP to confirm your RSVP.", code: "PHONE_VERIFICATION_REQUIRED" },
      { status: 401, headers: SECURITY_HEADERS }
    );
  }

  try {
    const body = await request.json();
    const rsvp = await createEventRsvp(body, {
      userId: session.user.id,
      phone: session.user.phone,
      fullName: session.user.fullName === "NIGHTLIFEZ Member" ? null : session.user.fullName,
      email: session.user.email
    });
    return NextResponse.json({ rsvp }, { status: 201, headers: SECURITY_HEADERS });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not submit RSVP.";
    const status = msg.includes("already have an active RSVP") ? 409 : 400;
    return NextResponse.json({ error: msg }, { status, headers: SECURITY_HEADERS });
  }
}
