-- P1 (door, pay, codes). Additive only.
-- checkouts: one row per opened pay page. The price is LOCKED here when the page opens; a later price change never touches it.
-- An order and a door code are created from this row only by fulfil() (functions/_lib/pay/fulfil.js), after a verified payment event
-- or on the server for a $0 order. order_id and code_id are chosen when the page opens, so fulfilling twice can only make one of each.
CREATE TABLE checkouts (
  id TEXT PRIMARY KEY,                 -- 32 random bytes; whoever holds it can see this one checkout's code
  booth_id TEXT NOT NULL REFERENCES booths(id),
  venue_id TEXT NOT NULL REFERENCES venues(id),
  campaign_id TEXT REFERENCES campaigns(id),
  order_id TEXT NOT NULL UNIQUE,
  code_id TEXT NOT NULL UNIQUE,
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  price_source TEXT NOT NULL CHECK (price_source IN ('base', 'schedule', 'promo', 'brand')),
  promo_code TEXT,
  customer_name TEXT,
  customer_email TEXT,
  consents TEXT,                       -- JSON of what was ticked; becomes consents rows with the order
  state TEXT NOT NULL CHECK (state IN ('open', 'paid')),
  stripe_session_id TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,            -- an unpaid page stops taking a new payment after this; a payment already made is always honoured
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);
CREATE INDEX checkouts_booth_time ON checkouts (booth_id, created_at);

-- Limits P1 needs as settings rows (never constants in code). A narrower row (venue:<id>, booth:<id>) still wins.
INSERT OR IGNORE INTO settings (scope, key, value, updated_at) VALUES
  ('global', 'checkout_minutes', '30', '2026-12-23T00:00:00.000Z'),
  ('global', 'code_wrong_tries', '5', '2026-12-23T00:00:00.000Z'),
  ('global', 'code_cooldown_seconds', '30', '2026-12-23T00:00:00.000Z'),
  ('global', 'door_open_seconds', '60', '2026-12-23T00:00:00.000Z'),
  ('global', 'session_max_minutes', '20', '2026-12-23T00:00:00.000Z'),
  ('global', 'card_fee_bps', '290', '2026-12-23T00:00:00.000Z'),
  ('global', 'card_fee_fixed_cents', '30', '2026-12-23T00:00:00.000Z');
