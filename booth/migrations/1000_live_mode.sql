-- Ready for real money, switched off. Additive only. Nothing here turns anything on: the database's mode stays 'test', no sales
-- switch row exists (which reads as OFF), and no bar has a tax answer.

-- Filled from Stripe's signed event: 1 is real money, 0 is Stripe test mode, NULL is no card payment (simulated, free, sample).
ALTER TABLE orders ADD COLUMN stripe_livemode INTEGER;
-- The sales tax inside the price (0 when the bar's answer is "not taxable" or there is no answer yet).
ALTER TABLE orders ADD COLUMN tax_cents INTEGER NOT NULL DEFAULT 0;
-- The version of the terms, refunds and privacy pages the guest saw at checkout.
ALTER TABLE checkouts ADD COLUMN terms_version TEXT;
ALTER TABLE orders ADD COLUMN terms_version TEXT;

-- Each bar's tax answer, with who confirmed it and when. Blank is not an answer.
CREATE TABLE venue_tax (
  venue_id TEXT PRIMARY KEY REFERENCES venues(id),
  answer TEXT NOT NULL CHECK (answer IN ('rate', 'not_taxable')),
  rate_bps INTEGER NOT NULL CHECK (rate_bps >= 0 AND rate_bps < 3000 AND (answer = 'rate') = (rate_bps > 0)),
  adviser TEXT NOT NULL,
  confirmed_on TEXT NOT NULL,
  saved_by TEXT NOT NULL,
  saved_at TEXT NOT NULL
);

INSERT OR IGNORE INTO settings (scope, key, value, updated_at) VALUES ('global', 'live_daily_ceiling_cents', '100000', '2026-12-24T00:00:00.000Z');

INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('schema_version', '1000_live_mode', '2026-12-24T00:00:00.000Z');
