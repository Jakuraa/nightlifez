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
ALTER TABLE ticket_tiers ADD COLUMN IF NOT EXISTS sale_starts TIMESTAMPTZ;
ALTER TABLE ticket_tiers ADD COLUMN IF NOT EXISTS sale_ends TIMESTAMPTZ;
ALTER TABLE ticket_tiers ADD COLUMN IF NOT EXISTS min_per_order INTEGER NOT NULL DEFAULT 1;
ALTER TABLE ticket_tiers ADD COLUMN IF NOT EXISTS hidden BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE ticket_tiers ADD COLUMN IF NOT EXISTS after_key TEXT;
ALTER TABLE ticket_tiers ADD COLUMN IF NOT EXISTS perks TEXT NOT NULL DEFAULT '';
ALTER TABLE events ADD COLUMN IF NOT EXISTS extra_json JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE events ADD COLUMN IF NOT EXISTS sales_end TIMESTAMPTZ;
ALTER TABLE market_orders ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'TICKET';
ALTER TABLE market_orders ADD COLUMN IF NOT EXISTS promo TEXT;
ALTER TABLE market_orders ADD COLUMN IF NOT EXISTS off_inr INTEGER NOT NULL DEFAULT 0;
ALTER TABLE market_orders ADD COLUMN IF NOT EXISTS answers_json JSONB;
CREATE TABLE IF NOT EXISTS organiser_codes (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('P','R')),
  value INTEGER NOT NULL CHECK (value >= 0),
  max_uses INTEGER,
  ends_at TIMESTAMPTZ,
  types_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (event_id, code)
);
CREATE TABLE IF NOT EXISTS payout_requests (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  asked_inr INTEGER NOT NULL,
  before_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  done_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_payout_requests_open ON payout_requests (organization_id) WHERE status = 'OPEN';
ALTER TABLE market_payouts ADD COLUMN IF NOT EXISTS other_inr INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS organiser_adjustments (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  amount_inr INTEGER NOT NULL,
  reason TEXT NOT NULL,
  ref TEXT UNIQUE,
  payout_id TEXT REFERENCES market_payouts(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS organiser_ads (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  paid_inr INTEGER NOT NULL CHECK (paid_inr > 0),
  ads_inr INTEGER NOT NULL CHECK (ads_inr > 0),
  pay_by TEXT NOT NULL CHECK (pay_by IN ('UPI','SALES')),
  order_code TEXT,
  setup_json JSONB NOT NULL,
  status TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  campaign_id TEXT,
  spend_inr NUMERIC(10,2) NOT NULL DEFAULT 0,
  shown INTEGER NOT NULL DEFAULT 0,
  reach INTEGER NOT NULL DEFAULT 0,
  clicks INTEGER NOT NULL DEFAULT 0,
  starts_at TIMESTAMPTZ NOT NULL,
  ends_at TIMESTAMPTZ NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0,
  checked_at TIMESTAMPTZ,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_organiser_ads_org ON organiser_ads (organization_id, created_at DESC);
CREATE TABLE IF NOT EXISTS organiser_spend (
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  src TEXT NOT NULL,
  spend_inr INTEGER NOT NULL CHECK (spend_inr >= 0),
  PRIMARY KEY (organization_id, src)
);
CREATE TABLE IF NOT EXISTS organiser_terms (
  organization_id TEXT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  agreed_by TEXT NOT NULL,
  agreed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS market_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_bank_credits_open ON bank_credits (amount_inr, credited_on) WHERE order_code IS NULL;
ALTER TABLE market_orders ADD COLUMN IF NOT EXISTS refund_inr INTEGER;
ALTER TABLE market_orders ADD COLUMN IF NOT EXISTS refund_due_at TIMESTAMPTZ;
ALTER TABLE market_orders ADD COLUMN IF NOT EXISTS refund_reason TEXT;
ALTER TABLE market_payouts ADD COLUMN IF NOT EXISTS account_last4 TEXT;
CREATE INDEX IF NOT EXISTS idx_market_orders_payout ON market_orders (payout_id) WHERE payout_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS book_entries (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_id TEXT REFERENCES events(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('COST','INCOME','DRAW')),
  category TEXT NOT NULL,
  amount_inr INTEGER NOT NULL CHECK (amount_inr > 0),
  what TEXT NOT NULL,
  party TEXT NOT NULL DEFAULT '',
  on_date DATE NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_book_entries_org ON book_entries (organization_id, on_date);
CREATE TABLE IF NOT EXISTS wa_contacts (
  phone TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('ORGANISER','TEAM','GUEST')),
  name TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  first_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (phone, category)
);
ALTER TABLE organiser_verifications ADD COLUMN IF NOT EXISTS upi_shown TEXT;
ALTER TABLE market_payouts ADD COLUMN IF NOT EXISTS paid_via TEXT;
ALTER TABLE market_payouts ADD COLUMN IF NOT EXISTS upi_shown TEXT;
CREATE TABLE IF NOT EXISTS organiser_leads (
  phone TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'NOT_SPOKEN' CHECK (status IN ('NOT_SPOKEN','PENDING','CONVERTED','NOT_CONVERTED')),
  note TEXT NOT NULL DEFAULT '',
  next_on DATE,
  calls INTEGER NOT NULL DEFAULT 0,
  called_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by TEXT
);
CREATE TABLE IF NOT EXISTS organiser_activity (
  id BIGSERIAL PRIMARY KEY,
  organization_id TEXT REFERENCES organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('open','did','error')),
  what TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_organiser_activity_at ON organiser_activity (at);
CREATE INDEX IF NOT EXISTS idx_organiser_activity_org ON organiser_activity (organization_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_organiser_activity_user ON organiser_activity (user_id, at DESC);
ALTER TABLE ticket_tiers ADD COLUMN IF NOT EXISTS rest_inr INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ticket_tiers ADD COLUMN IF NOT EXISTS valid_days INTEGER;
ALTER TABLE events ADD COLUMN IF NOT EXISTS goal_told_at TIMESTAMPTZ;
ALTER TABLE organiser_links ADD COLUMN IF NOT EXISTS pay_inr INTEGER NOT NULL DEFAULT 0;
ALTER TABLE organiser_links ADD COLUMN IF NOT EXISTS paid_out_inr INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS organiser_settings (
  organization_id TEXT PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS join_requests (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  secret TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  age INTEGER NOT NULL,
  gender TEXT NOT NULL,
  instagram TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING','YES','NO')),
  code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ,
  UNIQUE (event_id, phone)
);
CREATE INDEX IF NOT EXISTS idx_join_requests_org ON join_requests (organization_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_market_checkins_ref ON market_checkins (ref, at DESC);
CREATE TABLE IF NOT EXISTS guest_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  gender TEXT NOT NULL,
  born_year INTEGER NOT NULL,
  city TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_market_orders_phone ON market_orders (phone, paid_at DESC);
CREATE TABLE IF NOT EXISTS admin_access (
  id TEXT PRIMARY KEY,
  phone TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  template TEXT NOT NULL,
  grants_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  papers BOOLEAN NOT NULL DEFAULT FALSE,
  phones BOOLEAN NOT NULL DEFAULT FALSE,
  until_at TIMESTAMPTZ,
  off BOOLEAN NOT NULL DEFAULT FALSE,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMPTZ
);
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  level TEXT NOT NULL DEFAULT 'normal' CHECK (level IN ('low','normal','high')),
  who TEXT NOT NULL,
  user_id TEXT,
  organization_id TEXT,
  event_slug TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  page TEXT NOT NULL DEFAULT '',
  stage TEXT NOT NULL DEFAULT '',
  device TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  detail_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  shot BYTEA,
  status TEXT NOT NULL DEFAULT 'NEW' CHECK (status IN ('NEW','WORKING','DONE')),
  times INTEGER NOT NULL DEFAULT 1,
  group_key TEXT,
  secret TEXT NOT NULL DEFAULT '',
  unread BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  done_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports (status, last_at DESC);
CREATE INDEX IF NOT EXISTS idx_reports_user ON reports (user_id, last_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_reports_group ON reports (group_key) WHERE group_key IS NOT NULL AND status <> 'DONE';
CREATE TABLE IF NOT EXISTS report_notes (
  id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
  by_team BOOLEAN NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  inside BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_report_notes ON report_notes (report_id, created_at);
CREATE TABLE IF NOT EXISTS push_subs (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('TEAM','USER')),
  endpoint TEXT NOT NULL UNIQUE,
  device TEXT NOT NULL DEFAULT '',
  fails INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_ok_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_push_subs ON push_subs (kind, user_id);
CREATE TABLE IF NOT EXISTS bi_moves (
  id TEXT PRIMARY KEY,
  org TEXT NOT NULL,
  key TEXT NOT NULL,
  kind TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('WAITS','DONE','DISMISSED','FAILED','UNDONE','SOLVED')),
  auto BOOLEAN NOT NULL DEFAULT FALSE,
  level SMALLINT NOT NULL DEFAULT 2,
  title TEXT NOT NULL,
  why TEXT NOT NULL,
  act_json JSONB,
  tab TEXT NOT NULL DEFAULT '',
  cost_inr INTEGER NOT NULL DEFAULT 0,
  expect_inr INTEGER,
  base_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  check_at TIMESTAMPTZ,
  result TEXT NOT NULL DEFAULT '',
  verdict TEXT NOT NULL DEFAULT '',
  lesson TEXT NOT NULL DEFAULT '',
  gain_inr INTEGER,
  ref TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_bi_moves ON bi_moves (org, at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_bi_moves_open ON bi_moves (org, key) WHERE state = 'WAITS';
CREATE TABLE IF NOT EXISTS bi_days (
  day DATE NOT NULL,
  org TEXT NOT NULL,
  data JSONB NOT NULL,
  PRIMARY KEY (day, org)
);
ALTER TABLE bi_moves ADD COLUMN IF NOT EXISTS due_at TIMESTAMPTZ;
ALTER TABLE ticket_tiers ADD COLUMN IF NOT EXISTS door_inr INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS market_reservations (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  secret TEXT NOT NULL,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  age INTEGER NOT NULL,
  people INTEGER NOT NULL CHECK (people BETWEEN 1 AND 20),
  arrive TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'WAITING' CHECK (status IN ('WAITING','YES','NO','OFF')),
  reason TEXT NOT NULL DEFAULT '',
  guest_id TEXT,
  rings INTEGER NOT NULL DEFAULT 1,
  rung_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at TIMESTAMPTZ,
  decided_by TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_market_reservations_one ON market_reservations (event_id, phone) WHERE status IN ('WAITING','YES');
CREATE INDEX IF NOT EXISTS idx_market_reservations_org ON market_reservations (organization_id, status, created_at DESC);
CREATE TABLE IF NOT EXISTS notices (
  id BIGSERIAL PRIMARY KEY,
  org TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',
  ref TEXT UNIQUE,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_notices_org ON notices (org, id DESC);
CREATE TABLE IF NOT EXISTS notify_settings (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  side TEXT NOT NULL CHECK (side IN ('ORG','TEAM')),
  seen BIGINT NOT NULL DEFAULT 0,
  settings_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  PRIMARY KEY (user_id, side)
);
CREATE TABLE IF NOT EXISTS mate_people (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  pid TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  gender TEXT NOT NULL CHECK (gender IN ('Man','Woman','Other')),
  born_year INTEGER NOT NULL,
  city TEXT NOT NULL,
  see TEXT NOT NULL DEFAULT 'ALL' CHECK (see IN ('ALL','WOMEN','MATES')),
  insta TEXT NOT NULL DEFAULT '',
  photo BYTEA,
  state TEXT NOT NULL DEFAULT 'OK' CHECK (state IN ('OK','HELD')),
  remind BOOLEAN NOT NULL DEFAULT FALSE,
  reminded TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mate_people_city ON mate_people (city, seen_at DESC);
CREATE TABLE IF NOT EXISTS mate_going (
  event_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (event_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_mate_going_user ON mate_going (user_id, starts_at);
CREATE TABLE IF NOT EXISTS mate_chats (
  id TEXT PRIMARY KEY,
  made_by TEXT NOT NULL,
  is_group BOOLEAN NOT NULL DEFAULT FALSE,
  event_id TEXT,
  slug TEXT,
  title TEXT,
  label TEXT,
  place TEXT,
  photo TEXT,
  ends_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mate_chats_by ON mate_chats (made_by, created_at DESC);
CREATE TABLE IF NOT EXISTS mate_members (
  chat_id TEXT NOT NULL REFERENCES mate_chats(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  state TEXT NOT NULL CHECK (state IN ('ASK','IN','OUT','NO')),
  read_id BIGINT NOT NULL DEFAULT 0,
  ticket_told TEXT,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (chat_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_mate_members_user ON mate_members (user_id);
CREATE TABLE IF NOT EXISTS mate_lines (
  id BIGSERIAL PRIMARY KEY,
  chat_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  sys BOOLEAN NOT NULL DEFAULT FALSE,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mate_lines ON mate_lines (chat_id, id DESC);
CREATE TABLE IF NOT EXISTS mate_votes (
  round TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  choice INTEGER NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (round, user_id)
);
CREATE TABLE IF NOT EXISTS mate_follows (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  other_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, other_id)
);
CREATE INDEX IF NOT EXISTS idx_mate_follows_other ON mate_follows (other_id);
CREATE TABLE IF NOT EXISTS mate_blocks (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  other_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reported BOOLEAN NOT NULL DEFAULT FALSE,
  chat_id TEXT,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, other_id)
);
CREATE INDEX IF NOT EXISTS idx_mate_blocks_other ON mate_blocks (other_id);
CREATE TABLE IF NOT EXISTS mate_news (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  url TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mate_news ON mate_news (user_id, id DESC);
ALTER TABLE mate_people ADD COLUMN IF NOT EXISTS interests TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE mate_people ADD COLUMN IF NOT EXISTS about TEXT NOT NULL DEFAULT '';
ALTER TABLE mate_people ADD COLUMN IF NOT EXISTS budget INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mate_people ADD COLUMN IF NOT EXISTS online BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE mate_people ADD COLUMN IF NOT EXISTS nights BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE mate_people ADD COLUMN IF NOT EXISTS notes BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE mate_people ADD COLUMN IF NOT EXISTS hi TEXT NOT NULL DEFAULT 'ALL';
ALTER TABLE mate_chats ADD COLUMN IF NOT EXISTS nudged BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE mate_people ADD COLUMN IF NOT EXISTS meet TEXT NOT NULL DEFAULT 'ALL';
ALTER TABLE mate_people ADD COLUMN IF NOT EXISTS hailed BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE mate_people ADD COLUMN IF NOT EXISTS called_at TIMESTAMPTZ;
ALTER TABLE mate_chats ADD COLUMN IF NOT EXISTS plan_id TEXT;
ALTER TABLE mate_chats ADD COLUMN IF NOT EXISTS pay_by TEXT;
ALTER TABLE mate_chats ADD COLUMN IF NOT EXISTS pay_state TEXT NOT NULL DEFAULT '';
ALTER TABLE mate_chats ADD COLUMN IF NOT EXISTS pay_from TEXT;
ALTER TABLE mate_chats ADD COLUMN IF NOT EXISTS pay_at TIMESTAMPTZ;
CREATE TABLE IF NOT EXISTS mate_plans (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id TEXT NOT NULL,
  slug TEXT NOT NULL,
  starts_at TIMESTAMPTZ NOT NULL,
  want TEXT NOT NULL DEFAULT 'ALL' CHECK (want IN ('ALL','WOMEN','MEN','GROUP')),
  pay TEXT NOT NULL DEFAULT 'OWN' CHECK (pay IN ('ME','YOU','OWN')),
  note TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT 'OPEN' CHECK (state IN ('OPEN','FULL','OFF')),
  group_id TEXT,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (user_id, event_id)
);
CREATE INDEX IF NOT EXISTS idx_mate_plans_event ON mate_plans (event_id, state);
CREATE TABLE IF NOT EXISTS mate_gifts (
  code TEXT NOT NULL,
  event_id TEXT NOT NULL,
  from_id TEXT NOT NULL,
  to_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (event_id, from_id, to_id)
);
CREATE INDEX IF NOT EXISTS idx_mate_gifts_to ON mate_gifts (to_id, event_id);
CREATE INDEX IF NOT EXISTS idx_mate_gifts_code ON mate_gifts (code);
CREATE TABLE IF NOT EXISTS push_casts (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '/mates',
  who TEXT NOT NULL DEFAULT 'ALL' CHECK (who IN ('ALL','MATES','NEW','WOMEN','MEN','QUIET')),
  every TEXT NOT NULL DEFAULT 'ONCE' CHECK (every IN ('ONCE','DAY','WEEK')),
  next_at TIMESTAMPTZ,
  state TEXT NOT NULL DEFAULT 'WAIT' CHECK (state IN ('WAIT','OFF','DONE')),
  sent INTEGER NOT NULL DEFAULT 0,
  runs INTEGER NOT NULL DEFAULT 0,
  last_at TIMESTAMPTZ,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE push_subs ALTER COLUMN user_id DROP NOT NULL;
ALTER TABLE push_subs ADD COLUMN IF NOT EXISTS last_cast TEXT;
CREATE TABLE IF NOT EXISTS wa_invites (
  phone TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS ga_orders (code TEXT PRIMARY KEY, client TEXT NOT NULL, session TEXT NOT NULL DEFAULT '', at TIMESTAMPTZ NOT NULL DEFAULT NOW());
DROP TABLE IF EXISTS crew_people, crew_seats, crew_answers, crew_lines, crew_votes, crew_mates, crew_blocks, crew_news;
CREATE TABLE IF NOT EXISTS mate_hearts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('NIGHT','PERSON')),
  ref TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, kind, ref)
);
CREATE INDEX IF NOT EXISTS idx_mate_hearts_ref ON mate_hearts (kind, ref);
CREATE TABLE IF NOT EXISTS mate_notes (
  id BIGSERIAL PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('NIGHT','PERSON')),
  ref TEXT NOT NULL,
  body TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'ON' CHECK (state IN ('ON','NEW','OFF')),
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_mate_notes_ref ON mate_notes (kind, ref, id DESC);
CREATE INDEX IF NOT EXISTS idx_mate_notes_user ON mate_notes (user_id, at DESC);
CREATE TABLE IF NOT EXISTS mate_note_reports (
  note_id BIGINT NOT NULL REFERENCES mate_notes(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (note_id, user_id)
);
CREATE TABLE IF NOT EXISTS mate_circles (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  circle TEXT NOT NULL,
  read_id BIGINT NOT NULL DEFAULT 0,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, circle)
);
CREATE INDEX IF NOT EXISTS idx_mate_circles_circle ON mate_circles (circle);
CREATE TABLE IF NOT EXISTS mate_taps (
  slug TEXT PRIMARY KEY,
  n INTEGER NOT NULL DEFAULT 0,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE IF NOT EXISTS event_waits (
  event_id TEXT NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  told_at TIMESTAMPTZ,
  PRIMARY KEY (event_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_event_waits_open ON event_waits (event_id) WHERE told_at IS NULL;
CREATE TABLE IF NOT EXISTS db_awake (
  start TIMESTAMPTZ PRIMARY KEY,
  seen TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
`;
