// Refunds. TEST money only. Three rules:
//   1. What is asked for is held against the order at once, inside the insert, so no press, race or retry can pay back more than was paid.
//   2. The ledger records a refund only when the card company confirms it (webhook). Until then it is "on its way", never "refunded".
//   3. With no card company involved (a simulated or free payment) the refund is labelled SIMULATED: no money moved.
// Docs: docs.stripe.com/api/refunds/create, docs.stripe.com/refunds, docs.stripe.com/api/idempotent_requests.
import { requireOpenMode } from "../core/guard.js";
import { recordEvent } from "../core/events.js";
import { newId } from "../core/http.js";
import { getSetting } from "../core/settings.js";
import { stripeRequest } from "../pay/stripe.js";
import {
  claimUnsent, closeDispute, codeRefunded, codeRefundFailed, disputeById, insertOutsideRefund, insertRefund, moneyOrder, moveRefund, noteDispute,
  orderByPaymentIntent, refundById, refundByKey, refundByStripeId, refundMove, settleReversal, undoReversal, unsentDue, unsentRefund,
} from "./db.js";
import { settleMissing } from "./settle.js";

const OPEN = ["requested", "unknown", "pending"];

// What a person is told about one refund. Never "refunded" before the card company says so.
export function refundSays(r) {
  if (!r) return null;
  if (r.amount_cents === 0) return "Nothing was paid for this turn, so there is nothing to send back.";
  if (r.simulated) return "SIMULATED refund. No money moved, because none was taken.";
  if (r.state === "succeeded") return "Refunded. The card company confirmed it; banks can take 5 to 10 days to show it.";
  if (r.state === "failed") return "The refund did not go through, so your payment still stands. Top Barz headquarters can see this.";
  if (r.state === "unknown") return "Your refund is not confirmed yet, because we could not reach the card company. It is sent again by itself; you do not need to keep this page open.";
  return "Refund on its way. The card company has not confirmed it yet.";
}

export const publicRefund = (r) => (r ? { id: r.id, state: r.state, simulated: Boolean(r.simulated), amount_cents: r.amount_cents, message: refundSays(r) } : null);

async function absorbSetting(env, scope) {
  const v = await getSetting(env, "refund_absorb", scope);
  return v === "venue" ? "venue" : "platform";
}

async function log(env, order, type, detail, now) {
  await recordEvent(env, { venue_id: order.venue_id, booth_id: order.booth_id, type, detail, is_sample: order.is_sample, now }).catch(() => {});
}

// The card company said yes (or there is none). The state and the money row are one transaction, and the money row is only
// written for a refund that reads "succeeded" inside it. Safe to run again: the ledger row's ref is the refund's id.
async function confirm(env, refund, stripe_refund_id, now) {
  const move = refundMove(env, refund.id, { from: OPEN, to: "succeeded", stripe_refund_id, now });
  const money = settleReversal(env, { ref: `refund:${refund.id}`, order_id: refund.order_id, kind: "refund", amount_cents: refund.amount_cents, absorb: refund.absorb, refund_id: refund.id, now });
  const [moved] = await env.DB.batch([move, money]);
  if (moved.meta.changes === 1) await log(env, refund, "refunded", { order_id: refund.order_id, amount_cents: refund.amount_cents, simulated: Boolean(refund.simulated) }, now);
  return refundById(env, refund.id);
}

// The card company said no, possibly after first saying yes. Whatever was written is written back.
async function fail(env, refund, { stripe_refund_id = null, failure = null, now }) {
  const [moved] = await env.DB.batch([
    refundMove(env, refund.id, { from: [...OPEN, "succeeded"], to: "failed", stripe_refund_id, failure, now }),
    undoReversal(env, { ref: `refund_failed:${refund.id}`, undoes: `refund:${refund.id}`, refund_id: refund.id, now }),
  ]);
  if (moved.meta.changes === 1) await log(env, refund, "refund_failed", { order_id: refund.order_id, amount_cents: refund.amount_cents }, now);
  const row = await refundById(env, refund.id);
  if (row.state !== "failed") return row;
  const order = await moneyOrder(env, row.order_id);
  if (order.remaining_cents > 0) await codeRefundFailed(env, row.order_id, now);
  return row;
}

// One object from Stripe (the answer to our request, a list, or a webhook) applied to our row.
async function apply(env, refund, obj, now) {
  if (obj.status === "succeeded") return confirm(env, refund, obj.id, now);
  if (obj.status === "failed" || obj.status === "canceled") return fail(env, refund, { stripe_refund_id: obj.id, failure: String(obj.failure_reason || obj.status).slice(0, 80), now });
  await moveRefund(env, refund.id, { from: ["requested", "unknown"], to: "pending", stripe_refund_id: obj.id, now });
  return refundById(env, refund.id);
}

