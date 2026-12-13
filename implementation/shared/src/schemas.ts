import { z } from "zod";
import { ALL_ROLES } from "./roles.ts";
import { UPI_VPA_REGEX, sanitizeUpiPayeeName } from "./upi.ts";

export const eventQuerySchema = z.object({
  city: z.string().trim().min(1).max(120).optional(),
  category: z
    .enum([
      "all",
      "concerts",
      "festivals",
      "comedy",
      "nightlife",
      "parties",
      "music",
      "sports",
      "workshops",
      "meetups",
      "experiences"
    ])
    .optional(),
  q: z.string().trim().max(120).optional(),
  dateWindow: z.enum(["all", "today", "tomorrow", "weekend"]).optional(),
  maxPriceInr: z.number().int().positive().optional(),
  maxDistanceKm: z.number().positive().optional(),
  sort: z.enum(["featured", "price_asc", "price_desc", "date_asc"]).optional()
});

export const bookingItemInputSchema = z.object({
  tierId: z.string().trim().min(1),
  quantity: z.number().int().min(1).max(10),
  seatLabels: z.array(z.string().trim().min(1).max(16)).max(10).optional()
});

export const attendeeAnswerValueSchema = z.union([
  z.string().max(1000),
  z.number(),
  z.boolean(),
  z.array(z.string().max(200)).max(20)
]);

export const bookingAttendeeInputSchema = z.object({
  tierId: z.string().trim().min(1),
  fullName: z.string().trim().max(80).optional().default("Guest"),
  email: z.union([z.string().trim().email().max(120), z.literal("")]).optional().default(""),
  phone: z.string().trim().max(24).optional().nullable(),
  answers: z.record(z.string(), attendeeAnswerValueSchema).default({})
});

export const createBookingSchema = z.object({
  eventSlug: z.string().trim().min(1),
  attendeeName: z.string().trim().max(80).optional().default("Verified Guest"),
  attendeeEmail: z.union([z.string().trim().email().max(120), z.literal("")]).optional().default(""),
  attendeePhone: z.string().trim().max(24).optional().nullable(),
  offerCode: z.string().trim().max(40).optional().nullable(),
  sessionId: z.string().trim().max(60).optional().nullable(),
  holdId: z.string().trim().max(60).optional().nullable(),
  idempotencyKey: z.string().trim().min(4).max(80).optional().nullable(),
  referralCode: z.string().trim().max(40).optional().nullable(),
  campaignId: z.string().trim().max(60).optional().nullable(),
  placementId: z.string().trim().max(60).optional().nullable(),
  utmSource: z.string().trim().max(80).optional().nullable(),
  utmMedium: z.string().trim().max(80).optional().nullable(),
  utmCampaign: z.string().trim().max(80).optional().nullable(),
  visitorToken: z.string().trim().max(120).optional().nullable(),
  simulatePaymentOutcome: z.enum(["CONFIRMED", "FAILED"]).optional(),
  paymentChannel: z.enum(["DEMO_SANDBOX", "ORGANISER_UPI"]).optional(),
  items: z.array(bookingItemInputSchema).min(1).max(6),
  attendees: z.array(bookingAttendeeInputSchema).max(10).optional()
});

export const signUpSchema = z.object({
  email: z.string().trim().email().max(120),
  password: z.string().min(8).max(128),
  fullName: z.string().trim().min(2).max(80),
  phone: z.string().trim().max(24).optional().nullable(),
  preferredCitySlug: z.string().trim().min(1).max(60).optional(),
  favoriteCategories: z.array(z.string().trim().max(32)).max(12).optional()
});

export const signInSchema = z.object({
  email: z.string().trim().email().max(120),
  password: z.string().min(1).max(128)
});

export const otpRequestSchema = z.object({
  phone: z.string().trim().min(6).max(24),
  countryCode: z.string().trim().min(2).max(6).default("+91"),
  purpose: z.enum(["LOGIN", "SIGNUP", "VERIFY"]).default("LOGIN")
});

