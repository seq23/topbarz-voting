// The bar's Stripe TEST account (Express dashboard) and its setup link, used only when a test key is set; with no key the labelled
// stand-in runs instead. stripeRequest refuses any key that is not a test key before a byte leaves. Nothing here moves money.
// Docs: docs.stripe.com/api/accounts/create, docs.stripe.com/api/account_links/create, docs.stripe.com/connect/webhooks
import { paymentsMode, stripeRequest, verifySignature } from "../pay/stripe.js";
import { connectByAccount, saveStripeState } from "./db.js";
import { isLive } from "../core/guard.js";

export const usesStripe = (env) => paymentsMode(env) === "stripe_test";

const stateOf = (account) => (account.details_submitted === true && account.payouts_enabled === true ? "ready" : "more_info_needed");

// What Stripe says about the account now. null = no answer, or not about this account: unknown, never "ready".
export async function readAccountState(env, account_id) {
  const r = await stripeRequest(env, "GET", `/v1/accounts/${encodeURIComponent(account_id)}`);
  return r.ok && r.body.id === account_id ? stateOf(r.body) : null;
}

// { id } or, when there is none, { refused } with what Stripe said (a 4xx: most likely Connect is not switched on in our own Stripe
// account) or null when it did not answer. The key names the hour: a double tap is one account, and a refusal Stripe remembers for
// a day does not outlive the hour it was fixed in.
export async function createAccount(env, venue_id, now = new Date()) {
  const form = new URLSearchParams({
    "controller[stripe_dashboard][type]": "express",
    "controller[fees][payer]": "application",
    "controller[losses][payments]": "application",
    "capabilities[transfers][requested]": "true",
    "metadata[venue_id]": venue_id,
  });
  const r = await stripeRequest(env, "POST", "/v1/accounts", { form, idempotencyKey: `booth-connect-${venue_id}-${now.toISOString().slice(0, 13)}` });
  if (r.ok && typeof r.body.id === "string") return { id: r.body.id };
  const said = r.status >= 400 && r.status < 500 && r.status !== 429 && r.status !== 409;
  return { refused: said ? String(r.body?.error?.message || `status ${r.status}`).slice(0, 300) : null };
}

// A setup link works once and for a few minutes, so it is made on the press and handed only to the signed-in owner, never emailed.
export async function createAccountLink(env, account_id, origin) {
  const form = new URLSearchParams({ account: account_id, type: "account_onboarding", refresh_url: `${origin}/venue?connect=again`, return_url: `${origin}/venue?connect=back` });
  const r = await stripeRequest(env, "POST", "/v1/account_links", { form });
  return r.ok && typeof r.body.url === "string" ? r.body.url : null;
}

// The Connected-accounts endpoint. The event only says "look again": the account is read back from Stripe, so a replayed or late
// event cannot put an old state back, and no answer is 500, which makes Stripe send it again.
export async function handleConnectEvent(env, { payload, signature, secret, now = new Date() }) {
  if (!(await verifySignature(payload, signature, secret, now))) return { status: 400, body: { ok: false, error: "bad_signature" } };
  let event;
  try { event = JSON.parse(payload); } catch { return { status: 400, body: { ok: false, error: "bad_json" } }; }
  if (event?.livemode !== isLive(env)) return { status: 400, body: { ok: false, error: isLive(env) ? "test_event_refused" : "live_event_refused" } };
  if (event.type !== "account.updated") return { status: 200, body: { ok: true, ignored: String(event.type) } };
  const account_id = event.account || event.data?.object?.id;
  const row = typeof account_id === "string" ? await connectByAccount(env, account_id) : null;
  if (!row) return { status: 200, body: { ok: true, ignored: "not_a_booth_bar" } };
  const state = await readAccountState(env, account_id);
  if (!state) return { status: 500, body: { ok: false, error: "unconfirmed" } };
  await saveStripeState(env, { venue_id: row.venue_id, account_id, state, now: now.toISOString() });
  return { status: 200, body: { ok: true, state } };
}
