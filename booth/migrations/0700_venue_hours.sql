-- Opening hours per weekday, in the bar's own time zone (venues.timezone). A closing time at or before the opening time is the next
-- morning; the same time twice is open round the clock. A bar with no rows has unknown hours. Additive only.
CREATE TABLE venue_hours (
  venue_id TEXT NOT NULL REFERENCES venues(id),
  weekday INTEGER NOT NULL CHECK (weekday BETWEEN 0 AND 6), -- 0 is Sunday
  open_time TEXT NOT NULL CHECK (open_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  close_time TEXT NOT NULL CHECK (close_time GLOB '[0-2][0-9]:[0-5][0-9]'),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (venue_id, weekday)
);

INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('schema_version', '0700_venue_hours', '2026-12-24T00:00:00.000Z');