export const otpResendSchema = z.object({
  challengeId: z.string().trim().min(6).max(80)
});

export const otpVerifySchema = z.object({
  challengeId: z.string().trim().min(6).max(80),
  code: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit verification code."),
  fullName: z.string().trim().min(2).max(80).optional(),
  email: z.string().trim().email().max(120).optional().nullable(),
  preferredCitySlug: z.string().trim().min(1).max(60).optional()
});

export const profileUpdateSchema = z.object({
  fullName: z.string().trim().min(2).max(80).optional(),
  email: z.string().trim().email().max(120).optional().nullable(),
  phone: z.string().trim().max(24).optional().nullable(),
  preferredCitySlug: z.string().trim().min(1).max(60).optional(),
  favoriteCategories: z.array(z.string().trim().max(32)).max(12).optional()
});

export const createHoldSchema = z.object({
  eventSlug: z.string().trim().min(1),
  tierId: z.string().trim().min(1),
  quantity: z.number().int().min(1).max(10),
  seatLabels: z.array(z.string().trim().min(1).max(16)).max(10).optional()
});

export const createRefundRequestSchema = z.object({
  bookingId: z.string().trim().min(1),
  reason: z.string().trim().min(5).max(500)
});

export const decideRefundSchema = z.object({
  status: z.enum(["UNDER_REVIEW", "APPROVED", "REJECTED", "PROCESSED"]),
  resolutionNote: z.string().trim().max(500).optional()
});

export const createOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(100),
  legalName: z.string().trim().min(2).max(140),
  contactEmail: z.string().trim().email().max(120),
  citySlug: z.string().trim().min(1).max(60)
});

export const upsertEventSchema = z.object({
  id: z.string().trim().optional(),
  organizationId: z.string().trim().min(1),
  title: z.string().trim().min(3).max(140),
  category: z.enum([
    "concerts",
    "festivals",
    "comedy",
    "nightlife",
    "parties",
    "music",
    "sports",
    "workshops",
    "meetups",
    "experiences"
  ]),
  citySlug: z.string().trim().min(1).max(60),
  venueSlug: z.string().trim().min(1).max(80),
  startsAt: z.string().trim().min(1),
  endsAt: z.string().trim().min(1),
  dateLabel: z.string().trim().min(3).max(80),
  summary: z.string().trim().min(10).max(1200),
  ageLimit: z.string().trim().max(30).optional(),
  language: z.string().trim().max(40).optional(),
  durationLabel: z.string().trim().max(40).optional(),
  activePhase: z
    .enum(["UPCOMING", "EARLY_ACCESS", "PRE_SALE", "GENERAL_SALE", "FINAL_RELEASE", "SOLD_OUT"])
    .optional(),
  lifecycleStatus: z
    .enum(["DRAFT", "PENDING_APPROVAL", "PUBLISHED", "PAUSED", "CANCELLED"])
    .optional(),
  publishAt: z.string().trim().optional().nullable(),
  visibility: z.enum(["PUBLIC", "UNLISTED", "INVITE_ONLY"]).optional(),
  approvalRequired: z.boolean().optional(),
  goalTickets: z.number().int().min(1).max(500000).optional().nullable(),
  goalRevenueInr: z.number().int().min(0).max(500000000).optional().nullable(),
  maxCapacity: z.number().int().min(1).max(500000).optional().nullable(),
  rsvpEnabled: z.boolean().optional(),
  rsvpCapacity: z.number().int().min(1).max(500000).optional().nullable(),
  rsvpMaxGuests: z.number().int().min(1).max(10).optional(),
  tiers: z
    .array(
      z.object({
        id: z.string().trim().optional(),
        sectionId: z.string().trim().min(1),
        name: z.string().trim().min(2).max(80),
        description: z.string().trim().min(2).max(300),
        priceInr: z.number().int().min(0).max(500000),
        totalQuota: z.number().int().min(1).max(100000),
        maxPerOrder: z.number().int().min(1).max(10),
        salesPhase: z
          .enum([
            "UPCOMING",
            "EARLY_ACCESS",
            "PRE_SALE",
            "GENERAL_SALE",
            "FINAL_RELEASE",
            "SOLD_OUT"
          ])
          .optional()
      })
    )
    .min(1)
    .max(12)
});

