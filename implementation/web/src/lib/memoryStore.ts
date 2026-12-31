import {
  DISCOVERY_CATEGORIES,
  INDIA_LOCATIONS_CATALOG,
  SEED_EVENTS,
  SEED_FEATURE_FLAGS,
  SEED_NOTIFICATIONS,
  SEED_ORGANIZATIONS,
  SEED_SUPPORT_CASES,
  SEED_VENUES,
  SYNTHETIC_QA_IDENTITIES,
  type AuditLogEntry,
  type BookingAttendeeRecord,
  type BookingQuestion,
  type BookingRecord,
  type CampaignAsset,
  type City,
  type CommunicationConsentRecord,
  type CommunicationOutboxRecord,
  type CommunicationTemplateRecord,
  type CreatorApplication,
  type EventRsvpRecord,
  type FeatureFlag,
  type InventoryHold,
  type LedgerEntry,
  type MarketingCampaign,
  type MembershipAccessLink,
  type MembershipPlan,
  type MembershipRecord,
  type Organization,
  type OrganiserPaymentProfile,
  type OtpPurpose,
  type PaymentOrderRecord,
  type PlatformNotification,
  type Promoter,
  type PromoterCommissionRecord,
  type PromoterPayout,
  type PulseEvent,
  type ReferralAttributionRecord,
  type ReferralLink,
  type ReferralTouchpoint,
  type RefundRequest,
  type RoleAssignmentRecord,
  type SavedItem,
  type SettlementBatch,
  type StaffInvitation,
  type SupportCase,
  type TicketPass,
  type TicketScanLog,
  type TripBookingRecord,
  type TripListing,
  type UserAccount,
  type Venue
} from "@nightlifez/shared";
import { hashPassword } from "./auth.ts";

export interface MemoryUserRecord extends UserAccount {
  passwordHash: string | null;
}

export interface MemoryOtpChallengeRecord {
  id: string;
  phone: string;
  otpHash: string;
  purpose: OtpPurpose;
  attempts: number;
  maxAttempts: number;
  resendCount: number;
  lastSentAt: string;
  expiresAt: string;
  consumedAt: string | null;
  createdIp: string | null;
  createdAt: string;
}

export interface MemorySessionRecord {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  createdAt: string;
}

export interface MemoryStore {
  cities: City[];
  categories: { key: string; label: string; color: string; isActive: boolean }[];
  organizations: Organization[];
  organiserPaymentProfiles: OrganiserPaymentProfile[];
  venues: Venue[];
  events: PulseEvent[];
  users: MemoryUserRecord[];
  sessions: MemorySessionRecord[];
  otpChallenges: MemoryOtpChallengeRecord[];
  roleAssignments: RoleAssignmentRecord[];
  staffInvitations: StaffInvitation[];
  holds: InventoryHold[];
  bookings: BookingRecord[];
  bookingQuestions: BookingQuestion[];
  bookingAttendees: BookingAttendeeRecord[];
  idempotencyIndex: Map<string, string>;
  tickets: TicketPass[];
  scanLogs: TicketScanLog[];
  refunds: RefundRequest[];
  ledger: LedgerEntry[];
  settlements: SettlementBatch[];
  supportCases: SupportCase[];
  notifications: PlatformNotification[];
  featureFlags: FeatureFlag[];
  savedItems: SavedItem[];
  orgFollows: { userId: string; organizationId: string; createdAt: string }[];
  userFollows: { followerId: string; followingId: string; createdAt: string }[];
  userBios: Map<string, string>;
  eventChatMessages: { id: string; eventId: string; userId: string; authorName: string; authorRole: string; body: string; createdAt: string }[];
  eventPolls: { id: string; eventId: string; createdBy: string; authorName: string; question: string; options: string[]; createdAt: string }[];
  eventPollVotes: { pollId: string; userId: string; optionIndex: number; createdAt: string }[];
  plusOneInvites: { id: string; token: string; eventId: string; eventSlug: string; inviterUserId: string; inviterName: string; guestNote: string | null; status: "OPEN" | "CLAIMED" | "REVOKED"; claimedByUserId: string | null; claimedAt: string | null; expiresAt: string; createdAt: string }[];
  auditLogs: AuditLogEntry[];
  promoters: Promoter[];
  promoterPayouts: PromoterPayout[];
  campaigns: MarketingCampaign[];
  referralLinks: ReferralLink[];
  referralTouchpoints: ReferralTouchpoint[];
  referralAttributions: ReferralAttributionRecord[];
  promoterCommissions: PromoterCommissionRecord[];
  promoterCommissionReversals: { commissionId: string; refundKey: string; deltaInr: number; createdAt: string }[];
  campaignAssets: CampaignAsset[];
  communicationConsents: CommunicationConsentRecord[];
  communicationTemplates: CommunicationTemplateRecord[];
  communicationOutbox: CommunicationOutboxRecord[];
  trips: TripListing[];
  tripBookings: TripBookingRecord[];
  membershipPlans: MembershipPlan[];
  membershipAccessLinks: MembershipAccessLink[];
  memberships: MembershipRecord[];
  eventRsvps: EventRsvpRecord[];
  paymentOrders: PaymentOrderRecord[];
  webhookEvents: { id: string; provider: string; eventId: string; eventType: string; signatureValid: boolean; payloadHash: string; status: string; createdAt: string; refundKey?: string | null }[];
  creatorApplications: CreatorApplication[];
  promoterEventAssignments: { id: string; promoterId: string; organizationId: string; eventId: string; commissionMode: string; commissionPercent: number; commissionFlatInr: number; maxRedemptions: number | null; status: "ACTIVE" | "REMOVED"; createdAt: string; removedAt: string | null }[];
  opsEvents: { id: string; category: string; severity: string; message: string; metadata: Record<string, unknown>; createdAt: string }[];
}

