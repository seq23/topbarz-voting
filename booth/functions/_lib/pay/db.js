// SQL for the pay page, orders and their consents.
import { settleMoney } from "../money/db.js";

export async function payBooth(env, slug) {
  return env.DB.prepare(
    `SELECT b.id, b.slug, b.name, b.device_mode, b.sales_paused, b.is_sample, b.venue_id, v.name AS venue_name, v.timezone, v.venue_share_bps, v.share_basis, v.fee_payer
     FROM booths b JOIN venues v ON v.id = b.venue_id WHERE b.slug = ?1 AND b.active = 1 AND v.active = 1`,
  ).bind(slug).first();
}

export async function payBoothById(env, id) {
  const row = await env.DB.prepare("SELECT slug FROM booths WHERE id = ?1").bind(id).first();
  return row ? payBooth(env, row.slug) : null;
}

export async function priceRows(env, booth_id, nowIso) {
  const [base, schedules, specials] = await env.DB.batch([
    env.DB.prepare("SELECT price_cents FROM prices WHERE booth_id = ?1 AND effective_from <= ?2 ORDER BY effective_from DESC, created_at DESC LIMIT 1").bind(booth_id, nowIso),
    env.DB.prepare("SELECT id, days, start_local, end_local, price_cents, active FROM price_schedules WHERE booth_id = ?1 AND active = 1").bind(booth_id),
    env.DB.prepare("SELECT id, price_cents, starts_at, ends_at FROM specials WHERE booth_id = ?1 AND active = 1 AND ends_at > ?2").bind(booth_id, nowIso),
  ]);
  return { base_cents: base.results?.[0]?.price_cents, schedules: schedules.results || [], specials: specials.results || [] };
}

export async function promoByCode(env, code, venue_id) {
  return env.DB.prepare("SELECT code, price_cents, test_mode_only, active, max_uses, ends_at FROM promo_codes WHERE code = ?1 AND (venue_id IS NULL OR venue_id = ?2)").bind(code, venue_id).first();
}

export async function insertCheckout(env, c) {
  await env.DB.prepare(
    `INSERT INTO checkouts (id, booth_id, venue_id, order_id, code_id, price_cents, price_source, state, created_at, expires_at, is_sample, campaign_id)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'open', ?8, ?9, ?10, ?11)`,
  ).bind(c.id, c.booth_id, c.venue_id, c.order_id, c.code_id, c.price_cents, c.price_source, c.created_at, c.expires_at, c.is_sample, c.campaign_id ?? null).run();
}

export async function checkoutById(env, id) {
  return env.DB.prepare("SELECT * FROM checkouts WHERE id = ?1").bind(id).first();
}

// A code's uses: every paid order with it, and every unpaid page still holding it. A page that expired or was given up gives its use back.
export const usesOf = (code, self, now) => `(SELECT COUNT(*) FROM checkouts u WHERE u.promo_code = ${code} AND u.id != ${self}
  AND (u.state = 'paid' OR (u.state = 'open' AND u.released_at IS NULL AND u.expires_at > ${now})))`;
// Asked inside the statement that takes the use, so two people cannot both get the last one.
const usable = (code, self, now) => `EXISTS (SELECT 1 FROM promo_codes p WHERE p.code = ${code} AND p.active = 1 AND (p.ends_at IS NULL OR p.ends_at > ${now})
  AND (p.max_uses IS NULL OR ${usesOf("p.code", self, now)} < p.max_uses))`;

// A price can change by promo only while nothing has been sent to Stripe for it.
export async function setCheckoutPromo(env, id, { price_cents, promo_code, now }) {
  const r = await env.DB.prepare(
    `UPDATE checkouts SET price_cents = ?2, price_source = 'promo', promo_code = ?3 WHERE id = ?1 AND state = 'open' AND stripe_session_id IS NULL AND price_source != 'brand'
     AND ${usable("?3", "checkouts.id", "?4")}`,
  ).bind(id, price_cents, promo_code, now).run();
  return r.meta.changes === 1;
}

