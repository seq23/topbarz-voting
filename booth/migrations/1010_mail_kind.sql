-- What each email was for, so live mail can hold part of the day's limit back for songs. Additive: old rows read as ''.
ALTER TABLE email_log ADD COLUMN kind TEXT NOT NULL DEFAULT '';

INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('schema_version', '1010_mail_kind', '2026-12-24T00:00:00.000Z');
