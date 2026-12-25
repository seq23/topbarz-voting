-- The line at the bar. An unpaid checkout keeps its place for unpaid_minutes; a guest who left can be taken out of the line
-- and put back at the end; one phone can hold only so many free places. Additive only.
ALTER TABLE checkouts ADD COLUMN held_at TEXT;       -- when this checkout took its place in the line
ALTER TABLE checkouts ADD COLUMN checked_at TEXT;    -- when Stripe was last asked to close its page, so a silent Stripe is not asked on every screen refresh
ALTER TABLE checkouts ADD COLUMN device TEXT;        -- a hash of the phone's own booth cookie, never the address it came from
ALTER TABLE access_codes ADD COLUMN skipped_at TEXT; -- taken out of the line by the bar or HQ; NULL when the guest is back
ALTER TABLE access_codes ADD COLUMN skipped_by TEXT; -- the account that pressed it
ALTER TABLE access_codes ADD COLUMN line_at TEXT;    -- when the guest came back: their place is from then, not from when they paid

-- The three waits are access_code_minutes and line_minutes (already here) and unpaid_minutes. HQ changes them on the booth's page.
INSERT OR IGNORE INTO settings (scope, key, value, updated_at) VALUES
  ('global', 'unpaid_minutes', '10', '2026-12-25T00:00:00.000Z'),
  ('global', 'free_places_per_phone', '3', '2026-12-25T00:00:00.000Z');

INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('schema_version', '1020_line_wait', '2026-12-25T00:00:00.000Z');
