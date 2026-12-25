// POST /api/checkout/simulate { checkout }: the labelled SIMULATED payment, only while no Stripe key exists. It writes the event
// Stripe would send, signs it with this server's secret, and hands it to the same code the webhook uses.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { handlePaymentEvent } from "../../_lib/pay/fulfil.js";
import { loadOpenCheckout } from "../../_lib/pay/load.js";
import { paymentsMode, signPayload } from "../../_lib/pay/stripe.js";

async function post(context) {
  const { env } = context;
  if (env.APP_ENV === "production" || paymentsMode(env) !== "simulated") return json({ ok: false, error: "simulator_off", message: env.APP_ENV === "production" && env.BOOTH_MODE !== "live" ? "Payments are not set up yet. Nothing was charged." : "Payments go through Stripe." }, 409);
  const found = await loadOpenCheckout(context);
  if (found.response) return found.response.status === 409 ? json({ ok: true, next: "code" }) : found.response; // paid already: a second tap changes nothing
  const { checkout } = found;
  if (!checkout.customer_email || !checkout.consents) return json({ ok: false, error: "details_first", message: "Enter your name and email first." }, 409);
  const payload = JSON.stringify({
    id: `sim_${checkout.id}`, type: "checkout.session.completed", livemode: false,
    data: { object: { id: `sim_cs_${checkout.id}`, payment_status: "paid", amount_total: checkout.price_cents, currency: "usd", metadata: { checkout_id: checkout.id } } },
  });
  const secret = `simulated-payment:${env.BOOTH_SESSION_SECRET}`;
  const r = await handlePaymentEvent(env, { payload, signature: await signPayload(payload, secret), secret, payment_kind: "simulated" });
  return r.status === 200 && r.body.order_id ? json({ ok: true, next: "code" }) : json({ ok: false, error: "payment_failed", message: "The test payment did not go through. Try again." }, 502);
}

export const onRequest = methods({ POST: post });