export const upsertOfferSchema = z.object({
  eventId: z.string().trim().min(1),
  campaignId: z.string().trim().max(60).optional().nullable(),
  promoterId: z.string().trim().max(60).optional().nullable(),
  tierIds: z.array(z.string().trim().min(1)).max(20).optional(),
  maxRedemptions: z.number().int().min(1).max(1000000).optional().nullable(),
  perUserLimit: z.number().int().min(1).max(100).default(1),
  code: z.string().trim().min(3).max(24).toUpperCase(),
  title: z.string().trim().min(3).max(100),
  description: z.string().trim().min(3).max(250),
  kind: z.enum(["PERCENT_CAP", "FLAT", "BOGO_TIER"]),
  discountValue: z.number().int().min(1).max(100000),
  maxDiscountInr: z.number().int().min(1).max(100000).nullable().optional(),
  minOrderInr: z.number().int().min(0).max(500000),
  minQty: z.number().int().min(1).max(10),
  expiresAt: z.string().trim().min(1)
});

export const upsertCampaignSchema = z.object({
  id: z.string().trim().optional(),
  organizationId: z.string().trim().min(1),
  name: z.string().trim().min(3).max(120),
  description: z.string().trim().max(500).optional().nullable(),
  eventIds: z.array(z.string().trim().min(1)).min(1).max(50),
  attributionModel: z.enum(["FIRST_CLICK", "LAST_CLICK"]).default("LAST_CLICK"),
  attributionWindowDays: z.number().int().min(1).max(90).default(30),
  budgetInr: z.number().int().min(0).max(100000000).optional().nullable(),
  salesTargetInr: z.number().int().min(0).max(100000000).optional().nullable(),
  status: z.enum(["ACTIVE", "PAUSED", "ENDED"]).default("ACTIVE"),
  startsAt: z.string().trim().min(1),
  endsAt: z.string().trim().min(1),
  // R2.5 creator terms (all optional; a campaign without commissionMode keeps the legacy
  // promoter-level rule).
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9_-]{2,40}$/).optional().nullable(),
  commissionMode: z.enum(["FLAT", "PERCENTAGE"]).optional().nullable(),
  commissionValue: z.number().int().min(0).max(100000).optional().nullable(),
  discountMode: z.enum(["NONE", "FLAT", "PERCENT"]).default("NONE"),
  discountValue: z.number().int().min(0).max(100000).default(0),
  refundHoldHours: z.number().int().min(0).max(24 * 30).default(48),
  briefText: z.string().trim().max(4000).optional().nullable()
}).superRefine((v, ctx) => {
  if (v.commissionMode === "PERCENTAGE" && (v.commissionValue ?? 0) > 100) {
    ctx.addIssue({ code: "custom", path: ["commissionValue"], message: "Percentage commission cannot exceed 100." });
  }
  if (v.commissionMode && (v.commissionValue === null || v.commissionValue === undefined)) {
    ctx.addIssue({ code: "custom", path: ["commissionValue"], message: "Set a commission value." });
  }
  if (v.discountMode === "PERCENT" && v.discountValue > 100) {
    ctx.addIssue({ code: "custom", path: ["discountValue"], message: "Percentage discount cannot exceed 100." });
  }
});

export const creatorInviteSchema = z.object({
  organizationId: z.string().trim().min(1),
  campaignId: z.string().trim().min(1),
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(10).max(24),
  handle: z.string().trim().min(3).max(30),
  commissionMode: z.enum(["FLAT", "PERCENTAGE"]).optional().nullable(),
  commissionValue: z.number().int().min(0).max(100000).optional().nullable()
});

