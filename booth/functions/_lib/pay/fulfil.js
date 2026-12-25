// fulfil(): the ONE place an order and a door code are made. Callers: the Stripe webhook, the simulated payment (through the same
// handlePaymentEvent), a $0 order, and P4's brand-paid order (a checkout row with campaign_id and price_source 'brand').
// Safe to call twice, or twice at once: the order id was fixed when the checkout opened, so only one order and one code can exist.
import { isLive, requireOpenMode } from "../core/guard.js";
import { recordEvent } from "../core/events.js";
import { newId } from "../core/http.js";
import { formatUsd, splitSale } from "../core/money.js";
import { stopSales } from "../live/gate.js";
import { handleDisputeObject, handleRefundObject } from "../money/refunds.js";
import { requireIntSetting } from "../core/settings.js";
import { consentRows } from "./consents.js";
import { campaignById, checkoutById, insertPaidOrder, noteStripeEvent, orderWithCode, payBoothById, venueTax, venueStripeAccount } from "./db.js";
import { stripeRequest, verifySignature } from "./stripe.js";

const CODE_DRAWS = 40;

export function drawCode() {
  // Rejection sampling: every code 0001 to 9999 is equally likely. Never 0000: it is the first thing a stranger tries at a keypad.
  const buf = new Uint16Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= 60000 || buf[0] % 10000 === 0);
  return String(buf[0] % 10000).padStart(4, "0");
}

// The card fee is an ESTIMATE until Stripe reports the real one. It never eats into the venue's share, so a very low price can
// not leave a paid customer without a code.
export function estimateFee({ price_cents, venue_share_bps, bps, fixed_cents }) {
  if (price_cents === 0) return 0;
  const room = price_cents - Math.floor((price_cents * venue_share_bps) / 10000);
  return Math.min(Math.round((price_cents * bps) / 10000) + fixed_cents, room);
}

// A brand-paid session (a $0 checkout whose price came from a campaign) earns the bar a sponsorship line: the brand's per-session
// payment times the bar's share, rounded down. It is a separate ledger and never counts as a session sale. A brand checkout whose
// campaign cannot be read is refused, never given a code for free.
export const taxInside = (price_cents, tax) => (tax?.answer === "rate" ? price_cents - Math.round((price_cents * 10000) / (10000 + tax.rate_bps)) : 0);

// The one sum for a sale: the tax inside the price first, then the split of the rest. Checkout sends Stripe the bar's share
// from here, and fulfil writes the ledger from here.
export async function saleSplit(env, checkout, booth, charged) {
  const scope = { booth_id: booth.id, venue_id: booth.venue_id };
  const fee_cents = charged
    ? estimateFee({ price_cents: checkout.price_cents, venue_share_bps: booth.venue_share_bps, bps: await requireIntSetting(env, "card_fee_bps", scope), fixed_cents: await requireIntSetting(env, "card_fee_fixed_cents", scope) })
    : 0;
  // The price on screen is the total. A bar's confirmed tax rate is inside it: taken out first, and the split is on the rest.
  // The ledger still adds up to the price, the tax held on the platform's side.
  const tax_cents = charged ? taxInside(checkout.price_cents, await venueTax(env, booth.venue_id)) : 0;
  const net = splitSale({ price_cents: checkout.price_cents - tax_cents, venue_share_bps: booth.venue_share_bps, share_basis: booth.share_basis, fee_payer: booth.fee_payer, fee_cents });
  return { tax_cents, net };
}

// Live only (panel decision 30): the bar's share goes to its own Stripe account with the charge. No account, no page.
export async function transferFor(env, checkout) {
  if (!isLive(env)) return null;
  const booth = await payBoothById(env, checkout.booth_id);
  const { net } = await saleSplit(env, checkout, booth, true);
  if (net.venue_cents === 0) return null;
  const destination = await venueStripeAccount(env, booth.venue_id);
  if (!destination) throw new Error("NO_BAR_ACCOUNT");
  return { destination, amount: net.venue_cents };
}

