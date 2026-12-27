import type { AppRole, RoleAssignmentRecord } from "./roles.ts";

export type EventCategory =
  | "concerts"
  | "festivals"
  | "comedy"
  | "nightlife"
  | "parties"
  | "music"
  | "sports"
  | "workshops"
  | "meetups"
  | "experiences";

export type DiscoveryVertical = "for-you" | "dining" | "movies" | "events" | "play";

export type SalesPhaseStatus =
  | "UPCOMING"
  | "EARLY_ACCESS"
  | "PRE_SALE"
  | "GENERAL_SALE"
  | "FINAL_RELEASE"
  | "SOLD_OUT";

export type EventLifecycleStatus =
  | "DRAFT"
  | "PENDING_APPROVAL"
  | "PUBLISHED"
  | "PAUSED"
  | "CANCELLED";

export type ApprovalStatus = "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";

export type TierAvailability = "AVAILABLE" | "NEARLY_SOLD" | "SOLD_OUT";

export type OfferKind = "PERCENT_CAP" | "FLAT" | "BOGO_TIER";

export type PaymentState = "PENDING" | "CONFIRMED" | "FAILED" | "CANCELLED" | "REFUND_PENDING" | "REFUNDED";

export type BookingStatus =
  | "PENDING_APPROVAL"
  | "APPROVED_AWAITING_PAYMENT"
  | "AWAITING_PAYMENT_VERIFICATION"
  | "REJECTED"
  | "EXPIRED"
  | "CONFIRMED"
  | "CONFIRMED_DEMO"
  | "CANCELLED"
  | "REFUND_PENDING"
  | "REFUNDED";

export type EventVisibility = "PUBLIC" | "UNLISTED" | "INVITE_ONLY";

export type ApprovalStatusField = "NOT_REQUIRED" | "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "EXPIRED";

export type BookingSource =
  | "ONLINE"
  | "BOX_OFFICE_WALKIN"
  | "BOX_OFFICE_VIP"
  | "BOX_OFFICE_COMP"
  | "CSV_IMPORT";

export type PaymentChannel = "DEMO_SANDBOX" | "ORGANISER_CASH" | "COMPLIMENTARY" | "ORGANISER_UPI";

export interface OrganiserPaymentProfile {
  organizationId: string;
  upiEnabled: boolean;
  upiId: string | null;
  payeeDisplayName: string | null;
  paymentInstructions: string | null;
  providerMode: "DEMO_SANDBOX" | "DIRECT_UPI";
  updatedAt: string;
  updatedBy: string | null;
}

export interface PublicOrganiserPaymentInfo {
  organizationId: string;
  upiEnabled: boolean;
  upiId: string | null;
  payeeDisplayName: string | null;
  paymentInstructions: string | null;
}

export type BookingQuestionType =
  | "SHORT_TEXT"
  | "LONG_TEXT"
  | "NUMBER"
  | "DROPDOWN"
  | "MULTI_CHOICE"
  | "CHECKBOX";

export type TicketStatus = "VALID" | "USED" | "CANCELLED" | "REVOKED" | "EXPIRED";

export type ScanResultCode =
  | "VALID"
  | "ALREADY_USED"
  | "INVALID"
  | "EXPIRED"
  | "REVOKED"
  | "CANCELLED"
  | "WRONG_EVENT"
  | "CONFLICT";

export type RefundStatus =
  | "REQUESTED"
  | "UNDER_REVIEW"
  | "APPROVED"
  | "REJECTED"
  | "PROCESSED";

export type SupportCaseStatus = "OPEN" | "IN_PROGRESS" | "RESOLVED" | "CLOSED";

export type LocationType = "CITY" | "TOWN" | "LOCALITY";

export interface City {
  id?: string;
  slug: string;
  name: string;
  localName?: string | null;
  aliases?: string[];
  countryCode?: string;
  state: string;
  district?: string | null;
  parentSlug?: string | null;
  locationType?: LocationType;
  lgdCode?: string | null;
  censusCode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  locality?: string;
  isActive?: boolean;
  isPopular: boolean;
  source?: string;
  importedAt?: string | null;
}

export interface LocationDirectoryResponse {
  popular: City[];
  items: City[];
  totalCount: number;
  lettersPresent: string[];
  resolvedMarket?: City | null;
}

export interface SeatRowSpec {
  rowLabel: string;
  seatCount: number;
  unavailableSeats?: string[];
}

