import { NextResponse } from "next/server";
import { hasPermission } from "@nightlifez/shared";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest, recordAuditLog } from "@/lib/authStore";
import { csvRow } from "@/lib/csv";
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
    // Event and venue names are organiser-entered: every cell goes through the formula guard.
    const lines = [
      csvRow(["Event", "Venue", "Capacity", "Tickets Sold", "Checked In", "Gross INR", "Net Proceeds INR", "Refunded Count"]),
      ...report.eventReports.map((er) =>
        csvRow([
          er.title,
          er.venueName,
          er.totalCapacity,
          er.ticketsSold,
          er.checkedInCount,
          er.grossInr,
          er.netProceedsInr,
          er.refundedCount
        ])
      )
    ];
    await recordAuditLog({
      actorUserId: session.user.id,
      actorEmail: session.user.email ?? "",
      actorRole: auth.role,
      action: "ANALYTICS_EXPORTED",
      targetType: "organization",
      targetId: organizationId,
      afterJson: { organizationId, eventId: eventId ?? null, from: fromDate ?? null, to: toDate ?? null, rows: report.eventReports.length }
    });
    return new Response(lines.join("\n"), {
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
