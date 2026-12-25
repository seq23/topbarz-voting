// SQL for a recording session: who is inside, their takes, their song. The attempt limit is enforced here, in the INSERT itself.
const changed = (r) => r.meta.changes === 1;

// The person inside right now: a door that opened (no session yet) or a session under way.
export async function insideNow(env, booth_id) {
  return env.DB.prepare(
    `SELECT c.id AS code_id, c.state AS code_state, c.order_id, o.customer_name, o.customer_email, s.id AS session_id, s.state AS session_state, s.total_attempts, s.beat_id, s.favourite_take_id
     FROM access_codes c JOIN orders o ON o.id = c.order_id LEFT JOIN sessions s ON s.code_id = c.id
     WHERE c.booth_id = ?1 AND c.state IN ('door_opened', 'active') ORDER BY c.updated_at DESC LIMIT 1`,
  ).bind(booth_id).first();
}

// door_opened → active and the session row, together: a second tap finds the code already active and changes nothing.
export async function startSession(env, { session_id, code_id, total_attempts, now }) {
  const [moved] = await env.DB.batch([
    env.DB.prepare("UPDATE access_codes SET state = 'active', updated_at = ?2 WHERE id = ?1 AND state = 'door_opened'").bind(code_id, now),
    env.DB.prepare(
      `INSERT INTO sessions (id, venue_id, booth_id, order_id, code_id, total_attempts, state, started_at, is_sample)
       SELECT ?1, c.venue_id, c.booth_id, c.order_id, c.id, ?3, 'started', ?4, c.is_sample FROM access_codes c
       WHERE c.id = ?2 AND c.state = 'active' AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.code_id = c.id)`,
    ).bind(session_id, code_id, total_attempts, now),
  ]);
  return changed(moved);
}

export async function sessionById(env, id) {
  return env.DB.prepare(
    `SELECT s.id, s.venue_id, s.booth_id, s.order_id, s.code_id, s.beat_id, s.total_attempts, s.state, s.started_at, s.ended_at, s.is_sample, o.customer_name, o.customer_email, o.erased_at,
            v.name AS venue_name, b.slug AS booth_slug
     FROM sessions s JOIN orders o ON o.id = s.order_id JOIN venues v ON v.id = s.venue_id JOIN booths b ON b.id = s.booth_id WHERE s.id = ?1`,
  ).bind(id).first();
}

export async function sessionTakes(env, session_id) {
  const res = await env.DB.prepare("SELECT id, attempt_no, state, vocal_key, mix_key, duration_ms FROM takes WHERE session_id = ?1 ORDER BY attempt_no ASC").bind(session_id).all();
  return res.results || [];
}

export async function venueBeats(env, venue_id) {
  const res = await env.DB.prepare(
    `SELECT b.id, b.name, b.genre, b.bpm, b.file_key, b.id = v.featured_beat_id AS featured
     FROM venue_beats vb JOIN beats b ON b.id = vb.beat_id JOIN beat_rights r ON r.beat_id = b.id AND r.status = 'approved' JOIN venues v ON v.id = vb.venue_id
     WHERE vb.venue_id = ?1 AND vb.active = 1 AND b.active = 1 ORDER BY featured DESC, vb.sort ASC, b.id ASC LIMIT 50`).bind(venue_id).all();
  return res.results || [];
}

export async function beatForBooth(env, venue_id, beat_id) {
  return env.DB.prepare("SELECT b.id, b.name, b.file_key FROM venue_beats vb JOIN beats b ON b.id = vb.beat_id JOIN beat_rights r ON r.beat_id = b.id AND r.status = 'approved' WHERE vb.venue_id = ?1 AND b.id = ?2 AND vb.active = 1 AND b.active = 1").bind(venue_id, beat_id).first();
}

