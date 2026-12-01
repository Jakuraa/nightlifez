import { NextResponse } from "next/server";
import { hasPermission } from "@nightlifez/shared";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { buildOrganizerAnalyticsReport } from "@/lib/organizerAnalyticsService";
import { listBookings, listCitiesAndEvents } from "@/lib/repository";

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  const { searchParams } = new URL(request.url);
  const organizationId = searchParams.get("organizationId")?.trim() ?? "";
  const eventId = searchParams.get("eventId")?.trim() || undefined;
  const fromDate = searchParams.get("from")?.trim() || undefined;
  const toDate = searchParams.get("to")?.trim() || undefined;

  if (!organizationId) {
    return NextResponse.json({ error: "organizationId is required." }, { status: 400 });
  }
  const auth = assertAuthorized(session, "org:reports:read", { organizationId, eventId });
  if (!auth.ok) return auth.response;

  const isPlatform = hasPermission(session.assignments, "platform:kpi:read");
  const [{ events }, bookings] = await Promise.all([
    listCitiesAndEvents({}, { includeNonPublished: true }),
    listBookings({ organizationId, eventId, limit: 1500 })
  ]);

  const scopedEvents = events.filter(
    (e) =>
      e.organizationId === organizationId &&
      (isPlatform || hasPermission(session.assignments, "org:reports:read", { organizationId, eventId: e.id }))
  );

  const report = await buildOrganizerAnalyticsReport({
    organizationId,
    events: scopedEvents,
    bookings,
    eventId,
    fromDate,
    toDate
  });
  return NextResponse.json(report);
}
