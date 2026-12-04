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
  const venueSlug = searchParams.get("venueSlug")?.trim() || undefined;
  const promoterId = searchParams.get("promoterId")?.trim() || undefined;
  const campaignId = searchParams.get("campaignId")?.trim() || undefined;
  const couponCode = searchParams.get("couponCode")?.trim() || undefined;
  const ticketCategory = searchParams.get("ticketCategory")?.trim() || undefined;
  const paymentStatus = searchParams.get("paymentStatus")?.trim() || undefined;
  const fromDate = searchParams.get("from")?.trim() || undefined;
  const toDate = searchParams.get("to")?.trim() || undefined;
  const format = searchParams.get("format")?.trim() || "json";

  if (!organizationId) {
    return NextResponse.json({ error: "organizationId is required." }, { status: 400 });
  }
  const auth = assertAuthorized(session, "org:reports:read", { organizationId, eventId, venueSlug });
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
    venueSlug,
    promoterId,
    campaignId,
    couponCode,
    ticketCategory,
    paymentStatus,
    fromDate,
    toDate
  });

  if (format === "csv") {
    const rows = [
      ["Event", "Venue", "Capacity", "Tickets Sold", "Checked In", "Gross INR", "Net Proceeds INR", "Refunded Count"],
      ...report.eventReports.map((er) => [
        `"${er.title.replace(/"/g, '""')}"`,
        `"${er.venueName.replace(/"/g, '""')}"`,
        String(er.totalCapacity),
        String(er.ticketsSold),
        String(er.checkedInCount),
        String(er.grossInr),
        String(er.netProceedsInr),
        String(er.refundedCount)
      ])
    ];
    return new Response(rows.map((r) => r.join(",")).join("\n"), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="nightlifez-analytics-${organizationId}.csv"`,
        "Cache-Control": "no-store"
      }
    });
  }

  return NextResponse.json(report);
}