declare global {
  var __nightlifezMemoryStore: MemoryStore | undefined;
}

function createInitialStore(): MemoryStore {
  const demoPassword = process.env.NIGHTLIFEZ_SANDBOX_DEMO_PASSWORD || "NightlifezDemo#2026";
  const defaultHash = hashPassword(demoPassword);

  const users: MemoryUserRecord[] = SYNTHETIC_QA_IDENTITIES.map((qa) => ({
    id: qa.id,
    email: qa.email,
    passwordHash: defaultHash,
    fullName: qa.fullName,
    phone: qa.phone,
    phoneVerifiedAt: "2026-11-26T00:00:00Z",
    preferredCitySlug: qa.preferredCitySlug,
    favoriteCategories: [...qa.favoriteCategories],
    status: "ACTIVE",
    createdAt: "2026-11-26T00:00:00Z"
  }));

  const roleAssignments: RoleAssignmentRecord[] = SYNTHETIC_QA_IDENTITIES.flatMap((qa) =>
    qa.roles.map((r) => ({
      id: r.id,
      userId: qa.id,
      role: r.role,
      organizationId: r.organizationId,
      venueSlug: r.venueSlug,
      eventId: r.eventId,
      grantedBy: "usr-super-admin",
      createdAt: "2026-11-26T00:00:00Z"
    }))
  );

  const events = structuredClone(SEED_EVENTS).map((evt) => ({
    ...evt,
    organizationId:
      evt.organizerName === "Harbor Collective"
        ? "org-harbor-collective"
        : "org-nightlifez-originals",
    lifecycleStatus: "PUBLISHED" as const,
    visibility: "PUBLIC" as const,
    approvalRequired: false,
    clonedFromEventId: null
  }));

  const venues = structuredClone(SEED_VENUES).map((v) => ({
    ...v,
    organizationId:
      v.citySlug === "mumbai" ? "org-harbor-collective" : "org-nightlifez-originals",
    approvalStatus: "APPROVED" as const,
    capacityTotal: v.sections.reduce((sum, s) => sum + (s.capacity ?? 250), 0)
  }));

  return {
    cities: structuredClone(INDIA_LOCATIONS_CATALOG),
    categories: DISCOVERY_CATEGORIES.map((c) => ({
      key: c.key,
      label: c.label,
      color: c.color,
      isActive: true
    })),
    organizations: structuredClone(SEED_ORGANIZATIONS),
    organiserPaymentProfiles: [],
    venues,
    events,
    users,
    sessions: [],
    otpChallenges: [],
    roleAssignments,
    staffInvitations: [],
    holds: [],
    bookings: [],
    bookingQuestions: [],
    bookingAttendees: [],
    idempotencyIndex: new Map(),
    tickets: [],
    scanLogs: [],
    refunds: [],
    ledger: [],
    settlements: [],
    supportCases: structuredClone(SEED_SUPPORT_CASES),
    notifications: structuredClone(SEED_NOTIFICATIONS),
    featureFlags: structuredClone(SEED_FEATURE_FLAGS),
    savedItems: [],
    orgFollows: [],
    userFollows: [],
    userBios: new Map(),
    eventChatMessages: [],
    eventPolls: [],
    eventPollVotes: [],
    plusOneInvites: [],
    auditLogs: [],
    promoters: [],
    promoterPayouts: [],
    campaigns: [],
    referralLinks: [],
    referralTouchpoints: [],
    referralAttributions: [],
    promoterCommissions: [],
    promoterCommissionReversals: [],
    campaignAssets: [],
    communicationConsents: [],
    communicationTemplates: [],
    communicationOutbox: [],
    trips: [],
    tripBookings: [],
    membershipPlans: [],
    membershipAccessLinks: [],
    memberships: [],
    eventRsvps: [],
    paymentOrders: [],
    webhookEvents: [],
    creatorApplications: [],
    promoterEventAssignments: [],
    opsEvents: []
  };
}

export function getMemoryStore(): MemoryStore {
  if (!globalThis.__nightlifezMemoryStore) {
    globalThis.__nightlifezMemoryStore = createInitialStore();
  }
  return globalThis.__nightlifezMemoryStore;
}