export interface VenueSection {
  id: string;
  name: string;
  zoneLabel: string;
  tierId: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color: string;
  capacity?: number;
  seatRows?: SeatRowSpec[];
}

export interface Venue {
  slug: string;
  name: string;
  citySlug: string;
  address: string;
  headline: string;
  summary: string;
  openStatusLabel: string;
  artworkUrl?: string;
  distanceKm?: number;
  organizationId?: string | null;
  approvalStatus?: ApprovalStatus;
  policies?: string[];
  capacityTotal?: number;
  timings: { day: string; hours: string }[];
  facilities: string[];
  sections: VenueSection[];
}

export interface SocialLink {
  platform: string;
  url: string;
}

export interface Organization {
  id: string;
  slug: string;
  name: string;
  legalName: string;
  contactEmail: string;
  citySlug: string;
  approvalStatus: ApprovalStatus;
  rating: number;
  tenureLabel: string;
  bioIntro?: string | null;
  coverArtworkUrl?: string | null;
  instagramHandle?: string | null;
  publicContactPhone?: string | null;
  publicContactEmail?: string | null;
  socialLinks?: SocialLink[];
  promotedListingsEnabled?: boolean;
  promotedEventSlugs?: string[];
  createdBy: string | null;
  createdAt: string;
}

export interface BookingQuestion {
  id: string;
  eventId: string;
  label: string;
  fieldType: BookingQuestionType;
  options: string[];
  required: boolean;
  sortOrder: number;
}

export interface BookingAttendeeRecord {
  id: string;
  bookingId: string;
  eventId: string;
  tierId: string;
  attendeeIndex: number;
  fullName: string;
  email: string;
  phone: string | null;
  answers: Record<string, string | number | boolean | string[]>;
  ticketId: string | null;
  createdAt: string;
}

export interface SalesTimelineEntry {
  phase: SalesPhaseStatus;
  label: string;
  startsAt: string;
  endsAt?: string;
  state: "completed" | "active" | "upcoming";
}

export interface TicketTier {
  id: string;
  sectionId: string;
  name: string;
  description: string;
  priceInr: number;
  totalQuota: number;
  remainingQuota: number;
  maxPerOrder: number;
  salesPhase: SalesPhaseStatus;
  isActive?: boolean;
}

export interface Offer {
  id: string;
  eventId?: string;
  organizationId?: string | null;
  campaignId?: string | null;
  promoterId?: string | null;
  tierIds?: string[];
  maxRedemptions?: number | null;
  perUserLimit?: number;
  usedCount?: number;
  code: string;
  title: string;
  description: string;
  eligibility?: string;
  kind: OfferKind;
  discountValue: number;
  maxDiscountInr: number | null;
  minOrderInr: number;
  minQty: number;
  expiresAt: string;
  isActive: boolean;
}

export type PromoterType =
  | "INDEPENDENT"
  | "INFLUENCER"
  | "AFFILIATE"
  | "CAMPUS_AMBASSADOR"
  | "VENUE_PARTNER"
  | "AGENCY";

export type CommissionMode = "PERCENTAGE" | "FLAT" | "HYBRID";

export type AttributionModel = "FIRST_CLICK" | "LAST_CLICK";

export type AttributionSource = "COUPON" | "QR_LINK" | "REFERRAL_LINK" | "DIRECT_VANITY";

export interface PromoterTierRate {
  tierId: string;
  commissionPercent?: number;
  commissionFlatInr?: number;
}

export interface PromoterBonusRule {
  id: string;
  label: string;
  minBookings: number;
  minCheckedInTickets?: number;
  bonusInr: number;
}

export interface Promoter {
  id: string;
  organizationId: string;
  eventId: string | null;
  userId?: string | null;
  promoterType?: PromoterType;
  name: string;
  email: string;
  phone: string | null;
  handle?: string | null;
  /** R2.5 vanity handle for /r/<handle>; unique platform-wide. */
  creatorHandle?: string | null;
  invitedAt?: string | null;
  onboardedAt?: string | null;
  referralCode: string;
  commissionMode?: CommissionMode;
  commissionPercent: number;
  commissionFlatInr: number;
  tierRates?: PromoterTierRate[];
  bonusRules?: PromoterBonusRule[];
  minSalesTarget?: number | null;
  commissionCapInr?: number | null;
  holdDays?: number;
  status?: "INVITED" | "ACTIVE" | "SUSPENDED" | "DEACTIVATED";
  agreementSummary?: string | null;
  notes?: string | null;
  isActive: boolean;
  createdAt: string;
  clicks?: number;
  uniqueVisitors?: number;
  checkoutStarts?: number;
  referredBookings?: number;
  referredTickets?: number;
  checkedInTickets?: number;
  referredRevenueInr?: number;
  earnedCommissionInr?: number;
  pendingCommissionInr?: number;
  availableCommissionInr?: number;
  reversedCommissionInr?: number;
  paidCommissionInr?: number;
}

