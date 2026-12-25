// The ONLY place core SQL lives (each area adds its own _lib/<area>/db.js). hygiene.test.mjs fails on `.prepare(`
// anywhere else under functions/, and on any UPDATE or DELETE touching audit_log.

// ── Test-mode guard reads ───────────────────────────────────────────────────────────────────
// Throws if the database cannot be read; the guard turns that into a refusal, never a pass.
export async function readMeta(env, key) {
  const row = await env.DB.prepare("SELECT value FROM meta WHERE key = ?1").bind(key).first();
  return row ? row.value : null;
}

// ── Accounts ────────────────────────────────────────────────────────────────────────────────
export async function accountByEmail(env, email) {
  return env.DB.prepare("SELECT id, email, name, role, venue_id, pw_hash, pw_salt, pw_iterations, active, second_on, second_epoch FROM accounts WHERE email = ?1").bind(email).first();
}

// The middleware reloads this on every request: the cookie's role is never trusted, only the row.
export async function accountById(env, id) {
  return env.DB.prepare("SELECT id, email, name, role, venue_id, active, second_on, second_epoch FROM accounts WHERE id = ?1").bind(id).first();
}

export async function touchLogin(env, id, now) {
  await env.DB.prepare("UPDATE accounts SET last_login_at = ?2 WHERE id = ?1").bind(id, now).run();
}

// ── Audit log (insert-only) ─────────────────────────────────────────────────────────────────
export async function audit(env, { actor_account_id = null, actor_role = null, action, target = null, reason = null, detail = null, now = new Date().toISOString() }) {
  await env.DB.prepare("INSERT INTO audit_log (actor_account_id, actor_role, action, target, reason, detail, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
    .bind(actor_account_id, actor_role, action, target, reason, detail === null ? null : JSON.stringify(detail), now).run();
}

// Failed sign-ins for one caller (a hash of their address) since a time: the lock-out counter.
export async function countFailedLogins(env, who, sinceIso) {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'login_failed' AND target = ?1 AND created_at >= ?2").bind(who, sinceIso).first();
  return Number(row?.n ?? 0);
}

// ── Settings ────────────────────────────────────────────────────────────────────────────────
export async function settingRows(env, key, scopes) {
  const marks = scopes.map((_, i) => `?${i + 2}`).join(", ");
  const res = await env.DB.prepare(`SELECT scope, value FROM settings WHERE key = ?1 AND scope IN (${marks})`).bind(key, ...scopes).all();
  return res.results || [];
}

// ── Email log ───────────────────────────────────────────────────────────────────────────────
export async function acceptedEmailsSince(env, sinceIso) {
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS total, SUM(kind IN ('turn', 'code')) AS turn_and_code, SUM(kind = 'staff') AS staff FROM email_log WHERE status = 'accepted' AND created_at >= ?1",
  ).bind(sinceIso).first();
  return { total: Number(row?.total ?? 0), turnAndCode: Number(row?.turn_and_code ?? 0), staff: Number(row?.staff ?? 0) };
}

export async function logEmail(env, { id, to_hash, subject, status, now, is_sample, kind = "" }) {
  await env.DB.prepare("INSERT INTO email_log (id, to_hash, subject, status, created_at, is_sample, kind) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
    .bind(id, to_hash, subject, status, now, is_sample, kind).run();
}

// ── Booth events ────────────────────────────────────────────────────────────────────────────
export async function insertBoothEvent(env, { id, venue_id, booth_id, type, detail, now, is_sample }) {
  await env.DB.prepare("INSERT INTO booth_events (id, venue_id, booth_id, type, detail, created_at, is_sample) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)")
    .bind(id, venue_id, booth_id, type, detail === null ? null : JSON.stringify(detail), now, is_sample).run();
}

// ── Venue-scoped reads and writes ───────────────────────────────────────────────────────────
// Every statement a venue account runs goes through here. The venue id is bound as ?1 from the SIGNED SESSION, and the SQL must
// say `venue_id = ?1`; anything else throws before it reaches D1. A body, query or path venue id can never get in: callers
// pass only the extra params, which start at ?2.
const VENUE_CLAUSE = /\bvenue_id\s*=\s*\?1\b/;

export function scopedDb(env, session) {
  const venueId = session && typeof session.venue_id === "string" && session.venue_id ? session.venue_id : null;
  if (!venueId) throw new Error("SCOPED_DB_NO_VENUE: a venue session is required");
  const prep = (sql, params) => {
    if (typeof sql !== "string" || !VENUE_CLAUSE.test(sql)) throw new Error("SCOPED_DB_UNSCOPED: statement lacks venue_id = ?1");
    if (sql.trim().replace(/;\s*$/, "").includes(";")) throw new Error("SCOPED_DB_MULTI: one statement at a time");
    return env.DB.prepare(sql).bind(venueId, ...params);
  };
  return {
    venueId,
    first: (sql, ...params) => prep(sql, params).first(),
    all: async (sql, ...params) => (await prep(sql, params).all()).results || [],
    run: (sql, ...params) => prep(sql, params).run(),
  };
}

// ── Audited head-office reads ───────────────────────────────────────────────────────────────
// An hq person who opens a venue's data leaves an audit row naming who, what and why, written BEFORE the read: if the audit
// write fails, the read never happens.
export async function adminRead(env, acct, { action, target, reason, sql, params = [] }) {
  if (!acct || !String(acct.role).startsWith("hq_")) throw new Error("ADMIN_READ_NOT_HQ");
  if (!reason || String(reason).trim().length < 3) throw new Error("ADMIN_READ_NEEDS_REASON");
  await audit(env, { actor_account_id: acct.id, actor_role: acct.role, action, target, reason });
  const res = await env.DB.prepare(sql).bind(...params).all();
  return res.results || [];
}
