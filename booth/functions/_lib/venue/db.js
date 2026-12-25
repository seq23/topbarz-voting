// SQL for the bar's dashboard. Every statement runs through scopedDb, so the venue is always ?1 from the signed session. Every read of
// sales, songs, contests or payouts takes `sample` (0 or 1) as its own argument: live and sample rows can never be added together.
import { earnedSql } from "../money/db.js";
import { scopedDb } from "../core/db.js";
import { usesOf } from "../pay/db.js";

const flag = (sample) => { if (sample !== 0 && sample !== 1) throw new Error("VENUE_NEEDS_SAMPLE"); return sample; };
const changed = (r) => r.meta.changes === 1;

export const venueRow = (env, s) =>
  scopedDb(env, s).first("SELECT v.id, v.name, v.timezone, v.venue_share_bps, v.min_price_cents, v.max_price_cents FROM venues v JOIN booths b ON b.venue_id = v.id WHERE b.venue_id = ?1 LIMIT 1");

// ── Money and sessions. The split is what was SAVED on each order at sale time, never today's setting. ──
export const salesSince = (env, s, sample, since) => scopedDb(env, s).first(
  `SELECT COALESCE(SUM(status_now = 'paid'), 0) AS sessions, COALESCE(SUM(net_gross_cents), 0) AS sales_cents, COALESCE(SUM(net_venue_cents), 0) AS venue_cents,
          COALESCE(SUM(CASE WHEN fee_payer = 'venue' THEN net_fee_cents ELSE 0 END), 0) AS venue_fee_cents,
          COALESCE(SUM(net_gross_cents - net_venue_cents - CASE WHEN fee_payer = 'venue' THEN net_fee_cents ELSE 0 END), 0) AS platform_cents
   FROM orders_now WHERE venue_id = ?1 AND is_sample = ?2 AND created_at >= ?3`, flag(sample), since);

export const sponsorSince = (env, s, sample, since) => scopedDb(env, s).all(
  "SELECT label, SUM(amount_cents) AS amount_cents FROM sponsorship_lines WHERE venue_id = ?1 AND is_sample = ?2 AND created_at >= ?3 GROUP BY label ORDER BY label LIMIT 10", flag(sample), since);

export const salesByUtcHour = (env, s, sample, since) => scopedDb(env, s).all(
  "SELECT substr(created_at, 1, 13) AS hour, COUNT(*) AS n FROM orders_now WHERE venue_id = ?1 AND is_sample = ?2 AND status_now = 'paid' AND created_at >= ?3 GROUP BY 1", flag(sample), since);

// The feed is read from the facts themselves (orders, songs, entries), so it can never say something the totals do not.
export const feedRows = (env, s, sample, limit) => scopedDb(env, s).all(
  `SELECT * FROM (
     SELECT 'sale' AS type, o.customer_name AS name, o.net_gross_cents AS cents,
            (SELECT -COALESCE(SUM(l.gross_cents), 0) FROM ledger l WHERE l.order_id = o.id AND l.kind IN ('refund', 'refund_failed', 'dispute')) AS back,
            o.payment_kind AS kind, c.brand_name AS label, o.created_at AS at
       FROM orders_now o LEFT JOIN campaigns c ON c.id = o.campaign_id WHERE o.venue_id = ?1 AND o.is_sample = ?2 AND o.status_now IN ('paid', 'refunded')
     UNION ALL
     SELECT 'song', o.customer_name, NULL, NULL, NULL, NULL, g.created_at
       FROM songs g JOIN sessions x ON x.id = g.session_id JOIN orders o ON o.id = x.order_id WHERE g.venue_id = ?1 AND g.is_sample = ?2 AND g.deleted_at IS NULL
     UNION ALL
     SELECT 'entry', NULL, NULL, NULL, NULL, k.name, e.entered_at
       FROM contest_entries e JOIN contests k ON k.id = e.contest_id WHERE e.venue_id = ?1 AND e.is_sample = ?2
   ) ORDER BY at DESC, type ASC LIMIT ?3`, flag(sample), limit);

