// SQL for the door: codes, the line, the keypad and the booth's health. A code moves only by UPDATE ... WHERE state = ?, so two
// people (or two taps) can never use one code, and two codes can never open one booth at once.
import { ideasOf } from "../contest/ideas.js";
const LIVE = "('unused', 'door_opened', 'active')";

export async function doorBooth(env, slug) {
  return env.DB.prepare("SELECT b.id, b.slug, b.name, b.device_mode, b.sales_paused, b.venue_id, v.name AS venue_name FROM booths b JOIN venues v ON v.id = b.venue_id WHERE b.slug = ?1 AND b.active = 1 AND v.active = 1").bind(slug).first();
}

export async function liveCodes(env, booth_id) {
  const res = await env.DB.prepare(
    `SELECT c.id, c.code, c.state, c.order_id, c.turn_started_at, c.expires_at, c.created_at, c.updated_at, c.skipped_at, c.line_at, s.id AS session_id, s.started_at AS session_started_at
     FROM access_codes c LEFT JOIN sessions s ON s.code_id = c.id WHERE c.booth_id = ?1 AND c.state IN ${LIVE} ORDER BY COALESCE(c.line_at, c.created_at) ASC, c.id ASC`,
  ).bind(booth_id).all();
  return res.results || [];
}

const changed = (r) => r.meta.changes === 1;

export async function moveCode(env, id, from, to, now) {
  return changed(await env.DB.prepare("UPDATE access_codes SET state = ?3, updated_at = ?4 WHERE id = ?1 AND state = ?2").bind(id, from, to, now).run());
}

export async function startTurn(env, id, { now, expires_at }) {
  return changed(await env.DB.prepare("UPDATE access_codes SET turn_started_at = ?2, expires_at = ?3, updated_at = ?2 WHERE id = ?1 AND state = 'unused' AND turn_started_at IS NULL").bind(id, now, expires_at).run());
}

export async function claimTurnEmail(env, { code_id, order_id, now }) {
  return changed(await env.DB.prepare("INSERT OR IGNORE INTO turn_emails (turn_key, order_id, status, created_at) VALUES (?1, ?2, 'sending', ?3)").bind(code_id, order_id, now).run());
}

export async function noteTurnEmail(env, code_id, status) {
  await env.DB.prepare("UPDATE turn_emails SET status = ?2 WHERE turn_key = ?1").bind(code_id, status).run();
}

export async function turnEmailFacts(env, order_id) {
  return env.DB.prepare("SELECT o.customer_email, o.is_sample, v.name AS venue_name, v.timezone FROM orders o JOIN venues v ON v.id = o.venue_id WHERE o.id = ?1").bind(order_id).first();
}

// The door opens for one unused, unexpired code, and only while nobody is inside: checked and written in one statement.
export async function openDoorWith(env, { id, booth_id, now }) {
  return changed(await env.DB.prepare(
    `UPDATE access_codes SET state = 'door_opened', updated_at = ?3 WHERE id = ?1 AND state = 'unused' AND skipped_at IS NULL AND (expires_at IS NULL OR expires_at > ?3)
       AND NOT EXISTS (SELECT 1 FROM orders_now n WHERE n.id = access_codes.order_id AND n.status_now = 'refunded')
       AND NOT EXISTS (SELECT 1 FROM access_codes o WHERE o.booth_id = ?2 AND o.state IN ('door_opened', 'active'))`,
  ).bind(id, booth_id, now).run());
}

// Waiting for someone else to finish never counts: everyone still in line gets a fresh clock when their turn comes.
// `since` is the last moment the booth is known to have worked: a clock that ran out after that ran out on a broken booth.
export async function pauseWaitingClocks(env, booth_id, now, since = now) {
  await env.DB.prepare("UPDATE access_codes SET turn_started_at = NULL, expires_at = NULL, updated_at = ?2 WHERE booth_id = ?1 AND state = 'unused' AND expires_at > ?3").bind(booth_id, now, since).run();
}

export async function codeAtBooth(env, booth_id, code) {
  return env.DB.prepare(
    `SELECT c.id, c.state, c.expires_at, c.updated_at, c.skipped_at, o.customer_name, o.id AS order_id FROM access_codes c JOIN orders o ON o.id = c.order_id
     WHERE c.booth_id = ?1 AND c.code = ?2 ORDER BY CASE WHEN c.state IN ${LIVE} THEN 0 ELSE 1 END, c.updated_at DESC LIMIT 1`,
  ).bind(booth_id, code).first();
}

export async function logAttempt(env, { id, booth_id, venue_id, code_tried, ok, now }) {
  await env.DB.prepare("INSERT INTO code_attempts (id, booth_id, venue_id, code_tried, ok, created_at, is_sample) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0)").bind(id, booth_id, venue_id, code_tried, ok, now).run();
}

