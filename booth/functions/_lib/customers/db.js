// Queries for looking after customers: the list, lost-song help and erasing a person. An address is always compared lowercased.
const all = async (stmt) => (await stmt.all()).results || [];
const changed = (r) => Number(r?.meta?.changes ?? 0) > 0;

// ---- lost-song codes ----
export async function addLostCode(env, row) {
  const r = await env.DB.prepare(
    `INSERT INTO lost_codes (id, email_hash, net_hash, code_hash, tries, created_at, expires_at, is_sample)
     SELECT ?1, ?2, ?3, ?4, 0, ?5, ?6, 0
     WHERE (SELECT COUNT(*) FROM lost_codes WHERE email_hash = ?2 AND created_at > ?7) < ?8 AND (SELECT COUNT(*) FROM lost_codes WHERE net_hash = ?3 AND created_at > ?7) < ?9`,
  ).bind(row.id, row.email_hash, row.net_hash, row.code_hash, row.now, row.expires_at, row.since, row.perAddress, row.perNetwork).run();
  return changed(r);
}

// Spends one try on the newest live code for this address and returns it; nothing when there is none or its tries are gone.
export async function spendTry(env, { email_hash, now, max }) {
  return env.DB.prepare(
    `UPDATE lost_codes SET tries = tries + 1
     WHERE id = (SELECT id FROM lost_codes WHERE email_hash = ?1 AND used_at IS NULL AND expires_at > ?2 ORDER BY created_at DESC, id DESC LIMIT 1) AND tries < ?3
     RETURNING id, code_hash`,
  ).bind(email_hash, now, max).first();
}

export async function useCode(env, id, now) {
  return changed(await env.DB.prepare("UPDATE lost_codes SET used_at = ?2 WHERE id = ?1 AND used_at IS NULL").bind(id, now).run());
}

// ---- asks to be deleted, written down when no code can be emailed ----
export async function openAskFor(env, email_hash) {
  return env.DB.prepare("SELECT id FROM delete_requests WHERE email_hash = ?1 AND state = 'open' AND is_sample = 0").bind(email_hash).first();
}

export async function addDeleteAsk(env, row) {
  return changed(await env.DB.prepare(
    `INSERT OR IGNORE INTO delete_requests (id, email, email_hash, net_hash, state, created_at, is_sample)
     SELECT ?1, ?2, ?3, ?4, 'open', ?5, 0
     WHERE (SELECT COUNT(*) FROM delete_requests WHERE net_hash = ?4 AND created_at > ?6) < ?7`,
  ).bind(row.id, row.email, row.email_hash, row.net_hash, row.now, row.since, row.perNetwork).run());
}

// Oldest first, so a pile of new asks never hides one that has been waiting.
export async function openAsks(env) {
  return all(env.DB.prepare(
    `SELECT a.id, a.email, a.created_at,
       (EXISTS (SELECT 1 FROM orders o WHERE lower(o.customer_email) = a.email AND o.is_sample = 0)
        OR EXISTS (SELECT 1 FROM checkouts c WHERE lower(c.customer_email) = a.email AND c.is_sample = 0)
        OR EXISTS (SELECT 1 FROM vote_events v WHERE lower(v.email) = a.email AND v.is_sample = 0)) AS stored
     FROM delete_requests a WHERE a.state = 'open' AND a.is_sample = 0 ORDER BY a.created_at, a.id LIMIT 100`,
  ));
}

export async function countOpenAsks(env) {
  return Number((await env.DB.prepare("SELECT COUNT(*) AS n FROM delete_requests WHERE state = 'open' AND is_sample = 0").first()).n);
}

export async function closeAsk(env, { id, by, now }) {
  return changed(await env.DB.prepare("UPDATE delete_requests SET state = 'closed', done_at = ?3, done_by = ?2, email = NULL WHERE id = ?1 AND state = 'open'").bind(id, by, now).run());
}

// Nothing is stored under this address, so an ask for it is answered.
export async function closeEmptyAsks(env, { email_hash, by, now }) {
  await env.DB.prepare("UPDATE delete_requests SET state = 'deleted', done_at = ?3, done_by = ?2, email = NULL WHERE email_hash = ?1 AND state = 'open'").bind(email_hash, by, now).run();
}

export async function hasOrders(env, email) {
  return !!(await env.DB.prepare("SELECT 1 AS n FROM orders WHERE lower(customer_email) = ?1 AND is_sample = 0 LIMIT 1").bind(email).first());
}

export async function songsOf(env, email) {
  return all(env.DB.prepare(
    `SELECT g.id, g.title, g.booth_id, g.venue_id, g.created_at, t.mix_key, v.name AS venue_name
     FROM songs g JOIN takes t ON t.id = g.take_id JOIN sessions s ON s.id = g.session_id JOIN orders o ON o.id = s.order_id JOIN venues v ON v.id = g.venue_id
     WHERE lower(o.customer_email) = ?1 AND o.erased_at IS NULL AND g.deleted_at IS NULL AND g.is_sample = 0 ORDER BY g.created_at DESC LIMIT 50`,
  ).bind(email));
}

