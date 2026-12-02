import { NextResponse } from "next/server";
import { hasPermission } from "@nightlifez/shared";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import { listRecentScans, listStaffAssignedEvents } from "@/lib/operationsStore";
import { listTickets } from "@/lib/repository";
import { listEventRsvps } from "@/lib/rsvpService";

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  const auth = assertAuthorized(session, "staff:events:read");
  if (!auth.ok) return auth.response;

  const events = await listStaffAssignedEvents(session.assignments);
  const eventIds = new Set(events.map((e) => e.id));
  const [scans, allTickets, allRsvps] = await Promise.all([
    listRecentScans(),
    listTickets({}),
    listEventRsvps({})
  ]);

  const attendanceByEvent: Record<
    string,
    {
      totalTickets: number;
      checkedInTickets: number;
      confirmedRsvps: number;
      checkedInRsvps: number;
      remainingToCheckIn: number;
    }
  > = {};

  for (const evt of events) {
    const evtTickets = allTickets.filter(
      (t) => t.eventId === evt.id && t.status !== "CANCELLED" && t.status !== "REVOKED"
    );
    const checkedInTickets = evtTickets.filter((t) => t.status === "USED").length;
    const evtRsvps = allRsvps.filter(
      (r) => r.eventId === evt.id && (r.status === "CONFIRMED" || r.status === "CHECKED_IN")
    );
    const confirmedRsvps = evtRsvps.length;
    const checkedInRsvps = evtRsvps.filter((r) => r.status === "CHECKED_IN").length;
    attendanceByEvent[evt.id] = {
      totalTickets: evtTickets.length,
      checkedInTickets,
      confirmedRsvps,
      checkedInRsvps,
      remainingToCheckIn:
        Math.max(0, evtTickets.length - checkedInTickets) +
        Math.max(0, confirmedRsvps - checkedInRsvps)
    };
  }

  return NextResponse.json({
    events,
    recentScans: scans.filter((s) => eventIds.has(s.eventId)),
    canBoxOfficeSell: hasPermission(session.assignments, "staff:boxoffice:sell"),
    attendanceByEvent
  });
}
