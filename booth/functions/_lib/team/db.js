// All SQL for the team: members, invites and sign-in links. Only this file touches team_invites.

export const listMembers = async (env) => (await env.DB.prepare(
  `SELECT a.id, a.email, a.name, a.role, a.venue_id, v.name AS venue_name, a.active, a.created_at, a.last_login_at, a.second_on
     FROM accounts a LEFT JOIN venues v ON v.id = a.venue_id
    ORDER BY a.active DESC, CASE WHEN a.role LIKE 'hq_%' THEN 0 ELSE 1 END, a.name`).all()).results || [];

export const listPending = async (env, nowIso) => (await env.DB.prepare(
  `SELECT i.id, i.kind, i.email, i.name, i.role, i.venue_id, v.name AS venue_name, i.created_at, i.expires_at, i.mail_status
     FROM team_invites i LEFT JOIN venues v ON v.id = i.venue_id
    WHERE i.used_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > ?1 ORDER BY i.created_at DESC`).bind(nowIso).all()).results || [];

export const listVenues = async (env) => (await env.DB.prepare("SELECT id, name FROM venues ORDER BY name").all()).results || [];
export const venueExists = async (env, id) => Boolean(await env.DB.prepare("SELECT 1 AS x FROM venues WHERE id = ?1").bind(id).first());
export const accountRow = (env, id) => env.DB.prepare("SELECT id, email, name, role, venue_id, active FROM accounts WHERE id = ?1").bind(id).first();
export const accountEmailTaken = async (env, email) => Boolean(await env.DB.prepare("SELECT 1 AS x FROM accounts WHERE email = ?1").bind(email).first());

export const insertInvite = (env, r) => env.DB.prepare(
  `INSERT INTO team_invites (id, token_hash, kind, email, name, role, venue_id, account_id, invited_by, created_at, expires_at)
   VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`).bind(r.id, r.token_hash, r.kind, r.email, r.name, r.role, r.venue_id, r.account_id, r.invited_by, r.created_at, r.expires_at).run();

export const setMailStatus = (env, id, status) => env.DB.prepare("UPDATE team_invites SET mail_status = ?2 WHERE id = ?1").bind(id, status).run();

// An older live link for the same email (and kind) is replaced by the new one, so only one link per person ever works.
export const revokeLiveFor = (env, email, nowIso) => env.DB.prepare(
  "UPDATE team_invites SET revoked_at = ?2 WHERE email = ?1 AND used_at IS NULL AND revoked_at IS NULL").bind(email, nowIso).run();

export const revokeInvite = async (env, id, nowIso) => (await env.DB.prepare(
  "UPDATE team_invites SET revoked_at = ?2 WHERE id = ?1 AND used_at IS NULL AND revoked_at IS NULL").bind(id, nowIso).run()).meta.changes === 1;

export const liveInviteByHash = (env, hash, nowIso) => env.DB.prepare(
  `SELECT id, kind, email, name, role, venue_id, account_id FROM team_invites
    WHERE token_hash = ?1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?2`).bind(hash, nowIso).first();

// Accepting a NEW invite: the account is made and the link is spent in ONE batch (D1 runs a batch as one transaction). The account
// row only appears if the link is still live at that instant, and the link is only spent if that account row now exists, so a
// second use, a race, a revoked or expired link, or an email that already has an account changes nothing. Returns true or false.
export async function acceptInvite(env, { invite, account, record, nowIso }) {
  const insert = env.DB.prepare(
    `INSERT INTO accounts (id, email, name, role, venue_id, pw_hash, pw_salt, pw_iterations, active, created_at)
     SELECT ?2, email, name, role, venue_id, ?3, ?4, ?5, 1, ?6 FROM team_invites
      WHERE id = ?1 AND kind = 'invite' AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?6`)
    .bind(invite.id, account.id, record.pw_hash, record.pw_salt, record.pw_iterations, nowIso);
  const spend = env.DB.prepare(
    `UPDATE team_invites SET used_at = ?2 WHERE id = ?1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?2
        AND EXISTS (SELECT 1 FROM accounts WHERE id = ?3)`).bind(invite.id, nowIso, account.id);
  try {
    const [a, s] = await env.DB.batch([insert, spend]);
    return a.meta.changes === 1 && s.meta.changes === 1;
  } catch {
    return false; // most likely the email already has an account (UNIQUE); nothing was kept
  }
}

// Accepting a RESET link: the new password goes onto the existing account only while the link is live, and the link is spent in the same batch.
export async function acceptReset(env, { invite, record, nowIso }) {
  const set = env.DB.prepare(
    `UPDATE accounts SET pw_hash = ?2, pw_salt = ?3, pw_iterations = ?4
      WHERE id = (SELECT account_id FROM team_invites WHERE id = ?1 AND kind = 'reset' AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?5) AND active = 1`)
    .bind(invite.id, record.pw_hash, record.pw_salt, record.pw_iterations, nowIso);
  const spend = env.DB.prepare(
    `UPDATE team_invites SET used_at = ?2 WHERE id = ?1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > ?2
        AND EXISTS (SELECT 1 FROM accounts WHERE id = team_invites.account_id AND pw_hash = ?3 AND pw_salt = ?4)`).bind(invite.id, nowIso, record.pw_hash, record.pw_salt);
  try {
    const [a, s] = await env.DB.batch([set, spend]);
    return a.meta.changes === 1 && s.meta.changes === 1;
  } catch {
    return false;
  }
}

