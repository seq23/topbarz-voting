-- Top Barz booth: the whole schema, written once by P0 (22 Dec 2026). Additive only, ever.
-- A later PR that needs a column or table adds its OWN file in its reserved range and never edits this one:
--   P1 door/pay/codes 0100-0199   P2 session 0200-0299   P3 venue 0300-0399
--   P4 contests/brand 0400-0499   P5 admin/health 0500-0599   (0002-0099 stay free for P0 follow-ups)
-- Rules every table follows (docs/BOOTH.md):
--   * ids are TEXT, made by the server; times are UTC ISO-8601 TEXT; money is whole cents (INTEGER).
--   * a FACT table has `is_sample INTEGER NOT NULL` with no default, so every insert says live (0) or sample (1);
--     reset deletes only is_sample = 0 rows. audit_log is the one fact table never reset: it is insert-only.
--   * there are NO price or split defaults here: those come only from venue / booth / campaign rows seeded from a seed file.
--   * nothing here can hold a bank number, a card number or a Wi-Fi password.

-- ── Settings and mode ──────────────────────────────────────────────────────────────────────
-- meta: `mode` = 'test' is the DB half of the test-mode guard (functions/_lib/core/guard.js).
CREATE TABLE meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- settings: every limit (recording_seconds, total_attempts, countdown_seconds, access_code_minutes, reset_seconds,
-- code_cooldown_seconds, calibration_ms ...). scope is 'global', 'venue:<id>' or 'booth:<id>'; the narrowest wins.
CREATE TABLE settings (
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (scope, key)
);

-- ── People ─────────────────────────────────────────────────────────────────────────────────
CREATE TABLE venues (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  city TEXT NOT NULL,
  state TEXT NOT NULL,
  timezone TEXT NOT NULL,
  venue_share_bps INTEGER NOT NULL CHECK (venue_share_bps BETWEEN 0 AND 10000),
  share_basis TEXT NOT NULL CHECK (share_basis IN ('gross_sale', 'net_of_fees')),
  fee_payer TEXT NOT NULL CHECK (fee_payer IN ('platform', 'venue')),
  platform_fee_cents INTEGER NOT NULL CHECK (platform_fee_cents >= 0),
  min_price_cents INTEGER NOT NULL CHECK (min_price_cents >= 0),
  max_price_cents INTEGER NOT NULL CHECK (max_price_cents >= min_price_cents),
  active INTEGER NOT NULL DEFAULT 1,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1)),
  created_at TEXT NOT NULL
);

-- accounts: PBKDF2-SHA256 hashes. hq roles have no venue; venue roles always have one. venue_id of a request comes from this
-- row through the signed session, never from a URL or body.
CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('hq_owner', 'hq_support', 'hq_viewer', 'venue_owner', 'venue_manager')),
  venue_id TEXT REFERENCES venues(id),
  pw_hash TEXT NOT NULL,
  pw_salt TEXT NOT NULL,
  pw_iterations INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  last_login_at TEXT,
  CHECK ((role LIKE 'hq_%' AND venue_id IS NULL) OR (role LIKE 'venue_%' AND venue_id IS NOT NULL))
);

CREATE TABLE venue_members (
  venue_id TEXT NOT NULL REFERENCES venues(id),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  role TEXT NOT NULL CHECK (role IN ('venue_owner', 'venue_manager')),
  created_at TEXT NOT NULL,
  PRIMARY KEY (venue_id, account_id)
);

-- Contacts for a location. There is deliberately no Wi-Fi password column.
CREATE TABLE venue_contacts (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL REFERENCES venues(id),
  role TEXT NOT NULL,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  after_hours INTEGER NOT NULL DEFAULT 0,
  notes TEXT,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1)),
  created_at TEXT NOT NULL
);

