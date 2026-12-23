-- Two-step sign-in for the team (headquarters roles): a code from an authenticator app after the password. Additive only.
-- second_on: 1 once the person has proved their authenticator app. second_epoch: bumped when an owner resets it, which gives a new secret
-- and ends every session made before. second_last_step: the newest 30-second step already used, so one code works once.
-- No secret is stored: each person's secret is derived from the server's signing secret, their id and second_epoch.
ALTER TABLE accounts ADD COLUMN second_on INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN second_epoch INTEGER NOT NULL DEFAULT 0;
ALTER TABLE accounts ADD COLUMN second_last_step INTEGER NOT NULL DEFAULT 0;

INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('schema_version', '0610_second_step', '2026-12-23T00:00:00.000Z');
