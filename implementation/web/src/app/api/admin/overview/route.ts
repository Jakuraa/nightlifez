import { NextResponse } from "next/server";
import { hasPermission } from "@nightlifez/shared";
import { gate } from "@/lib/admin/access";
import { listAuditLogs, listUsersWithRoles } from "@/lib/authStore";
import {
  getOrganizationFinanceSummary,
  getPlatformKpis,
  listFeatureFlags,
  listLedgerEntries,
  listPlatformNotifications,
  listOrganizations,
  listSettlements,
  listSupportCases
} from "@/lib/operationsStore";
import { listBookings, listCitiesAndEvents, listRefundRequests, listVenues } from "@/lib/repository";

export async function GET(request: Request) {
  const g = await gate(request, { on: ["team", "settings"], or: "platform:kpi:read" });
  if ("response" in g) return g.response;
  const { session, access } = g, sees = (t: "team" | "settings" | "organisers" | "events" | "money") => Boolean(access.can[t]);

  const canUsers = sees("team") ||
    hasPermission(session.assignments, "platform:users:manage") ||
    hasPermission(session.assignments, "platform:roles:manage");
  const canBookings = access.boss ||
    hasPermission(session.assignments, "platform:bookings:support") ||
    hasPermission(session.assignments, "platform:refunds:operate");
  const canRefunds = sees("settings") ||
    hasPermission(session.assignments, "platform:refunds:operate") ||
    hasPermission(session.assignments, "platform:bookings:support");
  const canLedger = access.boss || hasPermission(session.assignments, "platform:ledger:read");
  const canSettlements =
    hasPermission(session.assignments, "platform:settlements:operate") || canLedger;
  const canSupport = sees("settings") || hasPermission(session.assignments, "platform:support:manage");
  const canFlags = sees("settings") || hasPermission(session.assignments, "platform:flags:manage");
  const canAudit = sees("settings") || hasPermission(session.assignments, "platform:audit:read");
  const canOrgsVenuesEvents = access.boss ||
    hasPermission(session.assignments, "platform:events:moderate") ||
    hasPermission(session.assignments, "platform:orgs:approve") ||
    hasPermission(session.assignments, "platform:venues:approve") ||
    canSettlements ||
    canUsers;

  const [
    kpis,
    citiesEvents,
    organizations,
    venues,
    usersData,
    rawBookings,
    refunds,
    ledger,
    settlements,
    supportCases,
    featureFlags,
    notifications,
    auditLogs
  ] = await Promise.all([
    getPlatformKpis(),
    canOrgsVenuesEvents ? listCitiesAndEvents({}, { includeNonPublished: true }) : Promise.resolve({ cities: [], events: [] }),
    canOrgsVenuesEvents ? listOrganizations() : Promise.resolve([]),
    canOrgsVenuesEvents ? listVenues() : Promise.resolve([]),
    canUsers ? listUsersWithRoles() : Promise.resolve({ users: [] }),
    canBookings ? listBookings() : Promise.resolve([]),
    canRefunds ? listRefundRequests() : Promise.resolve([]),
    canLedger ? listLedgerEntries() : Promise.resolve([]),
    canSettlements ? listSettlements() : Promise.resolve([]),
    canSupport ? listSupportCases() : Promise.resolve([]),
    canFlags ? listFeatureFlags() : Promise.resolve([]),
    listPlatformNotifications(),
    canAudit ? listAuditLogs(80) : Promise.resolve([])
  ]);

  const financeSummaries = canSettlements
    ? await Promise.all(organizations.map((o) => getOrganizationFinanceSummary(o.id)))
    : [];

  const bookings = rawBookings.map(({ approvalToken: _redacted, ...rest }) => rest);

  return NextResponse.json(g.show({
    kpis,
    cities: citiesEvents.cities,
    events: citiesEvents.events,
    organizations,
    venues,
    users: usersData.users,
    bookings,
    refunds,
    ledger,
    settlements,
    financeSummaries,
    supportCases,
    featureFlags,
    notifications,
    auditLogs
  }), { headers: { "Cache-Control": "no-store" } });
}