// Only a song its singer made public is ever named or played here. The song's own id is its private link, so it never leaves the server.
const PUBLIC_SONG = "g.venue_id = ?1 AND g.is_sample = ?2 AND g.visibility = 'public' AND g.deleted_at IS NULL AND t.mix_key IS NOT NULL";
export const topSong = (env, s, sample) => scopedDb(env, s).first(
  `SELECT g.title, o.customer_name AS name, g.take_id AS take,
          (SELECT COUNT(*) FROM contest_entries e JOIN vote_events v ON v.entry_id = e.id WHERE e.song_id = g.id AND e.disqualified_at IS NULL AND v.active = 1 AND v.is_sample = ?2) AS votes
   FROM songs g JOIN takes t ON t.id = g.take_id JOIN sessions x ON x.id = g.session_id JOIN orders o ON o.id = x.order_id
   WHERE ${PUBLIC_SONG} ORDER BY votes DESC, g.created_at DESC LIMIT 1`, flag(sample));
export const publicSongKey = (env, s, sample, take) => scopedDb(env, s).first(
  `SELECT t.mix_key FROM songs g JOIN takes t ON t.id = g.take_id WHERE ${PUBLIC_SONG} AND g.take_id = ?3 LIMIT 1`, flag(sample), take);

// ── Booths, prices and happy hours ──
export const booths = (env, s) => scopedDb(env, s).all("SELECT id, venue_id, slug, name, sales_paused FROM booths WHERE venue_id = ?1 AND active = 1 ORDER BY name LIMIT 50");

export const basePrice = (env, s, booth_id, now) => scopedDb(env, s).first(
  `SELECT p.price_cents FROM prices p JOIN booths b ON b.id = p.booth_id WHERE b.venue_id = ?1 AND b.id = ?2 AND p.effective_from <= ?3
   ORDER BY p.effective_from DESC, p.created_at DESC LIMIT 1`, booth_id, now);

export const schedules = (env, s, booth_id) => scopedDb(env, s).all(
  `SELECT h.id, h.name, h.days, h.start_local, h.end_local, h.price_cents, h.active FROM price_schedules h JOIN booths b ON b.id = h.booth_id
   WHERE b.venue_id = ?1 AND b.id = ?2 AND h.active = 1 ORDER BY h.created_at LIMIT 20`, booth_id);

export const lastCheckin = (env, s, booth_id) => scopedDb(env, s).first(
  "SELECT d.kind, d.created_at FROM device_checkins d JOIN booths b ON b.id = d.booth_id WHERE b.venue_id = ?1 AND b.id = ?2 ORDER BY d.created_at DESC, d.rowid DESC LIMIT 1", booth_id);

export const insertPrice = async (env, s, { id, slug, price_cents, by, now }) => changed(await scopedDb(env, s).run(
  `INSERT INTO prices (id, booth_id, price_cents, effective_from, set_by, is_sample, created_at)
   SELECT ?2, b.id, ?4, ?6, ?5, 0, ?6 FROM booths b WHERE b.venue_id = ?1 AND b.slug = ?3 AND b.active = 1`, id, slug, price_cents, by, now));

export const insertSchedule = async (env, s, { id, slug, name, days, start, end, price_cents, now, max }) => changed(await scopedDb(env, s).run(
  `INSERT INTO price_schedules (id, booth_id, name, days, start_local, end_local, price_cents, active, is_sample, created_at)
   SELECT ?2, b.id, ?4, ?5, ?6, ?7, ?8, 1, 0, ?9 FROM booths b WHERE b.venue_id = ?1 AND b.slug = ?3 AND b.active = 1
     AND (SELECT COUNT(*) FROM price_schedules h WHERE h.booth_id = b.id AND h.active = 1) < ?10`, id, slug, name, days, start, end, price_cents, now, max));

export const stopSchedule = async (env, s, id) => changed(await scopedDb(env, s).run(
  "UPDATE price_schedules SET active = 0 WHERE id = ?2 AND active = 1 AND booth_id IN (SELECT id FROM booths WHERE venue_id = ?1)", id));

// ── Dated specials and the bar's own promo codes ──
export const specials = (env, s, booth_id, now) => scopedDb(env, s).all(
  "SELECT x.id, x.name, x.price_cents, x.starts_at, x.ends_at, x.active FROM specials x WHERE x.venue_id = ?1 AND x.booth_id = ?2 AND x.active = 1 AND x.ends_at > ?3 ORDER BY x.starts_at LIMIT 20", booth_id, now);

export const insertSpecial = async (env, s, { id, slug, name, price_cents, starts_at, ends_at, by, now, max }) => changed(await scopedDb(env, s).run(
  `INSERT INTO specials (id, venue_id, booth_id, name, price_cents, starts_at, ends_at, active, created_by, created_at, is_sample)
   SELECT ?2, b.venue_id, b.id, ?4, ?5, ?6, ?7, 1, ?8, ?9, 0 FROM booths b WHERE b.venue_id = ?1 AND b.slug = ?3 AND b.active = 1
     AND (SELECT COUNT(*) FROM specials x WHERE x.booth_id = b.id AND x.active = 1 AND x.ends_at > ?9) < ?10`, id, slug, name, price_cents, starts_at, ends_at, by, now, max));

