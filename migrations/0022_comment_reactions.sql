-- Emoji reactions under a comment (Scooter, 14 Dec 2026: "Let people react with emojis under each comment
-- ... Don't show who reacted, and keep reactions separate from song hearts, vote counts, and rankings").
-- Additive only. One row = one person's one reaction on one comment; taking it back deletes the row.
-- `reaction` is a key from public/js/reactions.js ("laugh"), never the emoji, so the list can grow with no
-- migration. Nothing that counts votes reads this table (tests/reactions.test.mjs).
CREATE TABLE comment_reactions (
  comment_id INTEGER NOT NULL REFERENCES comments (id),
  voter_id   INTEGER NOT NULL REFERENCES voters (id),
  reaction   TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (comment_id, reaction, voter_id)
) WITHOUT ROWID;
CREATE INDEX comment_reactions_voter ON comment_reactions (voter_id);
