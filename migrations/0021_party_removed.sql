-- "Remove from line" on /team (Scooter, 13 Dec 2026: "let my team take someone out of the waiting line
-- without marking them as done or changing the other queue actions"). Additive only.
-- A removed person keeps status 'waiting' and done_at NULL: they are never Done. The lane is read from
-- these columns (functions/_lib/party.js laneOf): removed_at set = out of the line, NULL = as before.
-- Every remove and put-back is also a party_status_events row (waiting -> removed, removed -> waiting).
ALTER TABLE party_sessions ADD COLUMN removed_at INTEGER;  -- ms; NULL = not removed
ALTER TABLE party_sessions ADD COLUMN removed_by INTEGER;  -- team_members.id