// ---- erase ----
// What stops an erase: something paid for and not yet used, or a payment page that could still take money.
export async function holdsOf(env, email, now) {
  const code = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM access_codes c JOIN orders_now o ON o.id = c.order_id
     WHERE lower(o.customer_email) = ?1 AND o.is_sample = 0 AND o.status_now = 'paid' AND c.state IN ('unused', 'door_opened', 'active') AND (c.expires_at IS NULL OR c.expires_at > ?2)`,
  ).bind(email, now).first();
  const pay = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM checkouts WHERE lower(customer_email) = ?1 AND is_sample = 0 AND state = 'open' AND stripe_session_id IS NOT NULL AND expires_at > ?2",
  ).bind(email, now).first();
  // Money still moving: the order has to keep its email until the refund or the dispute has an answer.
  const moving = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM orders o WHERE lower(o.customer_email) = ?1 AND o.is_sample = 0
       AND (EXISTS (SELECT 1 FROM refunds r WHERE r.order_id = o.id AND r.state IN ('requested', 'pending', 'unknown'))
         OR EXISTS (SELECT 1 FROM disputes d WHERE d.order_id = o.id AND d.state = 'open'))`,
  ).bind(email).first();
  return [...(Number(code.n) ? ["unused_session"] : []), ...(Number(pay.n) ? ["open_payment"] : []), ...(Number(moving.n) ? ["money_moving"] : [])];
}

export async function holdsAnything(env, email) {
  return !!(await env.DB.prepare(
    `SELECT 1 AS n WHERE EXISTS (SELECT 1 FROM orders WHERE lower(customer_email) = ?1 AND is_sample = 0)
       OR EXISTS (SELECT 1 FROM checkouts WHERE lower(customer_email) = ?1 AND is_sample = 0)
       OR EXISTS (SELECT 1 FROM vote_events WHERE lower(email) = ?1 AND is_sample = 0)`,
  ).bind(email).first());
}

export async function pendingJobFor(env, email) {
  return env.DB.prepare("SELECT * FROM erase_jobs WHERE email = ?1 AND state = 'pending' AND is_sample = 0 ORDER BY created_at LIMIT 1").bind(email).first();
}
export async function pendingJobs(env) {
  return all(env.DB.prepare("SELECT * FROM erase_jobs WHERE state = 'pending' AND is_sample = 0 ORDER BY created_at LIMIT 20"));
}
export async function addJob(env, j) {
  await env.DB.prepare(
    "INSERT INTO erase_jobs (id, email, asked_by, actor_account_id, actor_role, reason, state, created_at, is_sample) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'pending', ?7, 0)",
  ).bind(j.id, j.email, j.asked_by, j.actor_account_id, j.actor_role, j.reason, j.created_at).run();
  return env.DB.prepare("SELECT * FROM erase_jobs WHERE id = ?1").bind(j.id).first();
}
export async function failJob(env, id, error) {
  await env.DB.prepare("UPDATE erase_jobs SET last_error = ?2 WHERE id = ?1 AND state = 'pending'").bind(id, error).run();
}

// Only what existed when the person asked: something bought afterwards is a new purchase and is not swept up by a retry.
export async function ordersOf(env, email, until) {
  return (await all(env.DB.prepare("SELECT id FROM orders WHERE lower(customer_email) = ?1 AND created_at <= ?2 AND is_sample = 0").bind(email, until))).map((r) => r.id);
}
export async function sessionsOfOrders(env, orderIds) {
  return (await all(env.DB.prepare("SELECT id FROM sessions WHERE order_id IN (SELECT value FROM json_each(?1))").bind(JSON.stringify(orderIds)))).map((r) => r.id);
}

const SESSIONS = "(SELECT id FROM sessions WHERE order_id IN (SELECT value FROM json_each(?1)))";
const ENTRIES = `(SELECT e.id FROM contest_entries e JOIN songs g ON g.id = e.song_id WHERE g.session_id IN ${SESSIONS})`;

// First, at once: the songs stop opening and the booth stops accepting anything for these orders.
export async function shutOrders(env, orderIds, now) {
  const ids = JSON.stringify(orderIds);
  await env.DB.batch([
    env.DB.prepare(`UPDATE songs SET deleted_at = COALESCE(deleted_at, ?2), visibility = 'private' WHERE session_id IN ${SESSIONS}`).bind(ids, now),
    env.DB.prepare("UPDATE orders SET erased_at = COALESCE(erased_at, ?2) WHERE id IN (SELECT value FROM json_each(?1))").bind(ids, now),
  ]);
}

