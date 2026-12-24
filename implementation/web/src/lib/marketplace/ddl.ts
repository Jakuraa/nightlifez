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
CREATE INDEX IF NOT EXISTS idx_bank_credits_open ON bank_credits (amount_inr, credited_on) WHERE order_code IS NULL;
`;
