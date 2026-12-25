// SQL for real-money mode: the switch, what the go-live checklist reads, and what stops sales.

export async function writeMeta(env, key, value) {
  const at = new Date().toISOString();
  await env.DB.prepare("INSERT INTO meta (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = ?2, updated_at = ?3").bind(key, value, at).run();
}

// Changes the row only while it still says what the caller read, so one stop is one stop (and one email).
export async function swapMeta(env, key, from, to) {
  const res = await env.DB.prepare("UPDATE meta SET value = ?3, updated_at = ?4 WHERE key = ?1 AND value = ?2").bind(key, from, to, new Date().toISOString()).run();
  return res.meta.changes === 1;
}

// Real venues on sale: not made-up, with at least one real booth on. Each with what a real sale there needs.
export async function venuesOnSale(env, nowIso) {
  const res = await env.DB.prepare(
    `SELECT v.id, v.name, v.venue_share_bps,
       (SELECT COUNT(*) FROM venue_hours h WHERE h.venue_id = v.id) AS hours,
       (SELECT COUNT(*) FROM booths b WHERE b.venue_id = v.id AND b.active = 1 AND b.is_sample = 0
          AND NOT EXISTS (SELECT 1 FROM prices p WHERE p.booth_id = b.id AND p.price_cents > 0 AND p.effective_from <= ?1)) AS unpriced,
       (SELECT COUNT(*) FROM venue_beats vb JOIN beats bt ON bt.id = vb.beat_id JOIN beat_rights r ON r.beat_id = bt.id AND r.status = 'approved'
          WHERE vb.venue_id = v.id AND vb.active = 1 AND bt.active = 1 AND bt.file_key IS NOT NULL) AS beats,
       (SELECT c.state FROM connect_accounts c WHERE c.venue_id = v.id AND c.simulated = 0) AS bank,
       t.answer AS tax_answer, t.rate_bps AS tax_rate_bps, t.adviser AS tax_adviser, t.confirmed_on AS tax_confirmed_on
     FROM venues v LEFT JOIN venue_tax t ON t.venue_id = v.id
     WHERE v.active = 1 AND v.is_sample = 0 AND EXISTS (SELECT 1 FROM booths b WHERE b.venue_id = v.id AND b.active = 1 AND b.is_sample = 0)
     ORDER BY v.name`,
  ).bind(nowIso).all();
  return res.results;
}

export async function saveTax(env, { venue_id, answer, rate_bps, adviser, confirmed_on, saved_by, saved_at }) {
  await env.DB.prepare(
    `INSERT INTO venue_tax (venue_id, answer, rate_bps, adviser, confirmed_on, saved_by, saved_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT(venue_id) DO UPDATE SET answer = ?2, rate_bps = ?3, adviser = ?4, confirmed_on = ?5, saved_by = ?6, saved_at = ?7`,
  ).bind(venue_id, answer, rate_bps, adviser, confirmed_on, saved_by, saved_at).run();
}

export async function realDisputes(env, sinceIso) {
  return env.DB.prepare("SELECT COUNT(*) AS n, MAX(created_at) AS newest FROM disputes WHERE is_sample = 0 AND created_at >= ?1").bind(sinceIso).first();
}

export async function failedRefunds(env, sinceIso) {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM refunds WHERE state = 'failed' AND simulated = 0 AND is_sample = 0 AND updated_at > ?1").bind(sinceIso).first();
  return row.n;
}

export async function boothSales(env, booth_id, sinceIso) {
  const row = await env.DB.prepare("SELECT COALESCE(SUM(gross_cents), 0) AS cents FROM ledger WHERE booth_id = ?1 AND kind = 'sale' AND is_sample = 0 AND created_at >= ?2").bind(booth_id, sinceIso).first();
  return row.cents;
}

export async function openStripePages(env) {
  const res = await env.DB.prepare("SELECT stripe_session_id FROM checkouts WHERE state = 'open' AND is_sample = 0 AND stripe_session_id IS NOT NULL LIMIT 200").all();
  return res.results.map((r) => r.stripe_session_id);
}

export async function ownerEmails(env) {
  const res = await env.DB.prepare("SELECT email FROM accounts WHERE role = 'hq_owner' AND active = 1").all();
  return res.results.map((r) => r.email);
}

export async function recentBadPasswords(env, account_id, sinceIso) {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'golive_bad_password' AND actor_account_id = ?1 AND created_at >= ?2").bind(account_id, sinceIso).first();
  return row.n;
}

export async function readJson(env, key) {
  const row = await env.DB.prepare("SELECT value FROM meta WHERE key = ?1").bind(key).first();
  return row ? JSON.parse(row.value) : null;
}

export async function venueBoothId(env, venue_id) {
  const row = await env.DB.prepare("SELECT id FROM booths WHERE venue_id = ?1 AND active = 1 AND is_sample = 0 ORDER BY slug LIMIT 1").bind(venue_id).first();
  return row?.id || null;
}

export async function unbookedPages(env, sinceIso, untilIso) {
  const res = await env.DB.prepare(
    "SELECT stripe_session_id FROM checkouts WHERE state = 'open' AND is_sample = 0 AND stripe_session_id IS NOT NULL AND created_at BETWEEN ?1 AND ?2 ORDER BY created_at DESC LIMIT 50",
  ).bind(sinceIso, untilIso).all();
  return res.results.map((r) => r.stripe_session_id);
}

// Real card sales with what the books say was kept of each. One with a refund still on its way is not compared yet.
export async function liveOrders(env, sinceIso) {
  const res = await env.DB.prepare(
    `SELECT o.id, o.stripe_payment_intent, o.venue_cents, (SELECT COALESCE(SUM(gross_cents), 0) FROM ledger l WHERE l.order_id = o.id) AS booked_cents
       FROM orders o WHERE o.stripe_livemode = 1 AND o.is_sample = 0 AND o.stripe_payment_intent IS NOT NULL AND o.created_at >= ?1
        AND NOT EXISTS (SELECT 1 FROM refunds r WHERE r.order_id = o.id AND r.state IN ('requested', 'pending', 'unknown'))
      ORDER BY o.created_at DESC LIMIT 200`,
  ).bind(sinceIso).all();
  return res.results;
}