async function paymentIntentOf(env, order) {
  if (order.stripe_payment_intent) return order.stripe_payment_intent;
  if (!order.stripe_session_id) return null;
  const r = await stripeRequest(env, "GET", `/v1/checkout/sessions/${encodeURIComponent(order.stripe_session_id)}`);
  return r.ok && typeof r.body?.payment_intent === "string" ? r.body.payment_intent : null;
}

const unsure = async (env, refund, now) => {
  await moveRefund(env, refund.id, { from: ["requested", "unknown"], to: "unknown", now });
  return refundById(env, refund.id);
};

export async function sendRefund(env, refund, now = new Date().toISOString(), { retry = false } = {}) {
  await requireOpenMode(env);
  if (refund.simulated) return confirm(env, refund, null, now);
  if (!env.STRIPE_SECRET_KEY) return unsure(env, refund, now);
  const order = await moneyOrder(env, refund.order_id);
  const intent = await paymentIntentOf(env, order);
  if (!intent) return unsure(env, refund, now);
  // A second try first asks whether the card company already has it: its idempotency keys only last a day.
  if (retry) {
    const list = await stripeRequest(env, "GET", `/v1/refunds?payment_intent=${encodeURIComponent(intent)}&limit=100`);
    if (!list.ok || !Array.isArray(list.body?.data)) return unsure(env, refund, now);
    const known = list.body.data.find((x) => x.metadata?.refund_id === refund.id);
    if (known) return apply(env, refund, known, now);
  }
  const form = new URLSearchParams({ payment_intent: intent, amount: String(refund.amount_cents), "metadata[refund_id]": refund.id, "metadata[order_id]": refund.order_id });
  // A live sale sent the bar its share: the refund takes that share back, in proportion (panel decisions 15 and 30).
  if (order.stripe_livemode === 1 && order.venue_cents > 0) form.set("reverse_transfer", "true");
  const r = await stripeRequest(env, "POST", "/v1/refunds", { form, idempotencyKey: `booth-refund-${refund.id}` });
  if (r.ok && r.body?.id) {
    // The answer to our own request never books money, even when it says "succeeded": the webhook does that.
    if (r.body.status === "failed" || r.body.status === "canceled") return apply(env, refund, r.body, now);
    await moveRefund(env, refund.id, { from: ["requested", "unknown"], to: "pending", stripe_refund_id: r.body.id, now });
    return refundById(env, refund.id);
  }
  // A clear "no" (a 4xx that is not "try again") is a failure; anything else may or may not have happened.
  if (r.status >= 400 && r.status < 500 && r.status !== 409 && r.status !== 429) return fail(env, refund, { failure: String(r.body?.error?.code || `http_${r.status}`).slice(0, 80), now });
  return unsure(env, refund, now);
}

// Ask for money back. amount_cents null means everything left. Returns { refund } or { error }.
export async function requestRefund(env, { order_id, amount_cents = null, request_key, asked_by, now = new Date().toISOString() }) {
  await requireOpenMode(env);
  await settleMissing(env);
  const order = await moneyOrder(env, order_id);
  if (!order) return { error: "no_order" };
  const same = await refundByKey(env, order_id, request_key);
  if (same) return { refund: same, repeat: true };
  const waiting = await unsentRefund(env, order_id);
  if (waiting) return { refund: await sendRefund(env, waiting, now, { retry: true }), resent: true };

  const amount = amount_cents === null ? order.remaining_cents : amount_cents;
  if (!Number.isInteger(amount) || amount < 0) return { error: "bad_amount" };
  const simulated = order.payment_kind !== "stripe_test" || order.price_cents === 0;
  const id = newId("ref");
  const made = await insertRefund(env, { id, order_id, amount_cents: amount, simulated, request_key, absorb: await absorbSetting(env, { booth_id: order.booth_id, venue_id: order.venue_id }), asked_by, now });
  if (!made) {
    const raced = await refundByKey(env, order_id, request_key);
    if (raced) return { refund: raced, repeat: true };
    if ((order.code_state === "door_opened" || order.code_state === "active") && amount >= order.remaining_cents) return { error: "turn_on" };
    return { error: order.remaining_cents <= 0 ? "nothing_left" : "over_amount", remaining_cents: Math.max(0, order.remaining_cents) };
  }
  await log(env, order, "refund_asked", { order_id, amount_cents: amount, simulated }, now);
  return { refund: await sendRefund(env, await refundById(env, id), now) };
}

const usd = (cents) => `$${(cents / 100).toFixed(2)}`;

