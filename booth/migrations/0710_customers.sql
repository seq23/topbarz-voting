-- Looking after customers: lost-song codes, erasing a person's details, and the record of a half-finished erase.
-- Additive only.

-- An erased order keeps its money: amount, date and ticked boxes stay; name and email are blanked and this says when.
ALTER TABLE orders ADD COLUMN erased_at TEXT;

-- One row per emailed code asked for, known address or not, so the limits treat every address alike. The address and the network are
-- stored hashed, the code is stored signed (NULL when the address has nothing here, so it can never be matched).
CREATE TABLE lost_codes (
  id TEXT PRIMARY KEY,
  email_hash TEXT NOT NULL,
  net_hash TEXT NOT NULL,
  code_hash TEXT,
  tries INTEGER NOT NULL DEFAULT 0,
  used_at TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);
CREATE INDEX lost_codes_email ON lost_codes (email_hash, created_at);
CREATE INDEX lost_codes_net ON lost_codes (net_hash, created_at);

-- One row per erase. 'pending' means some of it failed: the clock tries again, and nobody is told it is finished. The address is
-- held only until the erase is done, then blanked.
CREATE TABLE erase_jobs (
  id TEXT PRIMARY KEY,
  email TEXT,
  asked_by TEXT NOT NULL CHECK (asked_by IN ('customer', 'hq')),
  actor_account_id TEXT,
  actor_role TEXT NOT NULL,
  reason TEXT,
  state TEXT NOT NULL CHECK (state IN ('pending', 'done')),
  last_error TEXT,
  created_at TEXT NOT NULL,
  done_at TEXT,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);
CREATE INDEX erase_jobs_state ON erase_jobs (state, created_at);

INSERT OR IGNORE INTO settings (scope, key, value, updated_at) VALUES
  ('global', 'lost_code_minutes', '10', '2026-12-24T00:00:00.000Z'),
  ('global', 'lost_code_tries', '5', '2026-12-24T00:00:00.000Z'),
  ('global', 'lost_codes_per_address_hour', '3', '2026-12-24T00:00:00.000Z'),
  ('global', 'lost_codes_per_network_hour', '10', '2026-12-24T00:00:00.000Z');