-- ── Booths, devices and prices ─────────────────────────────────────────────────────────────
CREATE TABLE booths (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL REFERENCES venues(id),
  slug TEXT NOT NULL UNIQUE,           -- the :slug in /booth/:slug and /pay/:booth
  name TEXT NOT NULL,
  device_mode TEXT NOT NULL CHECK (device_mode IN ('one_device', 'two_device')),
  sales_paused INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1)),
  created_at TEXT NOT NULL
);

CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  booth_id TEXT NOT NULL REFERENCES booths(id),
  label TEXT,
  token_hash TEXT NOT NULL UNIQUE,     -- SHA-256 of the pairing token; the token itself is shown once
  user_agent TEXT,
  paired_at TEXT NOT NULL,
  last_seen_at TEXT,
  revoked_at TEXT,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);

-- prices: base price history per booth. The newest row with effective_from <= now is the base price.
CREATE TABLE prices (
  id TEXT PRIMARY KEY,
  booth_id TEXT NOT NULL REFERENCES booths(id),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  effective_from TEXT NOT NULL,
  set_by TEXT,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1)),
  created_at TEXT NOT NULL
);

-- price_schedules: happy hour. days is a comma list of Mon,Tue,Wed,Thu,Fri,Sat,Sun; start_local inclusive, end_local exclusive, in the venue's zone.
CREATE TABLE price_schedules (
  id TEXT PRIMARY KEY,
  booth_id TEXT NOT NULL REFERENCES booths(id),
  name TEXT NOT NULL,
  days TEXT NOT NULL,
  start_local TEXT NOT NULL,
  end_local TEXT NOT NULL,
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  active INTEGER NOT NULL DEFAULT 0,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1)),
  created_at TEXT NOT NULL
);

-- promo_codes: FREETEST is a row here, never a branch in code. test_mode_only rows are refused unless the guard passes.
CREATE TABLE promo_codes (
  code TEXT PRIMARY KEY,
  venue_id TEXT REFERENCES venues(id),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  test_mode_only INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1)),
  created_at TEXT NOT NULL
);

-- ── Brand campaigns and sponsorship ────────────────────────────────────────────────────────
CREATE TABLE campaigns (
  id TEXT PRIMARY KEY,
  brand_name TEXT NOT NULL,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  must_include TEXT,
  accent_color TEXT,
  beat_id TEXT REFERENCES beats(id),
  session_paid_by TEXT NOT NULL CHECK (session_paid_by IN ('brand', 'customer')),
  brand_pays_cents INTEGER NOT NULL CHECK (brand_pays_cents >= 0),
  venue_share_bps INTEGER NOT NULL CHECK (venue_share_bps BETWEEN 0 AND 10000),
  separate_ad_use_consent INTEGER NOT NULL DEFAULT 1,
  report_token_hash TEXT UNIQUE,       -- SHA-256 of the /brand/:reportToken value
  starts_at TEXT,
  ends_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft', 'live', 'ended')),
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1)),
  created_at TEXT NOT NULL
);

-- sponsorship_lines: a separate ledger. It never feeds session sales.
CREATE TABLE sponsorship_lines (
  id TEXT PRIMARY KEY,
  campaign_id TEXT REFERENCES campaigns(id),
  venue_id TEXT REFERENCES venues(id),
  booth_id TEXT REFERENCES booths(id),
  label TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);