export interface PromoterPayout {
  id: string;
  promoterId: string;
  organizationId: string;
  amountInr: number;
  paymentRef: string;
  idempotencyKey?: string | null;
  status?: "COMPLETED" | "REVERSED";
  note: string | null;
  paidBy: string;
  paidAt: string;
  upiId?: string | null;
  paidOn?: string | null;
}

export interface MarketingCampaign {
  id: string;
  organizationId: string;
  name: string;
  description: string | null;
  eventIds: string[];
  attributionModel: AttributionModel;
  attributionWindowDays: number;
  budgetInr: number | null;
  salesTargetInr: number | null;
  status: "ACTIVE" | "PAUSED" | "ENDED";
  startsAt: string;
  endsAt: string;
  createdBy: string | null;
  createdAt: string;
  /** R2.5: /r/<handle>/<slug> segment. */
  slug?: string | null;
  /** R2.5: campaign commission (null keeps the legacy promoter-level rule). */
  commissionMode?: "FLAT" | "PERCENTAGE" | null;
  commissionValue?: number | null;
  discountMode?: "NONE" | "FLAT" | "PERCENT";
  discountValue?: number;
  refundHoldHours?: number;
  briefText?: string | null;
}

export interface ReferralLink {
  id: string;
  organizationId: string;
  campaignId: string | null;
  promoterId: string;
  eventId: string | null;
  code: string;
  vanitySlug: string | null;
  destinationPath: string;
  placementId: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface ReferralTouchpoint {
  id: string;
  organizationId: string;
  campaignId: string | null;
  promoterId: string;
  linkId: string | null;
  eventId: string | null;
  visitorTokenHash: string;
  userId: string | null;
  placementId: string | null;
  utmSource: string | null;
  utmCampaign: string | null;
  touchType: "CLICK" | "PAGE_VIEW" | "CHECKOUT_START";
  ipHash: string | null;
  createdAt: string;
}

export interface ReferralAttributionRecord {
  id: string;
  bookingId: string;
  organizationId: string;
  campaignId: string | null;
  promoterId: string;
  linkId: string | null;
  couponCode: string | null;
  attributionModel: AttributionModel;
  attributionSource: AttributionSource;
  placementId: string | null;
  touchpointHistory: {
    promoterId: string;
    linkId: string | null;
    source: string;
    placementId: string | null;
    touchedAt: string;
  }[];
  isSuspicious: boolean;
  fraudReasons: string[];
  createdAt: string;
}

export type CommissionStatus =
  | "PENDING_PAYMENT"
  | "ON_HOLD"
  | "HELD_REVIEW"
  | "ELIGIBLE"
  | "PAID"
  | "REVERSED"
  | "NON_PAYABLE_DEMO";

export interface PromoterCommissionRecord {
  id: string;
  bookingId: string;
  attributionId: string | null;
  organizationId: string;
  campaignId: string | null;
  promoterId: string;
  grossBookingInr: number;
  discountInr: number;
  netEligibleInr: number;
  ruleSnapshot: {
    commissionMode: CommissionMode;
    commissionPercent: number;
    commissionFlatInr: number;
    tierRates: PromoterTierRate[];
    commissionCapInr: number | null;
    holdDays: number;
  };
  baseCommissionInr: number;
  bonusCommissionInr: number;
  totalCommissionInr: number;
  /** Commission reversed so far by refunds (partial or full). */
  reversedCommissionInr?: number;
  /** Cumulative buyer refund applied to this commission. */
  refundedInr?: number;
  status: CommissionStatus;
  eligibleAt: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  payoutId: string | null;
  reversedReason: string | null;
  reversedAt: string | null;
  createdAt: string;
}

export interface CampaignAsset {
  id: string;
  organizationId: string;
  campaignId: string | null;
  eventId: string | null;
  title: string;
  assetType: "IMAGE" | "COPY" | "VIDEO" | "GUIDELINE";
  url: string | null;
  copyText: string | null;
  dimensions: string | null;
  createdBy: string | null;
  createdAt: string;
}

export interface CommunicationConsentRecord {
  id: string;
  organizationId: string;
  userId: string | null;
  phone: string;
  email: string | null;
  channel: "WHATSAPP";
  purpose: "TRANSACTIONAL" | "MARKETING";
  status: "OPTED_IN" | "OPTED_OUT";
  source: string;
  noticeVersion: string;
  consentedAt: string;
  withdrawnAt: string | null;
  updatedAt: string;
}

export interface CommunicationTemplateRecord {
  id: string;
  organizationId: string;
  name: string;
  category: "UTILITY" | "MARKETING" | "AUTHENTICATION";
  language: string;
  bodyTemplate: string;
  variables: string[];
  approvalStatus: "DRAFT" | "PENDING_META" | "APPROVED";
  metaTemplateName: string;
  createdAt: string;
}

export interface CommunicationOutboxRecord {
  id: string;
  organizationId: string;
  eventId: string | null;
  campaignId: string | null;
  templateId: string | null;
  recipientPhone: string;
  recipientName: string;
  purpose: "TRANSACTIONAL" | "MARKETING";
  renderedBody: string;
  variables: Record<string, string>;
  idempotencyKey: string;
  status:
    | "SCHEDULED"
    | "QUEUED"
    /** Claimed by one dispatcher; a send is in flight (PDF pass delivery). */
    | "SENDING"
    | "SENT"
    | "DELIVERED"
    | "READ"
    | "FAILED"
    | "SUPPRESSED"
    | "SIMULATED_SANDBOX"
    /** Meta may have accepted it, but that was not recorded. Never auto-resent; reconciled by the status webhook or an organiser. */
    | "UNCERTAIN";
  provider: string;
  providerMessageId: string | null;
  attemptCount: number;
  nextRetryAt: string | null;
  scheduledFor: string | null;
  timezone: string;
  failureReason: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  createdBy: string | null;
  createdAt: string;
  /** Set for PDF pass deliveries. */
  bookingId?: string | null;
  /** TEMPLATE_TEXT (default): body-only template. PASS_DOCUMENT: template with the PDF pass as DOCUMENT header. */
  messageKind?: "TEMPLATE_TEXT" | "PASS_DOCUMENT" | "SESSION_TEXT";
  /** WhatsApp business-scoped user ID, for customers whose phone number is not shared. */
  recipientUserId?: string | null;
}

export type AttendeeSegmentKey =
  | "FIRST_TIME"
  | "REPEAT"
  | "VIP"
  | "HIGH_VALUE"
  | "INACTIVE"
  | "CATEGORY"
  | "UPCOMING";

export interface AttendeeCrmProfile {
  profileKey: string;
  userId: string | null;
  fullName: string;
  maskedEmail: string;
  maskedPhone: string | null;
  rawEmail?: string;
  rawPhone?: string | null;
  totalBookings: number;
  paidBookings: number;
  totalTickets: number;
  attendedTickets: number;
  lifetimeSpendInr: number;
  averageSpendInr: number;
  preferredCategories: string[];
  preferredCities: string[];
  preferredVenues: string[];
  lastEventTitle: string | null;
  lastEventAt: string | null;
  hasUpcomingBooking: boolean;
  segments: AttendeeSegmentKey[];
  transactionalConsent: "OPTED_IN" | "OPTED_OUT" | "UNKNOWN";
  marketingConsent: "OPTED_IN" | "OPTED_OUT" | "UNKNOWN";
}

export interface TripPickupPoint {
  id: string;
  label: string;
  timeLabel: string;
  address: string;
}

export interface TripListing {
  id: string;
  organizationId: string;
  organizationName?: string;
  slug: string;
  title: string;
  destination: string;
  citySlug: string;
  departureLabel: string;
  returnLabel: string;
  priceInr: number;
  advanceInr: number;
  totalSeats: number;
  remainingSeats: number;
  pickupPoints: TripPickupPoint[];
  summary: string;
  lifecycleStatus: EventLifecycleStatus;
  createdAt: string;
}

export interface TripBookingRecord {
  id: string;
  tripId: string;
  tripTitle?: string;
  organizationId: string;
  referenceCode: string;
  travellerName: string;
  travellerEmail: string;
  travellerPhone: string;
  pickupPointId: string;
  pickupPointLabel: string;
  seats: number;
  totalInr: number;
  advanceInr: number;
  paidInr: number;
  balanceInr: number;
  approvalStatus: "PENDING_APPROVAL" | "APPROVED" | "REJECTED";
  paymentStatus: "PENDING" | "AWAITING_VERIFICATION" | "ADVANCE_PAID" | "FULLY_PAID" | "REJECTED";
  upiTxRef: string | null;
  /** When the traveller submitted the UTR claim (Phase 1 direct UPI). */
  paymentSubmittedAt?: string | null;
  paymentVerifiedAt?: string | null;
  paymentVerifiedBy?: string | null;
  paymentRejectionReason?: string | null;
  boarded: boolean;
  boardedAt: string | null;
  createdAt: string;
}

export type RsvpStatus = "CONFIRMED" | "WAITLISTED" | "CANCELLED" | "CHECKED_IN" | "EXPIRED";

export interface EventRsvpRecord {
  id: string;
  referenceCode: string;
  eventId: string;
  eventSlug?: string;
  eventTitle?: string;
  dateLabel?: string;
  venueName?: string;
  organizationId: string | null;
  userId: string | null;
  phone: string;
  guestName: string | null;
  guestEmail: string | null;
  guestCount: number;
  status: RsvpStatus;
  passCode: string;
  qrToken: string;
  checkedInAt: string | null;
  checkedInBy: string | null;
  cancelledAt: string | null;
  promotedAt: string | null;
  createdAt: string;
}

export type CreatorApplicationStatus = "APPLIED" | "UNDER_REVIEW" | "APPROVED" | "REJECTED" | "SUSPENDED";

export interface CreatorApplication {
  id: string;
  userId: string;
  organizationId: string | null;
  phone: string;
  displayName: string;
  email: string | null;
  primaryPlatform: "INSTAGRAM" | "YOUTUBE" | "OTHER";
  instagramUrl: string | null;
  youtubeUrl: string | null;
  otherUrls: string[];
  followerCount: number;
  avgViews: number;
  niche: string | null;
  bio: string | null;
  termsAccepted: boolean;
  termsVersion: string;
  status: CreatorApplicationStatus;
  reviewNotes: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  promoterId: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ExclusiveAccessLinkPlatform =
  | "WHATSAPP_GROUP"
  | "TELEGRAM_CHANNEL"
  | "TELEGRAM_GROUP"
  | "DISCORD_SERVER"
  | "CUSTOM";

export interface MembershipAccessLink {
  id: string;
  planId: string;
  organizationId: string;
  platform: ExclusiveAccessLinkPlatform;
  label: string;
  inviteUrl: string;
  isActive: boolean;
  rotatedAt: string | null;
  createdAt: string;
}

export interface PaymentOrderRecord {
  id: string;
  bookingId: string | null;
  membershipId: string | null;
  orderRef: string;
  provider: "DIRECT_UPI" | "DEMO_SANDBOX";
  providerOrderId: string | null;
  providerPaymentId: string | null;
  amountInr: number;
  currency: string;
  /** Cumulative amount refunded against this order (bank reconciliation). */
  refundedInr?: number;
  status: "CREATED" | "PENDING" | "CAPTURED" | "FAILED" | "REFUNDED" | "EXPIRED";
  upiIntentUri: string | null;
  signatureVerified: boolean;
  expiresAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MembershipPlan {
  id: string;
  organizationId: string;
  organizationName?: string;
  organizationSlug?: string | null;
  organizationLogoUrl?: string | null;
  directUpiConfigured?: boolean;
  slug: string;
  name: string;
  description: string;
  category?: string;
  colourTag?: string;
  capacity?: number | null;
  status?: "DRAFT" | "PUBLISHED" | "ARCHIVED";
  priceInr: number;
  durationDays: number;
  perks: string[];
  privateInviteUrl: string;
  accessLinks?: MembershipAccessLink[];
  isActive: boolean;
  createdAt: string;
}

export interface MembershipRecord {
  id: string;
  planId: string;
  planName?: string;
  planCategory?: string;
  planColourTag?: string;
  planDurationDays?: number | null;
  planPerks?: string[];
  organizationId: string;
  organizationName?: string;
  organizationSlug?: string | null;
  organizationLogoUrl?: string | null;
  userId?: string | null;
  referenceCode: string;
  passCode?: string | null;
  memberName: string;
  memberEmail: string;
  memberPhone: string;
  status: "PENDING_PAYMENT" | "AWAITING_VERIFICATION" | "ACTIVE" | "EXPIRED" | "REJECTED";
  upiTxRef: string | null;
  /** When the member submitted the UTR claim (Phase 1 direct UPI). */
  paymentSubmittedAt?: string | null;
  paymentVerifiedAt?: string | null;
  paymentVerifiedBy?: string | null;
  paymentRejectionReason?: string | null;
  /** Server-calculated payable amount, captured when the request was created. */
  amountInr?: number | null;
  startsAt: string | null;
  expiresAt: string | null;
  reminderSentAt: string | null;
  revokedAt?: string | null;
  revokedReason?: string | null;
  privateInviteUrl?: string | null;
  accessLinks?: MembershipAccessLink[];
  createdAt: string;
}

export interface ArtistLineupEntry {
  slug?: string;
  name: string;
  role: string;
  artworkUrl?: string;
}

export interface EventSession {
  id: string;
  label: string;
  startsAt: string;
  status: "AVAILABLE" | "FAST_FILLING" | "SOLD_OUT";
}

export interface PulseEvent {
  id: string;
  slug: string;
  title: string;
  category: EventCategory;
  citySlug: string;
  venueSlug: string;
  venueName: string;
  organizationId?: string | null;
  lifecycleStatus?: EventLifecycleStatus;
  publishAt?: string | null;
  visibility?: EventVisibility;
  approvalRequired?: boolean;
  clonedFromEventId?: string | null;
  moderationNotes?: string | null;
  goalTickets?: number | null;
  goalRevenueInr?: number | null;
  maxCapacity?: number | null;
  rsvpEnabled?: boolean;
  rsvpCapacity?: number | null;
  rsvpMaxGuests?: number;
  startsAt: string;
  endsAt: string;
  dateLabel: string;
  artworkUrl?: string;
  ageLimit?: string;
  language?: string;
  durationLabel?: string;
  distanceKm?: number;
  sessions?: EventSession[];
  organizerName: string;
  organizerRating: number;
  organizerTenure: string;
  summary: string;
  highlights: { title: string; body: string }[];
  facilities: string[];
  policies: string[];
  lineup: ArtistLineupEntry[];
  salesTimeline: SalesTimelineEntry[];
  activePhase: SalesPhaseStatus;
  partialReservePercent: number | null;
  isFeatured: boolean;
  /** the finer category an organiser chose, what is listed (event, class, call, member, guide), and whether it runs online */
  tag?: string;
  listing?: string;
  online?: boolean;
  accentColor: string;
  tiers: TicketTier[];
  offers: Offer[];
}

export interface Artist {
  slug: string;
  name: string;
  role: string;
  genres: string[];
  citySlug: string;
  followersLabel: string;
  bio: string;
  artworkUrl: string;
  upcomingEventSlugs: string[];
}

export interface Showtime {
  id: string;
  cinemaName: string;
  locality: string;
  citySlug: string;
  dateLabel: string;
  timeLabel: string;
  format: "2D" | "IMAX" | "Dolby Atmos" | "4DX";
  priceInr: number;
  availability: TierAvailability;
}

export interface Movie {
  id: string;
  slug: string;
  title: string;
  language: string;
  genres: string[];
  certificate: string;
  durationLabel: string;
  rating: number;
  releaseLabel: string;
  synopsis: string;
  artworkUrl: string;
  isDemoPartnerInventory: true;
  showtimes: Showtime[];
}

export interface Restaurant {
  id: string;
  slug: string;
  name: string;
  citySlug: string;
  locality: string;
  cuisines: string[];
  budgetForTwoInr: number;
  rating: number;
  distanceKm: number;
  offerText: string | null;
  artworkUrl: string;
  highlights: string[];
  availableSlots: string[];
  isDemoPartnerInventory: true;
}

export interface Activity {
  id: string;
  slug: string;
  title: string;
  category: "sports" | "recreation" | "workshops" | "adventure";
  citySlug: string;
  venueName: string;
  locality: string;
  dateLabel: string;
  durationLabel: string;
  priceInr: number;
  rating: number;
  artworkUrl: string;
  rules: string[];
  slots: { id: string; label: string; remaining: number }[];
  isDemoPartnerInventory: true;
}

export interface EditorialCollection {
  id: string;
  slug: string;
  title: string;
  subtitle: string;
  badge: string;
  artworkUrl: string;
  eventSlugs: string[];
}

export interface SelectedTierInput {
  tierId: string;
  quantity: number;
}

export interface PriceBreakdown {
  totalQuantity: number;
  subtotalInr: number;
  discountInr: number;
  appliedOfferCode: string | null;
  appliedOfferTitle: string | null;
  convenienceFeeInr: number;
  gstInr: number;
  totalInr: number;
  offerRejectionReason: string | null;
}

export interface BookingItem {
  tierId: string;
  tierName: string;
  quantity: number;
  unitPriceInr: number;
  seatLabels?: string[];
}

export interface TicketPass {
  id: string;
  bookingId: string;
  eventId: string;
  eventTitle?: string;
  tierId: string;
  tierName: string;
  holderName: string;
  holderEmail: string;
  ticketCode: string;
  qrToken: string;
  seatLabel: string | null;
  status: TicketStatus;
  checkedInAt: string | null;
  checkedInBy: string | null;
}

export interface BookingRecord {
  id: string;
  referenceCode: string;
  userId?: string | null;
  organizationId?: string | null;
  attendeeEmail: string;
  attendeeName: string;
  attendeePhone?: string | null;
  eventId: string;
  eventSlug: string;
  eventTitle: string;
  venueName: string;
  dateLabel: string;
  offerCode: string | null;
  subtotalInr: number;
  discountInr: number;
  convenienceFeeInr: number;
  gstInr: number;
  totalInr: number;
  status: BookingStatus;
  paymentMode: "DEMO_NO_CHARGE" | "DIRECT_ORGANISER_UPI" | "ORGANISER_CASH";
  paymentStatus?: PaymentState;
  paymentRef?: string | null;
  paymentChannel?: PaymentChannel;
  paymentSubmittedAt?: string | null;
  paymentSubmittedRef?: string | null;
  paymentVerifiedAt?: string | null;
  paymentVerifiedBy?: string | null;
  paymentRejectionReason?: string | null;
  paymentExpiresAt?: string | null;
  bookingSource?: BookingSource;
  approvalStatus?: ApprovalStatusField;
  approvalToken?: string | null;
  approvalExpiresAt?: string | null;
  approvedAt?: string | null;
  rejectedAt?: string | null;
  approvedBy?: string | null;
  rejectionReason?: string | null;
  cancellationReason?: string | null;
  cancelledAt?: string | null;
  referralCode?: string | null;
  campaignId?: string | null;
  promoterId?: string | null;
  attributionId?: string | null;
  utmSource?: string | null;
  utmMedium?: string | null;
  utmCampaign?: string | null;
  placementId?: string | null;
  createdAt: string;
  items: BookingItem[];
  attendees?: BookingAttendeeRecord[];
  tickets?: TicketPass[];
}

export interface InventoryHold {
  id: string;
  holdToken: string;
  userId: string | null;
  eventId: string;
  tierId: string;
  quantity: number;
  seatLabels: string[];
  status: "ACTIVE" | "CONVERTED" | "RELEASED" | "EXPIRED";
  expiresAt: string;
  createdAt: string;
}

export interface UserAccount {
  id: string;
  email: string | null;
  fullName: string;
  phone: string | null;
  phoneVerifiedAt?: string | null;
  preferredCitySlug: string;
  favoriteCategories: string[];
  status: "ACTIVE" | "SUSPENDED";
  createdAt: string;
}

export interface WorkspaceOption {
  key: string;
  role: AppRole;
  label: string;
  path: "/account" | "/bookings" | "/admin" | "/organiser" | "/venue-portal" | "/staff" | "/promoter";
  organizationId: string | null;
  organizationName?: string | null;
  venueSlug: string | null;
  eventId: string | null;
}

export interface AuthSessionView {
  user: UserAccount | null;
  assignments: RoleAssignmentRecord[];
  roles: AppRole[];
  workspaces?: WorkspaceOption[];
  defaultWorkspacePath?: string;
}

export type OtpPurpose = "LOGIN" | "SIGNUP" | "VERIFY";

export interface OtpRequestResult {
  challengeId: string;
  maskedPhone: string;
  expiresInSeconds: number;
  resendAfterSeconds: number;
  message: string;
  previewSyntheticOtp?: string;
}

export interface OtpVerifyResult extends AuthSessionView {
  token: string;
  isNewUser: boolean;
  needsOnboarding: boolean;
}

export interface StaffInvitation {
  id: string;
  email: string;
  role: AppRole;
  organizationId: string | null;
  venueSlug: string | null;
  eventId: string | null;
  status: "PENDING" | "ACCEPTED" | "REVOKED";
  invitedBy: string;
  createdAt: string;
  expiresAt: string;
}

export interface TicketScanLog {
  id: string;
  ticketId: string | null;
  ticketCode: string;
  eventId: string;
  scannedBy: string;
  deviceId: string;
  scanMode: "ONLINE" | "OFFLINE_SYNC";
  clientScanId: string;
  result: ScanResultCode;
  message: string;
  scannedAt: string;
  syncedAt: string | null;
}

export interface RefundRequest {
  id: string;
  bookingId: string;
  userId: string | null;
  organizationId: string | null;
  amountInr: number;
  reason: string;
  status: RefundStatus;
  reviewedBy: string | null;
  resolutionNote: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface LedgerEntry {
  id: string;
  organizationId: string | null;
  bookingId: string | null;
  refundId: string | null;
  settlementId: string | null;
  entryType:
    | "TICKET_SALE"
    | "PLATFORM_FEE"
    | "GST"
    | "REFUND_DEBIT"
    | "SETTLEMENT_PAYOUT"
    | "PROMOTER_COMMISSION"
    | "PROMOTER_PAYOUT"
    | "PROMOTER_REVERSAL";
  amountInr: number;
  currency: "INR";
  mode: "DEMO_LEDGER" | "DIRECT_ORGANISER_UPI";
  note: string;
  createdAt: string;
}

export interface SettlementBatch {
  id: string;
  organizationId: string;
  periodLabel: string;
  grossInr: number;
  feesInr: number;
  refundsInr: number;
  commissionDebitsInr?: number;
  netPayoutInr: number;
  previousPayoutsInr?: number;
  availableBalanceInr?: number;
  status: "PENDING" | "APPROVED" | "SETTLED_DEMO";
  approvedBy: string | null;
  createdAt: string;
  settledAt: string | null;
}

export interface OrganizationFinanceSummary {
  organizationId: string;
  unsettledGrossInr: number;
  unsettledFeesInr: number;
  unsettledRefundsInr: number;
  unsettledCommissionDebitsInr: number;
  currentAvailableBalanceInr: number;
  previousPayoutsInr: number;
  settlementCount: number;
}

export interface SupportCase {
  id: string;
  userId: string | null;
  bookingId: string | null;
  eventId: string | null;
  subject: string;
  category: "BOOKING" | "REFUND" | "ACCESS" | "DISPUTE" | "TRUST_SAFETY";
  priority: "LOW" | "MEDIUM" | "HIGH" | "URGENT";
  status: SupportCaseStatus;
  assignedTo: string | null;
  notes: { author: string; text: string; createdAt: string }[];
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorUserId: string | null;
  actorEmail: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  beforeJson: unknown;
  afterJson: unknown;
  createdAt: string;
}

export interface PlatformNotification {
  id: string;
  userId: string | null;
  audience: "USER" | "ORGANISER" | "STAFF" | "PLATFORM";
  /** Tenant of an untargeted ORGANISER row; only that org's team may read it. */
  organizationId?: string | null;
  /** Admin broadcast (content-free platform announcement) to a whole audience. */
  isBroadcast?: boolean;
  title: string;
  body: string;
  kind: "BOOKING" | "REMINDER" | "SYSTEM" | "OPERATIONS";
  isRead: boolean;
  createdAt: string;
}

export interface FeatureFlag {
  key: string;
  enabled: boolean;
  description: string;
  updatedBy: string | null;
  updatedAt: string;
}

export interface SavedItem {
  id: string;
  userId: string;
  itemType: "event" | "venue" | "movie" | "restaurant" | "activity";
  itemSlug: string;
  createdAt: string;
}

export interface DemoUserProfile {
  name: string;
  email: string;
  phone?: string;
  preferredCitySlug: string;
  favoriteCategories: string[];
  isSignedIn: boolean;
}