export const stopSpecial = async (env, s, id, now) => changed(await scopedDb(env, s).run(
  "UPDATE specials SET active = 0, stopped_at = ?3 WHERE venue_id = ?1 AND id = ?2 AND active = 1", id, now));

export const promos = (env, s, now) => scopedDb(env, s).all(
  `SELECT p.code, p.price_cents, p.max_uses, p.ends_at, ${usesOf("p.code", "''", "?2")} AS used FROM promo_codes p
   WHERE p.venue_id = ?1 AND p.active = 1 ORDER BY p.created_at DESC LIMIT 40`, now);

export const promoCount = async (env, s, now) => Number((await scopedDb(env, s).first(
  "SELECT COUNT(*) AS n FROM promo_codes p WHERE p.venue_id = ?1 AND p.active = 1 AND (p.ends_at IS NULL OR p.ends_at > ?2)", now)).n);

// A code is one of a kind across every bar, so a taken one is refused and never rewritten.
export const insertPromo = async (env, s, { code, price_cents, max_uses, ends_at, by, now }) => changed(await scopedDb(env, s).run(
  `INSERT OR IGNORE INTO promo_codes (code, venue_id, price_cents, test_mode_only, active, max_uses, ends_at, created_by, is_sample, created_at)
   SELECT ?2, v.venue_id, ?3, 0, 1, ?4, ?5, ?6, 0, ?7 FROM (SELECT id AS venue_id FROM venues) v WHERE v.venue_id = ?1`, code, price_cents, max_uses, ends_at, by, now));

export const stopPromo = async (env, s, code, now) => changed(await scopedDb(env, s).run(
  "UPDATE promo_codes SET active = 0, stopped_at = ?3 WHERE venue_id = ?1 AND code = ?2 AND active = 1", code, now));

export const lookRow = (env, venue_id) => env.DB.prepare("SELECT accent_color, logo_key FROM venues WHERE id = ?1").bind(venue_id).first();
export const saveLook = (env, s, { name, accent }) => scopedDb(env, s).run("UPDATE venues SET name = ?2, accent_color = ?3 WHERE id IN (SELECT venue_id FROM booths WHERE venue_id = ?1)", name, accent);
export const saveLogo = (env, s, key) => scopedDb(env, s).run("UPDATE venues SET logo_key = ?2 WHERE id IN (SELECT venue_id FROM booths WHERE venue_id = ?1)", key);

export const boothSlug = async (env, s, slug) => (await scopedDb(env, s).first("SELECT slug FROM booths WHERE venue_id = ?1 AND slug = ?2 AND active = 1", slug))?.slug || null;

const NOT_OPENED = "EXISTS (SELECT 1 FROM settings x WHERE x.scope = 'booth:' || booths.id AND x.key = 'not_opened' AND x.value = 'never')";
export const notOpened = async (env, s, slug) => Boolean(await scopedDb(env, s).first(`SELECT 1 AS n FROM booths WHERE venue_id = ?1 AND slug = ?2 AND ${NOT_OPENED}`, slug));
// A bar can always pause. It can restart sales only once headquarters has opened the booth.
export const setPaused = async (env, s, slug, paused) => changed(await scopedDb(env, s).run(
  `UPDATE booths SET sales_paused = ?3 WHERE venue_id = ?1 AND slug = ?2 AND active = 1 AND (?3 = 1 OR NOT ${NOT_OPENED})`, slug, paused ? 1 : 0));

// ── The quick contest. One live contest per bar, checked and written in one statement. ──
export const latestContest = (env, s, sample) => scopedDb(env, s).first(
  `SELECT c.id, c.name, c.prompt, c.prize_text, c.ends_at, c.status,
          (SELECT COUNT(*) FROM contest_entries e WHERE e.contest_id = c.id AND e.disqualified_at IS NULL) AS entries,
          (SELECT COUNT(*) FROM vote_events v WHERE v.contest_id = c.id AND v.active = 1 AND v.entry_id IN (SELECT id FROM contest_entries WHERE disqualified_at IS NULL)) AS votes
   FROM contests c WHERE c.venue_id = ?1 AND c.is_sample = ?2 AND c.kind = 'bar' AND c.status IN ('live', 'ended') ORDER BY c.created_at DESC LIMIT 1`, flag(sample));

