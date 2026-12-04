-- The preview's permanent demo song (Scooter, 1 Dec 2026: "add a demo track to the song retrieval
-- page on the holiday preview (/track) that I can share with Kendall ... A fixed 4-digit code and a
-- test email that always work ... Marked as a permanent demo so it isn't removed in the test-data
-- cleanup"). Additive only.
--
-- 1 on the one song scripts/demo-song.mjs makes (or marks) on the preview; 0 on every other song.
-- scripts/clean-test-data.mjs never removes a song marked 1, nor its people, whatever flags it is given.
ALTER TABLE booth_tracks ADD COLUMN permanent_demo INTEGER NOT NULL DEFAULT 0;