export async function recentAttempts(env, booth_id, limit, since) {
  const res = await env.DB.prepare("SELECT ok, created_at FROM code_attempts WHERE booth_id = ?1 AND created_at >= ?3 ORDER BY created_at DESC, rowid DESC LIMIT ?2").bind(booth_id, limit, since).all();
  return res.results || [];
}

export async function lastCheckin(env, booth_id) {
  return env.DB.prepare("SELECT kind, details, created_at FROM device_checkins WHERE booth_id = ?1 ORDER BY created_at DESC, rowid DESC LIMIT 1").bind(booth_id).first();
}

export async function lastEndedSession(env, booth_id) {
  return env.DB.prepare("SELECT id, ended_at FROM sessions WHERE booth_id = ?1 AND ended_at IS NOT NULL ORDER BY ended_at DESC LIMIT 1").bind(booth_id).first();
}

export async function abandonSession(env, session_id, now) {
  await env.DB.prepare("UPDATE sessions SET state = 'abandoned', ended_at = ?2 WHERE id = ?1 AND ended_at IS NULL").bind(session_id, now).run();
}

// What a person at this booth can enter right now: a live brand challenge running at this booth wins over the bar's own contest
// (one live challenge per booth). Brand rows carry who presents it and the accent. Read only.
export async function liveContest(env, venue_id, now, booth_id = null) {
  if (booth_id) {
    const brand = await env.DB.prepare(
      `SELECT k.id, k.kind, k.name, k.prompt, k.prize_text, k.ends_at, c.brand_name AS presented_by, c.accent_color, c.separate_ad_use_consent AS ad_use_asked, c.must_include, c.starter_ideas
         FROM contests k JOIN campaigns c ON c.id = k.campaign_id JOIN campaign_booths b ON b.campaign_id = c.id
        WHERE b.booth_id = ?1 AND k.kind = 'brand' AND k.status = 'live' AND c.status = 'live' AND k.is_sample = 0
          AND (k.starts_at IS NULL OR k.starts_at <= ?2) AND (k.ends_at IS NULL OR k.ends_at > ?2) ORDER BY k.created_at DESC LIMIT 1`,
    ).bind(booth_id, now).first();
    if (brand) return { ...brand, starter_ideas: ideasOf(brand.starter_ideas) };
  }
  return env.DB.prepare(
    `SELECT id, kind, name, prompt, prize_text, ends_at FROM contests WHERE venue_id = ?1 AND kind = 'bar' AND status = 'live' AND is_sample = 0
       AND (starts_at IS NULL OR starts_at <= ?2) AND (ends_at IS NULL OR ends_at > ?2) ORDER BY created_at DESC LIMIT 1`,
  ).bind(venue_id, now).first();
}

// The campaign behind a live brand challenge, when its sessions are paid for by the brand.
export async function brandPaysFor(env, contest_id) {
  return env.DB.prepare(
    `SELECT c.id FROM contests k JOIN campaigns c ON c.id = k.campaign_id WHERE k.id = ?1 AND k.kind = 'brand' AND c.session_paid_by = 'brand' AND c.status = 'live'`,
  ).bind(contest_id).first();
}

// -- Lost turns: the make-good (the booth broke) and the replacement (the guest's one new code) --

// Paid for, and not handed back: money promised back counts as gone, the same rule the admin's "new code" uses.
const STILL_PAID = "o.status_now = 'paid' AND (o.price_cents = 0 OR o.price_cents > (SELECT COALESCE(SUM(amount_cents), 0) FROM refunds WHERE order_id = o.id AND state != 'failed'))";
const NEVER_SANG = `NOT EXISTS (SELECT 1 FROM sessions s WHERE s.order_id = o.id AND (s.state = 'finished' OR EXISTS (SELECT 1 FROM takes t WHERE t.session_id = s.id AND t.state = 'uploaded')))`;
// ?1 order, ?2 the oldest order time that may still ask.
const REPLACEABLE = `o.id = ?1 AND ${STILL_PAID} AND o.created_at > ?2 AND (c.state = 'expired' OR (c.state = 'used' AND ${NEVER_SANG}))
  AND NOT EXISTS (SELECT 1 FROM remedies r WHERE r.order_id = o.id AND r.incident = 'replacement')`;
// ?1 order, ?2 when the booth last worked. Waiting or at the door: not started.
const BROKEN = `o.id = ?1 AND ${STILL_PAID} AND c.state IN ('unused', 'door_opened', 'expired') AND (c.expires_at IS NULL OR c.expires_at > ?2)`;

