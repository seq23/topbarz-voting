// SQL for health: simulated faults, the newest check-in, incidents and the commands an iPad picks up.
const all = async (stmt) => (await stmt.all()).results || [];
const changed = (r) => r.meta.changes === 1;

export const simsAt = async (env, booth_id) => (await all(env.DB.prepare("SELECT kind FROM booth_sims WHERE booth_id = ?1").bind(booth_id))).map((r) => r.kind);
export const allSims = (env) => all(env.DB.prepare("SELECT booth_id, kind FROM booth_sims"));
export const setSim = (env, booth_id, kind, now) => env.DB.prepare("INSERT OR IGNORE INTO booth_sims (booth_id, kind, created_at, is_sample) VALUES (?1, ?2, ?3, 0)").bind(booth_id, kind, now).run();
export const clearSims = (env, booth_id, kinds) => env.DB.prepare("DELETE FROM booth_sims WHERE booth_id = ?1 AND kind IN (SELECT value FROM json_each(?2))").bind(booth_id, JSON.stringify(kinds)).run();

export const newestCheckins = (env) => all(env.DB.prepare(
  `SELECT c.booth_id, c.kind, c.app_version, c.details, c.created_at FROM booths b JOIN device_checkins c ON c.rowid =
     (SELECT rowid FROM device_checkins WHERE booth_id = b.id ORDER BY created_at DESC, rowid DESC LIMIT 1) WHERE b.active = 1`));

// A page that closes only counts if it was the page in charge: a second tab, or the page that replaced it, keeps the booth up.
export const lastForDevice = (env, device_id) => env.DB.prepare("SELECT kind, details FROM device_checkins WHERE device_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT 1").bind(device_id).first();
export const checkinsSince = async (env, device_id, since) => (await env.DB.prepare("SELECT COUNT(*) AS n FROM device_checkins WHERE device_id = ?1 AND created_at >= ?2").bind(device_id, since).first()).n;
export const pairedSince = async (env, booth_id, since) => (await env.DB.prepare("SELECT COUNT(*) AS n FROM devices WHERE booth_id = ?1 AND paired_at >= ?2").bind(booth_id, since).first()).n;

// ── Commands. queued → received → finished | failed. Each step is one UPDATE that names the state it leaves. ──
export const queueCommand = (env, { id, booth_id, type, state, by, result = null, now }) => env.DB.prepare(
  "INSERT INTO booth_commands (id, booth_id, type, state, requested_by, result, created_at, updated_at, is_sample) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, 0)").bind(id, booth_id, type, state, by, result, now).run();
// A command nobody picked up in time is failed, so an iPad opened tomorrow never replays today's Reload.
export const expireCommands = (env, booth_id, before, now) => env.DB.prepare(
  "UPDATE booth_commands SET state = 'failed', result = 'The iPad never picked this up. Is the booth page open?', updated_at = ?3 WHERE booth_id = ?1 AND state IN ('queued', 'received') AND created_at < ?2").bind(booth_id, before, now).run();
export const takeCommands = (env, booth_id, now) => all(env.DB.prepare(
  "UPDATE booth_commands SET state = 'received', updated_at = ?2 WHERE booth_id = ?1 AND state = 'queued' RETURNING id, type").bind(booth_id, now));
export const finishCommand = (env, booth_id, { id, ok, note, now }) => env.DB.prepare(
  "UPDATE booth_commands SET state = ?3, result = ?4, updated_at = ?5 WHERE id = ?2 AND booth_id = ?1 AND state = 'received' RETURNING type").bind(booth_id, id, ok ? "finished" : "failed", note, now).first();
export const recentCommands = (env, booth_id) => all(env.DB.prepare(
  "SELECT c.id, c.type, c.state, c.result, c.created_at, c.updated_at, a.name AS by_name FROM booth_commands c LEFT JOIN accounts a ON a.id = c.requested_by WHERE c.booth_id = ?1 ORDER BY c.created_at DESC, c.rowid DESC LIMIT 10").bind(booth_id));

export const beatFiles = (env, venue_id) => all(env.DB.prepare(
  "SELECT b.id FROM venue_beats v JOIN beats b ON b.id = v.beat_id JOIN beat_rights r ON r.beat_id = b.id AND r.status = 'approved' WHERE v.venue_id = ?1 AND v.active = 1 AND b.active = 1 AND b.file_key IS NOT NULL ORDER BY v.sort LIMIT 50").bind(venue_id));

// ── Incidents: one open row per booth per problem (a unique index holds it), so one alert per problem and one when it is fixed. ──
export const openIncidents = (env) => all(env.DB.prepare("SELECT id, booth_id, kind, opened_at FROM incidents WHERE state = 'open'"));
export const openIncident = async (env, { id, booth_id, kind, reason, next_step, now }) => changed(await env.DB.prepare(
  "INSERT OR IGNORE INTO incidents (id, booth_id, kind, state, reason, next_step, opened_at, is_sample) VALUES (?1, ?2, ?3, 'open', ?4, ?5, ?6, 0)").bind(id, booth_id, kind, reason, next_step, now).run());
export const closeIncident = async (env, id, now) => changed(await env.DB.prepare("UPDATE incidents SET state = 'closed', closed_at = ?2 WHERE id = ?1 AND state = 'open'").bind(id, now).run());

// ── Outages and their alert emails (health/alerts.js). Each winner is decided by the database, never by the caller. ──
export const openOutageOf = (env, booth_id) => env.DB.prepare("SELECT id FROM booth_outages WHERE booth_id = ?1 AND closed_at IS NULL").bind(booth_id).first();

