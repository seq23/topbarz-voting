// The money SQL. This file is the ONLY writer of the ledger (hygiene.test.mjs fails on "INTO ledger" anywhere else): settleMoney()
// writes a sale or any signed amount, settleReversal() writes money going back, undoReversal() writes the undo. Rows are only ever
// inserted, and `ref` makes every one of them safe to ask for twice. No money action changes an orders row.
import { newId } from "../core/http.js";

// Returns the prepared statement, so a sale can be written inside the same transaction as its order.
export function settleMoney(env, { ref, order_id, venue_id, booth_id, kind, gross_cents, fee_cents, venue_cents, platform_cents, is_sample, now }) {
  return env.DB.prepare(
    `INSERT OR IGNORE INTO ledger (id, ref, order_id, venue_id, booth_id, kind, gross_cents, fee_cents, venue_cents, platform_cents, is_sample, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)`,
  ).bind(newId("led"), ref, order_id, venue_id, booth_id, kind, gross_cents, fee_cents, venue_cents, platform_cents, is_sample, now);
}

// A new code costs nothing and the books still say it happened: a zero row, written only beside the remedy that was claimed.
export function settleRemedy(env, { remedy_id, ref, kind, now }) {
  return env.DB.prepare(
    `INSERT OR IGNORE INTO ledger (id, ref, order_id, venue_id, booth_id, kind, gross_cents, fee_cents, venue_cents, platform_cents, is_sample, created_at)
     SELECT ?1, ?2, o.id, o.venue_id, o.booth_id, ?3, 0, 0, 0, 0, o.is_sample, ?5 FROM remedies r JOIN orders o ON o.id = r.order_id WHERE r.id = ?4`,
  ).bind(newId("led"), ref, kind, remedy_id, now);
}

// Money going back (a confirmed refund or a lost dispute). The bar gives back its share in proportion, worked out from everything
// already given back and in ONE statement, so two confirmations at once can not round the same cent twice. The card fee is not
// returned by the card company: the platform carries it, or (absorb 'venue') the bar does.
export function settleReversal(env, { ref, order_id, kind, amount_cents, absorb, now, refund_id = null }) {
  return env.DB.prepare(
    `INSERT OR IGNORE INTO ledger (id, ref, order_id, venue_id, booth_id, kind, gross_cents, fee_cents, venue_cents, platform_cents, is_sample, created_at)
     SELECT ?1, ?2, x.id, x.venue_id, x.booth_id, ?4, -?5, 0, -x.part, x.part - ?5, x.is_sample, ?7
     FROM (
       SELECT o.id, o.venue_id, o.booth_id, o.is_sample,
              CASE WHEN o.price_cents = 0 THEN 0 ELSE MAX(0,
                CAST(ROUND((o.venue_cents + CASE ?6 WHEN 'venue' THEN o.fee_cents ELSE 0 END) * 1.0 * MIN(o.price_cents, ?5 - p.gross) / o.price_cents) AS INTEGER) + p.venue) END AS part
       FROM orders o,
            (SELECT COALESCE(SUM(gross_cents), 0) AS gross, COALESCE(SUM(venue_cents), 0) AS venue FROM ledger WHERE order_id = ?3 AND kind IN ('refund', 'refund_failed', 'dispute')) p
       WHERE o.id = ?3
     ) x
     WHERE ?8 IS NULL OR EXISTS (SELECT 1 FROM refunds WHERE id = ?8 AND state = 'succeeded')`,
  ).bind(newId("led"), ref, order_id, kind, amount_cents, absorb, now, refund_id);
}

// A refund the card company later says failed: the exact opposite of the row it wrote, so the totals come back to the cent.
export function undoReversal(env, { ref, undoes, now, refund_id }) {
  return env.DB.prepare(
    `INSERT OR IGNORE INTO ledger (id, ref, order_id, venue_id, booth_id, kind, gross_cents, fee_cents, venue_cents, platform_cents, is_sample, created_at)
     SELECT ?1, ?2, order_id, venue_id, booth_id, 'refund_failed', -gross_cents, -fee_cents, -venue_cents, -platform_cents, is_sample, ?4 FROM ledger WHERE ref = ?3 AND EXISTS (SELECT 1 FROM refunds WHERE id = ?5 AND state = 'failed')`,
  ).bind(newId("led"), ref, undoes, now, refund_id);
}

// Orders written without their ledger rows (seeded demo data, or a database that had orders before this migration ran in a preview).
export async function unsettledOrders(env) {
  const { results } = await env.DB.prepare(
    `SELECT id, venue_id, booth_id, status, price_cents, fee_cents, venue_cents, is_sample, created_at FROM orders o
     WHERE (status IN ('paid', 'refunded') AND NOT EXISTS (SELECT 1 FROM ledger l WHERE l.ref = 'sale:' || o.id))
        OR (status = 'refunded' AND NOT EXISTS (SELECT 1 FROM ledger l WHERE l.order_id = o.id AND l.kind = 'refund'))
     LIMIT 500`,
  ).all();
  return results;
}

