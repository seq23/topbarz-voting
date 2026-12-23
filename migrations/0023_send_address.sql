-- Which internet address (hashed, as voters.ip_hash) each voter code email was asked from, so one
-- address can be held to its own share of the day's codes. Additive; older rows stay NULL.
ALTER TABLE email_sends ADD COLUMN ip_hash TEXT;
