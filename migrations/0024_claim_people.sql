-- Record first, claim the song later (Scooter, 31 Dec 2026): a guest who never signed up at /join claims a song
-- on /track with a name, an email and the NYE recording terms. Additive and nullable: no existing row changes.
ALTER TABLE booth_people ADD COLUMN claim_name TEXT;
ALTER TABLE booth_people ADD COLUMN claim_terms_at INTEGER;
ALTER TABLE booth_people ADD COLUMN claim_terms_version TEXT;