export const campaignCreatorSchema = z.object({
  organizationId: z.string().trim().min(1),
  campaignId: z.string().trim().min(1),
  promoterId: z.string().trim().min(1),
  handle: z.string().trim().min(3).max(30).optional().nullable(),
  commissionMode: z.enum(["FLAT", "PERCENTAGE"]).optional().nullable(),
  commissionValue: z.number().int().min(0).max(100000).optional().nullable(),
  status: z.enum(["ACTIVE", "REMOVED"]).default("ACTIVE")
});

export const upsertPromoterSchema = z.object({
  id: z.string().trim().optional(),
  organizationId: z.string().trim().min(1),
  eventId: z.string().trim().optional().nullable(),
  userId: z.string().trim().optional().nullable(),
  promoterType: z
    .enum(["INDEPENDENT", "INFLUENCER", "AFFILIATE", "CAMPUS_AMBASSADOR", "VENUE_PARTNER", "AGENCY"])
    .default("INDEPENDENT"),
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(120),
  phone: z.string().trim().max(24).optional().nullable(),
  handle: z.string().trim().max(64).optional().nullable(),
  referralCode: z.string().trim().min(3).max(32),
  commissionMode: z.enum(["PERCENTAGE", "FLAT", "HYBRID"]).default("PERCENTAGE"),
  commissionPercent: z.number().int().min(0).max(100).default(10),
  commissionFlatInr: z.number().int().min(0).max(100000).default(0),
  tierRates: z
    .array(
      z.object({
        tierId: z.string().trim().min(1),
        commissionPercent: z.number().int().min(0).max(100).optional(),
        commissionFlatInr: z.number().int().min(0).max(100000).optional()
      })
    )
    .max(20)
    .optional(),
  bonusRules: z
    .array(
      z.object({
        id: z.string().trim().min(1),
        label: z.string().trim().min(2).max(80),
        minBookings: z.number().int().min(1).max(100000),
        minCheckedInTickets: z.number().int().min(0).max(100000).optional(),
        bonusInr: z.number().int().min(1).max(1000000)
      })
    )
    .max(10)
    .optional(),
  minSalesTarget: z.number().int().min(0).max(100000).optional().nullable(),
  commissionCapInr: z.number().int().min(0).max(10000000).optional().nullable(),
  holdDays: z.number().int().min(0).max(90).default(7),
  status: z.enum(["INVITED", "ACTIVE", "SUSPENDED", "DEACTIVATED"]).default("ACTIVE"),
  agreementSummary: z.string().trim().max(1000).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable()
});

export const promoterPayoutSchema = z.object({
  organizationId: z.string().trim().min(1),
  promoterId: z.string().trim().min(1),
  amountInr: z.number().int().min(1).max(100000000),
  paymentRef: z.string().trim().min(3).max(80),
  idempotencyKey: z.string().trim().min(4).max(80).optional().nullable(),
  note: z.string().trim().max(300).optional().nullable(),
  upiId: z.string().trim().regex(/^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9.-]{1,64}$/).max(120).optional().nullable(),
  paidOn: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable()
});

export const createReferralLinkSchema = z.object({
  organizationId: z.string().trim().min(1),
  campaignId: z.string().trim().optional().nullable(),
  promoterId: z.string().trim().min(1),
  eventId: z.string().trim().min(1),
  vanitySlug: z
    .string()
    .trim()
    .min(3)
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/, "Vanity slug must be alphanumeric, dashes, or underscores.")
    .optional()
    .nullable(),
  placementId: z.string().trim().max(64).optional().nullable(),
  utmSource: z.string().trim().max(64).optional().nullable(),
  utmMedium: z.string().trim().max(64).optional().nullable(),
  utmCampaign: z.string().trim().max(64).optional().nullable()
});

export const trackTouchpointSchema = z.object({
  code: z.string().trim().min(2).max(64),
  eventId: z.string().trim().optional().nullable(),
  touchType: z.enum(["CLICK", "PAGE_VIEW", "CHECKOUT_START"]).default("CLICK"),
  placementId: z.string().trim().max(64).optional().nullable(),
  utmSource: z.string().trim().max(64).optional().nullable(),
  utmCampaign: z.string().trim().max(64).optional().nullable(),
  visitorToken: z.string().trim().max(120).optional().nullable()
});

