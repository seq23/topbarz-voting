// SQL for headquarters. Only /api/admin and /api/demo use it (the middleware lets only an hq account in). Every read of sales, songs or
// sponsorship takes `sample` (0 or 1) as its own argument, so live and made-up rows are never added together.
import { earnedSql } from "../money/db.js";
import { FEATURABLE } from "../contest/db.js";
const flag = (s) => { if (s !== 0 && s !== 1) throw new Error("ADMIN_NEEDS_SAMPLE"); return s; };
const all = async (stmt) => (await stmt.all()).results || [];
const changed = (r) => r.meta.changes === 1;

export const putSettings = (env, scope, values, at) => env.DB.batch(Object.entries(values).map(([key, value]) => env.DB.prepare(
  "INSERT INTO settings (scope, key, value, updated_at) VALUES (?1, ?2, ?3, ?4) ON CONFLICT (scope, key) DO UPDATE SET value = ?3, updated_at = ?4").bind(scope, key, String(value), at)));

// Add a bar (admin/add-bar.js). The same name in the same city and state is the same bar.
export const findBar = (env, { name, city, state }) => env.DB.prepare(
  `SELECT b.id AS booth_id, b.slug FROM venues v JOIN booths b ON b.venue_id = v.id
   WHERE lower(v.name) = lower(?1) AND lower(v.city) = lower(?2) AND upper(v.state) = ?3 ORDER BY b.created_at LIMIT 1`).bind(name, city, state).first();
export const addedAs = async (env, booth_id) => (await env.DB.prepare("SELECT value FROM settings WHERE scope = ?1 AND key = 'added_as'").bind(`booth:${booth_id}`).first())?.value ?? null;
export const slugTaken = async (env, slug) => Boolean(await env.DB.prepare("SELECT 1 FROM booths WHERE slug = ?1").bind(slug).first());
export const beatsAt = async (env, slug) => Number((await env.DB.prepare(
  "SELECT COUNT(*) AS n FROM venue_beats vb JOIN booths b ON b.venue_id = vb.venue_id WHERE b.slug = ?1 AND vb.active = 1").bind(slug).first()).n);
// One batch: all of the bar or none of it. It starts with sales paused. The price row is marked like every bar's first price
// (is_sample = 1), so clearing test data never leaves a real bar with no price.
export const insertBar = (env, b) => {
  const setting = (key, value) => env.DB.prepare("INSERT INTO settings (scope, key, value, updated_at) VALUES (?1, ?2, ?3, ?4)").bind(`booth:${b.booth_id}`, key, String(value), b.at);
  return env.DB.batch([
    env.DB.prepare(
      `INSERT INTO venues (id, name, city, state, timezone, venue_share_bps, share_basis, fee_payer, platform_fee_cents, min_price_cents, max_price_cents, active, is_sample, created_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'gross_sale', 'platform', 0, 0, 5000, 1, 0, ?7)`).bind(b.venue_id, b.name, b.city, b.state, b.timezone, b.share_bps, b.at),
    env.DB.prepare("INSERT INTO booths (id, venue_id, slug, name, device_mode, sales_paused, active, is_sample, created_at) VALUES (?1, ?2, ?3, ?4, 'one_device', 1, 1, 0, ?5)")
      .bind(b.booth_id, b.venue_id, b.slug, b.booth_name, b.at),
    env.DB.prepare("INSERT INTO prices (id, booth_id, price_cents, effective_from, set_by, is_sample, created_at) VALUES (?1, ?2, ?3, '1970-01-01T00:00:00.000Z', ?4, 1, ?5)")
      .bind(`price-${b.booth_id}`, b.booth_id, b.price_cents, b.by, b.at),
    setting("recording_seconds", b.recording_seconds),
    setting("added_as", b.added_as),
    setting("not_opened", 1), // the bar's own accounts cannot start sales until headquarters has
    ...b.hours.map((d) => env.DB.prepare("INSERT INTO venue_hours (venue_id, weekday, open_time, close_time, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)").bind(b.venue_id, d.weekday, d.open, d.close, b.at)),
    env.DB.prepare(
      `INSERT INTO venue_beats (venue_id, beat_id, sort, active) SELECT ?1, b.id, ROW_NUMBER() OVER (ORDER BY b.name, b.id), 1 FROM beats b
       JOIN beat_rights r ON r.beat_id = b.id AND r.status = 'approved' AND r.venue_id IS NULL WHERE b.active = 1`).bind(b.venue_id),
  ]);
};

