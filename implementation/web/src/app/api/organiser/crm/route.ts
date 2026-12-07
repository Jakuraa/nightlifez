import { NextResponse } from "next/server";
import { hasPermission, type AttendeeSegmentKey } from "@nightlifez/shared";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest, recordAuditLog } from "@/lib/authStore";
import { getOrganizerCrmProfiles, recordCommunicationConsent } from "@/lib/crmCommsService";
import { csvRow } from "@/lib/csv";

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  const { searchParams } = new URL(request.url);
  const organizationId = searchParams.get("organizationId")?.trim() ?? "";
  const eventId = searchParams.get("eventId")?.trim() || undefined;
  const segment = (searchParams.get("segment")?.trim() || undefined) as AttendeeSegmentKey | undefined;
  const includeRaw = searchParams.get("exportCsv") === "1";

  if (!organizationId) {
    return NextResponse.json({ error: "organizationId is required." }, { status: 400 });
  }
  const auth = assertAuthorized(session, "org:crm:read", { organizationId, eventId });
  if (!auth.ok) return auth.response;

  const canExport = hasPermission(session.assignments, "org:crm:export", { organizationId });
  if (includeRaw && !canExport) {
    return NextResponse.json({ error: "Forbidden: missing org:crm:export permission." }, { status: 403 });
  }

  const data = await getOrganizerCrmProfiles({
    organizationId,
    eventId,
    segment,
    includeRawPii: includeRaw && canExport
  });

  if (includeRaw) {
    const csvLines = [
      csvRow(["Name", "Email", "Phone", "PaidBookings", "Tickets", "Attended", "LifetimeSpendInr", "Segments", "MarketingConsent"]),
      ...data.profiles.map((p) =>
        csvRow([
          p.fullName,
          p.rawEmail ?? p.maskedEmail,
          p.rawPhone ?? p.maskedPhone ?? "",
          p.paidBookings,
          p.totalTickets,
          p.attendedTickets,
          p.lifetimeSpendInr,
          p.segments.join("|"),
          p.marketingConsent
        ])
      )
    ];
    await recordAuditLog({
      actorUserId: session.user.id,
      actorEmail: session.user.email ?? "",
      actorRole: auth.role,
      action: "CRM_LEGACY_EXPORTED",
      targetType: "organization",
      targetId: organizationId,
      afterJson: { organizationId, eventId: eventId ?? null, segment: segment ?? null, rows: data.profiles.length }
    });
    return new NextResponse(csvLines.join("\n"), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="nightlifez-crm-${organizationId}.csv"`,
        "Cache-Control": "no-store"
      }
    });
  }

  return NextResponse.json(data);
}

export async function POST(request: Request) {
  const session = await getSessionFromRequest(request);
  if (!session.user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  try {
    const body = await request.json();
    const organizationId = typeof body?.organizationId === "string" ? body.organizationId.trim() : "";
    if (!organizationId) {
      return NextResponse.json({ error: "organizationId is required." }, { status: 400 });
    }
    const auth = assertAuthorized(session, "org:comms:send", { organizationId });
    if (!auth.ok) return auth.response;

    const consent = await recordCommunicationConsent(body, {
      id: session.user.id,
      email: session.user.email,
      role: session.roles[0] ?? "organiser_owner"
    });
    return NextResponse.json({ consent }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not record communication consent" },
      { status: 400 }
    );
  }
}