// Why the code on this checkout cannot be paid with any more: "stopped", "ended", "used_up", or null when it still can.
export async function promoRefusal(env, checkout, now) {
  if (checkout.price_source !== "promo") return null;
  const row = await env.DB.prepare(
    `SELECT p.active, p.ends_at, p.max_uses, ${usesOf("p.code", "?2", "?3")} AS uses FROM promo_codes p WHERE p.code = ?1`,
  ).bind(checkout.promo_code, checkout.id, now).first();
  if (!row || !row.active) return "stopped";
  if (row.ends_at && row.ends_at <= now) return "ended";
  return row.max_uses !== null && Number(row.uses) >= row.max_uses ? "used_up" : null;
}

// Back to the price without the code, so the page shows what would really be charged.
export async function clearCheckoutPromo(env, id, { price_cents, price_source }) {
  await env.DB.prepare("UPDATE checkouts SET price_cents = ?2, price_source = ?3, promo_code = NULL WHERE id = ?1 AND state = 'open' AND stripe_session_id IS NULL").bind(id, price_cents, price_source).run();
}

// Places taken at one booth: everyone with a code who has not finished, plus every other checkout that has gone on to pay and can still do it.
const places = (booth, self, now) => `((SELECT COUNT(*) FROM access_codes a WHERE a.booth_id = ${booth} AND a.state IN ('unused', 'door_opened', 'active') AND a.skipped_at IS NULL)
  + (SELECT COUNT(*) FROM checkouts h WHERE h.booth_id = ${booth} AND h.id != ${self} AND h.state = 'open' AND h.customer_name IS NOT NULL AND h.expires_at > ${now}))`;

export async function firstHoldTaken(env, booth_id, now) {
  const row = await env.DB.prepare("SELECT MIN(held_at) AS at FROM checkouts WHERE booth_id = ?1 AND state = 'open' AND customer_name IS NOT NULL AND expires_at > ?2").bind(booth_id, now).first();
  return row.at;
}

export async function lineFull(env, booth_id, { line_max, now }) {
  const row = await env.DB.prepare(`SELECT ${places("?1", "''", "?2")} AS n`).bind(booth_id, now).first();
  return Number(row.n) >= line_max;
}

// Unpaid places older than the hold, oldest first, that Stripe has not just been asked about.
export async function staleHolds(env, booth_id, { now, held_before, checked_before, limit }) {
  const res = await env.DB.prepare(
    `SELECT * FROM checkouts WHERE booth_id = ?1 AND state = 'open' AND customer_name IS NOT NULL AND expires_at > ?2 AND held_at <= ?3
       AND (checked_at IS NULL OR checked_at <= ?4) ORDER BY held_at LIMIT ?5`,
  ).bind(booth_id, now, held_before, checked_before, limit).all();
  return res.results || [];
}

export async function claimHoldCheck(env, id, { now, checked_before }) {
  const r = await env.DB.prepare("UPDATE checkouts SET checked_at = ?2 WHERE id = ?1 AND state = 'open' AND (checked_at IS NULL OR checked_at <= ?3)").bind(id, now, checked_before).run();
  return r.meta.changes === 1;
}

// Going on to pay takes a place in the line, and it is counted and taken in one statement: two people cannot both get the last one.
// The Stripe page ends at hold_until and never moves once it exists, so a second tap asks Stripe for that same page. The place
// itself is counted from held_at, and _lib/pay/hold.js closes it after unpaid_minutes.
// Free codes one phone has waiting at a booth: not yet used, not skipped, not timed out, plus any being made right now.
const freeHeld = (booth, device, self, now) => `((SELECT COUNT(*) FROM access_codes a JOIN checkouts d ON d.code_id = a.id
    WHERE d.booth_id = ${booth} AND d.device = ${device} AND d.price_cents = 0 AND a.state = 'unused' AND a.skipped_at IS NULL AND (a.expires_at IS NULL OR a.expires_at > ${now}))
  + (SELECT COUNT(*) FROM checkouts o WHERE o.booth_id = ${booth} AND o.device = ${device} AND o.id != ${self} AND o.state = 'open' AND o.price_cents = 0 AND o.customer_name IS NOT NULL AND o.expires_at > ${now}))`;