// Live view: the booths people can really open. Sample view: those plus the made-up ones (sample_booths).
export const booths = (env, sample) => all(env.DB.prepare(
  `SELECT b.id, b.slug, b.name, b.venue_id, b.sales_paused, v.name AS venue_name, v.city, v.state, v.timezone, x.health AS sample_health, x.reason AS sample_reason
   FROM booths b JOIN venues v ON v.id = b.venue_id LEFT JOIN sample_booths x ON x.booth_id = b.id
   WHERE (b.active = 1 AND x.booth_id IS NULL) OR (?1 = 1 AND x.booth_id IS NOT NULL) ORDER BY b.name LIMIT 500`).bind(flag(sample)));

// The split is the one SAVED on each order. "Keeps" is before card fees; the fees are their own number.
export const salesByBooth = (env, sample, from, to) => all(env.DB.prepare(
  `SELECT booth_id, SUM(status_now = 'paid') AS sessions, SUM(net_gross_cents) AS revenue_cents, SUM(net_fee_cents) AS fee_cents,
          SUM(net_gross_cents - net_venue_cents - CASE WHEN fee_payer = 'venue' THEN net_fee_cents ELSE 0 END) AS keeps_cents
   FROM orders_now WHERE is_sample = ?1 AND created_at >= ?2 AND created_at < ?3 GROUP BY booth_id`).bind(flag(sample), from, to));

export const sponsorship = async (env, sample, from, to) => Number((await env.DB.prepare(
  "SELECT COALESCE(SUM(amount_cents), 0) AS n FROM sponsorship_lines WHERE venue_id IS NULL AND is_sample = ?1 AND created_at >= ?2 AND created_at < ?3").bind(flag(sample), from, to).first()).n);

export const lastSessions = (env, sample) => all(env.DB.prepare("SELECT booth_id, MAX(created_at) AS at FROM orders_now WHERE is_sample = ?1 AND status_now = 'paid' GROUP BY booth_id").bind(flag(sample)));
export const salesByUtcHour = (env, sample, booth_id, since) => all(env.DB.prepare(
  "SELECT substr(created_at, 1, 13) AS hour, COUNT(*) AS n FROM orders_now WHERE is_sample = ?1 AND booth_id = ?2 AND status_now = 'paid' AND created_at >= ?3 GROUP BY 1").bind(flag(sample), booth_id, since));

export const liveNow = (env, sample, now) => all(env.DB.prepare(
  "SELECT venue_id, kind, name FROM contests WHERE is_sample = ?1 AND status = 'live' AND (starts_at IS NULL OR starts_at <= ?2) AND (ends_at IS NULL OR ends_at > ?2) ORDER BY created_at DESC LIMIT 100").bind(flag(sample), now));

// Songs whose file never arrived (older than the limit) and songs whose email was refused, per booth. Real rows only.
export const songTrouble = (env, stuckBefore) => all(env.DB.prepare(
  `SELECT g.booth_id, SUM(CASE WHEN t.mix_key IS NULL AND g.created_at < ?1 THEN 1 ELSE 0 END) AS stuck, SUM(CASE WHEN g.email_status IN ('failed', 'cap') THEN 1 ELSE 0 END) AS undelivered
   FROM songs g JOIN takes t ON t.id = g.take_id WHERE g.is_sample = 0 AND g.deleted_at IS NULL GROUP BY g.booth_id`).bind(stuckBefore));

export const boothBySlug = (env, slug) => env.DB.prepare(
  `SELECT b.id, b.slug, b.name, b.venue_id, b.sales_paused, v.name AS venue_name, v.city, v.state, v.timezone, x.health AS sample_health, x.reason AS sample_reason
   FROM booths b JOIN venues v ON v.id = b.venue_id LEFT JOIN sample_booths x ON x.booth_id = b.id WHERE b.slug = ?1`).bind(slug).first();
