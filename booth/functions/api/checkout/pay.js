// POST /api/checkout/pay { checkout, name, email, consents: { recording_terms, age_21, marketing }, here? }
// Answers next: "code" ($0, the order is made here and Stripe is never called), "stripe" (go to url) or "simulate" (the labelled test page).
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { LINE_FULL, lineMax, salesStop, settleBooth } from "../../_lib/door/line.js";
import { readConsents } from "../../_lib/pay/consents.js";
import { checkoutById, setCheckoutCustomer, setCheckoutStripe } from "../../_lib/pay/db.js";
import { fulfil } from "../../_lib/pay/fulfil.js";
import { loadOpenCheckout } from "../../_lib/pay/load.js";
import { readCustomer } from "../../_lib/pay/quote.js";
import { createCheckoutSession, expireCheckoutSession, paymentsMode } from "../../_lib/pay/stripe.js";

const CONSENT_MESSAGES = { consent_recording_terms: "Tick the recording terms to go on.", consent_age_21: "You need to be 21 or older to use this booth." };

// Stripe will not make a payment page that ends sooner than 30 minutes from now.
const HOLD_FLOOR_MINUTES = 31;
const HOLD_MINUTES = 35;

async function post(context) {
  const { env, request } = context;
  const found = await loadOpenCheckout(context);
  if (found.response) return found.response;
  const { booth, body } = found;
  const customer = readCustomer(body);
  if (customer.error) return json({ ok: false, ...customer }, 400);
  const consents = readConsents(body.consents);
  if (consents.error) return json({ ok: false, error: consents.error, message: CONSENT_MESSAGES[consents.error] }, 400);
  const now = new Date();
  const stop = await salesStop(env, booth, now);
  if (stop) return json({ ok: false, ...stop }, 409);
  // Changed details make a different Stripe page. The one already made is closed first, so there is never a second one to pay.
  const old = found.checkout.stripe_session_id;
  if (old && (found.checkout.customer_email !== customer.value.email || found.checkout.customer_name !== customer.value.name)) {
    if (!(await expireCheckoutSession(env, old))) return json({ ok: false, error: "payment_open", message: "Your payment page may still be open. Finish paying there, or try again in a minute." }, 409);
    await setCheckoutStripe(env, found.checkout.id, null);
  }
  await settleBooth(env, booth, now); // a turn nobody took does not keep a place
  const at = (minutes) => new Date(now.getTime() + minutes * 60000).toISOString();
  const held = await setCheckoutCustomer(env, found.checkout.id, { ...customer.value, consents: consents.value, line_max: await lineMax(env, booth), now: now.toISOString(), hold_floor: at(HOLD_FLOOR_MINUTES), hold_until: at(HOLD_MINUTES) });
  if (!held) {
    const paid = (await checkoutById(env, found.checkout.id)).state === "paid";
    return json(paid ? { ok: false, error: "already_paid", message: "This is already paid." } : { ok: false, ...LINE_FULL }, 409);
  }
  const checkout = await checkoutById(env, found.checkout.id);

  if (checkout.price_cents === 0) {
    await fulfil(env, { checkout_id: checkout.id, payment_kind: checkout.price_source === "brand" ? "brand" : "freetest" });
    return json({ ok: true, next: "code" });
  }
  if (paymentsMode(env) === "not_set_up") return json({ ok: false, error: "payments_not_set_up", message: "Payments are not set up yet. Nothing was charged." }, 409);
  if (paymentsMode(env) === "simulated") return json({ ok: true, next: "simulate" });
  let session;
  try {
    session = await createCheckoutSession(env, { checkout, venueName: booth.venue_name, origin: new URL(request.url).origin, slug: booth.slug, here: body.here === true });
  } catch {
    return json({ ok: false, error: "payment_unavailable", message: "The payment page did not open. Nothing was charged. Try again." }, 502);
  }
  await setCheckoutStripe(env, checkout.id, session.id);
  return json({ ok: true, next: "stripe", url: session.url });
}

export const onRequest = methods({ POST: post });