export async function ledgerRows(env, order_id) {
  const { results } = await env.DB.prepare("SELECT ref, kind, gross_cents, fee_cents, venue_cents, platform_cents, created_at FROM ledger WHERE order_id = ?1 ORDER BY created_at, ref").bind(order_id).all();
  return results;
}

// ── What a bar has earned ───────────────────────────────────────────────────────────────────
// The ledger, less what it will take from the bar for money that is on its way back (a refund not yet confirmed, an open
// dispute), so a payout can never include it: the same sum settleReversal books, card fee included when the bar takes it. The
// payout screen, the payout itself and headquarters all use this one expression.
const back = (column) => `(SELECT COALESCE(SUM(${column}), 0) FROM ledger WHERE order_id = o.id AND kind IN ('refund', 'refund_failed', 'dispute'))`;
export const earnedSql = (venue, sample) => `((SELECT COALESCE(SUM(venue_cents), 0) FROM ledger WHERE venue_id = ${venue} AND is_sample = ${sample})
  - (SELECT COALESCE(SUM(MAX(0, CAST(ROUND((o.venue_cents + h.fee * o.fee_cents) * 1.0 * MIN(o.price_cents, h.amount - ${back("gross_cents")}) / o.price_cents) AS INTEGER) + ${back("venue_cents")})), 0)
     FROM (SELECT order_id, SUM(amount_cents) AS amount, MAX(fee) AS fee FROM (
             SELECT order_id, amount_cents, absorb = 'venue' AS fee FROM refunds WHERE state IN ('requested', 'pending', 'unknown')
             UNION ALL SELECT order_id, amount_cents, 0 FROM disputes WHERE state = 'open') GROUP BY order_id) h
     JOIN orders o ON o.id = h.order_id WHERE o.venue_id = ${venue} AND o.is_sample = ${sample} AND o.price_cents > 0))`;

// ── Refunds ─────────────────────────────────────────────────────────────────────────────────
const HELD = "COALESCE((SELECT SUM(amount_cents) FROM refunds WHERE order_id = o.id AND state != 'failed'), 0) + COALESCE((SELECT SUM(amount_cents) FROM disputes WHERE order_id = o.id AND state != 'won'), 0)";

export async function moneyOrder(env, order_id) {
  return env.DB.prepare(
    `SELECT o.id, o.venue_id, o.booth_id, o.price_cents, o.payment_kind, o.status, o.status_now, o.stripe_session_id, o.stripe_payment_intent, o.is_sample, o.customer_name, o.customer_email, o.stripe_livemode, o.venue_cents,
            o.price_cents - (${HELD}) AS remaining_cents, c.state AS code_state
     FROM orders_now o LEFT JOIN access_codes c ON c.order_id = o.id WHERE o.id = ?1`,
  ).bind(order_id).first();
}

// The cap, the "not while a turn is on" rule and "one press, one refund" are all inside the one insert, so two presses or two
// partial refunds racing can never ask for more than was paid. A refund of everything closes the code in the same transaction.
export async function insertRefund(env, { id, order_id, amount_cents, simulated, request_key, absorb, asked_by, now }) {
  const insert = env.DB.prepare(
    `INSERT OR IGNORE INTO refunds (id, order_id, venue_id, booth_id, amount_cents, state, simulated, request_key, absorb, asked_by, is_sample, created_at, updated_at)
     SELECT ?1, o.id, o.venue_id, o.booth_id, ?3, 'requested', ?4, ?5, ?6, ?7, o.is_sample, ?8, ?8 FROM orders o
     WHERE o.id = ?2 AND o.status = 'paid'
       AND ?3 <= o.price_cents - (${HELD})
       AND (?3 > 0 OR (o.price_cents = 0 AND NOT EXISTS (SELECT 1 FROM refunds WHERE order_id = o.id AND state != 'failed')))
       AND (?3 < o.price_cents - (${HELD}) OR NOT EXISTS (SELECT 1 FROM access_codes WHERE order_id = o.id AND state IN ('door_opened', 'active')))`,
  ).bind(id, order_id, amount_cents, simulated ? 1 : 0, request_key, absorb, asked_by, now);
  const close = env.DB.prepare(
    `UPDATE access_codes SET state = 'refunded', updated_at = ?2 WHERE order_id = ?1 AND state IN ('unused', 'expired')
       AND EXISTS (SELECT 1 FROM refunds WHERE id = ?3)
       AND EXISTS (SELECT 1 FROM orders o WHERE o.id = ?1 AND o.price_cents - (${HELD}) <= 0)`,
  ).bind(order_id, now, id);
  const [made] = await env.DB.batch([insert, close]);
  return made.meta.changes === 1;
}

