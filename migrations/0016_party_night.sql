-- The party night, Sunday 13 Dec 2026 (Sequoia, 9 Dec 2026). Additive only: no row already here
-- is changed. See RUNBOOK.md, "The holiday party".
--
-- 1. The song code is TBZ + the order number ("scooter and jeff get the same code = TBZ1 b/c they
--    were the first ones to go"). Each environment counts its own uploads from 1; a number is drawn
--    once and never reused (AUTOINCREMENT never hands out a number twice, even after a row is gone).
--    a song's code is kept as the text "TBZ1"; the 12- and 4-digit codes from before keep working.
CREATE TABLE booth_codes (
  n         INTEGER PRIMARY KEY AUTOINCREMENT,      -- the order number: TBZ<n>
  drawn_at  INTEGER NOT NULL                        -- ms
);
--
-- 2. The team's event photos in the voting page's gallery ("allow scooter and team to be able to
--    upload photos from the event to the gallery"). Each is resized on the team member's phone
--    (upright, no camera data, 1600 and 640 px) and kept in R2 under photos/party/. Taking one off
--    keeps the row (removed_at).
CREATE TABLE party_photos (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  key          TEXT NOT NULL UNIQUE,                -- R2 key of the 1600 px picture (photos/party/<random>-1600.jpg)
  thumb_key    TEXT NOT NULL,                       -- R2 key of the 640 px picture
  width        INTEGER NOT NULL,
  height       INTEGER NOT NULL,
  thumb_width  INTEGER NOT NULL,
  thumb_height INTEGER NOT NULL,
  added_at     INTEGER NOT NULL,                    -- ms
  added_by     INTEGER NOT NULL,                    -- team_members.id
  removed_at   INTEGER,
  removed_by   INTEGER
);
CREATE INDEX party_photos_live ON party_photos (removed_at, added_at);
--
-- 3. "Remove all GIFs" is undoable: the GIFs it took off carry the batch that took them off.
ALTER TABLE party_gifs ADD COLUMN removed_batch INTEGER;
--
-- 4. The voting window the team sets on /team ("make that something scooter or one of his team can
--    change in the back end"). The window itself is two `settings` rows (party_voting_starts_at,
--    party_voting_ends_at) and the GIF switch one more (party_gifs_shown); every change of the
--    window is a row here, never deleted: who, when, before and after.
CREATE TABLE party_window_changes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id    INTEGER NOT NULL,
  at           INTEGER NOT NULL,                    -- ms
  before_starts TEXT,
  before_ends  TEXT,
  after_starts TEXT NOT NULL,
  after_ends   TEXT NOT NULL
);
--
-- 5. Team invitations ("they should get an email invitation"): one row per invite email tried,
--    sent or not, with who asked.
CREATE TABLE team_invites (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id  INTEGER NOT NULL,                      -- the team member invited
  invited_by INTEGER NOT NULL,
  at         INTEGER NOT NULL,                      -- epoch seconds (counted with the other code emails)
  sent       INTEGER NOT NULL DEFAULT 0 CHECK (sent IN (0, 1)),
  reason     TEXT                                   -- why not sent: budget | mail_error | cooldown | switched_off
);
CREATE INDEX team_invites_member ON team_invites (member_id, at);