// Headquarters starting sales is also what opens a newly added bar.
export const setPaused = (env, booth_id, paused) => env.DB.batch([
  env.DB.prepare("UPDATE booths SET sales_paused = ?2 WHERE id = ?1").bind(booth_id, paused ? 1 : 0),
  ...(paused ? [] : [env.DB.prepare("UPDATE settings SET value = '0' WHERE scope = 'booth:' || ?1 AND key = 'not_opened'").bind(booth_id)]),
]);
export const lastWebhook = async (env) => (await env.DB.prepare("SELECT MAX(received_at) AS at FROM stripe_events WHERE is_sample = 0").first()).at;
export const lastEmail = (env) => env.DB.prepare("SELECT status, created_at FROM email_log WHERE is_sample = 0 ORDER BY created_at DESC, rowid DESC LIMIT 1").first();

// ── Activity: what happened at the booth, plus what the team did about it. ──
// With an order id it is that one visit, picked by the database, so an old visit is never cut off by the limit.
export const activity = (env, booth_id, slug, sample, order = null) => all(env.DB.prepare(
  `SELECT * FROM (
     SELECT type, detail, created_at AS at, NULL AS by_name, NULL AS reason FROM booth_events WHERE booth_id = ?1 AND is_sample = ?3
     UNION ALL SELECT 'price_change', json_object('price_cents', p.price_cents), p.created_at, NULL, NULL FROM prices p WHERE p.booth_id = ?1 AND p.is_sample = ?3
     UNION ALL SELECT 'admin:' || l.action, l.detail, l.created_at, a.name, l.reason FROM audit_log l LEFT JOIN accounts a ON a.id = l.actor_account_id WHERE ?3 = 0 AND l.target = 'booth:' || ?2
   ) WHERE ?4 IS NULL OR CASE WHEN json_valid(detail) THEN json_extract(detail, '$.order_id') = ?4 OR json_extract(detail, '$.order') = ?4
       OR json_extract(detail, '$.session_id') IN (SELECT id FROM sessions WHERE order_id = ?4) END
   ORDER BY at DESC LIMIT 120`).bind(booth_id, slug, flag(sample), order));

// ── Songs. The song's own id IS its private link, so it never leaves the server: a song is named by its take. ──
export const songs = (env, sample, { booth = null, status = null, search = null, beat = null, contest = null, from = null, to = null } = {}) => all(env.DB.prepare(
  `SELECT g.take_id AS take, g.title, o.customer_name AS name, b.slug, b.name AS booth_name, k.name AS beat, g.created_at, t.duration_ms, t.mix_key IS NOT NULL AS uploaded, g.visibility,
          g.id IN (SELECT g.id ${FEATURABLE}) AS featurable,
          g.id IN (SELECT g.id ${FEATURABLE}) AND g.id = (SELECT v.featured_song_id FROM venues v WHERE v.id = g.venue_id) AS featured,
          g.email_status, g.delivered_at, o.id AS order_id, c.name AS contest,
          (SELECT COUNT(*) FROM vote_events w WHERE w.entry_id = e.id AND w.active = 1) AS votes,
          (SELECT COUNT(*) FROM booth_events p WHERE p.booth_id = g.booth_id AND p.type = 'song_played' AND json_extract(p.detail, '$.take') = g.take_id) AS team_plays
   FROM songs g JOIN takes t ON t.id = g.take_id JOIN sessions s ON s.id = g.session_id JOIN orders o ON o.id = s.order_id JOIN booths b ON b.id = g.booth_id
     LEFT JOIN beats k ON k.id = s.beat_id LEFT JOIN contest_entries e ON e.song_id = g.id LEFT JOIN contests c ON c.id = e.contest_id
   WHERE g.is_sample = ?1 AND g.deleted_at IS NULL AND (?2 IS NULL OR b.slug = ?2)
     AND (?3 IS NULL OR (?3 = 'upload' AND t.mix_key IS NULL) OR (?3 = 'undelivered' AND g.delivered_at IS NULL) OR (?3 = 'public' AND g.visibility = 'public'))
     AND (?4 IS NULL OR instr(lower(COALESCE(g.title, '') || ' ' || COALESCE(o.customer_name, '')), lower(?4)) > 0)
     AND (?5 IS NULL OR s.beat_id = ?5) AND (?6 IS NULL OR c.id = ?6) AND (?7 IS NULL OR g.created_at >= ?7) AND (?8 IS NULL OR g.created_at < ?8)
   ORDER BY g.created_at DESC LIMIT 200`).bind(flag(sample), booth, status, search, beat, contest, from, to));
