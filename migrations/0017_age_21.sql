-- The 21+ confirmation on /join (9 Dec 2026: the contest's draft rules say entrants must be 21 or
-- older). Additive only: a sign-up from before has no time here (it was never asked).
-- age_21_at: when the person ticked "I am 21 or older" on the sign-up that put them in line (ms);
-- a sign-up without the tick is refused (functions/_lib/party.js parseSignUp, 400 age_required).
ALTER TABLE party_guests ADD COLUMN age_21_at INTEGER;