// Last, all or nothing: every trace of who it was, then the job is done and its own copy of the address is blanked.
export async function blankPerson(env, { job, orderIds, email_hash, now }) {
  const ids = JSON.stringify(orderIds);
  const q = (sql, ...params) => env.DB.prepare(sql).bind(...params);
  await env.DB.batch([
    q(`DELETE FROM contest_winners WHERE entry_id IN ${ENTRIES}`, ids),
    q(`DELETE FROM vote_events WHERE entry_id IN ${ENTRIES}`, ids),
    q(`DELETE FROM contest_entries WHERE id IN ${ENTRIES}`, ids),
    q(`UPDATE takes SET vocal_key = NULL, mix_key = NULL WHERE session_id IN ${SESSIONS}`, ids),
    q(`UPDATE songs SET title = NULL, display_name = NULL, email_status = NULL WHERE session_id IN ${SESSIONS}`, ids),
    q(`UPDATE booth_events SET detail = json_remove(detail, '$.name') WHERE detail IS NOT NULL AND json_valid(detail)
         AND (json_extract(detail, '$.order_id') IN (SELECT value FROM json_each(?1)) OR json_extract(detail, '$.session_id') IN ${SESSIONS})`, ids),
    q("UPDATE orders SET customer_name = NULL, customer_email = NULL WHERE id IN (SELECT value FROM json_each(?1))", ids),
    q("UPDATE checkouts SET customer_name = NULL, customer_email = NULL, device = NULL WHERE lower(customer_email) = ?1 AND created_at <= ?2 AND is_sample = 0", job.email, job.created_at),
    // Their votes on other people's songs still count once each; only who cast them goes.
    q("UPDATE vote_events SET first_name = '', email = '' WHERE lower(email) = ?1 AND created_at <= ?2 AND is_sample = 0", job.email, job.created_at),
    q("UPDATE email_log SET to_hash = 'erased' WHERE to_hash = ?1", email_hash),
    q("DELETE FROM lost_codes WHERE email_hash = ?1", email_hash),
    q("UPDATE delete_requests SET state = 'deleted', done_at = ?2, done_by = ?3, email = NULL WHERE email_hash = ?1 AND state = 'open' AND created_at <= ?4",
      email_hash, now, job.actor_account_id || job.asked_by, job.created_at),
    q("UPDATE erase_jobs SET state = 'done', done_at = ?2, email = NULL, last_error = NULL WHERE id = ?1", job.id, now),
    q("INSERT INTO audit_log (actor_account_id, actor_role, action, target, reason, detail, created_at) VALUES (?1, ?2, 'customer_erased', ?3, ?4, ?5, ?6)",
      job.actor_account_id, job.actor_role, `erase:${job.id}`, job.reason, JSON.stringify({ orders: orderIds }), now),
  ]);
}

// ---- the list ----
// One line per address, built from the orders themselves: there is no second store of contacts to fall out of step.
const PEOPLE = (venueClause, having) => `SELECT lower(o.customer_email) AS email, MAX(o.customer_name) AS name, COUNT(*) AS visits,
    SUM(o.net_gross_cents) AS cents, MAX(o.created_at) AS last_at,
    MAX(CASE WHEN EXISTS (SELECT 1 FROM consents k WHERE k.order_id = o.id AND k.kind = 'marketing' AND k.given = 1) THEN 1 ELSE 0 END) AS offers
  FROM orders_now o WHERE o.customer_email IS NOT NULL AND o.customer_email <> '' AND o.is_sample = ?1 ${venueClause}
  GROUP BY lower(o.customer_email) ${having} ORDER BY last_at DESC, email ASC LIMIT 5000`;

export async function allCustomers(env, sample) {
  return all(env.DB.prepare(PEOPLE("", "")).bind(sample));
}
export async function offerCustomers(env, sample) {
  return all(env.DB.prepare(PEOPLE("", "HAVING offers = 1")).bind(sample));
}
// The bar's own list: only its own orders, and only people who ticked the offers box on one of them. Written for scopedDb, venue first.
export async function venueContacts(scoped, sample) {
  return scoped.all(
    `SELECT lower(o.customer_email) AS email, MAX(o.customer_name) AS name, COUNT(*) AS visits, MAX(o.created_at) AS last_at
     FROM orders o WHERE o.venue_id = ?1 AND o.is_sample = ?2 AND o.customer_email IS NOT NULL AND o.customer_email <> ''
     GROUP BY lower(o.customer_email)
     HAVING MAX(CASE WHEN EXISTS (SELECT 1 FROM consents k WHERE k.order_id = o.id AND k.venue_id = ?1 AND k.kind = 'marketing' AND k.given = 1) THEN 1 ELSE 0 END) = 1
     ORDER BY last_at DESC, email ASC LIMIT 5000`, sample);
}