export const songFilters = async (env, sample) => ({
  beats: await all(env.DB.prepare("SELECT id, name FROM beats WHERE active = 1 ORDER BY name LIMIT 50")),
  contests: await all(env.DB.prepare("SELECT id, name FROM contests WHERE is_sample = ?1 ORDER BY created_at DESC LIMIT 50").bind(flag(sample))),
});
export const songByTake = (env, take) => env.DB.prepare(
  "SELECT g.id, g.session_id, g.take_id, g.booth_id, g.venue_id, g.visibility, g.is_sample, b.slug, t.mix_key FROM songs g JOIN takes t ON t.id = g.take_id JOIN booths b ON b.id = g.booth_id WHERE g.take_id = ?1 AND g.deleted_at IS NULL").bind(take).first();
export const readyToResend = (env, id) => env.DB.prepare("UPDATE songs SET email_status = NULL WHERE id = ?1").bind(id).run();
export const makePrivate = async (env, id) => changed(await env.DB.prepare("UPDATE songs SET visibility = 'private' WHERE id = ?1 AND visibility = 'public'").bind(id).run());

// ── Customers at one booth: the visits an owner or support person can help with. ──
export const visits = (env, booth_id, sample) => all(env.DB.prepare(
  `SELECT o.id AS order_id, o.customer_name AS name, o.customer_email AS email, o.price_cents, o.payment_kind, o.status_now AS status, o.price_cents - o.net_gross_cents AS refunded_cents, o.created_at, c.code, c.state AS code_state,
          (SELECT state FROM refunds WHERE order_id = o.id ORDER BY created_at DESC, rowid DESC LIMIT 1) AS refund_state,
          s.state AS session_state, (SELECT COUNT(*) FROM takes t WHERE t.session_id = s.id) AS takes, g.title, g.take_id AS take, g.email_status, (SELECT mix_key IS NOT NULL FROM takes t WHERE t.id = g.take_id) AS uploaded
   FROM orders_now o LEFT JOIN access_codes c ON c.order_id = o.id LEFT JOIN sessions s ON s.order_id = o.id AND s.id = (SELECT id FROM sessions WHERE order_id = o.id ORDER BY started_at DESC LIMIT 1) LEFT JOIN songs g ON g.session_id = s.id
   WHERE o.booth_id = ?1 AND o.is_sample = ?2 ORDER BY o.created_at DESC LIMIT 25`).bind(booth_id, flag(sample)));
export const orderById = (env, id) => env.DB.prepare(
  "SELECT o.id, o.booth_id, o.venue_id, o.payment_kind, o.price_cents, o.status_now AS status, o.is_sample, b.slug, c.id AS code_id, c.state AS code_state FROM orders_now o JOIN booths b ON b.id = o.booth_id LEFT JOIN access_codes c ON c.order_id = o.id WHERE o.id = ?1").bind(id).first();
// A new code goes on the same order. An old finished session lets go of the code first, so the customer gets a full new turn. Refused while they are inside.
export async function newCode(env, { order_id, code_id, code, now }) {
  const idle = "id = ?1 AND state IN ('unused', 'used', 'expired')";
  const res = await env.DB.batch([
    env.DB.prepare(`UPDATE sessions SET code_id = NULL WHERE code_id = ?1 AND ended_at IS NOT NULL AND EXISTS (SELECT 1 FROM access_codes WHERE ${idle})`).bind(code_id),
    env.DB.prepare(`UPDATE access_codes SET code = ?2, state = 'unused', turn_started_at = NULL, expires_at = NULL, updated_at = ?3 WHERE ${idle} AND EXISTS (SELECT 1 FROM orders_now n WHERE n.id = ?4 AND n.status_now = 'paid' AND (n.price_cents = 0 OR n.price_cents > (SELECT COALESCE(SUM(amount_cents), 0) FROM refunds WHERE order_id = n.id AND state != 'failed')))`).bind(code_id, code, now, order_id),
  ]);
  return changed(res[1]);
}
// ── Locations ──
export const locations = (env, sample) => all(env.DB.prepare(
  `SELECT v.id, v.name, v.city, v.state, v.timezone, v.venue_share_bps, b.slug, b.name AS booth_name, x.booth_id IS NOT NULL AS is_made_up, d.address, d.open_hours, d.booth_spot, d.access_notes, d.wifi_name, d.wifi_manager, d.installed_on,
          d.equipment, d.warranty, d.notes, k.state AS bank_state,
          ${earnedSql("v.id", "?1")} - (SELECT COALESCE(SUM(amount_cents), 0) FROM payout_records p WHERE p.venue_id = v.id AND p.is_sample = ?1 AND p.state IN ('pending', 'paid')) AS owed_cents
   FROM booths b JOIN venues v ON v.id = b.venue_id LEFT JOIN sample_booths x ON x.booth_id = b.id LEFT JOIN venue_details d ON d.venue_id = v.id LEFT JOIN connect_accounts k ON k.venue_id = v.id
   WHERE (b.active = 1 AND x.booth_id IS NULL) OR (?1 = 1 AND x.booth_id IS NOT NULL) ORDER BY v.name, b.name LIMIT 500`).bind(flag(sample)));