// What headquarters is asked before any money goes back: how much, out of what, to whom. Worked out here, never by the page.
export async function refundQuestion(env, order_id, amount_cents = null) {
  const order = await moneyOrder(env, order_id);
  if (!order) return { error: "no_order" };
  const name = String(order.customer_name || "").trim().split(/\s+/)[0].slice(0, 40) || "this customer";
  const test = order.payment_kind !== "stripe_test" || order.price_cents === 0 ? "SIMULATED: no money moves." : "This is Stripe test money.";
  const waiting = await unsentRefund(env, order_id);
  if (waiting) return { message: `Send the earlier refund of ${usd(waiting.amount_cents)} to ${name} again? ${test}` };
  if (order.price_cents === 0) return { message: `Nothing was paid for this visit. Mark ${name}'s turn refunded? No money moves.` };
  if (order.remaining_cents <= 0) return { error: "nothing_left", remaining_cents: 0 };
  const amount = amount_cents === null ? order.remaining_cents : amount_cents;
  if (amount > order.remaining_cents) return { error: "over_amount", remaining_cents: order.remaining_cents };
  return { message: `Send back ${usd(amount)} of ${usd(order.price_cents)} to ${name}? ${test}` };
}

// The guest's page asks every few seconds: a refund the card company may never have heard of is sent again, at most once a minute.
export async function retryUnsent(env, order_id, now = new Date().toISOString()) {
  const r = await unsentRefund(env, order_id);
  if (r && Date.parse(now) - Date.parse(r.updated_at) >= 60000) await sendRefund(env, r, now, { retry: true });
}

// The five-minute clock: a few of the oldest unsent refunds, each claimed first so two runs do not both work on it. One that
// throws or is still unconfirmed makes the run red and does not stop the next one.
export async function sendUnsent(env, now = new Date().toISOString()) {
  let sure = true;
  for (const r of await unsentDue(env, new Date(Date.parse(now) - 60000).toISOString(), 5)) {
    try {
      if (!(await claimUnsent(env, r.id, r.updated_at, now))) continue;
      if ((await sendRefund(env, r, now, { retry: true })).state === "unknown") sure = false;
    } catch {
      sure = false;
    }
  }
  return sure;
}

// ── What Stripe tells us later ──────────────────────────────────────────────────────────────
export async function handleRefundObject(env, obj, now = new Date().toISOString()) {
  if (typeof obj?.id !== "string" || obj.currency !== "usd") return { ignored: "not_a_booth_refund" };
  await settleMissing(env);
  let refund = await refundByStripeId(env, obj.id);
  if (!refund && typeof obj.metadata?.refund_id === "string") {
    const named = await refundById(env, obj.metadata.refund_id);
    if (named && !named.simulated && named.stripe_refund_id === null && named.amount_cents === obj.amount) refund = named;
  }
  if (!refund) {
    const order = typeof obj.payment_intent === "string" ? await orderByPaymentIntent(env, obj.payment_intent) : null;
    if (!order || !Number.isInteger(obj.amount) || obj.amount <= 0) return { ignored: "not_a_booth_refund" };
    await insertOutsideRefund(env, { id: newId("ref"), order_id: order.id, amount_cents: obj.amount, stripe_refund_id: obj.id, absorb: await absorbSetting(env, { booth_id: order.booth_id, venue_id: order.venue_id }), now });
    refund = await refundByStripeId(env, obj.id);
  }
  // A failed one is kept too, so an older "succeeded" that arrives late finds it and books nothing.
  const after = await apply(env, refund, obj, now);
  if (after.state !== "failed" && (await moneyOrder(env, after.order_id)).remaining_cents <= 0) await codeRefunded(env, after.order_id, now);
  return { refund_id: after.id, state: after.state };
}

export async function handleDisputeObject(env, type, obj, now = new Date().toISOString()) {
  if (typeof obj?.id !== "string" || typeof obj.payment_intent !== "string" || !Number.isInteger(obj.amount) || obj.currency !== "usd") return { ignored: "not_a_booth_dispute" };
  const order = await orderByPaymentIntent(env, obj.payment_intent);
  if (!order) return { ignored: "not_a_booth_dispute" };
  await settleMissing(env);
  await noteDispute(env, { id: obj.id, order_id: order.id, amount_cents: obj.amount, is_sample: order.is_sample, now });
  if (type === "charge.dispute.closed") {
    if (obj.status === "lost") await closeDispute(env, obj.id, "lost", now);
    else if (obj.status === "won" || obj.status === "warning_closed") await closeDispute(env, obj.id, "won", now);
  }
  const dispute = await disputeById(env, obj.id);
  if (dispute.state === "lost") await settleReversal(env, { ref: `dispute:${dispute.id}`, order_id: order.id, kind: "dispute", amount_cents: dispute.amount_cents, absorb: "platform", now }).run();
  if (dispute.state === "lost" && (await moneyOrder(env, order.id)).remaining_cents <= 0) await codeRefunded(env, order.id, now);
  return { dispute_id: dispute.id, state: dispute.state };
}