// A refund Stripe made that this app never asked for (someone used Stripe's own screen). Stripe already capped it at the charge.
export async function insertOutsideRefund(env, { id, order_id, amount_cents, stripe_refund_id, absorb, now }) {
  await env.DB.prepare(
    `INSERT OR IGNORE INTO refunds (id, order_id, venue_id, booth_id, amount_cents, state, simulated, request_key, stripe_refund_id, absorb, asked_by, is_sample, created_at, updated_at)
     SELECT ?1, o.id, o.venue_id, o.booth_id, ?3, 'pending', 0, ?4, ?4, ?5, 'stripe', o.is_sample, ?6, ?6 FROM orders o WHERE o.id = ?2`,
  ).bind(id, order_id, amount_cents, stripe_refund_id, absorb, now).run();
}

export async function refundById(env, id) {
  return env.DB.prepare("SELECT * FROM refunds WHERE id = ?1").bind(id).first();
}

export async function refundByKey(env, order_id, request_key) {
  return env.DB.prepare("SELECT * FROM refunds WHERE order_id = ?1 AND request_key = ?2").bind(order_id, request_key).first();
}

export async function refundByStripeId(env, stripe_refund_id) {
  return env.DB.prepare("SELECT * FROM refunds WHERE stripe_refund_id = ?1").bind(stripe_refund_id).first();
}

// One that the card company may never have heard about: a press again sends THIS one again, never a second one.
export async function unsentRefund(env, order_id) {
  return env.DB.prepare("SELECT * FROM refunds WHERE order_id = ?1 AND state IN ('requested', 'unknown') ORDER BY created_at LIMIT 1").bind(order_id).first();
}

export async function unsentDue(env, before, limit) {
  const { results } = await env.DB.prepare("SELECT * FROM refunds WHERE state IN ('requested', 'unknown') AND updated_at <= ?1 ORDER BY updated_at, id LIMIT ?2").bind(before, limit).all();
  return results;
}

export async function claimUnsent(env, id, updated_at, now) {
  return (await env.DB.prepare("UPDATE refunds SET updated_at = ?3 WHERE id = ?1 AND updated_at = ?2 AND state IN ('requested', 'unknown')").bind(id, updated_at, now).run()).meta.changes === 1;
}

export async function refundsOf(env, order_id) {
  const { results } = await env.DB.prepare("SELECT id, amount_cents, state, simulated, created_at, updated_at FROM refunds WHERE order_id = ?1 ORDER BY created_at, id").bind(order_id).all();
  return results;
}

// Forward only: `from` names the states a row may leave. A late or repeated answer changes nothing.
export function refundMove(env, id, { from, to, stripe_refund_id = null, failure = null, now }) {
  const marks = from.map((_, i) => `?${i + 6}`).join(", ");
  return env.DB.prepare(`UPDATE refunds SET state = ?2, stripe_refund_id = COALESCE(stripe_refund_id, ?3), failure = ?4, updated_at = ?5 WHERE id = ?1 AND state IN (${marks})`)
    .bind(id, to, stripe_refund_id, failure, now, ...from);
}
export async function moveRefund(env, id, to) {
  return (await refundMove(env, id, to).run()).meta.changes === 1;
}

export async function codeRefunded(env, order_id, now) {
  await env.DB.prepare("UPDATE access_codes SET state = 'refunded', updated_at = ?2 WHERE order_id = ?1 AND state IN ('unused', 'expired')").bind(order_id, now).run();
}

// The refund failed: the guest still paid, so the code is "expired" again and headquarters can give a new one.
export async function codeRefundFailed(env, order_id, now) {
  await env.DB.prepare("UPDATE access_codes SET state = 'expired', updated_at = ?2 WHERE order_id = ?1 AND state = 'refunded'").bind(order_id, now).run();
}

export async function orderByPaymentIntent(env, payment_intent) {
  return env.DB.prepare("SELECT id, venue_id, booth_id, price_cents, is_sample FROM orders WHERE stripe_payment_intent = ?1").bind(payment_intent).first();
}

// ── Disputes ────────────────────────────────────────────────────────────────────────────────
export async function noteDispute(env, { id, order_id, amount_cents, is_sample, now }) {
  await env.DB.prepare("INSERT OR IGNORE INTO disputes (id, order_id, amount_cents, state, is_sample, created_at, updated_at) VALUES (?1, ?2, ?3, 'open', ?4, ?5, ?5)")
    .bind(id, order_id, amount_cents, is_sample, now).run();
}

export async function closeDispute(env, id, state, now) {
  await env.DB.prepare("UPDATE disputes SET state = ?2, updated_at = ?3 WHERE id = ?1 AND state = 'open'").bind(id, state, now).run();
}

export async function disputeById(env, id) {
  return env.DB.prepare("SELECT id, order_id, amount_cents, state FROM disputes WHERE id = ?1").bind(id).first();
}