export const contacts = (env) => all(env.DB.prepare("SELECT id, venue_id, role, name, phone, email, after_hours, notes FROM venue_contacts ORDER BY after_hours, created_at, rowid LIMIT 2000"));
export const repairs = (env) => all(env.DB.prepare("SELECT r.venue_id, r.kind, r.note, r.created_at, a.name AS by_name FROM service_records r LEFT JOIN accounts a ON a.id = r.created_by ORDER BY r.created_at DESC LIMIT 500"));
export const venueHours = (env) => all(env.DB.prepare("SELECT venue_id, weekday, open_time, close_time FROM venue_hours ORDER BY venue_id, weekday LIMIT 4000"));
// The whole week is replaced at once, for this bar only.
export const saveHours = (env, venue_id, days, now) => env.DB.batch([
  env.DB.prepare("DELETE FROM venue_hours WHERE venue_id = ?1").bind(venue_id),
  ...days.map((d) => env.DB.prepare("INSERT INTO venue_hours (venue_id, weekday, open_time, close_time, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)").bind(venue_id, d.weekday, d.open, d.close, now)),
]);
export const venueForBooth = (env, slug) => env.DB.prepare("SELECT b.id AS booth_id, b.slug, b.venue_id, x.booth_id IS NOT NULL AS is_made_up FROM booths b LEFT JOIN sample_booths x ON x.booth_id = b.id WHERE b.slug = ?1").bind(slug).first();
export const DETAIL_FIELDS = ["address", "open_hours", "booth_spot", "access_notes", "wifi_name", "wifi_manager", "installed_on", "equipment", "warranty", "notes"];
export const saveDetails = (env, venue_id, values, now) => env.DB.prepare(
  `INSERT INTO venue_details (venue_id, ${DETAIL_FIELDS.join(", ")}, updated_at) VALUES (?1, ${DETAIL_FIELDS.map((_, i) => `?${i + 3}`).join(", ")}, ?2)
   ON CONFLICT(venue_id) DO UPDATE SET ${DETAIL_FIELDS.map((f) => `${f} = excluded.${f}`).join(", ")}, updated_at = excluded.updated_at`).bind(venue_id, now, ...DETAIL_FIELDS.map((f) => values[f])).run();
export const saveContact = (env, { id, venue_id, role, name, phone, email, after_hours, now }) => env.DB.prepare(
  "INSERT INTO venue_contacts (id, venue_id, role, name, phone, email, after_hours, is_sample, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8) ON CONFLICT(id) DO UPDATE SET role = excluded.role, name = excluded.name, phone = excluded.phone, email = excluded.email").bind(id, venue_id, role, name, phone, email, after_hours, now).run();
export const addRepair = (env, { id, booth_id, venue_id, kind, note, by, now }) => env.DB.prepare(
  "INSERT INTO service_records (id, booth_id, venue_id, kind, note, created_by, created_at, is_sample) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0)").bind(id, booth_id, venue_id, kind, note, by, now).run();

// ── Test controls. Called only after requireTestMode(). ──
export const sampleSpec = async (env) => { const r = await env.DB.prepare("SELECT value FROM meta WHERE key = 'sample_spec'").first(); return r ? JSON.parse(r.value) : null; };
export const counts = (env) => env.DB.prepare(
  "SELECT (SELECT COUNT(*) FROM orders WHERE is_sample = 1) AS sample_orders, (SELECT COUNT(*) FROM orders WHERE is_sample = 0) AS live_orders, (SELECT COUNT(*) FROM access_codes WHERE state IN ('door_opened', 'active')) AS inside").first();

