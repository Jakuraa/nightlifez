import { NextResponse } from "next/server";
import { invalidatePublicCatalog } from "@/lib/publicCatalog";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { upsertEventOffer } from "@/lib/operationsStore";
import { getEventDetail } from "@/lib/repository";

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const body = await request.json();
    const detail = await getEventDetail(String(body?.eventId ?? ""), { includeNonPublished: true });
    if (!detail) {
      return NextResponse.json({ error: "Event not found." }, { status: 404 });
    }
    const auth = assertAuthorized(session, "org:offers:write", {
      organizationId: detail.event.organizationId ?? null,
      eventId: detail.event.id
    });
    if (!auth.ok) return auth.response;

    const offer = await upsertEventOffer(body);
    invalidatePublicCatalog();
    return NextResponse.json({ offer }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not create offer";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