export const createCampaignAssetSchema = z.object({
  organizationId: z.string().trim().min(1),
  campaignId: z.string().trim().optional().nullable(),
  eventId: z.string().trim().optional().nullable(),
  title: z.string().trim().min(2).max(120),
  assetType: z.enum(["IMAGE", "COPY", "VIDEO", "GUIDELINE"]).default("COPY"),
  url: z.string().trim().max(400).optional().nullable(),
  copyText: z.string().trim().max(1200).optional().nullable(),
  dimensions: z.string().trim().max(40).optional().nullable()
});

export const commsConsentSchema = z.object({
  organizationId: z.string().trim().min(1),
  phone: z.string().trim().min(6).max(24),
  email: z.string().trim().email().max(120).optional().nullable(),
  purpose: z.enum(["TRANSACTIONAL", "MARKETING"]).default("MARKETING"),
  status: z.enum(["OPTED_IN", "OPTED_OUT"]),
  source: z.string().trim().min(2).max(80).default("organizer_os"),
  noticeVersion: z.string().trim().max(32).default("DPDP-2026-v1")
});

export const upsertCommsTemplateSchema = z.object({
  organizationId: z.string().trim().min(1),
  name: z.string().trim().min(2).max(100),
  category: z.enum(["UTILITY", "MARKETING", "AUTHENTICATION"]).default("UTILITY"),
  language: z.string().trim().min(2).max(16).default("en_US"),
  bodyTemplate: z.string().trim().min(5).max(1000),
  variables: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
  approvalStatus: z.enum(["DRAFT", "PENDING_META", "APPROVED"]).default("DRAFT"),
  metaTemplateName: z
    .string()
    .trim()
    .regex(/^[a-z0-9_]{2,128}$/, "Meta template name must be lowercase alphanumeric/underscores.")
});

export const scheduleCommsSchema = z.object({
  organizationId: z.string().trim().min(1),
  eventId: z.string().trim().optional().nullable(),
  campaignId: z.string().trim().optional().nullable(),
  templateId: z.string().trim().optional().nullable(),
  purpose: z.enum(["TRANSACTIONAL", "MARKETING"]).default("TRANSACTIONAL"),
  segment: z
    .enum(["FIRST_TIME", "REPEAT", "VIP", "HIGH_VALUE", "INACTIVE", "CATEGORY", "UPCOMING", "CUSTOM"])
    .optional(),
  recipients: z
    .array(
      z.object({
        phone: z.string().trim().min(6).max(24),
        name: z.string().trim().min(1).max(80),
        variables: z.record(z.string(), z.string().max(240)).default({})
      })
    )
    .max(500)
    .optional(),
  renderedBody: z.string().trim().min(3).max(1000),
  scheduledFor: z.string().trim().optional().nullable(),
  timezone: z.string().trim().min(2).max(64).default("Asia/Kolkata"),
  idempotencyKey: z.string().trim().min(4).max(120).optional()
});

export const inviteStaffSchema = z.object({
  email: z.string().trim().email().max(120),
  role: z.enum(["organiser_admin", "event_manager", "venue_manager", "box_office", "checkin_staff"]),
  organizationId: z.string().trim().optional().nullable(),
  venueSlug: z.string().trim().optional().nullable(),
  eventId: z.string().trim().optional().nullable()
});

export const updateVenueSchema = z.object({
  slug: z.string().trim().min(1),
  headline: z.string().trim().min(3).max(140).optional(),
  summary: z.string().trim().min(10).max(800).optional(),
  openStatusLabel: z.string().trim().min(3).max(80).optional(),
  facilities: z.array(z.string().trim().min(1).max(60)).max(24).optional(),
  policies: z.array(z.string().trim().min(1).max(200)).max(20).optional(),
  sections: z
    .array(
      z.object({
        id: z.string().trim().min(1),
        name: z.string().trim().min(1).max(80),
        zoneLabel: z.string().trim().min(1).max(80),
        tierId: z.string().trim().min(1),
        x: z.number(),
        y: z.number(),
        width: z.number().positive(),
        height: z.number().positive(),
        color: z.string().trim().min(4).max(20),
        capacity: z.number().int().positive().optional()
      })
    )
    .optional()
});