// Never emptied by a reset or a sample clear: the booths and accounts themselves, the iPads' pairing and check-ins, the mail log (it holds
// the daily cap), and each beat's rights record (the beats stay, and a beat with no record never plays).
const KEEP = ["venues", "booths", "devices", "device_checkins", "email_log", "promo_codes", "venue_contacts", "beat_rights"];
async function factTables(env) {
  return (await all(env.DB.prepare("SELECT m.name FROM sqlite_master m JOIN pragma_table_info(m.name) c ON c.name = 'is_sample' WHERE m.type = 'table'"))).map((r) => r.name).filter((n) => !KEEP.includes(n) && /^[a-z_]+$/.test(n));
}
// Live test rows only (is_sample = 0). One batch: all of it goes or none of it does.
export async function resetLive(env) {
  const tables = await factTables(env);
  await env.DB.batch([
    env.DB.prepare("PRAGMA defer_foreign_keys = ON"),
    // The "your turn" email records carry no sample flag, so the list above misses them, and each one points at its order.
    // Left behind, one is enough for the database to refuse the whole reset (FOREIGN KEY constraint failed). Before the orders go.
    env.DB.prepare("DELETE FROM turn_emails WHERE order_id IN (SELECT id FROM orders WHERE is_sample = 0)"),
    ...tables.map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE is_sample = 0`)),
    // A bar added by headquarters and not yet opened stays closed: only the seeded test booths are restarted.
    env.DB.prepare("UPDATE booths SET sales_paused = 0 WHERE sales_paused = 1 AND is_sample = 1"),
  ]);
  return tables;
}
const MADE_UP = "(SELECT booth_id FROM sample_booths)";
export async function clearSample(env) {
  const facts = (await factTables(env)).filter((t) => t !== "prices" && t !== "price_schedules"); // the seeded base price is marked sample too
  const venues = (await all(env.DB.prepare(`SELECT venue_id FROM booths WHERE id IN ${MADE_UP}`))).map((r) => r.venue_id);
  const gone = JSON.stringify(venues);
  await env.DB.batch([
    env.DB.prepare("PRAGMA defer_foreign_keys = ON"),
    ...facts.map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE is_sample = 1`)),
    ...["service_records", "prices", "price_schedules"].map((t) => env.DB.prepare(`DELETE FROM ${t} WHERE booth_id IN ${MADE_UP}`)),
    env.DB.prepare("DELETE FROM venue_contacts WHERE venue_id IN (SELECT value FROM json_each(?1))").bind(gone),
    env.DB.prepare("DELETE FROM venue_details WHERE venue_id IN (SELECT value FROM json_each(?1))").bind(gone),
    env.DB.prepare("DELETE FROM venue_hours WHERE venue_id IN (SELECT value FROM json_each(?1))").bind(gone),
    env.DB.prepare(`DELETE FROM booths WHERE id IN ${MADE_UP}`),
    env.DB.prepare("DELETE FROM sample_booths"),
    env.DB.prepare("DELETE FROM venues WHERE id IN (SELECT value FROM json_each(?1))").bind(gone),
  ]);
}
// rows: a list of plain objects with the same keys. One statement a table and chunk, however many rows.
export const bulkInsert = (env, table, rows, chunk = 1000) => {
  if (!/^[a-z_]+$/.test(table)) throw new Error("BULK_BAD_TABLE");
  const out = [];
  for (let i = 0; i < rows.length; i += chunk) {
    const keys = Object.keys(rows[0]);
    out.push(env.DB.prepare(`INSERT INTO ${table} (${keys.join(", ")}) SELECT ${keys.map((_, k) => `json_extract(value, '$[${k}]')`).join(", ")} FROM json_each(?1)`).bind(JSON.stringify(rows.slice(i, i + chunk).map((r) => keys.map((k) => r[k])))));
  }
  return out;
};
export const runBatch = (env, stmts) => env.DB.batch(stmts);

