-- Questions the team adds to the /join sign-up form themselves (Scooter, 11 Dec 2026: "having a way I can
-- add a new input field if we need to"). Additive only.
-- join_questions: one row per question, in the order added. removed_at set = no longer asked; the row and
-- its answers stay, so the line download keeps what people said.
-- party_answers: what each person typed, one row per person per question.
CREATE TABLE IF NOT EXISTS join_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL,
  required INTEGER NOT NULL DEFAULT 0,
  removed_at INTEGER,
  member_id INTEGER NOT NULL,
  at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS party_answers (
  guest_id INTEGER NOT NULL,
  question_id INTEGER NOT NULL,
  value TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (guest_id, question_id)
);