-- ── Beats ──────────────────────────────────────────────────────────────────────────────────
CREATE TABLE beats (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  genre TEXT,
  bpm INTEGER,
  file_key TEXT,                       -- R2 key under beats/, filled by P2's load-beats
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE venue_beats (
  venue_id TEXT NOT NULL REFERENCES venues(id),
  beat_id TEXT NOT NULL REFERENCES beats(id),
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (venue_id, beat_id)
);

-- ── Orders, codes and sessions ─────────────────────────────────────────────────────────────
-- The price, the split basis and who pays the fee are SAVED ON THE ORDER at sale time; reports read these, never current settings.
CREATE TABLE orders (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL REFERENCES venues(id),
  booth_id TEXT NOT NULL REFERENCES booths(id),
  campaign_id TEXT REFERENCES campaigns(id),
  customer_name TEXT,
  customer_email TEXT,
  payment_kind TEXT NOT NULL CHECK (payment_kind IN ('simulated', 'stripe_test', 'freetest', 'brand')),
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  price_source TEXT NOT NULL CHECK (price_source IN ('base', 'schedule', 'promo', 'brand')),
  promo_code TEXT,
  venue_share_bps INTEGER NOT NULL,
  share_basis TEXT NOT NULL CHECK (share_basis IN ('gross_sale', 'net_of_fees')),
  fee_payer TEXT NOT NULL CHECK (fee_payer IN ('platform', 'venue')),
  fee_cents INTEGER NOT NULL CHECK (fee_cents >= 0),
  venue_cents INTEGER NOT NULL CHECK (venue_cents >= 0),
  platform_cents INTEGER NOT NULL,
  stripe_event_id TEXT UNIQUE,         -- idempotency: the same webhook event twice makes one order
  stripe_session_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('paid', 'refunded', 'cancelled')),
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1)),
  created_at TEXT NOT NULL
);
CREATE INDEX orders_booth_time ON orders (booth_id, created_at);
CREATE INDEX orders_venue_time ON orders (venue_id, is_sample, created_at);

-- stripe_events: every webhook event id seen, for idempotency and "last webhook received".
CREATE TABLE stripe_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  received_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);

-- access_codes: moves only by UPDATE ... WHERE state = ? (see BOOTH.md). No 'locked' state exists.
CREATE TABLE access_codes (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL UNIQUE REFERENCES orders(id),
  booth_id TEXT NOT NULL REFERENCES booths(id),
  venue_id TEXT NOT NULL REFERENCES venues(id),
  code TEXT NOT NULL CHECK (length(code) = 4),
  state TEXT NOT NULL CHECK (state IN ('unused', 'door_opened', 'active', 'used', 'expired', 'refunded', 'cancelled')),
  turn_started_at TEXT,                -- the 15-minute expiry clock starts here, at the customer's turn
  expires_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);
-- unique among a booth's LIVE codes only
CREATE UNIQUE INDEX access_codes_live ON access_codes (booth_id, code) WHERE state IN ('unused', 'door_opened', 'active');

-- code_attempts: every try at the keypad, for the 5-wrong-tries cooldown and the audit trail.
CREATE TABLE code_attempts (
  id TEXT PRIMARY KEY,
  booth_id TEXT NOT NULL REFERENCES booths(id),
  venue_id TEXT NOT NULL REFERENCES venues(id),
  code_tried TEXT NOT NULL,
  ok INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);
CREATE INDEX code_attempts_booth_time ON code_attempts (booth_id, created_at);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL REFERENCES venues(id),
  booth_id TEXT NOT NULL REFERENCES booths(id),
  order_id TEXT NOT NULL REFERENCES orders(id),
  code_id TEXT REFERENCES access_codes(id),
  beat_id TEXT REFERENCES beats(id),
  total_attempts INTEGER NOT NULL,     -- copied from settings at start; the limit is enforced from this row
  favourite_take_id TEXT,
  state TEXT NOT NULL CHECK (state IN ('started', 'recording', 'finished', 'abandoned')),
  started_at TEXT NOT NULL,
  ended_at TEXT,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);

CREATE TABLE takes (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id),
  venue_id TEXT NOT NULL REFERENCES venues(id),
  booth_id TEXT NOT NULL REFERENCES booths(id),
  attempt_no INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('started', 'uploaded', 'failed')),
  vocal_key TEXT,                      -- R2 live/<session>/<take>-vocal.wav
  mix_key TEXT,                        -- R2 live/<session>/<take>-mix.wav
  duration_ms INTEGER,
  started_at TEXT NOT NULL,
  uploaded_at TEXT,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1)),
  UNIQUE (session_id, attempt_no)
);