export async function sponsorshipFor(env, checkout) {
  if (checkout.price_source !== "brand") return null;
  const campaign = checkout.campaign_id ? await campaignById(env, checkout.campaign_id) : null;
  if (!campaign) throw new Error("FULFIL_BRAND_NO_CAMPAIGN");
  return { id: newId("spn"), campaign_id: campaign.id, label: campaign.brand_name, brand_cents: campaign.brand_pays_cents, amount_cents: Math.floor((campaign.brand_pays_cents * campaign.venue_share_bps) / 10000) };
}

export async function fulfil(env, { checkout_id, payment_kind, stripe_event_id = null, stripe_session_id = null, stripe_payment_intent = null, stripe_livemode = null, transfer_cents = null, now = new Date(), draw = drawCode }) {
  await requireOpenMode(env);
  const checkout = await checkoutById(env, checkout_id);
  if (!checkout) throw new Error("FULFIL_NO_CHECKOUT");
  const existing = await orderWithCode(env, checkout.order_id);
  if (existing) return { created: false, order: existing };

  const booth = await payBoothById(env, checkout.booth_id);
  if (!booth) throw new Error("FULFIL_NO_BOOTH");
  const charged = payment_kind === "simulated" || payment_kind === "stripe_test";
  const { tax_cents, net } = await saleSplit(env, checkout, booth, charged);
  // In live the bar's share left with the charge itself. The ledger writes down what was sent, even if a share, a tax rate or a
  // card fee was edited meanwhile. More sent than the sale leaves puts the platform below zero, and stops sales (below).
  let over = null;
  if (stripe_livemode === 1 && Number.isInteger(transfer_cents) && transfer_cents >= 0) {
    const left = net.venue_cents + net.platform_cents;
    if (transfer_cents > left) over = left;
    net.platform_cents = left - transfer_cents;
    net.venue_cents = transfer_cents;
  }
  const split = { ...net, price_cents: checkout.price_cents, platform_cents: net.platform_cents + tax_cents };
  const consents = (await consentRows(JSON.parse(checkout.consents || "{}"))).map((c) => ({ ...c, id: newId("con") }));
  const order = {
    id: checkout.order_id, venue_id: checkout.venue_id, booth_id: checkout.booth_id, campaign_id: checkout.campaign_id,
    customer_name: checkout.customer_name, customer_email: checkout.customer_email, payment_kind, price_source: checkout.price_source, promo_code: checkout.promo_code,
    venue_share_bps: booth.venue_share_bps, share_basis: booth.share_basis, fee_payer: booth.fee_payer, ...split,
    stripe_event_id, stripe_session_id, stripe_payment_intent, stripe_livemode, tax_cents, terms_version: checkout.terms_version ?? null, is_sample: checkout.is_sample,
  };
  const sponsorship = await sponsorshipFor(env, checkout);
  const iso = now.toISOString();
  let lastError;
  for (let i = 0; i < CODE_DRAWS; i++) {
    try {
      await insertPaidOrder(env, { order, code: { id: checkout.code_id, code: draw() }, consents, checkout_id, now: iso, sponsorship });
    } catch (e) {
      lastError = e;
      const winner = await orderWithCode(env, checkout.order_id);
      if (winner) return { created: false, order: winner }; // another call got there first
      if (!/UNIQUE/i.test(String(e?.message))) throw e;
      continue; // that code is live at this booth: draw another
    }
    await recordEvent(env, { venue_id: order.venue_id, booth_id: order.booth_id, type: "sale", detail: { order_id: order.id, name: order.customer_name, price_cents: order.price_cents, kind: payment_kind }, is_sample: order.is_sample, now: iso }).catch(() => {});
    if (over !== null) await stopSales(env, `order ${order.id}: the bar was sent ${formatUsd(order.venue_cents)}, but this sale only leaves ${formatUsd(over)} after the card fee and tax`, now);
    return { created: true, order: await orderWithCode(env, order.id) };
  }
  throw lastError;
}

const intentOf = (s) => (typeof s.payment_intent === "string" ? s.payment_intent : s.payment_intent?.id || null);
export const pageMatches = (s, checkout) => s.amount_total === checkout.price_cents && s.currency === "usd";

// The whole charge of a paid page that cannot become an order goes back to the guest, the bar's share with it. The key makes a
// repeat the same refund. false = Stripe did not take it.
export async function giveBack(env, s) {
  const intent = intentOf(s);
  if (!intent) return false;
  const form = new URLSearchParams({ payment_intent: intent });
  if (Number(s.metadata?.venue_cents) > 0) form.set("reverse_transfer", "true");
  return (await stripeRequest(env, "POST", "/v1/refunds", { form, idempotencyKey: `booth-page-${intent}` })).ok;
}

