-- P2 (record, hear it, keep it). Additive only.
-- calibration_ms: extra delay to take off the voice at one booth, measured once on the real iPad and headphones. 0 until measured.
-- song_link_days: how long the link in the song email opens the song without a password.
INSERT OR IGNORE INTO settings (scope, key, value, updated_at) VALUES
  ('global', 'calibration_ms', '0', '2026-12-23T00:00:00.000Z'),
  ('global', 'song_link_days', '30', '2026-12-23T00:00:00.000Z');
CREATE INDEX IF NOT EXISTS takes_session ON takes (session_id);
CREATE INDEX IF NOT EXISTS songs_session ON songs (session_id);