export async function brokenTurns(env, booth_id, since, incident) {
  const res = await env.DB.prepare(
    `SELECT c.order_id FROM access_codes c WHERE c.booth_id = ?1 AND c.state IN ('unused', 'door_opened', 'expired') AND (c.expires_at IS NULL OR c.expires_at > ?2)
       AND NOT EXISTS (SELECT 1 FROM remedies r WHERE r.order_id = c.order_id AND r.incident = ?3) ORDER BY c.created_at LIMIT 100`,
  ).bind(booth_id, since, incident).all();
  return (res.results || []).map((r) => r.order_id);
}

// One transaction. The remedy row is the claim: the unique (order, incident) lets one caller write it, and only that caller's
// statements find its id, so the code changes once and the ledger gets one row. `bound` is the replacement cutoff or `since`.
export async function redeemRemedy(env, { id, order_id, incident, kind, bound, code, now, ledger }) {
  const claim = env.DB.prepare(
    `INSERT OR IGNORE INTO remedies (id, order_id, incident, kind, is_sample, created_at)
     SELECT ?3, o.id, ?4, ?5, o.is_sample, ?6 FROM orders_now o JOIN access_codes c ON c.order_id = o.id WHERE ${kind === "replacement" ? REPLACEABLE : BROKEN}`,
  ).bind(order_id, bound, id, incident, kind, now);
  const mine = "EXISTS (SELECT 1 FROM remedies WHERE id = ?2)";
  const detach = env.DB.prepare(`UPDATE sessions SET code_id = NULL WHERE order_id = ?1 AND ended_at IS NOT NULL AND ${mine}`).bind(order_id, id);
  const fresh = env.DB.prepare(
    `UPDATE access_codes SET code = ?3, state = 'unused', turn_started_at = NULL, expires_at = NULL, updated_at = ?4 WHERE order_id = ?1 AND ${mine}`,
  ).bind(order_id, id, code, now);
  const [made] = await env.DB.batch([claim, detach, fresh, ledger]);
  return made.meta.changes === 1;
}

// What the guest's page may offer. The same conditions the claim itself uses.
export async function remedyFacts(env, order_id) {
  return env.DB.prepare(
    `SELECT EXISTS (SELECT 1 FROM remedies r WHERE r.order_id = o.id AND r.kind = 'make_good') AS made_good,
            o.price_cents > 0 AND ${STILL_PAID} AND c.state IN ('unused', 'expired') AND ${NEVER_SANG} AS can_refund
     FROM orders_now o JOIN access_codes c ON c.order_id = o.id WHERE o.id = ?1`,
  ).bind(order_id).first();
}

export async function canReplace(env, order_id, cutoff) {
  return Boolean(await env.DB.prepare(`SELECT 1 AS yes FROM orders_now o JOIN access_codes c ON c.order_id = o.id WHERE ${REPLACEABLE}`).bind(order_id, cutoff).first());
}

// "Not here, next guest" (_lib/door/skip.js). Passed over is not used up: the code leaves the line and its clock, and keeps its money.
const changedOne = (r) => r.meta.changes === 1;

export async function codeWithName(env, code_id) {
  return env.DB.prepare("SELECT c.id, c.code, o.customer_name AS name FROM access_codes c JOIN orders o ON o.id = c.order_id WHERE c.id = ?1").bind(code_id).first();
}

export async function lastSkipped(env, booth_id, since) {
  return env.DB.prepare(
    `SELECT c.id, c.code, o.customer_name AS name FROM access_codes c JOIN orders o ON o.id = c.order_id
     WHERE c.booth_id = ?1 AND c.state = 'unused' AND c.skipped_at > ?2 ORDER BY c.skipped_at DESC, c.id DESC LIMIT 1`,
  ).bind(booth_id, since).first();
}

export async function markSkipped(env, { id, booth_id, by, now }) {
  return changedOne(await env.DB.prepare(
    "UPDATE access_codes SET skipped_at = ?3, skipped_by = ?4, turn_started_at = NULL, expires_at = NULL, updated_at = ?3 WHERE id = ?1 AND booth_id = ?2 AND state = 'unused' AND skipped_at IS NULL",
  ).bind(id, booth_id, now, by).run());
}

export async function unmarkSkipped(env, { id, booth_id, since, now }) {
  return changedOne(await env.DB.prepare(
    "UPDATE access_codes SET skipped_at = NULL, skipped_by = NULL, updated_at = ?3 WHERE id = ?1 AND booth_id = ?2 AND state = 'unused' AND skipped_at > ?4",
  ).bind(id, booth_id, now, since).run());
}

export async function backInLine(env, { id, booth_id, now }) {
  return changedOne(await env.DB.prepare(
    "UPDATE access_codes SET skipped_at = NULL, skipped_by = NULL, line_at = ?3, updated_at = ?3 WHERE id = ?1 AND booth_id = ?2 AND state = 'unused' AND skipped_at IS NOT NULL",
  ).bind(id, booth_id, now).run());
}
