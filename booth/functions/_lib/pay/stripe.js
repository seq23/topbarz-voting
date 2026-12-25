// Stripe, with the key of the mode this deployment is in (the guard refuses anything else before a route runs). Two ways to pay share one road:
//   stripe_test  Stripe's hosted Checkout page; Stripe then calls /api/stripe/webhook (a bar's account: /api/stripe/connect-webhook)
//   simulated    no key yet: this server writes the same kind of event and signs it with its own secret
// Both events go through verifySignature() and fulfil(). Docs: docs.stripe.com/webhooks/signature, docs.stripe.com/api/checkout/sessions
import { isLive, stripeSecretKey } from "../core/guard.js";
import { safeEqual, sha256Hex } from "../core/http.js";

const TOLERANCE_SECONDS = 300;

// With no key the simulator runs, but never in production: there a missing key means "not set up", not a free session.
export const paymentsMode = (env) => (env.STRIPE_SECRET_KEY ? "stripe_test" : env.APP_ENV === "production" ? "not_set_up" : "simulated");

async function hmacHex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function signPayload(payload, secret, now = new Date()) {
  const t = Math.floor(now.getTime() / 1000);
  return `t=${t},v1=${await hmacHex(secret, `${t}.${payload}`)}`;
}

export async function verifySignature(payload, header, secret, now = new Date()) {
  if (!secret || typeof header !== "string") return false;
  const parts = header.split(",").map((p) => p.trim().split("="));
  const t = parts.find(([k]) => k === "t")?.[1];
  if (!/^\d+$/.test(t || "") || Math.abs(now.getTime() / 1000 - Number(t)) > TOLERANCE_SECONDS) return false;
  const expected = await hmacHex(secret, `${t}.${payload}`);
  for (const [k, v] of parts) if (k === "v1" && (await safeEqual(v, expected))) return true;
  return false;
}

// Every other Stripe call. A key that is not this mode's key throws before anything is sent; otherwise it never throws: no answer is
// status 0, which every caller treats as "unknown", never as done.
export async function stripeRequest(env, method, path, { form, idempotencyKey } = {}) {
  const key = stripeSecretKey(env);
  try {
    const res = await fetch(`${env.STRIPE_API_BASE || "https://api.stripe.com"}${path}`, {
      method,
      headers: {
        authorization: `Bearer ${key}`,
        ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}),
        ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
      },
      body: form ? form.toString() : undefined,
      signal: AbortSignal.timeout(10000),
    });
    const body = await res.json().catch(() => null);
    return { ok: res.ok && body !== null, status: res.status, body };
  } catch {
    return { ok: false, status: 0, body: null };
  }
}

// True only when Stripe says this page can no longer take money. No answer is not a yes.
export async function expireCheckoutSession(env, session_id) {
  const r = await stripeRequest(env, "POST", `/v1/checkout/sessions/${encodeURIComponent(session_id)}/expire`);
  return r.ok && r.body.status === "expired";
}

const CHECKOUT_API_VERSION = "2026-09-30.endive";

export async function createCheckoutSession(env, { checkout, venueName, origin, slug, here, transfer = null }) {
  const back = new URL(`/pay/${slug}`, origin);
  back.searchParams.set("checkout", checkout.id);
  if (here) back.searchParams.set("here", "1");
  const cancel = new URL(back);
  cancel.searchParams.delete("checkout");
  cancel.searchParams.set("release", checkout.id);
  const form = new URLSearchParams({
    mode: "payment",
    // Cards only (Apple Pay and Google Pay are card): a bank or pay-later method can take days while the guest stands at the door.
    "allowed_payment_method_types[0]": "card",
    success_url: `${back}&paid=1`,
    cancel_url: String(cancel),
    // Stripe stops taking money when this guest's place in the line stops being held.
    expires_at: String(Math.floor(Date.parse(checkout.expires_at) / 1000)),
    client_reference_id: checkout.id,
    customer_email: checkout.customer_email,
    "metadata[checkout_id]": checkout.id,
    "line_items[0][quantity]": "1",
    "line_items[0][price_data][currency]": "usd",
    "line_items[0][price_data][unit_amount]": String(checkout.price_cents),
    "line_items[0][price_data][product_data][name]": `Top Barz booth session, ${venueName}`,
  });
  // A destination charge: the guest pays Top Barz, Stripe sends the bar its share, and Top Barz pays Stripe's fee.
  if (transfer) {
    form.set("payment_intent_data[transfer_data][destination]", transfer.destination);
    form.set("payment_intent_data[transfer_data][amount]", String(transfer.amount));
    form.set("metadata[venue_cents]", String(transfer.amount));
  }
  // Real money: Stripe emails the receipt, and later any refund receipt. It sends none for a test payment.
  if (isLive(env)) form.set("payment_intent_data[receipt_email]", checkout.customer_email);
  const res = await fetch(`${env.STRIPE_API_BASE || "https://api.stripe.com"}/v1/checkout/sessions`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${stripeSecretKey(env)}`,
      // Pinned, so the account's own default version cannot decide whether the card-only line above is understood.
      "stripe-version": CHECKOUT_API_VERSION,
      "content-type": "application/x-www-form-urlencoded",
      "idempotency-key": await sha256Hex(form.toString()), // the same tap twice is one Stripe page
    },
    body: form.toString(),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.id || !body?.url) throw new Error(`STRIPE_SESSION_FAILED:${res.status}`);
  return { id: body.id, url: body.url };
}
