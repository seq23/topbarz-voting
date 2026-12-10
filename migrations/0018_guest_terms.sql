-- The sign-up box on /join, from Scooter's final Guest Recording Terms (9 Dec 2026): "I am 18 or older.
-- I have read and agree to the Top Barz guest recording terms, including the recording, photo/video and
-- marketing permissions described above." It replaces the draft's "I am 21 or older" (age_21_at stays,
-- untouched, as the record of the sign-ups that ticked it). Additive only.
-- terms_at: when the person ticked the box on the sign-up that put them in line (ms);
-- terms_version: which text of the terms was on the page (functions/_lib/party.js TERMS_VERSION).
-- A sign-up without the tick is refused (parseSignUp, 400 terms_required).
ALTER TABLE party_guests ADD COLUMN terms_at INTEGER;
ALTER TABLE party_guests ADD COLUMN terms_version TEXT;
