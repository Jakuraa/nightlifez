import { NextResponse } from "next/server";
import { getSessionFromRequest } from "@/lib/authStore";
import { cancelEventRsvp } from "@/lib/rsvpService";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }

  try {
    const result = await cancelEventRsvp(id, {
      userId: session.user.id,
      phone: session.user.phone,
      email: session.user.email
    });
    return NextResponse.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Could not cancel RSVP.";
    const status = msg.startsWith("Forbidden") ? 403 : msg.includes("not found") ? 404 : 400;
    return NextResponse.json({ error: msg }, { status });
  }
}
