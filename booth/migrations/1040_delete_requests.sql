-- "Delete my details" when we cannot email a code: the ask is written down here and a person at headquarters acts on it.
-- Additive only. The address is held while the ask is open, then blanked.
CREATE TABLE delete_requests (
  id TEXT PRIMARY KEY,
  email TEXT,
  email_hash TEXT NOT NULL,
  net_hash TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('open', 'deleted', 'closed')),
  created_at TEXT NOT NULL,
  done_at TEXT,
  done_by TEXT,
  is_sample INTEGER NOT NULL CHECK (is_sample IN (0, 1))
);
-- One open ask per address, however many times the button is pressed.
CREATE UNIQUE INDEX delete_requests_open ON delete_requests (email_hash) WHERE state = 'open';
CREATE INDEX delete_requests_net ON delete_requests (net_hash, created_at);

INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('schema_version', '1040_delete_requests', '2026-12-25T00:00:00.000Z');
