import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { listRecentScans, lookupEventTickets } from "@/lib/operationsStore";
import { getEventDetail } from "@/lib/repository";
import { listEventRsvps } from "@/lib/rsvpService";

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  const { searchParams } = new URL(request.url);
  const eventId = searchParams.get("eventId") ?? "";
  const q = searchParams.get("q") ?? undefined;

  const detail = await getEventDetail(eventId, { includeNonPublished: true });
  if (!detail) {
    return NextResponse.json({ error: "Event not found." }, { status: 404 });
  }

  const auth = assertAuthorized(session, "staff:tickets:lookup", {
    eventId: detail.event.id,
    organizationId: detail.event.organizationId ?? undefined,
    venueSlug: detail.event.venueSlug
  });
  if (!auth.ok) return auth.response;

  const [tickets, scans, rsvps] = await Promise.all([
    lookupEventTickets(detail.event.id, q),
    listRecentScans(detail.event.id),
    listEventRsvps({ eventId: detail.event.id })
  ]);

  const needle = q?.trim().toLowerCase() ?? "";
  const matchedRsvps = rsvps
    .filter(
      (r) =>
        !needle ||
        r.passCode.toLowerCase().includes(needle) ||
        r.referenceCode.toLowerCase().includes(needle) ||
        (r.guestName ?? "").toLowerCase().includes(needle) ||
        r.phone.toLowerCase().includes(needle)
    )
    .slice(0, 20)
    .map((r) => ({
      id: r.id,
      bookingId: r.referenceCode,
      eventId: r.eventId,
      tierId: "rsvp",
      tierName: `Free RSVP (${r.guestCount} guest${r.guestCount > 1 ? "s" : ""})`,
      holderName: r.guestName || r.phone,
      holderEmail: r.guestEmail || "",
      ticketCode: r.passCode,
      qrToken: r.qrToken,
      seatLabel: null,
      status: r.status === "CHECKED_IN" ? ("USED" as const) : r.status === "CANCELLED" ? ("CANCELLED" as const) : ("VALID" as const),
      checkedInAt: r.checkedInAt,
      checkedInBy: r.checkedInBy
    }));

  return NextResponse.json({ tickets: [...tickets, ...matchedRsvps], scans });
}
