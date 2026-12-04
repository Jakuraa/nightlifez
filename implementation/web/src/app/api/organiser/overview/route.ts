import { NextResponse } from "next/server";
import { hasPermission } from "@nightlifez/shared";
import { assertAuthorized } from "@/lib/auth";
import { getSessionFromRequest } from "@/lib/authStore";
import {
  getOrganizationFinanceSummary,
  listLedgerEntries,
  listOrganizations,
  listSettlements,
  listStaffInvitations
} from "@/lib/operationsStore";
import { expireStaleUpiBookings } from "@/lib/organiserPaymentService";
import { expireStaleHolds, listBookings, listCitiesAndEvents, listRefundRequests, listVenues } from "@/lib/repository";

export async function GET(request: Request) {
  const session = await getSessionFromRequest(request);
  const auth = assertAuthorized(session, "org:read");
  if (!auth.ok) return auth.response;

  await expireStaleHolds();
  await expireStaleUpiBookings();

  const isPlatform = hasPermission(session.assignments, "platform:kpi:read");
  const allOrgs = await listOrganizations();
  const permittedOrgs = isPlatform
    ? allOrgs
    : allOrgs.filter((o) =>
        hasPermission(session.assignments, "org:read", { organizationId: o.id })
      );
  const orgIds = new Set(permittedOrgs.map((o) => o.id));
  const orgIdList = [...orgIds];

  const [{ cities, events }, allVenues, allBookings, allRefunds, invites, ledger, settlements] =
    await Promise.all([
      listCitiesAndEvents({}, { includeNonPublished: true }),
      listVenues(),
      orgIdList.length > 0 ? listBookings({ organizationIds: orgIdList, limit: 1000 }) : Promise.resolve([]),
      listRefundRequests(),
      listStaffInvitations(),
      listLedgerEntries(),
      listSettlements()
    ]);

  const venues = allVenues.filter((v) => !v.organizationId || orgIds.has(v.organizationId) || isPlatform);

  const orgEvents = isPlatform
    ? events.filter((e) => e.organizationId && orgIds.has(e.organizationId))
    : events.filter(
        (e) =>
          e.organizationId &&
          orgIds.has(e.organizationId) &&
          hasPermission(session.assignments, "org:read", {
            organizationId: e.organizationId,
            eventId: e.id
          })
      );
  const permittedEventIds = new Set(orgEvents.map((e) => e.id));
  const orgBookings = allBookings.filter(
    (b) => b.organizationId && orgIds.has(b.organizationId) && (isPlatform || permittedEventIds.has(b.eventId))
  );
  const orgRefunds = allRefunds.filter(
    (r) =>
      r.organizationId &&
      orgIds.has(r.organizationId) &&
      (isPlatform ||
        hasPermission(session.assignments, "org:refunds:decide", {
          organizationId: r.organizationId
        }))
  );
  const orgInvites = invites.filter(
    (i) =>
      i.organizationId &&
      orgIds.has(i.organizationId) &&
      (isPlatform ||
        hasPermission(session.assignments, "org:staff:invite", {
          organizationId: i.organizationId
        }))
  );
  const orgLedger = ledger.filter(
    (l) =>
      l.organizationId &&
      orgIds.has(l.organizationId) &&
      (isPlatform ||
        hasPermission(session.assignments, "org:settlements:read", {
          organizationId: l.organizationId
        }) ||
        hasPermission(session.assignments, "org:payments:manage", {
          organizationId: l.organizationId
        }))
  );
  const orgSettlements = settlements.filter(
    (s) =>
      orgIds.has(s.organizationId) &&
      (isPlatform ||
        hasPermission(session.assignments, "org:settlements:read", {
          organizationId: s.organizationId
        }))
  );
  const financeOrgIds = permittedOrgs
    .filter(
      (o) =>
        isPlatform ||
        hasPermission(session.assignments, "org:settlements:read", { organizationId: o.id }) ||
        hasPermission(session.assignments, "org:payments:manage", { organizationId: o.id })
    )
    .map((o) => o.id);
  const financeSummaries = await Promise.all(financeOrgIds.map((id) => getOrganizationFinanceSummary(id)));

  return NextResponse.json({
    organizations: permittedOrgs,
    events: orgEvents,
    venues,
    cities,
    bookings: orgBookings,
    refunds: orgRefunds,
    invitations: orgInvites,
    ledger: orgLedger,
    settlements: orgSettlements,
    financeSummaries
  });
}