export const verifyTicketScanSchema = z.object({
  eventId: z.string().trim().min(1),
  ticketCodeOrToken: z.string().trim().min(3).max(512),
  deviceId: z.string().trim().min(2).max(80).default("web-scanner"),
  clientScanId: z.string().trim().min(4).max(100).optional(),
  scanMode: z.enum(["ONLINE", "OFFLINE_SYNC"]).default("ONLINE"),
  scannedAt: z.string().optional()
});

export const offlineScanSyncSchema = z.object({
  eventId: z.string().trim().min(1),
  deviceId: z.string().trim().min(2).max(80),
  scans: z
    .array(
      z.object({
        clientScanId: z.string().trim().min(4).max(100),
        ticketCodeOrToken: z.string().trim().min(3).max(512),
        scannedAt: z.string().trim().min(1)
      })
    )
    .min(1)
    .max(200)
});

export const moderationActionSchema = z.object({
  targetType: z.enum(["event", "organization", "venue", "user"]),
  targetId: z.string().trim().min(1),
  decision: z.enum(["APPROVE", "REJECT", "SUSPEND", "PAUSE", "ACTIVATE"]),
  note: z.string().trim().max(500).optional()
});

export const assignRoleSchema = z.object({
  userId: z.string().trim().min(1),
  role: z.enum(ALL_ROLES),
  organizationId: z.string().trim().optional().nullable(),
  venueSlug: z.string().trim().optional().nullable(),
  eventId: z.string().trim().optional().nullable()
});

export const supportCaseCreateSchema = z.object({
  bookingId: z.string().trim().optional().nullable(),
  eventId: z.string().trim().optional().nullable(),
  subject: z.string().trim().min(4).max(160),
  category: z.enum(["BOOKING", "REFUND", "ACCESS", "DISPUTE", "TRUST_SAFETY"]),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).default("MEDIUM"),
  message: z.string().trim().min(5).max(1000)
});

export const supportCaseUpdateSchema = z.object({
  status: z.enum(["OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED"]).optional(),
  priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).optional(),
  note: z.string().trim().min(2).max(1000).optional()
});

export const featureFlagSchema = z.object({
  key: z.string().trim().min(2).max(60),
  enabled: z.boolean(),
  description: z.string().trim().max(240).optional()
});

export const settlementCreateSchema = z.object({
  organizationId: z.string().trim().min(1),
  periodLabel: z.string().trim().min(3).max(80)
});

export const broadcastNotificationSchema = z.object({
  audience: z.enum(["USER", "ORGANISER", "STAFF", "PLATFORM"]),
  title: z.string().trim().min(3).max(120),
  body: z.string().trim().min(5).max(600),
  kind: z.enum(["BOOKING", "REMINDER", "SYSTEM", "OPERATIONS"]).default("SYSTEM"),
  userId: z.string().trim().optional().nullable()
});

export type CreateBookingInput = z.infer<typeof createBookingSchema>;
export type EventQueryInput = z.infer<typeof eventQuerySchema>;
export type SignUpInput = z.infer<typeof signUpSchema>;
export type SignInInput = z.infer<typeof signInSchema>;

export const updateOrganizationStorefrontSchema = z.object({
  bioIntro: z.string().trim().max(500).optional().nullable(),
  coverArtworkUrl: z.string().trim().max(300).optional().nullable(),
  instagramHandle: z.string().trim().max(60).optional().nullable(),
  publicContactPhone: z.string().trim().max(30).optional().nullable(),
  publicContactEmail: z.string().trim().email().max(120).optional().nullable().or(z.literal("")),
  socialLinks: z
    .array(
      z.object({
        platform: z.string().trim().min(1).max(30),
        url: z.string().trim().url().max(300)
      })
    )
    .max(6)
    .optional(),
  promotedListingsEnabled: z.boolean().optional(),
  promotedEventSlugs: z.array(z.string().trim().min(1).max(120)).max(8).optional()
});

