-- The words editor on /team (Scooter, 11 Dec 2026: "is there a way to create that CMS where i can just
-- quickly edit texts ... it reflect once i hit save"; "the text on the sign up page ... the text on the
-- voting page"). Additive only.
-- site_words: the words that replace the shipped ones, one row per box (functions/_lib/words.js WORDS).
-- site_words_changes: every save, kept for good: who, when, before and after (null = the shipped words).
-- team_members.words_editor: who may edit. On for the people on the team when this ran (the owner of the
-- event); anyone added later from /team (the booth's helpers) starts without it.
CREATE TABLE IF NOT EXISTS site_words (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  member_id INTEGER NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS site_words_changes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT NOT NULL,
  before_value TEXT,
  after_value TEXT,
  member_id INTEGER NOT NULL,
  at INTEGER NOT NULL
);
ALTER TABLE team_members ADD COLUMN words_editor INTEGER NOT NULL DEFAULT 0;
UPDATE team_members SET words_editor = 1 WHERE removed_at IS NULL;
