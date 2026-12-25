// Turns a seed file into SQL statements (strings) that are safe to run twice: every row is an upsert by its id, and the one
// thing it never writes is a plain password (accounts get a PBKDF2 hash made here from a password handed in by the caller).
// Used by scripts/seed.mjs (a real D1 through wrangler) and by tests/helpers.mjs (Miniflare).
import { makePasswordRecord } from "../../functions/_lib/core/auth.js";

export const q = (v) => (v === null || v === undefined ? "NULL" : typeof v === "number" ? String(Math.trunc(v)) : `'${String(v).replace(/'/g, "''")}'`);
const slugOf = (route, fallback) => (String(route || "").match(/^\/booth\/([a-z0-9-]+)$/) || [])[1] || fallback;
const idOf = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function need(cond, msg) { if (!cond) throw new Error(`SEED_INVALID: ${msg}`); }

// `sample` is 1 for the placeholder file and for anything private: a seeded venue is demo data, never live data.
export async function buildSeedSql(data, { passwords = {}, emails = {}, now = new Date().toISOString(), sample = 1 } = {}) {
  need(data && data.venue && data.booth, "venue and booth are required");
  const v = data.venue;
  need(Number.isFinite(v.venue_share_percent) && v.venue_share_percent >= 0 && v.venue_share_percent <= 100, "venue_share_percent must be 0 to 100");
  need(["gross_sale", "net_of_fees"].includes(v.share_basis), "share_basis");
  need(Number.isInteger(data.pricing?.test_price_cents), "pricing.test_price_cents");
  const out = [];
  const venueRow = (id, venue) =>
    `INSERT INTO venues (id, name, city, state, timezone, venue_share_bps, share_basis, fee_payer, platform_fee_cents, min_price_cents, max_price_cents, active, is_sample, created_at) VALUES (${q(id)}, ${q(venue.name)}, ${q(venue.city)}, ${q(venue.state)}, ${q(venue.timezone)}, ${q(Math.round(venue.venue_share_percent * 100))}, ${q(venue.share_basis)}, 'platform', ${q(venue.platform_fee_cents)}, ${q(venue.min_price_cents)}, ${q(venue.max_price_cents)}, 1, ${sample}, ${q(now)}) ON CONFLICT(id) DO UPDATE SET name = excluded.name, city = excluded.city, state = excluded.state, timezone = excluded.timezone, venue_share_bps = excluded.venue_share_bps, share_basis = excluded.share_basis, platform_fee_cents = excluded.platform_fee_cents, min_price_cents = excluded.min_price_cents, max_price_cents = excluded.max_price_cents`;
  const boothRow = (id, venueId, booth, slug) =>
    `INSERT INTO booths (id, venue_id, slug, name, device_mode, sales_paused, active, is_sample, created_at) VALUES (${q(id)}, ${q(venueId)}, ${q(slug)}, ${q(booth.name)}, 'one_device', 0, 1, ${sample}, ${q(now)}) ON CONFLICT(id) DO UPDATE SET venue_id = excluded.venue_id, slug = excluded.slug, name = excluded.name`;
  const priceRow = (boothId) =>
    `INSERT INTO prices (id, booth_id, price_cents, effective_from, set_by, is_sample, created_at) VALUES (${q(`price-${boothId}`)}, ${q(boothId)}, ${q(data.pricing.test_price_cents)}, '1970-01-01T00:00:00.000Z', 'seed', ${sample}, ${q(now)}) ON CONFLICT(id) DO UPDATE SET price_cents = excluded.price_cents`;

  // Seeding a live database fails on this first statement (meta.value may not be NULL), so none of the file runs; and the mode
  // row is only ever written when there is none, never put back to 'test' over a 'live' one.
  out.push(`INSERT INTO meta (key, value, updated_at) SELECT 'seed_refused_live_database', NULL, ${q(now)} WHERE EXISTS (SELECT 1 FROM meta WHERE key = 'mode' AND value = 'live')`);
  out.push(`INSERT INTO meta (key, value, updated_at) VALUES ('mode', 'test', ${q(now)}) ON CONFLICT(key) DO NOTHING`);
  const venueId = `venue-${idOf(v.name)}`;
  out.push(venueRow(venueId, v));
  out.push(boothRow(data.booth.id, venueId, data.booth, slugOf(data.booth.route, idOf(data.booth.name))));
  out.push(priceRow(data.booth.id));
  if (data.second_test_booth) {
    const s = data.second_test_booth;
    const v2Id = `venue-${idOf(s.venue)}`;
    out.push(venueRow(v2Id, { ...v, name: s.venue, city: s.city, state: s.state, timezone: s.timezone }));
    out.push(boothRow(s.id, v2Id, s, slugOf(s.route, idOf(s.name))));
    out.push(priceRow(s.id));
  }
  for (const p of data.pricing.promo_codes || []) {
    need(/^[A-Z0-9_-]{2,30}$/.test(p.code || "") && Number.isInteger(p.price_cents) && p.price_cents >= 0, "a promo code needs a CAPITALS code and price_cents");
    out.push(`INSERT INTO promo_codes (code, venue_id, price_cents, test_mode_only, active, is_sample, created_at) VALUES (${q(p.code)}, NULL, ${q(p.price_cents)}, ${p.test_mode_only === false ? 0 : 1}, 1, ${sample}, ${q(now)}) ON CONFLICT(code) DO UPDATE SET price_cents = excluded.price_cents, test_mode_only = excluded.test_mode_only`);
  }
  // Beats: names only. The audio is put in storage by scripts/load-beats.mjs, and seeding again never clears it (file_key is untouched).
  const venueIds = [venueId, ...(data.second_test_booth ? [`venue-${idOf(data.second_test_booth.venue)}`] : [])];
  (data.beats || []).forEach((b, i) => {
    need(b && b.name, "a beat needs a name");
    const id = `beat-${idOf(String(b.file || b.name).replace(/\.[a-z0-9]+$/i, ""))}`;
    out.push(`INSERT INTO beats (id, name, genre, bpm, active, created_at) VALUES (${q(id)}, ${q(b.name)}, ${q(b.genre)}, ${q(b.bpm)}, 1, ${q(now)}) ON CONFLICT(id) DO UPDATE SET name = excluded.name, genre = excluded.genre, bpm = excluded.bpm`);
    // OR IGNORE: seeding again never brings back a beat headquarters took down.
    out.push(`INSERT OR IGNORE INTO beat_rights (beat_id, venue_id, status, statement, agreed_by, agreed_at, is_sample) VALUES (${q(id)}, NULL, 'approved', 'Loaded by Top Barz from the booth data file.', 'Top Barz', ${q(now)}, ${sample})`);
    for (const vid of venueIds) out.push(`INSERT INTO venue_beats (venue_id, beat_id, sort, active) VALUES (${q(vid)}, ${q(id)}, ${i + 1}, 1) ON CONFLICT(venue_id, beat_id) DO UPDATE SET sort = excluded.sort`);
  });
  const settings = { ...(data.session_rules || {}) };
  if (data.health_rules) {
    Object.assign(data.health_rules, data.health_rules.test_mode); // this app only ever runs in test mode
    if (data.health_rules.checkin_seconds !== undefined) settings.health_checkin_seconds = data.health_rules.checkin_seconds;
    if (data.health_rules.down_after_seconds !== undefined) settings.health_down_after_seconds = data.health_rules.down_after_seconds;
  }
  for (const [key, value] of Object.entries(settings)) {
    need(Number.isInteger(value) && value >= 0, `setting ${key} must be a whole number`);
    out.push(`INSERT INTO settings (scope, key, value, updated_at) VALUES ('global', ${q(key)}, ${q(String(value))}, ${q(now)}) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`);
  }
  // The made-up network lives in the database it was seeded into, so /admin/demo can load and clear it without a file.
  if (data.sample_booths || data.sample_history) {
    const spec = JSON.stringify({ booths: data.sample_booths || [], history: data.sample_history || null, venue: { share_bps: Math.round(v.venue_share_percent * 100), share_basis: v.share_basis } });
    out.push(`INSERT INTO meta (key, value, updated_at) VALUES ('sample_spec', ${q(spec)}, ${q(now)}) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`);
  }
  const people = [
    { id: "acct-hq-owner", role: "hq_owner", name: "HQ owner", venue_id: null, email: emails.hq_owner || "hq-owner@booth.invalid", password: passwords.hq_owner },
    { id: "acct-venue-owner", role: "venue_owner", name: "Venue owner", venue_id: venueId, email: emails.venue_owner || "venue-owner@booth.invalid", password: passwords.venue_owner },
  ];
  for (const p of people) {
    if (!p.password) continue; // no password handed in: no account, never a default one
    const rec = await makePasswordRecord(p.password);
    out.push(`INSERT INTO accounts (id, email, name, role, venue_id, pw_hash, pw_salt, pw_iterations, active, created_at) VALUES (${q(p.id)}, ${q(p.email.toLowerCase())}, ${q(p.name)}, ${q(p.role)}, ${q(p.venue_id)}, ${q(rec.pw_hash)}, ${q(rec.pw_salt)}, ${q(rec.pw_iterations)}, 1, ${q(now)}) ON CONFLICT(id) DO UPDATE SET email = excluded.email, role = excluded.role, venue_id = excluded.venue_id, pw_hash = excluded.pw_hash, pw_salt = excluded.pw_salt, pw_iterations = excluded.pw_iterations, active = 1`);
  }
  return out;
}
