-- Team (invites and sign-in links). Additive only: one new table, one meta row, nothing existing is changed.
-- team_invites: a one-time link that lets a person set their OWN password. Only the SHA-256 of the link's token is stored, so a
-- database read never yields a working link. kind 'invite' makes a new account (email has no account yet); kind 'reset' sets a new
-- password on an existing account (account_id). A link is dead after used_at, revoked_at or expires_at, whichever comes first.
CREATE TABLE team_invites (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (kind IN ('invite', 'reset')),
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('hq_owner', 'hq_support', 'hq_viewer', 'venue_owner', 'venue_manager')),
  venue_id TEXT REFERENCES venues(id),
  account_id TEXT REFERENCES accounts(id),
  invited_by TEXT NOT NULL REFERENCES accounts(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  revoked_at TEXT,
  mail_status TEXT,
  CHECK ((role LIKE 'hq_%' AND venue_id IS NULL) OR (role LIKE 'venue_%' AND venue_id IS NOT NULL)),
  CHECK ((kind = 'reset' AND account_id IS NOT NULL) OR (kind = 'invite' AND account_id IS NULL))
);
CREATE INDEX team_invites_email ON team_invites (email, created_at);

INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('schema_version', '0600_team', '2026-12-23T00:00:00.000Z');
