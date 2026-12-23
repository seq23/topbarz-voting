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
  "SELECT b.id FROM venue_beats v JOIN beats b ON b.id = v.beat_id WHERE v.venue_id = ?1 AND v.active = 1 AND b.active = 1 AND b.file_key IS NOT NULL ORDER BY v.sort LIMIT 50").bind(venue_id));

// ── Incidents: one open row per booth per problem (a unique index holds it), so one alert per problem and one when it is fixed. ──
export const openIncidents = (env) => all(env.DB.prepare("SELECT id, booth_id, kind, opened_at FROM incidents WHERE state = 'open'"));
export const openIncident = async (env, { id, booth_id, kind, reason, next_step, now }) => changed(await env.DB.prepare(
  "INSERT OR IGNORE INTO incidents (id, booth_id, kind, state, reason, next_step, opened_at, is_sample) VALUES (?1, ?2, ?3, 'open', ?4, ?5, ?6, 0)").bind(id, booth_id, kind, reason, next_step, now).run());
export const closeIncident = async (env, id, now) => changed(await env.DB.prepare("UPDATE incidents SET state = 'closed', closed_at = ?2 WHERE id = ?1 AND state = 'open'").bind(id, now).run());

export const saveRun = (env, { id, booth_id, results, now }) => env.DB.prepare("INSERT INTO diagnostic_runs (id, booth_id, results, created_at, is_sample) VALUES (?1, ?2, ?3, ?4, 0)").bind(id, booth_id, results, now).run();
export const lastRun = (env, booth_id) => env.DB.prepare("SELECT results, created_at FROM diagnostic_runs WHERE booth_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT 1").bind(booth_id).first();