// The contests before the latest one, so last week's winner and prize are still in reach once a new contest is running.
export const earlierContests = async (env, s, sample, latest) => (await scopedDb(env, s).all(
  `SELECT c.id FROM contests c WHERE c.venue_id = ?1 AND c.is_sample = ?2 AND c.kind = 'bar' AND c.status IN ('live', 'ended') AND c.id != ?3
   ORDER BY c.created_at DESC LIMIT 3`, flag(sample), latest));

export const insertContest = async (env, s, { id, name, prompt, prize_text, ends_at, now }) => changed(await scopedDb(env, s).run(
  `INSERT INTO contests (id, venue_id, kind, name, prompt, prize_text, prize_real, winner_method, starts_at, ends_at, status, created_at, is_sample)
   SELECT ?2, ?1, 'bar', ?3, ?4, ?5, 0, 'most_votes', ?7, ?6, 'live', ?7, 0
   WHERE NOT EXISTS (SELECT 1 FROM contests WHERE venue_id = ?1 AND kind = 'bar' AND is_sample = 0 AND status = 'live' AND (ends_at IS NULL OR ends_at > ?7))`,
  id, name, prompt, prize_text, ends_at, now));

export const endContest = async (env, s, id, now) => changed(await scopedDb(env, s).run(
  "UPDATE contests SET status = 'ended', ends_at = ?3 WHERE venue_id = ?1 AND id = ?2 AND kind = 'bar' AND status = 'live' AND is_sample = 0 AND (ends_at IS NULL OR ends_at > ?3)", id, now));

// ── Getting paid. Nothing here can hold a bank number. ──
export const connectRow = (env, s) => scopedDb(env, s).first("SELECT state, state_reason, simulated, stripe_account_id FROM connect_accounts WHERE venue_id = ?1");

export const saveConnect = (env, s, { state, reason, now }) => scopedDb(env, s).run(
  `INSERT INTO connect_accounts (venue_id, state, state_reason, simulated, updated_at, is_sample) VALUES (?1, ?2, ?3, 1, ?4, 0)
   ON CONFLICT(venue_id) DO UPDATE SET state = excluded.state, state_reason = excluded.state_reason, simulated = 1, updated_at = excluded.updated_at
   WHERE connect_accounts.venue_id = ?1`, state, reason, now);

// The bar's Stripe test account (simulated = 0).
export const saveStripeConnect = (env, s, { account_id, state, now }) => scopedDb(env, s).run(
  `INSERT INTO connect_accounts (venue_id, stripe_account_id, state, simulated, updated_at, is_sample) VALUES (?1, ?2, ?3, 0, ?4, 0)
   ON CONFLICT(venue_id) DO UPDATE SET stripe_account_id = excluded.stripe_account_id, state = excluded.state, state_reason = NULL, simulated = 0, updated_at = excluded.updated_at
   WHERE connect_accounts.venue_id = ?1`, account_id, state, now);

// Stripe's own events name the account, not the bar.
export const connectByAccount = (env, account_id) => env.DB.prepare("SELECT venue_id FROM connect_accounts WHERE stripe_account_id = ?1 AND simulated = 0").bind(account_id).first();

// What Stripe says about an account. A bar that disconnected stays disconnected until its owner presses connect again.
export const saveStripeState = (env, { venue_id, account_id, state, now }) => env.DB.prepare(
  "UPDATE connect_accounts SET state = ?3, updated_at = ?4 WHERE venue_id = ?1 AND stripe_account_id = ?2 AND simulated = 0 AND state != 'not_connected'").bind(venue_id, account_id, state, now).run();

export const settlePayouts = (env, s, now) => scopedDb(env, s).run(
  "UPDATE payout_records SET state = settles_as WHERE venue_id = ?1 AND state = 'pending' AND simulated = 1 AND settles_as IS NOT NULL AND settles_at <= ?2", now);

export const balance = (env, s, sample) => scopedDb(env, s).first(
  `SELECT ${earnedSql("?1", "?2")} AS earned_cents,
          (SELECT COALESCE(SUM(amount_cents), 0) FROM payout_records WHERE venue_id = ?1 AND is_sample = ?2 AND state = 'pending') AS on_the_way_cents,
          (SELECT COALESCE(SUM(amount_cents), 0) FROM payout_records WHERE venue_id = ?1 AND is_sample = ?2 AND state = 'paid') AS paid_out_cents`, flag(sample));

