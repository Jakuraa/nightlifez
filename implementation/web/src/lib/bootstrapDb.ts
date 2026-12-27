import type { Pool } from "pg";
import {
  DISCOVERY_CATEGORIES,
  INDIA_LOCATIONS_CATALOG,
  SEED_EVENTS,
  SEED_FEATURE_FLAGS,
  SEED_NOTIFICATIONS,
  SEED_ORGANIZATIONS,
  SEED_SUPPORT_CASES,
  SEED_VENUES,
  SYNTHETIC_QA_IDENTITIES
} from "@nightlifez/shared";
import { hashPassword } from "./auth.ts";
import { HOUSE_ORG_ID } from "./marketplace/config.ts";
import { MARKETPLACE_DDL } from "./marketplace/ddl.ts";
import { isCloudflareWorkersRuntime, isProductionRuntime } from "./runtimeEnv.ts";

declare global {
  var __nightlifezSchemaBootstrapped: Promise<void> | undefined;
}

const DDL_STATEMENTS = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  password_hash TEXT,
  full_name TEXT NOT NULL,
  phone TEXT,
  phone_verified_at TIMESTAMPTZ,
  preferred_city_slug TEXT NOT NULL DEFAULT 'bengaluru',
  favorite_categories_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE users ALTER COLUMN email DROP NOT NULL;
ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_verified_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone_unique ON users (phone) WHERE phone IS NOT NULL;

