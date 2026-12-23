-- P3 (bar dashboard). Additive only.
-- A simulated payout is "on the way" until settles_at, then becomes settles_as. It is worked out when someone looks (no cron).
ALTER TABLE payout_records ADD COLUMN settles_at TEXT;
ALTER TABLE payout_records ADD COLUMN settles_as TEXT CHECK (settles_as IN ('paid', 'failed'));
CREATE INDEX payout_records_venue ON payout_records (venue_id, is_sample, created_at);

INSERT OR IGNORE INTO settings (scope, key, value, updated_at) VALUES
  ('global', 'sim_payout_seconds', '6', '2026-12-23T00:00:00.000Z');
