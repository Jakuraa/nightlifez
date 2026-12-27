/** Tables for the organiser marketplace: verification, uploads, WhatsApp orders, bank credits, payouts. Additive only. */
export const MARKETPLACE_DDL = `
ALTER TABLE events ADD COLUMN IF NOT EXISTS shop_category TEXT;
CREATE TABLE IF NOT EXISTS organiser_verifications (
  organization_id TEXT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'SUBMITTED',
  contact_name TEXT NOT NULL,
  contact_phone TEXT NOT NULL,
  address TEXT NOT NULL,
  social_link TEXT,
  gstin TEXT,
  sealed_json TEXT NOT NULL,
  pan_last4 TEXT NOT NULL,
  account_last4 TEXT NOT NULL,
  id_document_id TEXT,
  agreed_terms_version TEXT NOT NULL,
  agreed_at TIMESTAMPTZ NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at TIMESTAMPTZ,
  reviewed_by TEXT,
  review_note TEXT,
  payouts_paused BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE TABLE IF NOT EXISTS media_files (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  content_type TEXT NOT NULL,
  bytes BYTEA NOT NULL,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS market_payouts (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  tickets_inr INTEGER NOT NULL,
  deductions_inr INTEGER NOT NULL DEFAULT 0,
  amount_inr INTEGER NOT NULL CHECK (amount_inr > 0),
  order_count INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'READY',
  bank_reference TEXT,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  paid_by TEXT,
  paid_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_market_payouts_bank_ref ON market_payouts (UPPER(bank_reference)) WHERE bank_reference IS NOT NULL;
CREATE TABLE IF NOT EXISTS market_orders (
  code TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id),
  event_id TEXT,
  event_name TEXT NOT NULL,
  event_when TEXT NOT NULL,
  event_date DATE,
  place TEXT NOT NULL DEFAULT '',
  qty INTEGER NOT NULL CHECK (qty > 0),
  tickets_inr INTEGER NOT NULL CHECK (tickets_inr >= 0),
  fee_inr INTEGER NOT NULL CHECK (fee_inr >= 0),
  total_inr INTEGER NOT NULL,
  buyer TEXT NOT NULL,
  age INTEGER,
  gender TEXT,
  phone TEXT,
  pass_id TEXT,
  proof TEXT,
  is_test BOOLEAN NOT NULL DEFAULT FALSE,
  paid_at TIMESTAMPTZ NOT NULL,
  bank_credit_id TEXT,
  bank_matched_at TIMESTAMPTZ,
  payout_id TEXT REFERENCES market_payouts(id),
  refund_state TEXT NOT NULL DEFAULT 'NONE',
  refund_reference TEXT,
  refunded_at TIMESTAMPTZ,
  recovered_payout_id TEXT REFERENCES market_payouts(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (total_inr = tickets_inr + fee_inr)
);
CREATE INDEX IF NOT EXISTS idx_market_orders_org ON market_orders (organization_id, paid_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_orders_open ON market_orders (organization_id) WHERE payout_id IS NULL;
CREATE TABLE IF NOT EXISTS bank_credits (
  id TEXT PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  credited_on DATE NOT NULL,
  amount_inr INTEGER NOT NULL,
  narration TEXT NOT NULL,
  order_code TEXT UNIQUE REFERENCES market_orders(code),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE ticket_tiers ADD COLUMN IF NOT EXISTS admits INTEGER NOT NULL DEFAULT 1;
ALTER TABLE market_orders ADD COLUMN IF NOT EXISTS type_id TEXT;
ALTER TABLE market_orders ADD COLUMN IF NOT EXISTS type_name TEXT;
ALTER TABLE market_orders ADD COLUMN IF NOT EXISTS admits INTEGER NOT NULL DEFAULT 1;
ALTER TABLE market_orders ADD COLUMN IF NOT EXISTS src TEXT;
ALTER TABLE market_orders ADD COLUMN IF NOT EXISTS checked_in INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_market_orders_event ON market_orders (event_id);
CREATE TABLE IF NOT EXISTS organiser_team (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  phone TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('MANAGER','DOOR','MARKETING','ACCOUNTS')),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ,
  UNIQUE (organization_id, phone)
);
CREATE INDEX IF NOT EXISTS idx_organiser_team_phone ON organiser_team (phone);
CREATE TABLE IF NOT EXISTS organiser_guests (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  people INTEGER NOT NULL CHECK (people BETWEEN 1 AND 20),
  note TEXT NOT NULL DEFAULT '',
  checked_in INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_organiser_guests_event ON organiser_guests (event_id);
CREATE TABLE IF NOT EXISTS market_checkins (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  ref TEXT NOT NULL,
  guest TEXT NOT NULL,
  people INTEGER NOT NULL,
  by_user TEXT NOT NULL,
  by_name TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_market_checkins_event ON market_checkins (event_id, at DESC);
CREATE TABLE IF NOT EXISTS organiser_links (
  code TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  channel TEXT NOT NULL,
  spend_inr INTEGER NOT NULL DEFAULT 0 CHECK (spend_inr >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_organiser_links_org ON organiser_links (organization_id);
CREATE TABLE IF NOT EXISTS organiser_tracking (
  organization_id TEXT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  meta_pixel TEXT,
  google_tag TEXT,
  google_label TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS organiser_requests (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_id TEXT REFERENCES events(id) ON DELETE SET NULL,
  budget_inr INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'OPEN',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_bank_credits_open ON bank_credits (amount_inr, credited_on) WHERE order_code IS NULL;
`;