CREATE TABLE IF NOT EXISTS auth_otp_challenges (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL,
  otp_hash TEXT NOT NULL,
  purpose TEXT NOT NULL DEFAULT 'LOGIN',
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  resend_count INTEGER NOT NULL DEFAULT 0,
  last_sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_ip TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_otp_challenges_phone ON auth_otp_challenges (phone, created_at DESC);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT UNIQUE NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  legal_name TEXT NOT NULL,
  contact_email TEXT NOT NULL,
  city_slug TEXT NOT NULL,
  approval_status TEXT NOT NULL DEFAULT 'PENDING',
  rating INTEGER NOT NULL DEFAULT 85,
  tenure_label TEXT NOT NULL DEFAULT 'New partner',
  created_by TEXT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE organizations ADD COLUMN IF NOT EXISTS bio_intro TEXT;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS cover_artwork_url TEXT;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS instagram_handle TEXT;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS public_contact_phone TEXT;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS public_contact_email TEXT;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS social_links_json JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS promoted_listings_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS promoted_event_slugs_json JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS cities (
  slug TEXT PRIMARY KEY,
  id TEXT,
  name TEXT NOT NULL,
  local_name TEXT,
  aliases_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  country_code TEXT NOT NULL DEFAULT 'IN',
  state TEXT NOT NULL,
  district TEXT,
  parent_slug TEXT,
  location_type TEXT NOT NULL DEFAULT 'CITY',
  lgd_code TEXT,
  census_code TEXT,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  locality TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_popular BOOLEAN NOT NULL DEFAULT FALSE,
  source TEXT NOT NULL DEFAULT 'LGD_2026_12_01',
  imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE cities ADD COLUMN IF NOT EXISTS id TEXT;
ALTER TABLE cities ADD COLUMN IF NOT EXISTS local_name TEXT;
ALTER TABLE cities ADD COLUMN IF NOT EXISTS aliases_json JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE cities ADD COLUMN IF NOT EXISTS country_code TEXT NOT NULL DEFAULT 'IN';
ALTER TABLE cities ADD COLUMN IF NOT EXISTS district TEXT;
ALTER TABLE cities ADD COLUMN IF NOT EXISTS parent_slug TEXT;
ALTER TABLE cities ADD COLUMN IF NOT EXISTS location_type TEXT NOT NULL DEFAULT 'CITY';
ALTER TABLE cities ADD COLUMN IF NOT EXISTS lgd_code TEXT;
ALTER TABLE cities ADD COLUMN IF NOT EXISTS census_code TEXT;
ALTER TABLE cities ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION;
ALTER TABLE cities ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION;
ALTER TABLE cities ADD COLUMN IF NOT EXISTS locality TEXT;
ALTER TABLE cities ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE cities ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'LGD_2026_12_01';
ALTER TABLE cities ADD COLUMN IF NOT EXISTS imported_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
CREATE INDEX IF NOT EXISTS idx_cities_active_name ON cities (is_active, is_popular DESC, name ASC);
CREATE INDEX IF NOT EXISTS idx_cities_parent_slug ON cities (parent_slug);

CREATE TABLE IF NOT EXISTS venues (
  slug TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  city_slug TEXT NOT NULL REFERENCES cities(slug),
  address TEXT NOT NULL,
  headline TEXT NOT NULL,
  summary TEXT NOT NULL,
  open_status_label TEXT NOT NULL,
  artwork_url TEXT,
  distance_km NUMERIC,
  timings_json JSONB NOT NULL,
  facilities_json JSONB NOT NULL,
  sections_json JSONB NOT NULL
);

ALTER TABLE venues ADD COLUMN IF NOT EXISTS artwork_url TEXT;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS distance_km NUMERIC;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS organization_id TEXT;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'APPROVED';
ALTER TABLE venues ADD COLUMN IF NOT EXISTS policies_json JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE venues ADD COLUMN IF NOT EXISTS capacity_total INTEGER NOT NULL DEFAULT 500;

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  city_slug TEXT NOT NULL REFERENCES cities(slug),
  venue_slug TEXT NOT NULL REFERENCES venues(slug),
  venue_name TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  date_label TEXT NOT NULL,
  artwork_url TEXT,
  age_limit TEXT,
  language TEXT,
  duration_label TEXT,
  distance_km NUMERIC,
  organizer_name TEXT NOT NULL,
  organizer_rating INTEGER NOT NULL,
  organizer_tenure TEXT NOT NULL,
  summary TEXT NOT NULL,
  highlights_json JSONB NOT NULL,
  facilities_json JSONB NOT NULL,
  policies_json JSONB NOT NULL,
  lineup_json JSONB NOT NULL,
  sales_timeline_json JSONB NOT NULL,
  active_phase TEXT NOT NULL,
  partial_reserve_percent INTEGER,
  is_featured BOOLEAN NOT NULL DEFAULT FALSE,
  accent_color TEXT NOT NULL
);

ALTER TABLE events ADD COLUMN IF NOT EXISTS artwork_url TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS age_limit TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS language TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS duration_label TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS distance_km NUMERIC;
ALTER TABLE events ADD COLUMN IF NOT EXISTS organization_id TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS lifecycle_status TEXT NOT NULL DEFAULT 'PUBLISHED';
ALTER TABLE events ADD COLUMN IF NOT EXISTS moderation_notes TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE events ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE events ADD COLUMN IF NOT EXISTS visibility TEXT NOT NULL DEFAULT 'PUBLIC';
ALTER TABLE events ADD COLUMN IF NOT EXISTS approval_required BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE events ADD COLUMN IF NOT EXISTS cloned_from_event_id TEXT;

CREATE TABLE IF NOT EXISTS booking_questions (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  field_type TEXT NOT NULL,
  options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  required BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_booking_questions_event ON booking_questions (event_id, sort_order ASC);

CREATE TABLE IF NOT EXISTS event_occurrences (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ,
  capacity INTEGER NOT NULL DEFAULT 500,
  status TEXT NOT NULL DEFAULT 'AVAILABLE'
);

CREATE TABLE IF NOT EXISTS rate_limits (
  key TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  reset_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS wallet_recovery_challenges (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL,
  reference_code TEXT NOT NULL,
  attendee_email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ
);

UPDATE wallet_recovery_challenges w
SET consumed_at = NOW()
WHERE w.consumed_at IS NULL
  AND EXISTS (
    SELECT 1 FROM wallet_recovery_challenges newer
    WHERE newer.booking_id = w.booking_id
      AND newer.attendee_email = w.attendee_email
      AND newer.consumed_at IS NULL
      AND (newer.created_at > w.created_at OR (newer.created_at = w.created_at AND newer.id > w.id))
  );

CREATE UNIQUE INDEX IF NOT EXISTS idx_wallet_recovery_one_active
  ON wallet_recovery_challenges (booking_id, attendee_email)
  WHERE consumed_at IS NULL;

CREATE TABLE IF NOT EXISTS ticket_tiers (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  section_id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  price_inr INTEGER NOT NULL,
  total_quota INTEGER NOT NULL,
  remaining_quota INTEGER NOT NULL,
  max_per_order INTEGER NOT NULL,
  sales_phase TEXT NOT NULL
);

ALTER TABLE ticket_tiers ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS inventory_holds (
  id TEXT PRIMARY KEY,
  hold_token TEXT UNIQUE NOT NULL,
  user_id TEXT,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  tier_id TEXT NOT NULL REFERENCES ticket_tiers(id) ON DELETE CASCADE,
  quantity INTEGER NOT NULL,
  seat_labels_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS offers (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  kind TEXT NOT NULL,
  discount_value INTEGER NOT NULL,
  max_discount_inr INTEGER,
  min_order_inr INTEGER NOT NULL,
  min_qty INTEGER NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

ALTER TABLE offers ADD COLUMN IF NOT EXISTS organization_id TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS used_count INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS bookings (
  id TEXT PRIMARY KEY,
  reference_code TEXT UNIQUE NOT NULL,
  attendee_email TEXT NOT NULL,
  attendee_name TEXT NOT NULL,
  event_id TEXT NOT NULL REFERENCES events(id),
  event_slug TEXT NOT NULL,
  event_title TEXT NOT NULL,
  venue_name TEXT NOT NULL,
  date_label TEXT NOT NULL,
  offer_code TEXT,
  subtotal_inr INTEGER NOT NULL,
  discount_inr INTEGER NOT NULL,
  convenience_fee_inr INTEGER NOT NULL,
  gst_inr INTEGER NOT NULL,
  total_inr INTEGER NOT NULL,
  status TEXT NOT NULL,
  payment_mode TEXT NOT NULL DEFAULT 'DEMO_NO_CHARGE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS user_id TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS organization_id TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS hold_id TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS occurrence_id TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_status TEXT NOT NULL DEFAULT 'CONFIRMED';
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_ref TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS cancellation_reason TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS approval_status TEXT NOT NULL DEFAULT 'NOT_REQUIRED';
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS approval_token TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS approval_expires_at TIMESTAMPTZ;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS approved_by TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS rejection_reason TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS booking_source TEXT NOT NULL DEFAULT 'ONLINE';
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_channel TEXT NOT NULL DEFAULT 'DEMO_SANDBOX';
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_submitted_at TIMESTAMPTZ;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_submitted_ref TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_verified_at TIMESTAMPTZ;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_verified_by TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_rejection_reason TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS payment_expires_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_idempotency ON bookings (idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_bookings_approval_token ON bookings (approval_token) WHERE approval_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_bookings_org_payment_status ON bookings (organization_id, payment_status, status);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_bookings_org_submitted_utr
  ON bookings (COALESCE(organization_id, ''), LOWER(BTRIM(payment_submitted_ref)))
  WHERE payment_submitted_ref IS NOT NULL
    AND BTRIM(payment_submitted_ref) <> ''
    AND status NOT IN ('REJECTED', 'EXPIRED', 'CANCELLED');

CREATE TABLE IF NOT EXISTS organiser_payment_profiles (
  organization_id TEXT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  upi_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  upi_id TEXT,
  payee_display_name TEXT,
  payment_instructions TEXT,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS booking_attendees (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  tier_id TEXT NOT NULL REFERENCES ticket_tiers(id),
  attendee_index INTEGER NOT NULL,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  answers_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ticket_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_booking_attendees_booking ON booking_attendees (booking_id);
CREATE INDEX IF NOT EXISTS idx_booking_attendees_event_email ON booking_attendees (event_id, LOWER(email));

CREATE TABLE IF NOT EXISTS booking_items (
  id SERIAL PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  tier_id TEXT NOT NULL REFERENCES ticket_tiers(id),
  tier_name TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  unit_price_inr INTEGER NOT NULL
);

ALTER TABLE booking_items ADD COLUMN IF NOT EXISTS seat_labels_json JSONB NOT NULL DEFAULT '[]'::jsonb;

CREATE TABLE IF NOT EXISTS payment_records (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'DEMO_SANDBOX',
  mode TEXT NOT NULL DEFAULT 'DEMO_NO_CHARGE',
  amount_inr INTEGER NOT NULL,
  state TEXT NOT NULL,
  transaction_ref TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tickets (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  tier_id TEXT NOT NULL REFERENCES ticket_tiers(id),
  tier_name TEXT NOT NULL,
  holder_name TEXT NOT NULL,
  holder_email TEXT NOT NULL,
  ticket_code TEXT UNIQUE NOT NULL,
  qr_token TEXT UNIQUE NOT NULL,
  seat_label TEXT,
  status TEXT NOT NULL DEFAULT 'VALID',
  checked_in_at TIMESTAMPTZ,
  checked_in_by TEXT
);

CREATE TABLE IF NOT EXISTS ticket_scan_logs (
  id TEXT PRIMARY KEY,
  ticket_id TEXT REFERENCES tickets(id),
  ticket_code TEXT NOT NULL,
  event_id TEXT NOT NULL,
  scanned_by TEXT NOT NULL,
  device_id TEXT NOT NULL,
  scan_mode TEXT NOT NULL,
  client_scan_id TEXT NOT NULL,
  result TEXT NOT NULL,
  message TEXT NOT NULL,
  scanned_at TIMESTAMPTZ NOT NULL,
  synced_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_scan_logs_client_id ON ticket_scan_logs (device_id, client_scan_id);

CREATE TABLE IF NOT EXISTS role_assignments (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  organization_id TEXT,
  venue_slug TEXT,
  event_id TEXT,
  granted_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS platform_bootstrap_claims (
  bootstrap_key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staff_invitations (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  role TEXT NOT NULL,
  organization_id TEXT,
  venue_slug TEXT,
  event_id TEXT,
  token TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  invited_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS refund_requests (
  id TEXT PRIMARY KEY,
  booking_id TEXT NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  user_id TEXT,
  organization_id TEXT,
  amount_inr INTEGER NOT NULL,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'REQUESTED',
  reviewed_by TEXT,
  resolution_note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ledger_entries (
  id TEXT PRIMARY KEY,
  organization_id TEXT,
  booking_id TEXT,
  refund_id TEXT,
  settlement_id TEXT,
  entry_type TEXT NOT NULL,
  amount_inr INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  mode TEXT NOT NULL DEFAULT 'DEMO_LEDGER',
  note TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ledger_entries_org_unsettled
  ON ledger_entries (organization_id, settlement_id, created_at);

CREATE TABLE IF NOT EXISTS settlements (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  period_label TEXT NOT NULL,
  gross_inr INTEGER NOT NULL,
  fees_inr INTEGER NOT NULL,
  refunds_inr INTEGER NOT NULL,
  commission_debits_inr INTEGER NOT NULL DEFAULT 0,
  net_payout_inr INTEGER NOT NULL,
  previous_payouts_inr INTEGER NOT NULL DEFAULT 0,
  available_balance_inr INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PENDING',
  approved_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  settled_at TIMESTAMPTZ
);

ALTER TABLE settlements ADD COLUMN IF NOT EXISTS commission_debits_inr INTEGER NOT NULL DEFAULT 0;
ALTER TABLE settlements ADD COLUMN IF NOT EXISTS previous_payouts_inr INTEGER NOT NULL DEFAULT 0;
ALTER TABLE settlements ADD COLUMN IF NOT EXISTS available_balance_inr INTEGER NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS idx_settlements_org_period
  ON settlements (organization_id, LOWER(period_label));

CREATE TABLE IF NOT EXISTS support_cases (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  booking_id TEXT,
  event_id TEXT,
  subject TEXT NOT NULL,
  category TEXT NOT NULL,
  priority TEXT NOT NULL DEFAULT 'MEDIUM',
  status TEXT NOT NULL DEFAULT 'OPEN',
  assigned_to TEXT,
  notes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  audience TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  kind TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- Tenant scoping for untargeted notifications (audit F1): organiser rows carry
-- buyer names, amounts and UTRs and must only reach that organisation's team.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS organization_id TEXT;
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS is_broadcast BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_notifications_org ON notifications (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS feature_flags (
  key TEXT PRIMARY KEY,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  description TEXT NOT NULL,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS saved_items (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_type TEXT NOT NULL,
  item_slug TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, item_type, item_slug)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_user_id TEXT,
  actor_email TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  before_json JSONB,
  after_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS master_categories (
  key TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  color TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

ALTER TABLE events ADD COLUMN IF NOT EXISTS goal_tickets INTEGER;
ALTER TABLE events ADD COLUMN IF NOT EXISTS goal_revenue_inr INTEGER;
ALTER TABLE events ADD COLUMN IF NOT EXISTS max_capacity INTEGER;
ALTER TABLE events ADD COLUMN IF NOT EXISTS publish_at TIMESTAMPTZ;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS campaign_id TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS promoter_id TEXT;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS tier_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS max_redemptions INTEGER;
ALTER TABLE offers ADD COLUMN IF NOT EXISTS per_user_limit INTEGER NOT NULL DEFAULT 1;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS referral_code TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS campaign_id TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS promoter_id TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS attribution_id TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS utm_source TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS utm_medium TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS utm_campaign TEXT;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS placement_id TEXT;

CREATE TABLE IF NOT EXISTS promoters (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_id TEXT,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT,
  referral_code TEXT UNIQUE NOT NULL,
  commission_percent INTEGER NOT NULL DEFAULT 10,
  commission_flat_inr INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE promoters ADD COLUMN IF NOT EXISTS user_id TEXT;
ALTER TABLE promoters ADD COLUMN IF NOT EXISTS promoter_type TEXT NOT NULL DEFAULT 'INDEPENDENT';
ALTER TABLE promoters ADD COLUMN IF NOT EXISTS handle TEXT;
ALTER TABLE promoters ADD COLUMN IF NOT EXISTS commission_mode TEXT NOT NULL DEFAULT 'PERCENTAGE';
ALTER TABLE promoters ADD COLUMN IF NOT EXISTS tier_rates_json JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE promoters ADD COLUMN IF NOT EXISTS bonus_rules_json JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE promoters ADD COLUMN IF NOT EXISTS min_sales_target INTEGER;
ALTER TABLE promoters ADD COLUMN IF NOT EXISTS commission_cap_inr INTEGER;
ALTER TABLE promoters ADD COLUMN IF NOT EXISTS hold_days INTEGER NOT NULL DEFAULT 7;
ALTER TABLE promoters ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE promoters ADD COLUMN IF NOT EXISTS agreement_summary TEXT;
ALTER TABLE promoters ADD COLUMN IF NOT EXISTS notes TEXT;

CREATE TABLE IF NOT EXISTS promoter_payouts (
  id TEXT PRIMARY KEY,
  promoter_id TEXT NOT NULL REFERENCES promoters(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  amount_inr INTEGER NOT NULL,
  payment_ref TEXT NOT NULL,
  note TEXT,
  paid_by TEXT NOT NULL,
  paid_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE promoter_payouts ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'COMPLETED';
ALTER TABLE promoter_payouts ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_promoter_payouts_org_ref
  ON promoter_payouts (organization_id, LOWER(payment_ref));
CREATE UNIQUE INDEX IF NOT EXISTS idx_promoter_payouts_org_idem
  ON promoter_payouts (organization_id, idempotency_key)
  WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS marketing_campaigns (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT,
  event_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  attribution_model TEXT NOT NULL DEFAULT 'LAST_CLICK',
  attribution_window_days INTEGER NOT NULL DEFAULT 14,
  budget_inr INTEGER,
  sales_target_inr INTEGER,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS referral_links (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  campaign_id TEXT REFERENCES marketing_campaigns(id) ON DELETE SET NULL,
  promoter_id TEXT NOT NULL REFERENCES promoters(id) ON DELETE CASCADE,
  event_id TEXT,
  code TEXT NOT NULL,
  vanity_slug TEXT,
  destination_path TEXT NOT NULL,
  placement_id TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_referral_links_vanity
  ON referral_links (LOWER(vanity_slug)) WHERE vanity_slug IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_referral_links_promoter
  ON referral_links (promoter_id, organization_id);

CREATE TABLE IF NOT EXISTS referral_touchpoints (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  campaign_id TEXT REFERENCES marketing_campaigns(id) ON DELETE SET NULL,
  promoter_id TEXT NOT NULL REFERENCES promoters(id) ON DELETE CASCADE,
  link_id TEXT REFERENCES referral_links(id) ON DELETE SET NULL,
  event_id TEXT,
  visitor_token_hash TEXT NOT NULL,
  user_id TEXT,
  placement_id TEXT,
  utm_source TEXT,
  utm_campaign TEXT,
  touch_type TEXT NOT NULL,
  ip_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_referral_touchpoints_visitor
  ON referral_touchpoints (visitor_token_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_referral_touchpoints_promoter
  ON referral_touchpoints (promoter_id, touch_type, created_at DESC);

CREATE TABLE IF NOT EXISTS referral_attributions (
  id TEXT PRIMARY KEY,
  booking_id TEXT UNIQUE NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  campaign_id TEXT REFERENCES marketing_campaigns(id) ON DELETE SET NULL,
  promoter_id TEXT NOT NULL REFERENCES promoters(id) ON DELETE CASCADE,
  link_id TEXT REFERENCES referral_links(id) ON DELETE SET NULL,
  coupon_code TEXT,
  attribution_model TEXT NOT NULL,
  attribution_source TEXT NOT NULL,
  placement_id TEXT,
  touchpoint_history_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_suspicious BOOLEAN NOT NULL DEFAULT FALSE,
  fraud_reasons_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS promoter_commissions (
  id TEXT PRIMARY KEY,
  booking_id TEXT UNIQUE NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
  attribution_id TEXT REFERENCES referral_attributions(id) ON DELETE SET NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  campaign_id TEXT REFERENCES marketing_campaigns(id) ON DELETE SET NULL,
  promoter_id TEXT NOT NULL REFERENCES promoters(id) ON DELETE CASCADE,
  gross_booking_inr INTEGER NOT NULL,
  discount_inr INTEGER NOT NULL,
  net_eligible_inr INTEGER NOT NULL,
  rule_snapshot_json JSONB NOT NULL,
  base_commission_inr INTEGER NOT NULL,
  bonus_commission_inr INTEGER NOT NULL DEFAULT 0,
  total_commission_inr INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING_PAYMENT',
  eligible_at TIMESTAMPTZ,
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  payout_id TEXT REFERENCES promoter_payouts(id) ON DELETE SET NULL,
  reversed_reason TEXT,
  reversed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_promoter_commissions_org_status
  ON promoter_commissions (organization_id, promoter_id, status);

CREATE TABLE IF NOT EXISTS campaign_assets (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  campaign_id TEXT REFERENCES marketing_campaigns(id) ON DELETE SET NULL,
  event_id TEXT,
  title TEXT NOT NULL,
  asset_type TEXT NOT NULL,
  url TEXT,
  copy_text TEXT,
  dimensions TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS communication_consents (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT,
  phone TEXT NOT NULL,
  email TEXT,
  channel TEXT NOT NULL DEFAULT 'WHATSAPP',
  purpose TEXT NOT NULL,
  status TEXT NOT NULL,
  source TEXT NOT NULL,
  notice_version TEXT NOT NULL DEFAULT 'DPDP-2026-v1',
  consented_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  withdrawn_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_comms_consent_unique
  ON communication_consents (organization_id, phone, channel, purpose);

CREATE TABLE IF NOT EXISTS communication_templates (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en_US',
  body_template TEXT NOT NULL,
  variables_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  approval_status TEXT NOT NULL DEFAULT 'DRAFT',
  meta_template_name TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS communication_outbox (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_id TEXT,
  campaign_id TEXT,
  template_id TEXT REFERENCES communication_templates(id) ON DELETE SET NULL,
  recipient_phone TEXT NOT NULL,
  recipient_name TEXT NOT NULL,
  purpose TEXT NOT NULL,
  rendered_body TEXT NOT NULL,
  variables_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'QUEUED',
  provider TEXT NOT NULL DEFAULT 'whatsapp',
  provider_message_id TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  next_retry_at TIMESTAMPTZ,
  scheduled_for TIMESTAMPTZ,
  timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  failure_reason TEXT,
  sent_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_comms_outbox_org_status
  ON communication_outbox (organization_id, status, scheduled_for);
CREATE INDEX IF NOT EXISTS idx_comms_outbox_provider_msg
  ON communication_outbox (provider_message_id) WHERE provider_message_id IS NOT NULL;
-- PDF pass delivery: one outbox row per booking (idempotency_key 'pass-delivery:<booking id>').
ALTER TABLE communication_outbox ADD COLUMN IF NOT EXISTS booking_id TEXT;
ALTER TABLE communication_outbox ADD COLUMN IF NOT EXISTS message_kind TEXT NOT NULL DEFAULT 'TEMPLATE_TEXT';
ALTER TABLE communication_outbox ADD COLUMN IF NOT EXISTS send_started_at TIMESTAMPTZ;
ALTER TABLE communication_outbox ADD COLUMN IF NOT EXISTS provider_attempted_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_comms_outbox_inflight
  ON communication_outbox (status, send_started_at) WHERE status IN ('SENDING','UNCERTAIN');
CREATE INDEX IF NOT EXISTS idx_comms_outbox_booking
  ON communication_outbox (booking_id) WHERE booking_id IS NOT NULL;

-- WhatsApp Catalog checkout (WHATSAPP_COMMERCE_AUTOMATION_ENABLED). Outbound customer
-- messages reuse communication_outbox; these tables hold the inbound inbox and the checkout.
ALTER TABLE communication_outbox ADD COLUMN IF NOT EXISTS recipient_user_id TEXT;

-- Catalog product (Commerce Manager content ID / retailer ID) -> one ticket tier.
CREATE TABLE IF NOT EXISTS whatsapp_catalog_products (
  catalog_id TEXT NOT NULL,
  product_retailer_id TEXT NOT NULL,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  tier_id TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (catalog_id, product_retailer_id)
);

-- Inbound messages, deduplicated by WhatsApp message ID (Meta retries webhooks).
CREATE TABLE IF NOT EXISTS whatsapp_inbound_messages (
  wa_message_id TEXT PRIMARY KEY,
  contact_key TEXT NOT NULL,
  from_user_id TEXT,
  from_phone TEXT,
  profile_name TEXT,
  phone_number_id TEXT,
  message_type TEXT NOT NULL,
  wa_timestamp TIMESTAMPTZ NOT NULL,
  message_json JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  attempt_count INTEGER NOT NULL DEFAULT 0,
  checkout_id TEXT,
  outcome TEXT,
  needs_human BOOLEAN NOT NULL DEFAULT FALSE,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_wa_inbound_pending
  ON whatsapp_inbound_messages (contact_key, wa_timestamp) WHERE status = 'PENDING';
CREATE INDEX IF NOT EXISTS idx_wa_inbound_contact_time
  ON whatsapp_inbound_messages (contact_key, wa_timestamp DESC);

CREATE TABLE IF NOT EXISTS whatsapp_checkouts (
  id TEXT PRIMARY KEY,
  contact_key TEXT NOT NULL,
  wa_user_id TEXT,
  wa_phone TEXT,
  profile_name TEXT,
  organization_id TEXT,
  event_id TEXT,
  booking_id TEXT UNIQUE,
  cart_message_id TEXT UNIQUE NOT NULL,
  catalog_id TEXT,
  items_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  subtotal_inr INTEGER NOT NULL DEFAULT 0,
  total_inr INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'INR',
  state TEXT NOT NULL,
  age INTEGER,
  gender TEXT,
  city TEXT,
  consent_notice_version TEXT,
  consent_at TIMESTAMPTZ,
  last_completed_stage TEXT,
  close_reason TEXT,
  pending_cart_message_id TEXT,
  payment_claimed_at TIMESTAMPTZ,
  pass_outbox_id TEXT,
  last_inbound_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- At most one open checkout per customer: a new message never silently replaces it.
CREATE UNIQUE INDEX IF NOT EXISTS uq_wa_checkout_open_per_contact
  ON whatsapp_checkouts (contact_key)
  WHERE state IN ('CART_RECEIVED','COLLECTING_AGE','COLLECTING_GENDER','COLLECTING_CITY','READY_FOR_PAYMENT','AWAITING_PAYMENT');
CREATE INDEX IF NOT EXISTS idx_wa_checkout_contact_updated
  ON whatsapp_checkouts (contact_key, updated_at DESC);

CREATE TABLE IF NOT EXISTS trips (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  slug TEXT UNIQUE NOT NULL,
  title TEXT NOT NULL,
  destination TEXT NOT NULL,
  city_slug TEXT NOT NULL,
  departure_label TEXT NOT NULL,
  return_label TEXT NOT NULL,
  price_inr INTEGER NOT NULL,
  advance_inr INTEGER NOT NULL,
  total_seats INTEGER NOT NULL,
  remaining_seats INTEGER NOT NULL,
  pickup_points_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary TEXT NOT NULL,
  lifecycle_status TEXT NOT NULL DEFAULT 'PUBLISHED',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS trip_bookings (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  reference_code TEXT UNIQUE NOT NULL,
  traveller_name TEXT NOT NULL,
  traveller_email TEXT NOT NULL,
  traveller_phone TEXT NOT NULL,
  pickup_point_id TEXT NOT NULL,
  pickup_point_label TEXT NOT NULL,
  seats INTEGER NOT NULL DEFAULT 1,
  total_inr INTEGER NOT NULL,
  advance_inr INTEGER NOT NULL,
  paid_inr INTEGER NOT NULL DEFAULT 0,
  balance_inr INTEGER NOT NULL,
  approval_status TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
  payment_status TEXT NOT NULL DEFAULT 'PENDING',
  upi_tx_ref TEXT,
  boarded BOOLEAN NOT NULL DEFAULT FALSE,
  boarded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS membership_plans (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  price_inr INTEGER NOT NULL,
  duration_days INTEGER NOT NULL DEFAULT 30,
  perks_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  private_invite_url TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS memberships (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES membership_plans(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  reference_code TEXT UNIQUE NOT NULL,
  member_name TEXT NOT NULL,
  member_email TEXT NOT NULL,
  member_phone TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING_PAYMENT',
  upi_tx_ref TEXT,
  starts_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  reminder_sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE events ADD COLUMN IF NOT EXISTS rsvp_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE events ADD COLUMN IF NOT EXISTS rsvp_capacity INTEGER;
ALTER TABLE events ADD COLUMN IF NOT EXISTS rsvp_max_guests INTEGER NOT NULL DEFAULT 2;

ALTER TABLE bookings ADD COLUMN IF NOT EXISTS attendee_phone TEXT;
ALTER TABLE bookings ALTER COLUMN attendee_email SET DEFAULT '';
ALTER TABLE bookings ALTER COLUMN attendee_name SET DEFAULT 'Verified Guest';

ALTER TABLE membership_plans ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'Nightlife & Social';
ALTER TABLE membership_plans ADD COLUMN IF NOT EXISTS colour_tag TEXT NOT NULL DEFAULT '#5B3DF5';
ALTER TABLE membership_plans ADD COLUMN IF NOT EXISTS capacity INTEGER;
ALTER TABLE membership_plans ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'PUBLISHED';
ALTER TABLE membership_plans ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE memberships ADD COLUMN IF NOT EXISTS user_id TEXT;
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS payment_order_id TEXT;
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS pass_code TEXT;
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ;
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS revoked_reason TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_memberships_pass_code ON memberships (pass_code) WHERE pass_code IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_memberships_org_upi_tx_ref
  ON memberships (organization_id, LOWER(BTRIM(upi_tx_ref)))
  WHERE upi_tx_ref IS NOT NULL
    AND BTRIM(upi_tx_ref) <> ''
    AND status NOT IN ('REJECTED', 'REVOKED', 'EXPIRED');

CREATE TABLE IF NOT EXISTS membership_access_links (
  id TEXT PRIMARY KEY,
  plan_id TEXT NOT NULL REFERENCES membership_plans(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  label TEXT NOT NULL,
  invite_url TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  rotated_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_membership_access_links_plan ON membership_access_links (plan_id, is_active);

CREATE TABLE IF NOT EXISTS event_rsvps (
  id TEXT PRIMARY KEY,
  reference_code TEXT UNIQUE NOT NULL,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  organization_id TEXT,
  user_id TEXT,
  phone TEXT NOT NULL,
  guest_name TEXT,
  guest_email TEXT,
  guest_count INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'CONFIRMED',
  pass_code TEXT UNIQUE NOT NULL,
  qr_token TEXT UNIQUE NOT NULL,
  checked_in_at TIMESTAMPTZ,
  checked_in_by TEXT,
  cancelled_at TIMESTAMPTZ,
  promoted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_event_rsvps_unique_active
  ON event_rsvps (event_id, phone)
  WHERE status IN ('CONFIRMED', 'WAITLISTED', 'CHECKED_IN');
CREATE INDEX IF NOT EXISTS idx_event_rsvps_event_status ON event_rsvps (event_id, status, created_at ASC);

CREATE TABLE IF NOT EXISTS payment_orders (
  id TEXT PRIMARY KEY,
  booking_id TEXT REFERENCES bookings(id) ON DELETE CASCADE,
  membership_id TEXT REFERENCES memberships(id) ON DELETE CASCADE,
  order_ref TEXT UNIQUE NOT NULL,
  provider TEXT NOT NULL,
  provider_order_id TEXT UNIQUE,
  provider_payment_id TEXT,
  amount_inr INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'CREATED',
  upi_intent_uri TEXT,
  signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
  raw_payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_payment_orders_booking ON payment_orders (booking_id);
CREATE INDEX IF NOT EXISTS idx_payment_orders_membership ON payment_orders (membership_id);

CREATE TABLE IF NOT EXISTS webhook_events (
  id TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  signature_valid BOOLEAN NOT NULL DEFAULT FALSE,
  payload_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PROCESSED',
  error_message TEXT,
  processed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_webhook_events_provider_event ON webhook_events (provider, event_id);

-- 2026-12-07 refund reconciliation: partial, idempotent commission reversals.
ALTER TABLE payment_orders ADD COLUMN IF NOT EXISTS refunded_inr INTEGER NOT NULL DEFAULT 0;
ALTER TABLE webhook_events ADD COLUMN IF NOT EXISTS order_id TEXT;
ALTER TABLE webhook_events ADD COLUMN IF NOT EXISTS refund_key TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_webhook_events_refund_key
  ON webhook_events (provider, refund_key) WHERE refund_key IS NOT NULL;
ALTER TABLE promoter_commissions ADD COLUMN IF NOT EXISTS reversed_commission_inr INTEGER NOT NULL DEFAULT 0;
ALTER TABLE promoter_commissions ADD COLUMN IF NOT EXISTS refunded_inr INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS promoter_commission_reversals (
  id TEXT PRIMARY KEY,
  commission_id TEXT NOT NULL REFERENCES promoter_commissions(id) ON DELETE CASCADE,
  booking_id TEXT NOT NULL,
  refund_key TEXT NOT NULL,
  refunded_inr INTEGER NOT NULL,
  paid_inr INTEGER NOT NULL,
  cumulative_refunded_inr INTEGER NOT NULL,
  reversed_commission_inr INTEGER NOT NULL,
  delta_inr INTEGER NOT NULL,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (commission_id, refund_key)
);

-- 2026-12-08 promoter portal: scoped lookups instead of org-wide scans.
CREATE INDEX IF NOT EXISTS idx_promoters_user ON promoters (user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_promoters_phone ON promoters (phone) WHERE phone IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_referral_touchpoints_org_promoter ON referral_touchpoints (organization_id, promoter_id);
CREATE INDEX IF NOT EXISTS idx_referral_attributions_org_promoter ON referral_attributions (organization_id, promoter_id);
CREATE INDEX IF NOT EXISTS idx_promoter_payouts_org_promoter ON promoter_payouts (organization_id, promoter_id);
CREATE INDEX IF NOT EXISTS idx_promoter_commissions_promoter_created ON promoter_commissions (promoter_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_tickets_booking ON tickets (booking_id);
CREATE INDEX IF NOT EXISTS idx_events_org ON events (organization_id);
CREATE INDEX IF NOT EXISTS idx_offers_promoter ON offers (promoter_id) WHERE promoter_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS creator_applications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  organization_id TEXT,
  phone TEXT NOT NULL,
  display_name TEXT NOT NULL,
  email TEXT,
  primary_platform TEXT NOT NULL,
  instagram_url TEXT,
  youtube_url TEXT,
  other_urls_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  follower_count INTEGER NOT NULL DEFAULT 0,
  avg_views INTEGER NOT NULL DEFAULT 0,
  niche TEXT,
  bio TEXT,
  terms_accepted BOOLEAN NOT NULL DEFAULT FALSE,
  terms_version TEXT NOT NULL DEFAULT '2026-12-v1',
  status TEXT NOT NULL DEFAULT 'APPLIED',
  review_notes TEXT,
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ,
  promoter_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_creator_apps_user ON creator_applications (user_id, status);
CREATE INDEX IF NOT EXISTS idx_creator_apps_status ON creator_applications (status, created_at DESC);

CREATE TABLE IF NOT EXISTS promoter_event_assignments (
  id TEXT PRIMARY KEY,
  promoter_id TEXT NOT NULL REFERENCES promoters(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  commission_mode TEXT NOT NULL DEFAULT 'PERCENTAGE',
  commission_percent INTEGER NOT NULL DEFAULT 10,
  commission_flat_inr INTEGER NOT NULL DEFAULT 0,
  max_redemptions INTEGER,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  removed_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_promoter_event_assign_unique
  ON promoter_event_assignments (promoter_id, event_id);

CREATE TABLE IF NOT EXISTS ops_events (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'INFO',
  message TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_ops_events_category ON ops_events (category, created_at DESC);

-- Phase 1 direct organiser UPI (2026-12-05): claim/verification audit columns for
-- memberships and trip advances, the payable amount captured at request time, and
-- indexes for the unified organiser payment inbox. Additive and idempotent only.
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS amount_inr INTEGER;
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS payment_submitted_at TIMESTAMPTZ;
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS payment_verified_at TIMESTAMPTZ;
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS payment_verified_by TEXT;
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS payment_rejection_reason TEXT;
ALTER TABLE trip_bookings ADD COLUMN IF NOT EXISTS payment_submitted_at TIMESTAMPTZ;
ALTER TABLE trip_bookings ADD COLUMN IF NOT EXISTS payment_verified_at TIMESTAMPTZ;
ALTER TABLE trip_bookings ADD COLUMN IF NOT EXISTS payment_verified_by TEXT;
ALTER TABLE trip_bookings ADD COLUMN IF NOT EXISTS payment_rejection_reason TEXT;
CREATE INDEX IF NOT EXISTS idx_bookings_upi_inbox
  ON bookings (organization_id, status, payment_submitted_at DESC)
  WHERE payment_channel = 'ORGANISER_UPI';
CREATE INDEX IF NOT EXISTS idx_bookings_org_utr_lookup
  ON bookings (organization_id, LOWER(BTRIM(payment_submitted_ref)))
  WHERE payment_submitted_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_memberships_upi_inbox
  ON memberships (organization_id, status, payment_submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_memberships_org_utr_lookup
  ON memberships (organization_id, LOWER(BTRIM(upi_tx_ref)))
  WHERE upi_tx_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_trip_bookings_upi_inbox
  ON trip_bookings (organization_id, payment_status, payment_submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_trip_bookings_org_utr_lookup
  ON trip_bookings (organization_id, LOWER(BTRIM(upi_tx_ref)))
  WHERE upi_tx_ref IS NOT NULL;

-- R1 performance (additive only): hot-path lookups, poll sweeps and session resolution.
CREATE INDEX IF NOT EXISTS idx_booking_items_booking ON booking_items (booking_id);
CREATE INDEX IF NOT EXISTS idx_role_assignments_user ON role_assignments (user_id);
CREATE INDEX IF NOT EXISTS idx_ticket_tiers_event ON ticket_tiers (event_id);
CREATE INDEX IF NOT EXISTS idx_offers_event ON offers (event_id);
CREATE INDEX IF NOT EXISTS idx_memberships_plan ON memberships (plan_id);
CREATE INDEX IF NOT EXISTS idx_memberships_user ON memberships (user_id);
CREATE INDEX IF NOT EXISTS idx_bookings_user_created ON bookings (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_action_target ON audit_logs (action, target_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_bookings_upi_unpaid_expiry
  ON bookings (payment_expires_at)
  WHERE status = 'AWAITING_PAYMENT_VERIFICATION' AND payment_submitted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_inventory_holds_active_expiry
  ON inventory_holds (expires_at) WHERE status = 'ACTIVE';
CREATE INDEX IF NOT EXISTS idx_memberships_pending_created
  ON memberships (created_at) WHERE status = 'PENDING_PAYMENT' AND revoked_at IS NULL;

-- R2 organiser CRM read model (additive only; spec docs/PHASE2_MASTER_SPEC.md §6, §12).
CREATE INDEX IF NOT EXISTS idx_bookings_org_created ON bookings (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_memberships_org_created ON memberships (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_trip_bookings_org_created ON trip_bookings (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_refund_requests_booking ON refund_requests (booking_id);
CREATE INDEX IF NOT EXISTS idx_communication_outbox_org_created ON communication_outbox (organization_id, created_at DESC);

-- Digits-only phone key; 10-digit and 0-prefixed 11-digit numbers are Indian (+91), matching
-- normalizePhoneNumber's default country. Anything outside 8-15 digits is not a usable key.
CREATE OR REPLACE FUNCTION crm_normalize_phone(raw TEXT) RETURNS TEXT
LANGUAGE sql IMMUTABLE AS $crmfn$
  SELECT CASE
    WHEN length(d) = 10 THEN '91' || d
    WHEN length(d) = 11 AND left(d, 1) = '0' THEN '91' || substr(d, 2)
    WHEN length(d) BETWEEN 8 AND 15 THEN d
    ELSE NULL
  END
  FROM (SELECT regexp_replace(COALESCE(raw, ''), '[^0-9]', '', 'g') AS d) s
$crmfn$;

-- One row per purchase (ticket booking, pass, trip) with a derived customer identity and a
-- normalised payment state. A submitted UTR is never VERIFIED: only organiser verification is.
CREATE OR REPLACE VIEW crm_org_purchases AS
SELECT x.*,
       'c_' || left(md5(x.customer_key), 20) AS customer_id,
       (x.payment_state IN ('VERIFIED', 'REFUND_PENDING')) AS is_verified_paid
FROM (
  SELECT
    b.organization_id,
    'TICKET'::text AS purchase_kind,
    b.id AS purchase_id,
    b.reference_code,
    b.event_id AS product_id,
    b.event_title AS product_title,
    b.user_id,
    COALESCE(NULLIF(btrim(u.full_name), ''), NULLIF(btrim(b.attendee_name), ''), 'Guest') AS contact_name,
    COALESCE(NULLIF(btrim(u.email), ''), NULLIF(btrim(b.attendee_email), '')) AS contact_email,
    COALESCE(NULLIF(btrim(u.phone), ''), NULLIF(btrim(b.attendee_phone), '')) AS contact_phone,
    COALESCE(
      'p:' || COALESCE(crm_normalize_phone(u.phone), crm_normalize_phone(b.attendee_phone)),
      'e:' || NULLIF(lower(btrim(COALESCE(NULLIF(btrim(u.email), ''), b.attendee_email))), ''),
      'x:' || b.id
    ) AS customer_key,
    b.status AS raw_status,
    CASE
      WHEN b.status = 'CONFIRMED' AND b.total_inr > 0 THEN 'VERIFIED'
      WHEN b.status = 'CONFIRMED' THEN 'FREE'
      WHEN b.status = 'CONFIRMED_DEMO' THEN 'DEMO'
      WHEN b.status = 'AWAITING_PAYMENT_VERIFICATION' AND b.payment_submitted_at IS NOT NULL THEN 'AWAITING_VERIFICATION'
      WHEN b.status IN ('REJECTED', 'EXPIRED', 'CANCELLED', 'REFUND_PENDING', 'REFUNDED') THEN b.status
      ELSE 'PENDING'
    END AS payment_state,
    b.total_inr AS amount_inr,
    b.payment_channel,
    b.payment_submitted_ref AS payment_ref,
    b.payment_submitted_at,
    b.payment_verified_at,
    b.cancelled_at,
    b.cancellation_reason,
    b.promoter_id,
    b.referral_code,
    b.campaign_id,
    b.utm_source,
    b.utm_medium,
    b.utm_campaign,
    NULL::timestamptz AS boarded_at,
    b.created_at
  FROM bookings b
  LEFT JOIN users u ON u.id = b.user_id
  WHERE b.organization_id IS NOT NULL

  UNION ALL

  SELECT
    m.organization_id,
    'PASS'::text,
    m.id,
    m.reference_code,
    m.plan_id,
    mp.name,
    m.user_id,
    COALESCE(NULLIF(btrim(u.full_name), ''), NULLIF(btrim(m.member_name), ''), 'Guest'),
    COALESCE(NULLIF(btrim(u.email), ''), NULLIF(btrim(m.member_email), '')),
    COALESCE(NULLIF(btrim(u.phone), ''), NULLIF(btrim(m.member_phone), '')),
    COALESCE(
      'p:' || COALESCE(crm_normalize_phone(u.phone), crm_normalize_phone(m.member_phone)),
      'e:' || NULLIF(lower(btrim(COALESCE(NULLIF(btrim(u.email), ''), m.member_email))), ''),
      'x:' || m.id
    ),
    m.status,
    CASE
      WHEN (m.status = 'ACTIVE' OR (m.status = 'EXPIRED' AND m.starts_at IS NOT NULL)) AND m.amount_inr = 0 THEN 'FREE'
      WHEN m.status = 'ACTIVE' OR (m.status = 'EXPIRED' AND m.starts_at IS NOT NULL) THEN 'VERIFIED'
      WHEN m.status = 'AWAITING_VERIFICATION' THEN 'AWAITING_VERIFICATION'
      WHEN m.status = 'REJECTED' THEN 'REJECTED'
      WHEN m.status = 'EXPIRED' THEN 'EXPIRED'
      ELSE 'PENDING'
    END,
    m.amount_inr,
    NULL::text,
    m.upi_tx_ref,
    m.payment_submitted_at,
    m.payment_verified_at,
    m.revoked_at,
    m.revoked_reason,
    NULL::text,
    NULL::text,
    NULL::text,
    NULL::text,
    NULL::text,
    NULL::text,
    NULL::timestamptz,
    m.created_at
  FROM memberships m
  JOIN membership_plans mp ON mp.id = m.plan_id
  LEFT JOIN users u ON u.id = m.user_id

  UNION ALL

  SELECT
    tb.organization_id,
    'TRIP'::text,
    tb.id,
    tb.reference_code,
    tb.trip_id,
    t.title,
    NULL::text,
    COALESCE(NULLIF(btrim(tb.traveller_name), ''), 'Guest'),
    NULLIF(btrim(tb.traveller_email), ''),
    NULLIF(btrim(tb.traveller_phone), ''),
    COALESCE(
      'p:' || crm_normalize_phone(tb.traveller_phone),
      'e:' || NULLIF(lower(btrim(tb.traveller_email)), ''),
      'x:' || tb.id
    ),
    tb.approval_status || '/' || tb.payment_status,
    CASE
      WHEN tb.payment_status IN ('ADVANCE_PAID', 'FULLY_PAID') THEN 'VERIFIED'
      WHEN tb.payment_status = 'AWAITING_VERIFICATION' THEN 'AWAITING_VERIFICATION'
      WHEN tb.payment_status = 'REJECTED' THEN 'REJECTED'
      WHEN tb.approval_status = 'REJECTED' THEN 'CANCELLED'
      ELSE 'PENDING'
    END,
    tb.paid_inr,
    NULL::text,
    tb.upi_tx_ref,
    tb.payment_submitted_at,
    tb.payment_verified_at,
    NULL::timestamptz,
    NULL::text,
    NULL::text,
    NULL::text,
    NULL::text,
    NULL::text,
    NULL::text,
    NULL::text,
    tb.boarded_at,
    tb.created_at
  FROM trip_bookings tb
  JOIN trips t ON t.id = tb.trip_id
) x;

-- R2.5 creator portal launch (nlz-2026-12-10-r25-creator-portal-v1). Additive only: new nullable
-- or defaulted columns, two new tables and indexes. NULL campaign commission_mode keeps the
-- legacy promoter-level commission rule.
ALTER TABLE promoters ADD COLUMN IF NOT EXISTS creator_handle TEXT;
ALTER TABLE promoters ADD COLUMN IF NOT EXISTS invited_at TIMESTAMPTZ;
ALTER TABLE promoters ADD COLUMN IF NOT EXISTS invited_by TEXT;
ALTER TABLE promoters ADD COLUMN IF NOT EXISTS onboarded_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS idx_promoters_creator_handle
  ON promoters (LOWER(creator_handle)) WHERE creator_handle IS NOT NULL;

ALTER TABLE marketing_campaigns ADD COLUMN IF NOT EXISTS slug TEXT;
ALTER TABLE marketing_campaigns ADD COLUMN IF NOT EXISTS commission_mode TEXT;
ALTER TABLE marketing_campaigns ADD COLUMN IF NOT EXISTS commission_value INTEGER;
ALTER TABLE marketing_campaigns ADD COLUMN IF NOT EXISTS discount_mode TEXT NOT NULL DEFAULT 'NONE';
ALTER TABLE marketing_campaigns ADD COLUMN IF NOT EXISTS discount_value INTEGER NOT NULL DEFAULT 0;
ALTER TABLE marketing_campaigns ADD COLUMN IF NOT EXISTS refund_hold_hours INTEGER NOT NULL DEFAULT 48;
ALTER TABLE marketing_campaigns ADD COLUMN IF NOT EXISTS brief_text TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_marketing_campaigns_org_slug
  ON marketing_campaigns (organization_id, LOWER(slug)) WHERE slug IS NOT NULL;

CREATE TABLE IF NOT EXISTS campaign_creators (
  campaign_id TEXT NOT NULL REFERENCES marketing_campaigns(id) ON DELETE CASCADE,
  promoter_id TEXT NOT NULL REFERENCES promoters(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  commission_mode TEXT,
  commission_value INTEGER,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (campaign_id, promoter_id)
);
CREATE INDEX IF NOT EXISTS idx_campaign_creators_promoter ON campaign_creators (promoter_id);
CREATE INDEX IF NOT EXISTS idx_campaign_creators_org ON campaign_creators (organization_id);

ALTER TABLE promoter_commissions ADD COLUMN IF NOT EXISTS hold_anchor_at TIMESTAMPTZ;

ALTER TABLE promoter_payouts ADD COLUMN IF NOT EXISTS upi_id TEXT;
ALTER TABLE promoter_payouts ADD COLUMN IF NOT EXISTS paid_on DATE;

CREATE TABLE IF NOT EXISTS creator_fraud_flags (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  promoter_id TEXT NOT NULL REFERENCES promoters(id) ON DELETE CASCADE,
  commission_id TEXT,
  booking_id TEXT,
  kind TEXT NOT NULL,
  detail TEXT,
  dedupe_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  cleared_by TEXT,
  cleared_at TIMESTAMPTZ,
  clear_note TEXT,
  UNIQUE (organization_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS idx_creator_fraud_flags_org_status ON creator_fraud_flags (organization_id, status);
CREATE INDEX IF NOT EXISTS idx_creator_fraud_flags_commission ON creator_fraud_flags (commission_id) WHERE commission_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;

export const SCHEMA_VERSION = "nlz-2026-12-27-organiser-leads-v4";

function getMigrationKey(): string {
  return isProductionRuntime() ? `${SCHEMA_VERSION}:prod` : `${SCHEMA_VERSION}:nonprod`;
}

async function runBootstrap(pool: Pool, migrationKey: string, skipDdlAndCities = false): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serialize concurrent cold-start schema bootstraps so CREATE TABLE IF NOT EXISTS never collides on pg_type
    await client.query("SELECT pg_advisory_xact_lock(9283746501)");
    if (!skipDdlAndCities && isProductionRuntime()) {
      // Another instance may have finished the bootstrap while this one waited for the lock.
      // Probe with to_regclass first: a SELECT on a missing table would abort this transaction
      // (and Postgres resolves table names at parse time, so it cannot go in one statement).
      const has = await client.query("SELECT to_regclass('public.schema_migrations') IS NOT NULL AS has");
      const done =
        has.rows[0]?.has === true
          ? await client.query("SELECT 1 FROM schema_migrations WHERE version = $1 LIMIT 1", [migrationKey])
          : null;
      if ((done?.rowCount ?? 0) > 0) {
        await client.query("COMMIT");
        return;
      }
    }
    if (!skipDdlAndCities) {
      await client.query(DDL_STATEMENTS);
      await client.query(MARKETPLACE_DDL);

      const existingCityCountRes = await client.query(
        "SELECT COUNT(*)::int AS cnt FROM cities WHERE source LIKE 'LGD_%' OR source = 'CURATED_LOCALITY'"
      );
      const existingLgdCount = Number(existingCityCountRes.rows[0]?.cnt ?? 0);
      if (existingLgdCount < INDIA_LOCATIONS_CATALOG.length - 10) {
        const chunkSize = 800;
        for (let i = 0; i < INDIA_LOCATIONS_CATALOG.length; i += chunkSize) {
          const slice = INDIA_LOCATIONS_CATALOG.slice(i, i + chunkSize);
          const vals: unknown[] = [];
          const phs: string[] = [];
          slice.forEach((c, idx) => {
            const off = idx * 17;
            phs.push(
              `($${off + 1},$${off + 2},$${off + 3},$${off + 4},$${off + 5}::jsonb,$${off + 6},$${off + 7},$${off + 8},$${off + 9},$${off + 10},$${off + 11},$${off + 12},$${off + 13},$${off + 14},$${off + 15},$${off + 16},$${off + 17})`
            );
            vals.push(
              c.id ?? c.slug,
              c.slug,
              c.name,
              c.localName ?? null,
              JSON.stringify(c.aliases ?? []),
              c.countryCode ?? "IN",
              c.state,
              c.district ?? null,
              c.parentSlug ?? null,
              c.locationType ?? "TOWN",
              c.lgdCode ?? null,
              c.censusCode ?? null,
              c.latitude ?? null,
              c.longitude ?? null,
              c.locality ?? null,
              c.isPopular,
              c.source ?? "LGD_2026_12_01"
            );
          });
          await client.query(
            `INSERT INTO cities (
               id, slug, name, local_name, aliases_json, country_code, state, district,
               parent_slug, location_type, lgd_code, census_code, latitude, longitude,
               locality, is_popular, source
             ) VALUES ${phs.join(",")}
             ON CONFLICT (slug) DO UPDATE SET
               id = COALESCE(cities.id, EXCLUDED.id),
               local_name = COALESCE(cities.local_name, EXCLUDED.local_name),
               aliases_json = CASE WHEN jsonb_array_length(cities.aliases_json) = 0 THEN EXCLUDED.aliases_json ELSE cities.aliases_json END,
               district = COALESCE(cities.district, EXCLUDED.district),
               parent_slug = COALESCE(cities.parent_slug, EXCLUDED.parent_slug),
               location_type = COALESCE(EXCLUDED.location_type, cities.location_type),
               lgd_code = COALESCE(cities.lgd_code, EXCLUDED.lgd_code),
               census_code = COALESCE(cities.census_code, EXCLUDED.census_code),
               latitude = COALESCE(cities.latitude, EXCLUDED.latitude),
               longitude = COALESCE(cities.longitude, EXCLUDED.longitude),
               locality = COALESCE(cities.locality, EXCLUDED.locality),
               is_popular = EXCLUDED.is_popular OR cities.is_popular,
               source = EXCLUDED.source`,
            vals
          );
        }
      }
    }

    for (const cat of DISCOVERY_CATEGORIES) {
      await client.query(
        `INSERT INTO master_categories (key, label, color, is_active) VALUES ($1,$2,$3,TRUE) ON CONFLICT (key) DO NOTHING`,
        [cat.key, cat.label, cat.color]
      );
    }

    if (isProductionRuntime()) {
      const qaUserIds = SYNTHETIC_QA_IDENTITIES.map((user) => user.id);
      await client.query("DELETE FROM sessions WHERE user_id = ANY($1::text[])", [qaUserIds]);
      await client.query("DELETE FROM role_assignments WHERE user_id = ANY($1::text[])", [qaUserIds]);
      await client.query(
        `UPDATE users
         SET status = 'SUSPENDED', password_hash = NULL, phone = NULL, phone_verified_at = NULL
         WHERE id = ANY($1::text[])`,
        [qaUserIds]
      );

      const seedEventIds = SEED_EVENTS.map((event) => event.id);
      // our own account carries a sample account's id. Closing it here would close every NIGHTLIFEZ event until the hourly job runs
      const seedOrganizationIds = SEED_ORGANIZATIONS.map((organization) => organization.id).filter((id) => id !== HOUSE_ORG_ID);
      const seedVenueSlugs = SEED_VENUES.map((venue) => venue.slug);
      await client.query(
        `UPDATE events SET lifecycle_status = 'DRAFT', visibility = 'PRIVATE'
         WHERE id = ANY($1::text[])`,
        [seedEventIds]
      );
      await client.query(
        `UPDATE organizations SET approval_status = 'PENDING'
         WHERE id = ANY($1::text[])`,
        [seedOrganizationIds]
      );
      await client.query(
        `UPDATE venues SET approval_status = 'PENDING'
         WHERE slug = ANY($1::text[])`,
        [seedVenueSlugs]
      );
    } else {
      // The default password is public (it is in this repository). A Cloudflare Workers
      // deployment is reachable from the internet, so there the synthetic accounts get no
      // password at all unless NIGHTLIFEZ_SANDBOX_DEMO_PASSWORD is set.
      const demoPass =
        process.env.NIGHTLIFEZ_SANDBOX_DEMO_PASSWORD || (isCloudflareWorkersRuntime() ? null : "NightlifezDemo#2026");
      const hashedDemoPass = demoPass ? hashPassword(demoPass) : null;
      for (const u of SYNTHETIC_QA_IDENTITIES) {
        await client.query(
          `INSERT INTO users (id, email, password_hash, full_name, phone, phone_verified_at, preferred_city_slug, favorite_categories_json, status)
           VALUES ($1,$2,$3,$4,$5,NOW(),$6,$7::jsonb,'ACTIVE')
           ON CONFLICT (id) DO UPDATE SET
             phone = COALESCE(users.phone, EXCLUDED.phone),
             phone_verified_at = COALESCE(users.phone_verified_at, EXCLUDED.phone_verified_at)`,
          [
            u.id,
            u.email,
            hashedDemoPass,
            u.fullName,
            u.phone,
            u.preferredCitySlug,
            JSON.stringify(u.favoriteCategories)
          ]
        );
        for (const r of u.roles) {
          await client.query(
            `INSERT INTO role_assignments (id, user_id, role, organization_id, venue_slug, event_id, granted_by)
             VALUES ($1,$2,$3,$4,$5,$6,'usr-super-admin') ON CONFLICT (id) DO NOTHING`,
            [r.id, u.id, r.role, r.organizationId, r.venueSlug, r.eventId]
          );
        }
      }

      for (const org of SEED_ORGANIZATIONS) {
        await client.query(
          `INSERT INTO organizations (id, slug, name, legal_name, contact_email, city_slug, approval_status, rating, tenure_label, bio_intro, cover_artwork_url, instagram_handle, public_contact_phone, public_contact_email, social_links_json, promoted_listings_enabled, promoted_event_slugs_json)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15::jsonb,$16,$17::jsonb)
           ON CONFLICT (id) DO UPDATE SET
             bio_intro = COALESCE(organizations.bio_intro, EXCLUDED.bio_intro),
             cover_artwork_url = COALESCE(organizations.cover_artwork_url, EXCLUDED.cover_artwork_url),
             instagram_handle = COALESCE(organizations.instagram_handle, EXCLUDED.instagram_handle),
             public_contact_phone = COALESCE(organizations.public_contact_phone, EXCLUDED.public_contact_phone),
             public_contact_email = COALESCE(organizations.public_contact_email, EXCLUDED.public_contact_email),
             promoted_listings_enabled = COALESCE(organizations.promoted_listings_enabled, EXCLUDED.promoted_listings_enabled)`,
          [
            org.id,
            org.slug,
            org.name,
            org.legalName,
            org.contactEmail,
            org.citySlug,
            org.approvalStatus,
            org.rating,
            org.tenureLabel,
            org.bioIntro ?? null,
            org.coverArtworkUrl ?? null,
            org.instagramHandle ?? null,
            org.publicContactPhone ?? null,
            org.publicContactEmail ?? null,
            JSON.stringify(org.socialLinks ?? []),
            Boolean(org.promotedListingsEnabled),
            JSON.stringify(org.promotedEventSlugs ?? [])
          ]
        );
      }

      for (const v of SEED_VENUES) {
        await client.query(
          `INSERT INTO venues (slug, name, city_slug, address, headline, summary, open_status_label, artwork_url, distance_km, organization_id, approval_status, timings_json, facilities_json, sections_json)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'APPROVED',$11::jsonb,$12::jsonb,$13::jsonb)
           ON CONFLICT (slug) DO UPDATE SET
             organization_id = COALESCE(venues.organization_id, EXCLUDED.organization_id)`,
          [
            v.slug,
            v.name,
            v.citySlug,
            v.address,
            v.headline,
            v.summary,
            v.openStatusLabel,
            v.artworkUrl ?? null,
            v.distanceKm ?? null,
            v.citySlug === "mumbai" ? "org-harbor-collective" : "org-nightlifez-originals",
            JSON.stringify(v.timings),
            JSON.stringify(v.facilities),
            JSON.stringify(v.sections)
          ]
        );
      }

      for (const evt of SEED_EVENTS) {
        const orgId = evt.organizerName === "Harbor Collective" ? "org-harbor-collective" : "org-nightlifez-originals";
        await client.query(
          `INSERT INTO events (
             id, slug, title, category, city_slug, venue_slug, venue_name,
             starts_at, ends_at, date_label, artwork_url, age_limit, language,
             duration_label, distance_km, organization_id, lifecycle_status,
             organizer_name, organizer_rating, organizer_tenure, summary,
             highlights_json, facilities_json, policies_json, lineup_json,
             sales_timeline_json, active_phase, partial_reserve_percent,
             is_featured, accent_color
           ) VALUES (
             $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,'PUBLISHED',
             $17,$18,$19,$20,$21::jsonb,$22::jsonb,$23::jsonb,$24::jsonb,$25::jsonb,$26,$27,$28,$29
           ) ON CONFLICT (id) DO UPDATE SET
             organization_id = COALESCE(events.organization_id, EXCLUDED.organization_id)`,
          [
            evt.id,
            evt.slug,
            evt.title,
            evt.category,
            evt.citySlug,
            evt.venueSlug,
            evt.venueName,
            evt.startsAt,
            evt.endsAt,
            evt.dateLabel,
            evt.artworkUrl ?? null,
            evt.ageLimit ?? null,
            evt.language ?? null,
            evt.durationLabel ?? null,
            evt.distanceKm ?? null,
            orgId,
            evt.organizerName,
            evt.organizerRating,
            evt.organizerTenure,
            evt.summary,
            JSON.stringify(evt.highlights),
            JSON.stringify(evt.facilities),
            JSON.stringify(evt.policies),
            JSON.stringify(evt.lineup),
            JSON.stringify(evt.salesTimeline),
            evt.activePhase,
            evt.partialReservePercent,
            evt.isFeatured,
            evt.accentColor
          ]
        );
        for (const tier of evt.tiers) {
          await client.query(
            `INSERT INTO ticket_tiers (id, event_id, section_id, name, description, price_inr, total_quota, remaining_quota, max_per_order, sales_phase)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (id) DO NOTHING`,
            [tier.id, evt.id, tier.sectionId, tier.name, tier.description, tier.priceInr, tier.totalQuota, tier.remainingQuota, tier.maxPerOrder, tier.salesPhase]
          );
        }
        for (const offer of evt.offers) {
          await client.query(
            `INSERT INTO offers (id, event_id, organization_id, code, title, description, kind, discount_value, max_discount_inr, min_order_inr, min_qty, expires_at, is_active)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (id) DO NOTHING`,
            [offer.id, evt.id, orgId, offer.code, offer.title, offer.description, offer.kind, offer.discountValue, offer.maxDiscountInr, offer.minOrderInr, offer.minQty, offer.expiresAt, offer.isActive]
          );
        }
      }

      for (const f of SEED_FEATURE_FLAGS) {
        await client.query(
          `INSERT INTO feature_flags (key, enabled, description, updated_by, updated_at) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (key) DO NOTHING`,
          [f.key, f.enabled, f.description, f.updatedBy, f.updatedAt]
        );
      }
      for (const n of SEED_NOTIFICATIONS) {
        await client.query(
          `INSERT INTO notifications (id, user_id, audience, title, body, kind, is_read, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (id) DO NOTHING`,
          [n.id, n.userId, n.audience, n.title, n.body, n.kind, n.isRead, n.createdAt]
        );
      }
      for (const c of SEED_SUPPORT_CASES) {
        await client.query(
          `INSERT INTO support_cases (id, user_id, booking_id, event_id, subject, category, priority, status, assigned_to, notes_json, created_at, updated_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12) ON CONFLICT (id) DO NOTHING`,
          [c.id, c.userId, c.bookingId, c.eventId, c.subject, c.category, c.priority, c.status, c.assignedTo, JSON.stringify(c.notes), c.createdAt, c.updatedAt]
        );
      }

    }
    await client.query(
      `INSERT INTO schema_migrations (version, applied_at) VALUES ($1, NOW()) ON CONFLICT (version) DO UPDATE SET applied_at = NOW()`,
      [migrationKey]
    );
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function ensureSchemaBootstrapped(pool: Pool): Promise<void> {
  if (!globalThis.__nightlifezSchemaBootstrapped) {
    globalThis.__nightlifezSchemaBootstrapped = (async () => {
      const migrationKey = getMigrationKey();
      let migrated = false;
      try {
        if (isProductionRuntime()) {
          const res = await pool.query(
            "SELECT 1 FROM schema_migrations WHERE version = $1 LIMIT 1",
            [migrationKey]
          );
          if ((res.rowCount ?? 0) > 0) return;
        } else {
          const res = await pool.query(
            `SELECT
               EXISTS(SELECT 1 FROM schema_migrations WHERE version = $1) AS migrated,
               EXISTS(
                 SELECT 1 FROM users u
                 JOIN role_assignments r ON r.user_id = u.id
                 WHERE u.id = 'usr-organiser-owner' AND u.status = 'ACTIVE' AND u.phone IS NOT NULL
               ) AS qa_ready`,
            [migrationKey]
          );
          migrated = Boolean(res.rows[0]?.migrated);
          const qaReady = Boolean(res.rows[0]?.qa_ready);
          if (migrated && qaReady) return;
        }
      } catch {
        // schema_migrations does not exist yet on a fresh database; run full bootstrap below.
        migrated = false;
      }
      await runBootstrap(pool, migrationKey, migrated);
    })().catch((err) => {
      globalThis.__nightlifezSchemaBootstrapped = undefined;
      throw err;
    });
  }
  return globalThis.__nightlifezSchemaBootstrapped;
}
