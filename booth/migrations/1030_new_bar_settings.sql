-- A database nobody seeded has to be able to open a booth headquarters adds: these are the session and check-in times that
-- until now only the seed wrote. OR IGNORE: a database that already has its own values keeps them.
INSERT OR IGNORE INTO settings (scope, key, value, updated_at) VALUES
  ('global', 'total_attempts', '3', '2026-12-25T00:00:00.000Z'),
  ('global', 'countdown_seconds', '5', '2026-12-25T00:00:00.000Z'),
  ('global', 'access_code_minutes', '15', '2026-12-25T00:00:00.000Z'),
  ('global', 'reset_seconds', '10', '2026-12-25T00:00:00.000Z'),
  ('global', 'health_checkin_seconds', '60', '2026-12-25T00:00:00.000Z'),
  ('global', 'health_down_after_seconds', '300', '2026-12-25T00:00:00.000Z');

INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('schema_version', '1030_new_bar_settings', '2026-12-25T00:00:00.000Z');