export async function freeWaiting(env, { booth_id, device, self, now }) {
  const row = await env.DB.prepare(`SELECT ${freeHeld("?1", "?2", "?3", "?4")} AS n`).bind(booth_id, device, self, now).first();
  return Number(row.n);
}

// The same phone's other unpaid places. One with no Stripe page yet is left alone until held_before: its page may be on the way.
export async function otherHolds(env, { booth_id, device, self, now, held_before }) {
  const res = await env.DB.prepare(
    `SELECT * FROM checkouts WHERE booth_id = ?1 AND device = ?2 AND id != ?3 AND state = 'open' AND customer_name IS NOT NULL AND price_cents > 0
       AND expires_at > ?4 AND (stripe_session_id IS NOT NULL OR held_at <= ?5) ORDER BY held_at LIMIT 3`,
  ).bind(booth_id, device, self, now, held_before).all();
  return res.results || [];
}

export async function setCheckoutCustomer(env, id, { name, email, consents, terms_version, line_max, now, hold_floor, hold_until, device, free_max }) {
  const r = await env.DB.prepare(
    `UPDATE checkouts SET released_at = NULL, held_at = COALESCE(held_at, ?6), customer_name = ?2, customer_email = ?3, consents = ?4, terms_version = ?9, device = ?10, expires_at = CASE WHEN stripe_session_id IS NULL AND expires_at < ?7 THEN ?8 ELSE expires_at END
     WHERE id = ?1 AND state = 'open' AND expires_at > ?6 AND ${places("checkouts.booth_id", "checkouts.id", "?6")} < ?5
       AND (price_source != 'promo' OR ${usable("checkouts.promo_code", "checkouts.id", "?6")})
       AND (?10 IS NULL OR price_cents != 0 OR ${freeHeld("checkouts.booth_id", "?10", "checkouts.id", "?6")} < ?11)`,
  ).bind(id, name, email, JSON.stringify(consents), line_max, now, hold_floor, hold_until, terms_version, device, free_max).run();
  return r.meta.changes === 1;
}

// The place is given up and the checkout ends now: it cannot be paid again, and a new page starts a new one. Never called while
// a Stripe page could still take money.
export async function releaseCheckout(env, id, now) {
  await env.DB.prepare("UPDATE checkouts SET released_at = ?2, expires_at = ?2, customer_name = NULL, customer_email = NULL, consents = NULL, device = NULL WHERE id = ?1 AND state = 'open'").bind(id, now).run();
}

export async function setCheckoutStripe(env, id, stripe_session_id) {
  await env.DB.prepare("UPDATE checkouts SET stripe_session_id = ?2 WHERE id = ?1 AND state = 'open'").bind(id, stripe_session_id).run();
}

export async function noteStripeEvent(env, { id, type, now }) {
  await env.DB.prepare("INSERT OR IGNORE INTO stripe_events (id, type, received_at, is_sample) VALUES (?1, ?2, ?3, 0)").bind(id, type, now).run();
}

export async function orderWithCode(env, order_id) {
  return env.DB.prepare(
    `SELECT o.id, o.booth_id, o.venue_id, o.price_cents, o.payment_kind, o.status, o.stripe_session_id, o.customer_name,
            c.id AS code_id, c.code, c.state AS code_state, c.expires_at AS code_expires_at, c.created_at AS code_created_at, c.skipped_at AS code_skipped_at
     FROM orders o JOIN access_codes c ON c.order_id = o.id WHERE o.id = ?1`,
  ).bind(order_id).first();
}