// What a paid page with the right amount becomes: the order it paid for, or, when another page already paid for that order, its
// money back. The signed webhook and the clock's own look at Stripe both come through here.
export async function bookPaidPage(env, s, checkout, { payment_kind, stripe_event_id = null, now }) {
  const r = await fulfil(env, {
    checkout_id: checkout.id, payment_kind, stripe_event_id, stripe_session_id: s.id || null, stripe_payment_intent: intentOf(s),
    stripe_livemode: payment_kind === "stripe_test" ? Number(s.livemode === true) : null, transfer_cents: /^\d+$/.test(s.metadata?.venue_cents || "") ? Number(s.metadata.venue_cents) : 0, now,
  });
  if (r.created || !s.id || r.order.stripe_session_id === s.id) return r;
  // The order was not made by this page (two pages paid for one checkout): it stands and this payment goes back.
  const refunded = await giveBack(env, s);
  await recordEvent(env, { venue_id: checkout.venue_id, booth_id: checkout.booth_id, type: "payment_duplicate", detail: { order_id: r.order.id, stripe_session_id: s.id, refunded }, is_sample: checkout.is_sample });
  return { ...r, refunded };
}

const PAID_EVENTS = ["checkout.session.completed", "checkout.session.async_payment_succeeded"];
const DISPUTE_EVENTS = ["charge.dispute.created", "charge.dispute.closed"];

// A signed payment event, from Stripe or from the simulated page. Returns { status, body } for the HTTP answer.
export async function handlePaymentEvent(env, { payload, signature, secret, payment_kind, now = new Date() }) {
  if (!(await verifySignature(payload, signature, secret, now))) return { status: 400, body: { ok: false, error: "bad_signature" } };
  let event;
  try { event = JSON.parse(payload); } catch { return { status: 400, body: { ok: false, error: "bad_json" } }; }
  if (!event || typeof event.id !== "string" || typeof event.type !== "string") return { status: 400, body: { ok: false, error: "bad_event" } };
  // A live deployment books live events only, and every other deployment test events only.
  if (event.livemode !== isLive(env)) return { status: 400, body: { ok: false, error: isLive(env) ? "test_event_refused" : "live_event_refused" } };
  // A bar's own account events belong to the Connected-accounts endpoint; nothing from one is ever booked here.
  if (event.account) return { status: 200, body: { ok: true, ignored: "connected_account_event" } };
  await noteStripeEvent(env, { id: event.id, type: event.type, now: now.toISOString() });
  // Money going back. Both handlers only ever act on a payment this app made, found by its Stripe ids.
  if (event.type.startsWith("refund.")) return { status: 200, body: { ok: true, ...(await handleRefundObject(env, event.data?.object, now.toISOString())) } };
  if (DISPUTE_EVENTS.includes(event.type)) return { status: 200, body: { ok: true, ...(await handleDisputeObject(env, event.type, event.data?.object, now.toISOString())) } };
  if (!PAID_EVENTS.includes(event.type)) return { status: 200, body: { ok: true, ignored: event.type } };

  const s = event.data?.object || {};
  if (s.payment_status !== "paid") return { status: 200, body: { ok: true, ignored: "not_paid_yet" } };
  const checkout = s.metadata?.checkout_id ? await checkoutById(env, String(s.metadata.checkout_id)) : null;
  if (!checkout) return { status: 200, body: { ok: true, ignored: "not_a_booth_checkout" } };
  if (!pageMatches(s, checkout)) {
    await recordEvent(env, { venue_id: checkout.venue_id, booth_id: checkout.booth_id, type: "payment_mismatch", detail: { order_id: checkout.order_id, paid_cents: s.amount_total, price_cents: checkout.price_cents }, is_sample: checkout.is_sample });
    return { status: 400, body: { ok: false, error: "amount_mismatch" } };
  }
  const r = await bookPaidPage(env, { ...s, livemode: event.livemode }, checkout, { payment_kind, stripe_event_id: event.id, now });
  return { status: 200, body: { ok: true, order_id: r.order.id, created: r.created } };
}