CREATE TABLE songs (
  id TEXT PRIMARY KEY,                 -- the 32-byte base64url id used in /s/<id>
  venue_id TEXT NOT NULL REFERENCES venues(id),
  booth_id TEXT NOT NULL REFERENCES booths(id),
  session_id TEXT NOT NULL REFERENCES sessions(id),
  take_id TEXT NOT NULL REFERENCES takes(id),
  title TEXT,
  display_name TEXT,
  visibility TEXT NOT NULL CHECK (visibility IN ('private', 'public')),
  delivered_at TEXT,
  email_status TEXT,
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);

CREATE TABLE consents (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  venue_id TEXT NOT NULL REFERENCES venues(id),
  kind TEXT NOT NULL CHECK (kind IN ('recording_terms', 'age_21', 'marketing', 'ad_use')),
  wording_hash TEXT NOT NULL,
  wording TEXT NOT NULL,               -- the exact words the customer saw, saved verbatim
  version TEXT NOT NULL,
  given INTEGER NOT NULL CHECK (given IN (0, 1)),
  source TEXT NOT NULL,
  created_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);

-- ── Contests and voting ────────────────────────────────────────────────────────────────────
CREATE TABLE contests (
  id TEXT PRIMARY KEY,
  venue_id TEXT REFERENCES venues(id), -- NULL for a brand challenge that spans venues
  campaign_id TEXT REFERENCES campaigns(id),
  kind TEXT NOT NULL CHECK (kind IN ('bar', 'brand')),
  name TEXT NOT NULL,
  prompt TEXT,
  prize_text TEXT NOT NULL,
  prize_real INTEGER NOT NULL DEFAULT 0 CHECK (prize_real IN (0, 1)),  -- the server refuses 1 while BOOTH_MODE is test
  winner_method TEXT NOT NULL CHECK (winner_method IN ('most_votes')),
  flyer_key TEXT,
  starts_at TEXT,
  ends_at TEXT,
  status TEXT NOT NULL CHECK (status IN ('draft', 'live', 'ended')),
  created_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);

-- UNIQUE(song_id): a song enters the bar contest OR the brand challenge, never both.
CREATE TABLE contest_entries (
  id TEXT PRIMARY KEY,
  contest_id TEXT NOT NULL REFERENCES contests(id),
  song_id TEXT NOT NULL UNIQUE REFERENCES songs(id),
  venue_id TEXT REFERENCES venues(id),
  public_ok INTEGER NOT NULL DEFAULT 0,
  ad_use_ok INTEGER NOT NULL DEFAULT 0,
  entered_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);

CREATE TABLE contest_winners (
  id TEXT PRIMARY KEY,
  contest_id TEXT NOT NULL UNIQUE REFERENCES contests(id),
  entry_id TEXT NOT NULL REFERENCES contest_entries(id),
  votes INTEGER NOT NULL,
  confirmed_at TEXT,
  confirmed_by TEXT,
  created_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);

-- vote_events: append-only. One ACTIVE row per voter per entry; a changed vote adds a row and retires the old one.
CREATE TABLE vote_events (
  id TEXT PRIMARY KEY,
  contest_id TEXT NOT NULL REFERENCES contests(id),
  entry_id TEXT NOT NULL REFERENCES contest_entries(id),
  voter_key TEXT NOT NULL,             -- hash of first name + email + device cookie
  first_name TEXT NOT NULL,
  email TEXT NOT NULL,
  device_id TEXT NOT NULL,
  flag TEXT NOT NULL DEFAULT 'unverified_test',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);
CREATE UNIQUE INDEX vote_events_one_active ON vote_events (entry_id, voter_key) WHERE active = 1;

