-- A database nobody seeded has to be able to open a booth headquarters adds: these are the session and check-in times that
-- until now only the seed wrote. OR IGNORE: a database that already has its own values keeps them.

INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('schema_version', '1030_new_bar_settings', '2026-12-25T00:00:00.000Z');