export const liveBarContest = (env, venue_id, now) => env.DB.prepare("SELECT id, name FROM contests WHERE venue_id = ?1 AND kind = 'bar' AND is_sample = 0 AND status = 'live' AND (ends_at IS NULL OR ends_at > ?2) LIMIT 1").bind(venue_id, now).first();
export const startContest = (env, { id, venue_id, now, ends_at }) => env.DB.prepare(
  "INSERT INTO contests (id, venue_id, kind, name, prompt, prize_text, prize_real, winner_method, starts_at, ends_at, status, created_at, is_sample) VALUES (?1, ?2, 'bar', 'Test Contest', 'Record anything you like', 'Demo prize, not awarded', 0, 'most_votes', ?3, ?4, 'live', ?3, 0)").bind(id, venue_id, now, ends_at).run();
export const stopContests = async (env, venue_id, now) => (await env.DB.prepare("UPDATE contests SET status = 'ended', ends_at = ?2 WHERE venue_id = ?1 AND kind = 'bar' AND is_sample = 0 AND status = 'live'").bind(venue_id, now).run()).meta.changes;
export const brandChallenges = (env) => all(env.DB.prepare("SELECT id, name, status FROM campaigns WHERE is_sample = 0 ORDER BY created_at DESC LIMIT 10"));
export const switchChallenge = async (env, id, on) => changed(await env.DB.prepare(
  "UPDATE campaigns SET status = ?2 WHERE id = ?1 AND status = ?3 AND is_sample = 0").bind(id, on ? "live" : "ended", on ? "ended" : "live").run());
export const newestEntry = (env, venue_id) => env.DB.prepare(
  "SELECT e.id, e.contest_id, c.name AS contest FROM contest_entries e JOIN contests c ON c.id = e.contest_id WHERE e.venue_id = ?1 AND e.is_sample = 0 AND c.status = 'live' ORDER BY e.entered_at DESC LIMIT 1").bind(venue_id).first();

export async function keptTakes(env, booth_id, claimed) {
  const ids = (Array.isArray(claimed) ? claimed : []).filter((id) => typeof id === "string").slice(0, 20);
  if (!ids.length) return [];
  const { results } = await env.DB.prepare(`SELECT id AS take, attempt_no, started_at FROM takes WHERE booth_id = ?1 AND state != 'uploaded' AND id IN (${ids.map((_, i) => `?${i + 2}`).join(", ")}) ORDER BY started_at, id`)
    .bind(booth_id, ...ids).all();
  return results;
}

// ── Beats: headquarters hears them and decides. A file is never deleted; a refused or taken-down beat is only switched off. ──
export const allBeats = (env) => all(env.DB.prepare(
  `SELECT b.id, b.name, b.genre, b.bpm, b.file_key IS NOT NULL AS has_file, r.status, r.reason, r.statement, r.agreed_at, r.decided_at, r.venue_id, v.name AS venue_name,
          a.email AS agreed_email
   FROM beats b LEFT JOIN beat_rights r ON r.beat_id = b.id LEFT JOIN venues v ON v.id = r.venue_id LEFT JOIN accounts a ON a.id = r.agreed_by
   ORDER BY r.status = 'waiting' DESC, r.agreed_at DESC, b.id LIMIT 300`));
export const beatFileById = (env, id) => env.DB.prepare("SELECT file_key FROM beats WHERE id = ?1").bind(id).first();
export const waitingBeats = async (env) => Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM beat_rights WHERE status = 'waiting'").first()).n);

const BEAT_FROM = { approved: ["waiting", "refused", "taken_down"], refused: ["waiting"], taken_down: ["approved"] };
// One decision, and the beat's own on/off follows it in the same batch. False when the beat was not in a state that allows it.
export async function decideBeat(env, { id, status, by, reason, now }) {
  const from = BEAT_FROM[status];
  if (!from) throw new Error("ADMIN_BEAT_STATUS");
  const [done] = await env.DB.batch([
    env.DB.prepare(`UPDATE beat_rights SET status = ?2, decided_by = ?3, decided_at = ?4, reason = ?5 WHERE beat_id = ?1 AND status IN (${from.map((_, i) => `?${i + 6}`).join(", ")})`).bind(id, status, by, now, reason, ...from),
    env.DB.prepare("UPDATE beats SET active = EXISTS (SELECT 1 FROM beat_rights WHERE beat_id = ?1 AND status = 'approved') WHERE id = ?1").bind(id),
  ]);
  return changed(done);
}