export const duplicateEventSchema = z.object({
  title: z.string().trim().min(3).max(140).optional(),
  startsAt: z.string().trim().min(1),
  endsAt: z.string().trim().min(1),
  dateLabel: z.string().trim().min(3).max(80),
  tierQuotas: z
    .array(
      z.object({
        sourceTierId: z.string().trim().min(1),
        totalQuota: z.number().int().min(1).max(100000)
      })
    )
    .optional()
});

export const bookingQuestionInputSchema = z.object({
  id: z.string().trim().optional(),
  label: z.string().trim().min(2).max(160),
  fieldType: z.enum(["SHORT_TEXT", "LONG_TEXT", "NUMBER", "DROPDOWN", "MULTI_CHOICE", "CHECKBOX"]),
  options: z.array(z.string().trim().min(1).max(80)).max(20).default([]),
  required: z.boolean().default(false),
  sortOrder: z.number().int().min(0).max(100).default(0)
});

export const upsertBookingQuestionsSchema = z.object({
  questions: z.array(bookingQuestionInputSchema).max(20)
});

export const decideApprovalSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  reason: z.string().trim().max(400).optional(),
  expiresInHours: z.number().int().min(1).max(168).default(24)
});

export const manualGuestSchema = z.object({
  eventId: z.string().trim().min(1),
  tierId: z.string().trim().min(1),
  fullName: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(120),
  phone: z.string().trim().max(24).optional().nullable(),
  guestType: z.enum(["WALK_IN_CASH", "VIP", "COMPLIMENTARY"]).default("WALK_IN_CASH"),
  answers: z.record(z.string(), attendeeAnswerValueSchema).default({})
});

export const csvImportGuestsSchema = z.object({
  csvText: z.string().trim().min(3).max(200000),
  defaultTierId: z.string().trim().optional(),
  defaultGuestType: z.enum(["WALK_IN_CASH", "VIP", "COMPLIMENTARY"]).default("COMPLIMENTARY")
});

export const upiVpaSchema = z
  .string()
  .trim()
  .regex(UPI_VPA_REGEX, "Enter a valid UPI ID (e.g. name@bank).");

export const upsertOrganiserPaymentProfileSchema = z
  .object({
    upiEnabled: z.boolean(),
    upiId: z.string().trim().max(98).optional().nullable(),
    payeeDisplayName: z.string().trim().max(80).optional().nullable(),
    paymentInstructions: z.string().trim().max(400).optional().nullable()
  })
  .superRefine((val, ctx) => {
    if (val.upiEnabled) {
      if (!val.upiId || !upiVpaSchema.safeParse(val.upiId).success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["upiId"],
          message: "Valid UPI ID (VPA) is required when Direct UPI is enabled."
        });
      }
      // Must survive UPI payee-name sanitisation (letters, digits, space, dot, hyphen)
      // with at least 2 letters/digits, or every UPI request for this organiser fails.
      if (
        !val.payeeDisplayName ||
        sanitizeUpiPayeeName(val.payeeDisplayName).replace(/[^A-Za-z0-9]/g, "").length < 2
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["payeeDisplayName"],
          message: "Payee display name (min 2 chars) is required when Direct UPI is enabled."
        });
      }
    } else if (val.upiId && val.upiId.trim().length > 0 && !upiVpaSchema.safeParse(val.upiId).success) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["upiId"],
        message: "Enter a valid UPI ID (e.g. name@bank)."
      });
    }
  });

export const submitUpiPaymentClaimSchema = z.object({
  claimedPaid: z.literal(true),
  transactionRef: z.string().trim().max(64).optional().nullable(),
  /** "Name on your UPI account" (required by the checkout route, optional for legacy callers). */
  payerName: z.string().trim().min(2).max(80).optional(),
  expectedAmountInr: z.number().int().nonnegative().optional(),
  claimToken: z.string().trim().min(10).max(512).optional()
});