-- ── Money out ──────────────────────────────────────────────────────────────────────────────
-- connect_accounts: one row per venue. No bank details are ever stored; Stripe holds them.
CREATE TABLE connect_accounts (
  venue_id TEXT PRIMARY KEY REFERENCES venues(id),
  stripe_account_id TEXT,
  state TEXT NOT NULL CHECK (state IN ('not_connected', 'more_info_needed', 'ready', 'paid', 'failed')),
  state_reason TEXT,
  simulated INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);

CREATE TABLE payout_records (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL REFERENCES venues(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  state TEXT NOT NULL CHECK (state IN ('pending', 'paid', 'failed')),
  simulated INTEGER NOT NULL,
  stripe_transfer_id TEXT,
  failure_reason TEXT,
  created_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);

-- ── Health, commands and service ───────────────────────────────────────────────────────────
CREATE TABLE booth_events (
  id TEXT PRIMARY KEY,
  venue_id TEXT REFERENCES venues(id),
  booth_id TEXT REFERENCES booths(id),
  type TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);
CREATE INDEX booth_events_booth_time ON booth_events (booth_id, created_at);

CREATE TABLE device_checkins (
  id TEXT PRIMARY KEY,
  booth_id TEXT NOT NULL REFERENCES booths(id),
  device_id TEXT REFERENCES devices(id),
  kind TEXT NOT NULL CHECK (kind IN ('heartbeat', 'closing')),
  app_version TEXT,
  details TEXT,                        -- JSON of what the page could really measure
  created_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);
CREATE INDEX device_checkins_booth_time ON device_checkins (booth_id, created_at);

CREATE TABLE diagnostic_runs (
  id TEXT PRIMARY KEY,
  booth_id TEXT NOT NULL REFERENCES booths(id),
  results TEXT NOT NULL,               -- JSON; a check that cannot be measured says SIMULATED or not_available, never green
  created_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);

-- booth_commands: a fixed list. There is no command or state that locks anyone in.
CREATE TABLE booth_commands (
  id TEXT PRIMARY KEY,
  booth_id TEXT NOT NULL REFERENCES booths(id),
  type TEXT NOT NULL CHECK (type IN ('reload', 'reset_session', 'play_test_sound', 'mic_test', 'retry_uploads', 'open_door', 'pause_sales', 'resume_sales')),
  state TEXT NOT NULL CHECK (state IN ('queued', 'received', 'finished', 'failed')),
  requested_by TEXT,
  result TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);

-- incidents: one OPEN row per booth per kind, so one alert per problem.
CREATE TABLE incidents (
  id TEXT PRIMARY KEY,
  booth_id TEXT NOT NULL REFERENCES booths(id),
  kind TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open', 'closed')),
  reason TEXT NOT NULL,
  next_step TEXT,
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);
CREATE UNIQUE INDEX incidents_one_open ON incidents (booth_id, kind) WHERE state = 'open';

CREATE TABLE service_records (
  id TEXT PRIMARY KEY,
  booth_id TEXT NOT NULL REFERENCES booths(id),
  venue_id TEXT NOT NULL REFERENCES venues(id),
  kind TEXT NOT NULL,
  note TEXT,
  created_by TEXT,
  created_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);

-- email_log: the test-mode cap of 20 a day, and "last email accepted".
CREATE TABLE email_log (
  id TEXT PRIMARY KEY,
  to_hash TEXT NOT NULL,               -- SHA-256 of the address, never the address
  subject TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('accepted', 'failed', 'team_only', 'cap')),
  created_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);
CREATE INDEX email_log_time ON email_log (created_at);

-- audit_log: insert-only, enforced twice (no code path issues UPDATE or DELETE, and these triggers refuse them).
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_account_id TEXT,
  actor_role TEXT,
  action TEXT NOT NULL,
  target TEXT,
  reason TEXT,
  detail TEXT,
  created_at TEXT NOT NULL
);
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is insert-only'); END;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log BEGIN SELECT RAISE(ABORT, 'audit_log is insert-only'); END;
