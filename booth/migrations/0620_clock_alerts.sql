-- Leftovers: the clock, the down alert and starter ideas. Additive only.

-- booth_outages: one row per time a booth could not serve. One OPEN row per booth, so two pages reloading at once still make one alert.
CREATE TABLE booth_outages (
  id TEXT PRIMARY KEY,
  booth_id TEXT NOT NULL REFERENCES booths(id),
  venue_id TEXT NOT NULL REFERENCES venues(id),
  reason TEXT NOT NULL,
  next_step TEXT,
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);
CREATE UNIQUE INDEX booth_outages_one_open ON booth_outages (booth_id) WHERE closed_at IS NULL;

-- alert_emails: one row per person per alert. The unique index is what stops a second send; the clock retries a row that failed.
-- No address is stored here: it is read from the account at send time.
CREATE TABLE alert_emails (
  id TEXT PRIMARY KEY,
  outage_id TEXT NOT NULL REFERENCES booth_outages(id),
  kind TEXT NOT NULL CHECK (kind IN ('down', 'clear')),
  account_id TEXT NOT NULL REFERENCES accounts(id),
  status TEXT NOT NULL CHECK (status IN ('pending', 'sending', 'accepted', 'team_only', 'failed', 'cap', 'unconfigured')),
  created_at TEXT NOT NULL,
  tried_at TEXT,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);
CREATE UNIQUE INDEX alert_emails_once ON alert_emails (outage_id, kind, account_id);
CREATE INDEX alert_emails_due ON alert_emails (status, created_at);

-- Up to three short lines a sponsor's challenge suggests saying, typed by headquarters. NULL = the three house lines.
ALTER TABLE campaigns ADD COLUMN starter_ideas TEXT;

INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('schema_version', '0620_clock_alerts', '2026-12-24T00:00:00.000Z');
