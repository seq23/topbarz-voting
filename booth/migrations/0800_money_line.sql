-- Money and line. Additive only. TEST money: nothing here can move real money.
--
-- ledger: the one record of money. settleMoney() (functions/_lib/money/ledger.js) is its only writer, rows are inserted and never
-- changed, and every total and payout is a sum of them. `ref` is what stops the same thing being written twice. An order's own row
-- is never changed by a money action.
CREATE TABLE ledger (
  id TEXT PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE,            -- sale:<order>, refund:<refund>, refund_failed:<refund>, dispute:<dispute>, reissue:<..>, make_good:<order>:<incident>
  order_id TEXT NOT NULL REFERENCES orders(id),
  venue_id TEXT NOT NULL REFERENCES venues(id),
  booth_id TEXT NOT NULL REFERENCES booths(id),
  kind TEXT NOT NULL CHECK (kind IN ('sale', 'refund', 'refund_failed', 'dispute', 'reissue', 'make_good')),
  gross_cents INTEGER NOT NULL,        -- what the guest paid (+) or got back (-)
  fee_cents INTEGER NOT NULL,          -- the card fee; never given back on a refund
  venue_cents INTEGER NOT NULL,        -- the bar's share
  platform_cents INTEGER NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1)),
  created_at TEXT NOT NULL,
  CHECK (gross_cents = fee_cents + venue_cents + platform_cents)
);
CREATE INDEX ledger_order ON ledger (order_id, kind);
CREATE INDEX ledger_venue ON ledger (venue_id, is_sample, created_at);

-- Older orders get their rows here (and on first read, for rows written by hand later). The orders themselves are not touched.
INSERT OR IGNORE INTO ledger (id, ref, order_id, venue_id, booth_id, kind, gross_cents, fee_cents, venue_cents, platform_cents, is_sample, created_at)
  SELECT 'led_' || lower(hex(randomblob(12))), 'sale:' || id, id, venue_id, booth_id, 'sale', price_cents, fee_cents, venue_cents, price_cents - fee_cents - venue_cents, is_sample, created_at
  FROM orders WHERE status IN ('paid', 'refunded');
INSERT OR IGNORE INTO ledger (id, ref, order_id, venue_id, booth_id, kind, gross_cents, fee_cents, venue_cents, platform_cents, is_sample, created_at)
  SELECT 'led_' || lower(hex(randomblob(12))), 'refund:before:' || id, id, venue_id, booth_id, 'refund', -price_cents, 0, -venue_cents, venue_cents - price_cents, is_sample, created_at
  FROM orders WHERE status = 'refunded';

-- orders_now: an order as it stands today, with its money summed from the ledger. status_now is what every page and check reads.
CREATE VIEW orders_now AS
  SELECT o.*, COALESCE(m.gross, 0) AS net_gross_cents, COALESCE(m.fee, 0) AS net_fee_cents, COALESCE(m.venue, 0) AS net_venue_cents, COALESCE(m.platform, 0) AS net_platform_cents,
         CASE WHEN o.status = 'paid' AND m.reversed > 0 AND m.gross <= 0 THEN 'refunded' ELSE o.status END AS status_now
  FROM orders o LEFT JOIN (
    SELECT order_id, SUM(gross_cents) AS gross, SUM(fee_cents) AS fee, SUM(venue_cents) AS venue, SUM(platform_cents) AS platform,
           SUM(CASE WHEN kind IN ('refund', 'dispute') THEN 1 ELSE 0 END) AS reversed
    FROM ledger GROUP BY order_id) m ON m.order_id = o.id;

-- refunds: one row per time someone asked for money back. The amount asked for is held against the order from this moment, so two
-- asks can never add up to more than was paid. It reaches the ledger only when the card company confirms it (or, with no card
-- company, when the labelled SIMULATED path does).
CREATE TABLE refunds (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  venue_id TEXT NOT NULL REFERENCES venues(id),
  booth_id TEXT NOT NULL REFERENCES booths(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  state TEXT NOT NULL CHECK (state IN ('requested', 'pending', 'succeeded', 'failed', 'unknown')),
  simulated INTEGER NOT NULL CHECK (simulated IN (0, 1)),
  request_key TEXT NOT NULL,           -- the same press twice is one refund
  stripe_refund_id TEXT UNIQUE,
  absorb TEXT NOT NULL CHECK (absorb IN ('platform', 'venue')), -- who takes the card fee, as it was set when asked
  failure TEXT,
  asked_by TEXT NOT NULL,              -- an account id, 'guest' or 'stripe'
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (order_id, request_key)
);
CREATE INDEX refunds_state ON refunds (state, created_at);

CREATE TABLE disputes (
  id TEXT PRIMARY KEY,                 -- Stripe's dispute id
  order_id TEXT NOT NULL REFERENCES orders(id),
  amount_cents INTEGER NOT NULL CHECK (amount_cents >= 0),
  state TEXT NOT NULL CHECK (state IN ('open', 'won', 'lost')),
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX disputes_order ON disputes (order_id);

-- remedies: what a guest was given when a turn did not happen. One per order per incident; 'replacement' is its own incident, so an
-- order has at most one self-serve replacement ever.
CREATE TABLE remedies (
  id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  incident TEXT NOT NULL,              -- a booth_outages id, or 'replacement'
  kind TEXT NOT NULL CHECK (kind IN ('replacement', 'make_good')),
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1)),
  created_at TEXT NOT NULL,
  UNIQUE (order_id, incident)
);

-- One "your turn" email per turn: the row is written before the send. No address is kept here.
CREATE TABLE turn_emails (
  turn_key TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders(id),
  status TEXT NOT NULL,
  created_at TEXT NOT NULL
);

ALTER TABLE orders ADD COLUMN stripe_payment_intent TEXT;
CREATE INDEX orders_payment_intent ON orders (stripe_payment_intent);
-- connect_accounts.stripe_account_id has existed since 0001; one Stripe account belongs to one bar.
CREATE UNIQUE INDEX connect_accounts_stripe ON connect_accounts (stripe_account_id) WHERE stripe_account_id IS NOT NULL;

INSERT OR IGNORE INTO settings (scope, key, value, updated_at) VALUES
  ('global', 'refund_absorb', 'platform', '2026-12-24T00:00:00.000Z'),
  ('global', 'line_max', '10', '2026-12-24T00:00:00.000Z'),
  ('global', 'line_minutes', '10', '2026-12-24T00:00:00.000Z'),
  ('global', 'replacement_hours', '24', '2026-12-24T00:00:00.000Z');

INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('schema_version', '0800_money_line', '2026-12-24T00:00:00.000Z');