export const verifyOrganiserPaymentSchema = z.object({
  decision: z.enum(["APPROVE", "REJECT"]),
  reason: z.string().trim().max(400).optional(),
  expectedAmountInr: z.number().int().nonnegative().optional(),
  /** Phase 1 inbox guards (optional on the legacy endpoint, enforced by the unified inbox). */
  expectedReferenceCode: z.string().trim().min(4).max(40).optional(),
  expectedUtr: z.string().trim().max(64).optional(),
  organiserUtr: z.string().trim().max(64).optional()
});

export const createRsvpSchema = z.object({
  eventSlug: z.string().trim().min(1),
  guestCount: z.number().int().min(1).max(10).default(1),
  guestName: z.string().trim().max(80).optional().nullable(),
  guestEmail: z.union([z.string().trim().email().max(120), z.literal("")]).optional().nullable()
});

export const creatorApplicationSchema = z.object({
  organizationId: z.string().trim().optional().nullable(),
  displayName: z.string().trim().min(2).max(100),
  email: z.union([z.string().trim().email().max(120), z.literal("")]).optional().nullable(),
  primaryPlatform: z.enum(["INSTAGRAM", "YOUTUBE", "OTHER"]),
  instagramUrl: z.string().trim().max(300).optional().nullable(),
  youtubeUrl: z.string().trim().max(300).optional().nullable(),
  otherUrls: z.array(z.string().trim().max(300)).max(5).optional().default([]),
  followerCount: z.number().int().min(0).max(500000000).default(0),
  avgViews: z.number().int().min(0).max(500000000).default(0),
  niche: z.string().trim().max(100).optional().nullable(),
  bio: z.string().trim().max(800).optional().nullable(),
  termsAccepted: z.literal(true, {
    message: "You must accept affiliate terms and disclosure conditions."
  })
});

export const reviewCreatorApplicationSchema = z.object({
  applicationId: z.string().trim().min(1),
  organizationId: z.string().trim().min(1),
  decision: z.enum(["UNDER_REVIEW", "APPROVED", "REJECTED", "SUSPENDED"]),
  reviewNotes: z.string().trim().max(500).optional().nullable(),
  referralCode: z.string().trim().min(3).max(32).optional(),
  commissionPercent: z.number().int().min(0).max(100).optional().default(10),
  commissionFlatInr: z.number().int().min(0).max(100000).optional().default(0),
  eventIds: z.array(z.string().trim().min(1)).optional().default([])
});

export const membershipAccessLinkInputSchema = z.object({
  id: z.string().trim().optional(),
  platform: z.enum(["WHATSAPP_GROUP", "TELEGRAM_CHANNEL", "TELEGRAM_GROUP", "DISCORD_SERVER", "CUSTOM"]),
  label: z.string().trim().min(2).max(80),
  inviteUrl: z.string().trim().url().max(400),
  isActive: z.boolean().optional().default(true)
});

export const membershipPlanInputSchema = z.object({
  id: z.string().trim().optional(),
  organizationId: z.string().trim().min(1),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().min(4).max(600),
  category: z.string().trim().min(2).max(60).default("Nightlife & Social"),
  colourTag: z.string().trim().regex(/^#[0-9A-Fa-f]{6}$/).default("#5B3DF5"),
  capacity: z.number().int().min(1).max(100000).optional().nullable(),
  status: z.enum(["DRAFT", "PUBLISHED", "ARCHIVED"]).default("PUBLISHED"),
  priceInr: z.number().int().min(0).max(500000),
  durationDays: z.number().int().min(1).max(1095).default(30),
  perks: z.array(z.string().trim().min(1).max(160)).max(20).default([]),
  privateInviteUrl: z.string().trim().url().max(400).optional().default("https://chat.whatsapp.com/nightlifez-exclusive"),
  accessLinks: z.array(membershipAccessLinkInputSchema).max(12).optional().default([])
});
