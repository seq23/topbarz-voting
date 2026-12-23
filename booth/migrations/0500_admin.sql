-- P5 (master admin, health, test controls). Additive only.
-- booth_sims: a fault switched on from /admin/demo. The real code paths read it (an upload really is refused, a booth really stops
-- selling), and every screen that shows its effect says SIMULATED.
CREATE TABLE booth_sims (
  booth_id TEXT NOT NULL REFERENCES booths(id),
  kind TEXT NOT NULL CHECK (kind IN ('offline', 'slow_internet', 'mic_quiet', 'payment_failed', 'upload_stuck', 'song_not_delivered')),
  created_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1)),
  PRIMARY KEY (booth_id, kind)
);

-- sample_booths: booths that exist only as made-up history. Their booths row is active = 0, so no door, pay page or iPad can open one.
CREATE TABLE sample_booths (
  booth_id TEXT PRIMARY KEY REFERENCES booths(id),
  health TEXT NOT NULL CHECK (health IN ('good', 'watch', 'down', 'off')),
  reason TEXT NOT NULL
);

-- venue_details: what someone needs to visit or call a location. There is deliberately no Wi-Fi password column.
CREATE TABLE venue_details (
  venue_id TEXT PRIMARY KEY REFERENCES venues(id),
  address TEXT, open_hours TEXT, booth_spot TEXT, access_notes TEXT, wifi_name TEXT, wifi_manager TEXT,
  installed_on TEXT, equipment TEXT, warranty TEXT, notes TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX booth_commands_booth ON booth_commands (booth_id, state, created_at);
CREATE INDEX device_checkins_device ON device_checkins (device_id, created_at);
CREATE INDEX orders_sample_time ON orders (is_sample, created_at);

INSERT OR IGNORE INTO settings (scope, key, value, updated_at) VALUES
  ('global', 'slow_kbps', '1000', '2026-12-23T00:00:00.000Z'),
  ('global', 'upload_stuck_seconds', '120', '2026-12-23T00:00:00.000Z');
