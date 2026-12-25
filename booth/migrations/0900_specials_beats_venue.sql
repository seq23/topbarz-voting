-- Specials, promo limits, bar beat uploads, the bar's look, prize tracking and a featured song. Additive only.

-- A special is a dated price beside the weekly happy hours. Times are stored in UTC; the bar types them on its own clock.
CREATE TABLE specials (
  id TEXT PRIMARY KEY,
  venue_id TEXT NOT NULL REFERENCES venues(id),
  booth_id TEXT NOT NULL REFERENCES booths(id),
  name TEXT NOT NULL,
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL CHECK (ends_at > starts_at),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_by TEXT,
  created_at TEXT NOT NULL,
  stopped_at TEXT,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);
CREATE INDEX specials_booth ON specials (booth_id, active, ends_at);

-- A code's limits. A use is a paid checkout, or an unpaid one still holding its price; it is counted, never stored.
ALTER TABLE promo_codes ADD COLUMN max_uses INTEGER CHECK (max_uses IS NULL OR max_uses > 0);
ALTER TABLE promo_codes ADD COLUMN ends_at TEXT;
ALTER TABLE promo_codes ADD COLUMN created_by TEXT;
ALTER TABLE promo_codes ADD COLUMN stopped_at TEXT;
-- Set when the person left a pay page for a new one: the old one stops holding a code's use.
ALTER TABLE checkouts ADD COLUMN released_at TEXT;
CREATE INDEX checkouts_promo ON checkouts (promo_code, state);

-- Who said they may use a beat, and whether Top Barz allowed it. An uploaded beat stays off (beats.active = 0) until approved.
CREATE TABLE beat_rights (
  beat_id TEXT PRIMARY KEY REFERENCES beats(id),
  venue_id TEXT REFERENCES venues(id), -- NULL for Top Barz's own beats
  status TEXT NOT NULL CHECK (status IN ('waiting', 'approved', 'refused', 'taken_down')),
  statement TEXT NOT NULL,
  agreed_by TEXT NOT NULL,
  agreed_at TEXT NOT NULL,
  decided_by TEXT,
  decided_at TEXT,
  reason TEXT,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);
CREATE INDEX beat_rights_status ON beat_rights (status, agreed_at);
INSERT OR IGNORE INTO beat_rights (beat_id, venue_id, status, statement, agreed_by, agreed_at, is_sample)
  SELECT id, NULL, 'approved', 'Loaded by Top Barz before bars could upload beats. No rights statement was ticked at the time.', 'Top Barz', created_at, 0 FROM beats;

-- The bar's look on the pages its customers see, its featured beat, and one featured song.
ALTER TABLE venues ADD COLUMN logo_key TEXT;
ALTER TABLE venues ADD COLUMN accent_color TEXT;
ALTER TABLE venues ADD COLUMN featured_beat_id TEXT;
ALTER TABLE venues ADD COLUMN featured_song_id TEXT;
ALTER TABLE venues ADD COLUMN featured_by TEXT;
ALTER TABLE venues ADD COLUMN featured_at TEXT;

-- Where the prize has got to, and who moved it there.
ALTER TABLE contests ADD COLUMN prize_status TEXT CHECK (prize_status IN ('owed', 'contacted', 'claimed', 'handed_over'));
ALTER TABLE contests ADD COLUMN prize_by TEXT;
ALTER TABLE contests ADD COLUMN prize_at TEXT;

-- A disqualified entry keeps its row and its votes; it just no longer stands.
ALTER TABLE contest_entries ADD COLUMN disqualified_at TEXT;
ALTER TABLE contest_entries ADD COLUMN disqualified_by TEXT;
ALTER TABLE contest_entries ADD COLUMN disqualified_reason TEXT;

INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('schema_version', '0900_specials_beats_venue', '2026-12-24T00:00:00.000Z');