export const recentPayouts = (env, s, sample) => scopedDb(env, s).all(
  "SELECT amount_cents, state, simulated, CASE WHEN state = 'failed' THEN failure_reason END AS failure_reason, created_at FROM payout_records WHERE venue_id = ?1 AND is_sample = ?2 ORDER BY created_at DESC, rowid DESC LIMIT 5", flag(sample));

// The amount is worked out inside the same statement that writes it, so two taps can never pay one dollar out twice.
export const insertPayout = async (env, s, { id, settles_at, settles_as, failure_reason, simulated, now }) => changed(await scopedDb(env, s).run(
  `INSERT INTO payout_records (id, venue_id, amount_cents, state, simulated, failure_reason, created_at, is_sample, settles_at, settles_as)
   SELECT ?2, ?1, b.free, 'pending', 1, ?5, ?6, 0, ?3, ?4 FROM (
     SELECT ${earnedSql("?1", "0")}
          - (SELECT COALESCE(SUM(amount_cents), 0) FROM payout_records WHERE venue_id = ?1 AND is_sample = 0 AND state IN ('pending', 'paid')) AS free) b
   WHERE b.free > 0 AND EXISTS (SELECT 1 FROM connect_accounts WHERE venue_id = ?1 AND state = 'ready' AND simulated = ?7)`, id, settles_at, settles_as, failure_reason, now, simulated));

// ── Beats. A bar sees and switches only rows in its own venue_beats; only headquarters changes beat_rights.status. ──
export const venueBeatList = (env, s) => scopedDb(env, s).all(
  `SELECT b.id, b.name, b.genre, b.bpm, b.file_key IS NOT NULL AS has_file, vb.active AS on_booth, r.status, r.reason, r.statement, r.venue_id IS NOT NULL AS own,
          (SELECT v.featured_beat_id FROM venues v WHERE v.id = vb.venue_id) = b.id AS featured
   FROM venue_beats vb JOIN beats b ON b.id = vb.beat_id LEFT JOIN beat_rights r ON r.beat_id = b.id
   WHERE vb.venue_id = ?1 ORDER BY vb.sort, b.id LIMIT 80`);
export const venueBeatFile = (env, s, id) => scopedDb(env, s).first(
  "SELECT b.file_key FROM venue_beats vb JOIN beats b ON b.id = vb.beat_id WHERE vb.venue_id = ?1 AND b.id = ?2", id);

// The new beat, its rights record and its place on this bar's list are written together or not at all. It starts switched off
// everywhere (beats.active = 0, status 'waiting'). The limit is part of the statement, so two uploads at once cannot pass it.
export async function insertBeat(env, s, { id, name, genre, bpm, file_key, statement, limit, now }) {
  const venue = scopedDb(env, s).venueId;
  const [made] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO beats (id, name, genre, bpm, file_key, active, created_at) SELECT ?2, ?3, ?4, ?5, ?6, 0, ?7
       WHERE (SELECT COUNT(*) FROM beat_rights WHERE venue_id = ?1 AND status IN ('waiting', 'approved')) < ?8`).bind(venue, id, name, genre, bpm, file_key, now, limit),
    env.DB.prepare(
      `INSERT INTO beat_rights (beat_id, venue_id, status, statement, agreed_by, agreed_at, is_sample)
       SELECT id, ?1, 'waiting', ?3, ?4, ?5, 0 FROM beats WHERE id = ?2`).bind(venue, id, statement, s.account_id, now),
    env.DB.prepare("INSERT INTO venue_beats (venue_id, beat_id, sort, active) SELECT ?1, id, 1000, 1 FROM beats WHERE id = ?2").bind(venue, id),
  ]);
  return changed(made);
}

export const setBeatOn = async (env, s, id, on) => changed(await scopedDb(env, s).run(
  "UPDATE venue_beats SET active = ?3 WHERE venue_id = ?1 AND beat_id = ?2", id, on ? 1 : 0));
// Only an approved beat that is switched on here can be featured. A null id clears it.
export const setFeaturedBeat = async (env, s, id) => changed(await scopedDb(env, s).run(
  `UPDATE venues SET featured_beat_id = ?2 WHERE id IN (SELECT venue_id FROM booths WHERE venue_id = ?1)
     AND (?2 IS NULL OR EXISTS (SELECT 1 FROM venue_beats vb JOIN beat_rights r ON r.beat_id = vb.beat_id WHERE vb.venue_id = ?1 AND vb.beat_id = ?2 AND vb.active = 1 AND r.status = 'approved'))`, id));