// One statement counts and inserts, so a refresh, a second tab or two taps at once can never make a fourth take of three.
export async function startTake(env, { take_id, session_id, beat_id, now }) {
  const [made] = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO takes (id, session_id, venue_id, booth_id, attempt_no, state, started_at, is_sample)
       SELECT ?1, s.id, s.venue_id, s.booth_id, (SELECT COUNT(*) FROM takes t WHERE t.session_id = s.id) + 1, 'started', ?3, s.is_sample
       FROM sessions s WHERE s.id = ?2 AND s.state IN ('started', 'recording') AND (SELECT COUNT(*) FROM takes t WHERE t.session_id = s.id) < s.total_attempts
         AND NOT EXISTS (SELECT 1 FROM songs g WHERE g.session_id = s.id)`,
    ).bind(take_id, session_id, now),
    env.DB.prepare("UPDATE sessions SET state = 'recording', beat_id = ?2 WHERE id = ?1 AND EXISTS (SELECT 1 FROM takes WHERE id = ?3)").bind(session_id, beat_id, take_id),
  ]);
  return changed(made);
}

export async function takeById(env, id, session_id) {
  return env.DB.prepare("SELECT id, session_id, venue_id, booth_id, attempt_no, state, vocal_key, mix_key, is_sample FROM takes WHERE id = ?1 AND session_id = ?2").bind(id, session_id).first();
}

export const dropTake = (env, take_id) => env.DB.prepare("UPDATE takes SET vocal_key = NULL, mix_key = NULL WHERE id = ?1").bind(take_id).run();

// A take is "uploaded" once both files are in storage. Sending the same file twice changes nothing.
export async function savePart(env, { take_id, part, key, duration_ms, now }) {
  const col = part === "vocal" ? "vocal_key" : "mix_key";
  await env.DB.batch([
    env.DB.prepare(`UPDATE takes SET ${col} = ?2, duration_ms = COALESCE(?3, duration_ms) WHERE id = ?1`).bind(take_id, key, duration_ms),
    env.DB.prepare("UPDATE takes SET state = 'uploaded', uploaded_at = COALESCE(uploaded_at, ?2) WHERE id = ?1 AND vocal_key IS NOT NULL AND mix_key IS NOT NULL").bind(take_id, now),
  ]);
}

// One song per session. Choosing again before leaving changes the take and the name, never the link.
export async function saveSong(env, { id, session, take_id, title, now }) {
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO songs (id, venue_id, booth_id, session_id, take_id, title, display_name, visibility, created_at, is_sample)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, 'private', ?8, ?9 WHERE NOT EXISTS (SELECT 1 FROM songs WHERE session_id = ?4)`,
    ).bind(id, session.venue_id, session.booth_id, session.id, take_id, title, session.customer_name, now, session.is_sample),
    env.DB.prepare("UPDATE songs SET take_id = ?2, title = ?3 WHERE session_id = ?1").bind(session.id, take_id, title),
    env.DB.prepare("UPDATE sessions SET favourite_take_id = ?2 WHERE id = ?1").bind(session.id, take_id),
  ]);
  return songBySession(env, session.id);
}

const SONG = `SELECT g.id, g.session_id, g.take_id, g.title, g.display_name, g.visibility, g.email_status, g.delivered_at, g.created_at, g.is_sample, g.venue_id, g.booth_id,
  t.mix_key, t.duration_ms, v.name AS venue_name FROM songs g JOIN takes t ON t.id = g.take_id JOIN venues v ON v.id = g.venue_id WHERE g.deleted_at IS NULL`;

export async function songBySession(env, session_id) {
  return env.DB.prepare(`${SONG} AND g.session_id = ?1`).bind(session_id).first();
}

export async function songById(env, id) {
  return env.DB.prepare(`${SONG} AND g.id = ?1`).bind(id).first();
}

// Claims the send before the mail goes out, so two taps (or a tap and the upload finishing) cannot send two emails.
export async function claimSend(env, song_id) {
  return changed(await env.DB.prepare("UPDATE songs SET email_status = 'sending' WHERE id = ?1 AND (email_status IS NULL OR email_status NOT IN ('sending', 'accepted'))").bind(song_id).run());
}

// Never over a send that is already going or done: that would send it twice.
export async function waitForUpload(env, song_id) {
  return changed(await env.DB.prepare("UPDATE songs SET email_status = 'waiting_upload' WHERE id = ?1 AND (email_status IS NULL OR email_status NOT IN ('sending', 'accepted'))").bind(song_id).run());
}

export async function setSongEmail(env, song_id, status, delivered_at = null) {
  await env.DB.prepare("UPDATE songs SET email_status = ?2, delivered_at = COALESCE(?3, delivered_at) WHERE id = ?1").bind(song_id, status, delivered_at).run();
}

// The customer is done. The code is spent and the booth is free.
export async function endSession(env, { session_id, code_id, state, now }) {
  const [ended] = await env.DB.batch([
    env.DB.prepare("UPDATE sessions SET state = ?2, ended_at = ?3 WHERE id = ?1 AND ended_at IS NULL").bind(session_id, state, now),
    env.DB.prepare("UPDATE access_codes SET state = 'used', updated_at = ?2 WHERE id = ?1 AND state = 'active'").bind(code_id, now),
  ]);
  return changed(ended);
}
