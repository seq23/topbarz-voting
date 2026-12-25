-- A booth stops selling after 15 minutes of silence, not 5: a dozing iPad or a booth tab in the background is quiet that long and
-- is back at a touch. Only the untouched default moves; a value somebody chose stays.
UPDATE settings SET value = '900', updated_at = '2026-12-25T00:00:00.000Z' WHERE scope = 'global' AND key = 'health_down_after_seconds' AND value = '300';

INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('schema_version', '1050_quiet_ipad', '2026-12-25T00:00:00.000Z');