// Role change and access change. Never the last active owner: the statement itself counts the OTHER active owners.
const OTHER_OWNER = "(role <> 'hq_owner' OR active = 0 OR (SELECT COUNT(*) FROM accounts o WHERE o.role = 'hq_owner' AND o.active = 1 AND o.id <> ?1) >= 1)";

export async function setRole(env, id, role, venueId) {
  return (await env.DB.prepare(`UPDATE accounts SET role = ?2, venue_id = ?3 WHERE id = ?1 AND ${OTHER_OWNER}`).bind(id, role, venueId).run()).meta.changes === 1;
}

export async function setActive(env, id, active) {
  return (await env.DB.prepare(`UPDATE accounts SET active = ?2 WHERE id = ?1 AND (?2 = 1 OR ${OTHER_OWNER})`).bind(id, active ? 1 : 0).run()).meta.changes === 1;
}

export const revokeLiveForAccount = (env, accountId, nowIso) => env.DB.prepare(
  "UPDATE team_invites SET revoked_at = ?2 WHERE account_id = ?1 AND used_at IS NULL AND revoked_at IS NULL").bind(accountId, nowIso).run();

// ── The second step (team/second.js) ──────────────────────────────────────────────────────────────────
export const secondRow = (env, id) => env.DB.prepare("SELECT id, email, name, role, venue_id, active, second_on, second_epoch, second_last_step FROM accounts WHERE id = ?1").bind(id).first();

export async function wrongCount(env, accountId, sinceIso) {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'second_step_failed' AND target = ?1 AND created_at >= ?2").bind(accountId, sinceIso).first();
  return Number(row?.n ?? 0);
}

// Use a step once. True only for the call that moved second_last_step forward (two codes typed together cannot both win).
export async function useStep(env, accountId, epoch, step) {
  const res = await env.DB.prepare("UPDATE accounts SET second_last_step = ?3 WHERE id = ?1 AND second_epoch = ?2 AND second_last_step < ?3").bind(accountId, epoch, step).run();
  return (res.meta?.changes ?? 0) === 1;
}

// First proof of the authenticator app: switch it on (the secret stays the same). True for the one call that did it.
export async function enrol(env, accountId, epoch, step) {
  const res = await env.DB.prepare("UPDATE accounts SET second_on = 1, second_last_step = ?3 WHERE id = ?1 AND second_epoch = ?2 AND second_on = 0 AND second_last_step < ?3").bind(accountId, epoch, step).run();
  return (res.meta?.changes ?? 0) === 1;
}

// An owner's reset: the authenticator app stops working, every session ends, the person enrols again at their next sign-in.
export async function reset(env, accountId) {
  const res = await env.DB.prepare("UPDATE accounts SET second_on = 0, second_epoch = second_epoch + 1, second_last_step = 0 WHERE id = ?1").bind(accountId).run();
  return (res.meta?.changes ?? 0) === 1;
}

// ── The activity log (api/admin/audit.js) ─────────────────────────────────────────────────────────────
export async function auditRows(env, { action, actor, before, limit }) {
  const where = [], binds = [];
  if (action) { binds.push(action); where.push(`l.action = ?${binds.length}`); }
  if (actor) { binds.push(actor); where.push(`l.actor_account_id = ?${binds.length}`); }
  if (Number.isInteger(before) && before > 0) { binds.push(before); where.push(`l.id < ?${binds.length}`); }
  binds.push(limit + 1);
  return (await env.DB.prepare(
    `SELECT l.id, l.created_at, l.actor_account_id, l.actor_role, a.name AS actor_name, l.action, l.target, l.reason, l.detail
       FROM audit_log l LEFT JOIN accounts a ON a.id = l.actor_account_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY l.id DESC LIMIT ?${binds.length}`).bind(...binds).all()).results || [];
}
export const auditActions = async (env) => ((await env.DB.prepare("SELECT DISTINCT action FROM audit_log ORDER BY action").all()).results || []).map((r) => r.action);
export const hqPeople = async (env) => (await env.DB.prepare("SELECT id, name FROM accounts WHERE role LIKE 'hq_%' ORDER BY name").all()).results || [];

// ── The first account (migration 1060; scripts/first-owner.mjs makes the link) ──────────────────────────
// Every statement here is dead the moment ANY account exists: it is not a second way in.
export const liveFirstLink = (env, hash, nowIso) => env.DB.prepare(
  `SELECT id, email, name FROM first_owner_links
    WHERE token_hash = ?1 AND used_at IS NULL AND expires_at > ?2 AND NOT EXISTS (SELECT 1 FROM accounts)`).bind(hash, nowIso).first();

// The account is made and the link is spent in ONE batch, as for an invite. Two presses, two links or a race make one account.
export async function acceptFirstLink(env, { link, account, record, nowIso }) {
  const insert = env.DB.prepare(
    `INSERT INTO accounts (id, email, name, role, venue_id, pw_hash, pw_salt, pw_iterations, active, created_at)
     SELECT ?2, email, name, 'hq_owner', NULL, ?3, ?4, ?5, 1, ?6 FROM first_owner_links
      WHERE id = ?1 AND used_at IS NULL AND expires_at > ?6 AND NOT EXISTS (SELECT 1 FROM accounts)`)
    .bind(link.id, account.id, record.pw_hash, record.pw_salt, record.pw_iterations, nowIso);
  const spend = env.DB.prepare(
    `UPDATE first_owner_links SET used_at = ?2 WHERE id = ?1 AND used_at IS NULL AND EXISTS (SELECT 1 FROM accounts WHERE id = ?3)`)
    .bind(link.id, nowIso, account.id);
  const [a, b] = await env.DB.batch([insert, spend]);
  return a.meta.changes === 1 && b.meta.changes === 1;
}
