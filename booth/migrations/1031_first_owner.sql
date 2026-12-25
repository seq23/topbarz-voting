-- The one-time link that makes the FIRST headquarters account on a database with no account at all (docs/BOOTH.md,
-- "The first account"). Only the link's SHA-256 is stored. Additive.
CREATE TABLE IF NOT EXISTS first_owner_links (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('schema_version', '1031_first_owner', '2026-12-25T00:00:00.000Z');