// Headquarters owners and support, plus this bar's own owner and manager. Viewers are never emailed. It writes nothing unless the
// outage it is about exists, and the unique index makes a second run add nothing. "down" is only queued while the outage is open;
// "clear" only for someone whose "down" went out or is going out now.
const queueAlerts = (env, outage_id, venue_id, kind, now) => env.DB.prepare(
  `INSERT OR IGNORE INTO alert_emails (id, outage_id, kind, account_id, status, created_at, is_sample)
   SELECT 'alm_' || lower(hex(randomblob(12))), o.id, ?3, a.id, 'pending', ?4, 0 FROM booth_outages o, accounts a
   WHERE o.id = ?1 AND a.active = 1 AND (a.role IN ('hq_owner', 'hq_support') OR (a.venue_id = ?2 AND a.role IN ('venue_owner', 'venue_manager')))
     AND (CASE ?3 WHEN 'down' THEN o.closed_at IS NULL
          ELSE EXISTS (SELECT 1 FROM alert_emails d WHERE d.outage_id = o.id AND d.kind = 'down' AND d.account_id = a.id AND d.status IN ('accepted', 'team_only', 'sending')) END)`).bind(outage_id, venue_id, kind, now);

export const queueDown = async (env, { id, venue_id, now }) => (await queueAlerts(env, id, venue_id, "down", now).run()).meta.changes > 0;
export async function hoursOf(env, venue_id) {
  const rows = await all(env.DB.prepare("SELECT v.timezone, h.weekday, h.open_time, h.close_time FROM venues v LEFT JOIN venue_hours h ON h.venue_id = v.id WHERE v.id = ?1").bind(venue_id));
  return { timeZone: rows[0].timezone, rows: rows.filter((r) => r.weekday !== null) };
}

// The outage and its alerts are written together (one transaction): an outage can never be left with nobody to tell.
export async function openOutage(env, { id, booth_id, venue_id, reason, next_step, now, tell }) {
  const [opened] = await env.DB.batch([
    env.DB.prepare("INSERT OR IGNORE INTO booth_outages (id, booth_id, venue_id, reason, next_step, opened_at, is_sample) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0)").bind(id, booth_id, venue_id, reason, next_step, now),
    ...(tell ? [queueAlerts(env, id, venue_id, "down", now)] : []),
  ]);
  return changed(opened);
}
export async function closeOutage(env, { id, venue_id, now }) {
  const [closed] = await env.DB.batch([
    env.DB.prepare("UPDATE booth_outages SET closed_at = ?2 WHERE id = ?1 AND closed_at IS NULL").bind(id, now),
    queueAlerts(env, id, venue_id, "clear", now),
  ]);
  return changed(closed);
}

// Due: not yet gone out, or claimed by a run that never came back. team_only and accepted are final.
export const dueAlerts = (env, { since, stale }) => all(env.DB.prepare(
  `SELECT e.id, e.kind, e.status, e.tried_at, a.email, o.reason, o.next_step, o.opened_at, o.closed_at, b.name AS booth_name, v.name AS venue_name, v.timezone
   FROM alert_emails e JOIN accounts a ON a.id = e.account_id AND a.active = 1 JOIN booth_outages o ON o.id = e.outage_id
     JOIN booths b ON b.id = o.booth_id JOIN venues v ON v.id = o.venue_id
   WHERE e.created_at > ?1 AND (e.status IN ('pending', 'failed', 'cap', 'unconfigured') OR (e.status = 'sending' AND e.tried_at < ?2))
     AND (e.kind = 'down' OR EXISTS (SELECT 1 FROM alert_emails d WHERE d.outage_id = e.outage_id AND d.kind = 'down' AND d.account_id = e.account_id
          AND d.status IN ('accepted', 'team_only') AND d.tried_at < o.closed_at))
   ORDER BY e.created_at, e.rowid LIMIT 30`).bind(since, stale));
export const claimAlert = async (env, row, now) => changed(await env.DB.prepare(
  "UPDATE alert_emails SET status = 'sending', tried_at = ?4 WHERE id = ?1 AND status = ?2 AND tried_at IS ?3").bind(row.id, row.status, row.tried_at, now).run());
export const alertResult = (env, id, status) => env.DB.prepare("UPDATE alert_emails SET status = ?2 WHERE id = ?1 AND status = 'sending'").bind(id, status).run();
export const boothAlerts = (env, booth_id) => all(env.DB.prepare(
  `SELECT e.kind, e.status, e.created_at, a.name, a.role FROM alert_emails e JOIN booth_outages o ON o.id = e.outage_id JOIN accounts a ON a.id = e.account_id
   WHERE o.booth_id = ?1 ORDER BY e.created_at DESC, e.rowid DESC LIMIT 20`).bind(booth_id));

export const saveClockRun = (env, value, now) => env.DB.prepare("INSERT OR REPLACE INTO meta (key, value, updated_at) VALUES ('clock_last', ?1, ?2)").bind(value, now).run();

export const saveRun = (env, { id, booth_id, results, now }) => env.DB.prepare("INSERT INTO diagnostic_runs (id, booth_id, results, created_at, is_sample) VALUES (?1, ?2, ?3, ?4, 0)").bind(id, booth_id, results, now).run();
export const lastRun = (env, booth_id) => env.DB.prepare("SELECT results, created_at FROM diagnostic_runs WHERE booth_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT 1").bind(booth_id).first();
