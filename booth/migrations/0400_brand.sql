-- P4 (contests, voting, the sponsored challenge, the brand report). Additive only.
-- campaign_booths: which booths a sponsored challenge runs at. A booth sits in one live campaign at a time (the API checks).
CREATE TABLE campaign_booths (
  campaign_id TEXT NOT NULL REFERENCES campaigns(id),
  booth_id TEXT NOT NULL REFERENCES booths(id),
  venue_id TEXT NOT NULL REFERENCES venues(id),
  created_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1)),
  PRIMARY KEY (campaign_id, booth_id)
);
CREATE INDEX campaign_booths_booth ON campaign_booths (booth_id);

-- A sponsorship line belongs to the order that earned it: one line per order, so a repeated fulfil cannot pay a bar twice.
-- amount_cents stays the bar's cut (what sponsorSince adds up); brand_cents is what the brand paid for that session.
ALTER TABLE sponsorship_lines ADD COLUMN order_id TEXT REFERENCES orders(id);
ALTER TABLE sponsorship_lines ADD COLUMN brand_cents INTEGER;
CREATE UNIQUE INDEX sponsorship_lines_order ON sponsorship_lines (order_id) WHERE order_id IS NOT NULL;

-- The quick contest and the brand challenge find their entries and votes by contest.
CREATE INDEX contest_entries_contest ON contest_entries (contest_id);
CREATE INDEX vote_events_contest ON vote_events (contest_id, active);
