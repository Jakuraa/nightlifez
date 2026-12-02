import {
  hasPermission,
  isPlatformRole,
  type AppRole,
  type RoleAssignmentRecord
} from "@nightlifez/shared";

export interface AndroidRoleEntryPoint {
  key: string;
  label: string;
  description: string;
  route: "/(tabs)" | "/bookings" | "/partner" | "/staff";
  roleGroup: "ATTENDEE" | "ORGANISER" | "PROMOTER" | "VENUE" | "STAFF";
}

export function resolveAndroidRoleEntryPoints(
  assignments: readonly RoleAssignmentRecord[],
  roles: readonly AppRole[]
): {
  entries: AndroidRoleEntryPoint[];
  hasWebOnlyPlatformRole: boolean;
} {
  const entries: AndroidRoleEntryPoint[] = [
    {
      key: "attendee-discover",
      label: "Discover Events",
      description: "Browse live concerts, parties, and venues across India",
      route: "/(tabs)",
      roleGroup: "ATTENDEE"
    },
    {
      key: "attendee-wallet",
      label: "Ticket Wallet",
      description: "View confirmed QR passes, refunds, and cancellations",
      route: "/bookings",
      roleGroup: "ATTENDEE"
    }
  ];

  const hasWebOnlyPlatformRole = roles.some((r) => isPlatformRole(r));

  if (
    hasPermission(assignments, "org:read") ||
    roles.includes("organiser_owner") ||
    roles.includes("organiser_admin") ||
    roles.includes("event_manager")
  ) {
    entries.push({
      key: "organiser-workspace",
      label: roles.includes("event_manager") ? "Event Manager Workspace" : "Organizer Operations",
      description: "Monitor live bookings, guest approvals, UPI payments, and event inventory",
      route: "/partner",
      roleGroup: "ORGANISER"
    });
  }

  if (hasPermission(assignments, "promoter:portal:read") || roles.includes("promoter_partner")) {
    entries.push({
      key: "promoter-workspace",
      label: "Promoter Partner Hub",
      description: "Track referral links, commissions, and payout status",
      route: "/partner",
      roleGroup: "PROMOTER"
    });
  }

  if (hasPermission(assignments, "venue:read") || roles.includes("venue_manager")) {
    entries.push({
      key: "venue-workspace",
      label: "Venue Manager Portal",
      description: "Inspect venue sections, capacity, and upcoming event calendar",
      route: "/partner",
      roleGroup: "VENUE"
    });
  }

  if (
    hasPermission(assignments, "staff:events:read") ||
    hasPermission(assignments, "staff:boxoffice:sell") ||
    roles.includes("box_office") ||
    roles.includes("checkin_staff")
  ) {
    entries.push({
      key: "staff-workspace",
      label: roles.includes("box_office") ? "Box Office & Gate Scanner" : "Gate Check-In Scanner",
      description: "Scan QR passes, look up attendees, and issue walk-in box-office passes",
      route: "/staff",
      roleGroup: "STAFF"
    });
  }

  return { entries, hasWebOnlyPlatformRole };
}