// The bar's saved tax answer, or null: no answer is not a rate of zero (a live booth refuses to sell without one).
export async function venueTax(env, venue_id) {
  return env.DB.prepare("SELECT answer, rate_bps FROM venue_tax WHERE venue_id = ?1").bind(venue_id).first();
}

// One transaction: the order, its ledger row, its code, its consents and the checkout's "paid". Any conflict (the order exists already, the code is
// live at this booth) rolls all of it back and throws; fulfil() then looks at which it was.
export async function insertPaidOrder(env, { order, code, consents, checkout_id, now, sponsorship = null }) {
  const o = order;
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO orders (id, venue_id, booth_id, campaign_id, customer_name, customer_email, payment_kind, price_cents, price_source, promo_code, venue_share_bps, share_basis, fee_payer,
         fee_cents, venue_cents, platform_cents, stripe_event_id, stripe_session_id, status, is_sample, created_at, stripe_payment_intent, stripe_livemode, tax_cents, terms_version)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, 'paid', ?19, ?20, ?21, ?22, ?23, ?24)`,
    ).bind(o.id, o.venue_id, o.booth_id, o.campaign_id, o.customer_name, o.customer_email, o.payment_kind, o.price_cents, o.price_source, o.promo_code, o.venue_share_bps, o.share_basis, o.fee_payer,
      o.fee_cents, o.venue_cents, o.platform_cents, o.stripe_event_id, o.stripe_session_id, o.is_sample, now, o.stripe_payment_intent ?? null, o.stripe_livemode ?? null, o.tax_cents ?? 0, o.terms_version ?? null),
    settleMoney(env, {
      ref: `sale:${o.id}`, order_id: o.id, venue_id: o.venue_id, booth_id: o.booth_id, kind: "sale",
      gross_cents: o.price_cents, fee_cents: o.fee_cents, venue_cents: o.venue_cents, platform_cents: o.platform_cents, is_sample: o.is_sample, now,
    }),
    env.DB.prepare("INSERT INTO access_codes (id, order_id, booth_id, venue_id, code, state, created_at, updated_at, is_sample) VALUES (?1, ?2, ?3, ?4, ?5, 'unused', ?6, ?6, ?7)")
      .bind(code.id, o.id, o.booth_id, o.venue_id, code.code, now, o.is_sample),
    ...consents.map((c) => env.DB.prepare("INSERT INTO consents (id, order_id, venue_id, kind, wording_hash, wording, version, given, source, created_at, is_sample) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'checkout', ?9, ?10)")
      .bind(c.id, o.id, o.venue_id, c.kind, c.wording_hash, c.wording, c.version, c.given, now, o.is_sample)),
    env.DB.prepare("UPDATE checkouts SET state = 'paid' WHERE id = ?1").bind(checkout_id),
    // A brand-paid session also writes its sponsorship line, in this same transaction: the order and its line stand together or not at all.
    // The unique index on order_id means one order can never earn the bar two lines.
    ...(sponsorship ? [env.DB.prepare(
      `INSERT INTO sponsorship_lines (id, campaign_id, venue_id, booth_id, label, amount_cents, brand_cents, order_id, created_at, is_sample)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`,
    ).bind(sponsorship.id, sponsorship.campaign_id, o.venue_id, o.booth_id, sponsorship.label, sponsorship.amount_cents, sponsorship.brand_cents, o.id, now, o.is_sample)] : []),
  ]);
}

export async function campaignById(env, id) {
  return env.DB.prepare("SELECT id, brand_name, brand_pays_cents, venue_share_bps, session_paid_by, status FROM campaigns WHERE id = ?1").bind(id).first();
}

// The bar's own Stripe account, only while it can receive money. A practice (simulated) account is never one.
export async function venueStripeAccount(env, venue_id) {
  const row = await env.DB.prepare("SELECT stripe_account_id FROM connect_accounts WHERE venue_id = ?1 AND simulated = 0 AND state IN ('ready', 'paid')").bind(venue_id).first();
  return row?.stripe_account_id || null;
}
