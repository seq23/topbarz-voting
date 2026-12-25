// POST /api/checkout/pay { checkout, name, email, consents: { recording_terms, age_21, marketing }, here? }
// Answers next: "code" ($0, the order is made here and Stripe is never called), "stripe" (go to url) or "simulate" (the labelled test page).
import { isLive } from "../../_lib/core/guard.js";
import { saleStop } from "../../_lib/live/gate.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { fullSays, room, salesStop, scopeOf, settleBooth } from "../../_lib/door/line.js";
import { requireIntSetting } from "../../_lib/core/settings.js";
import { POLICY } from "../../_lib/live/policies.js";
import { readConsents } from "../../_lib/pay/consents.js";
import { checkoutById, clearCheckoutPromo, freeWaiting, otherHolds, promoRefusal, setCheckoutCustomer, setCheckoutStripe } from "../../_lib/pay/db.js";
import { fulfil, transferFor } from "../../_lib/pay/fulfil.js";
import { closeCheckout } from "../../_lib/pay/hold.js";
import { loadOpenCheckout } from "../../_lib/pay/load.js";
import { phoneOf } from "../../_lib/pay/phone.js";
import { checkoutView, quote, readCustomer } from "../../_lib/pay/quote.js";
import { createCheckoutSession, expireCheckoutSession, paymentsMode } from "../../_lib/pay/stripe.js";

const CONSENT_MESSAGES = { consent_recording_terms: "Tick the recording terms to go on.", consent_age_21: "You need to be 21 or older to use this booth." };

// Stripe will not make a payment page that ends sooner than 30 minutes from now.
const HOLD_FLOOR_MINUTES = 31;
const HOLD_MINUTES = 35;

const PROMO_GONE = { used_up: "That code has been used up.", ended: "That code has ended.", stopped: "That code is no longer on." };

// One phone holds one unpaid place: going on to pay again closes the last one first. The id of one whose money had already
// arrived, so the guest is shown that code and is not asked to pay a second time without knowing.
async function giveUpOthers(env, booth, self, device, now) {
  if (!device) return null;
  const held_before = new Date(now.getTime() - (paymentsMode(env) === "simulated" ? 0 : 60000)).toISOString();
  for (const other of await otherHolds(env, { booth_id: booth.id, device, self, now: now.toISOString(), held_before })) {
    try {
      if ((await closeCheckout(env, other, now)) === "paid") return other.id;
    } catch (e) {
      console.error("HOLD_NOT_CLOSED", other.id.slice(0, 8), String(e?.message || e));
    }
  }
  return null;
}

// Why no place was taken: already paid, a code that ran out meanwhile (the price goes back), too many free codes waiting, or no room.
async function refused(env, booth, id, space, now, { device, free_max }) {
  const checkout = await checkoutById(env, id);
  if (checkout.state === "paid") return json({ ok: false, error: "already_paid", message: "This is already paid." }, 409);
  if (checkout.expires_at <= now.toISOString()) return json({ ok: false, error: "checkout_expired", message: "That took too long, so your place went to the next person. Nothing was charged. Open this page again to start." }, 410);
  const gone = await promoRefusal(env, checkout, now.toISOString());
  if (!gone) {
    if (device && checkout.price_cents === 0 && (await freeWaiting(env, { booth_id: booth.id, device, self: id, now: now.toISOString() })) >= free_max + 99) {
      return json({ ok: false, error: "free_limit", message: `This phone already has ${free_max} free codes waiting. Use one at the booth first, then get another.` }, 409);
    }
    return json({ ok: false, ...(await fullSays(env, booth, space, now)) }, 409);
  }
  // A Stripe page already made still shows the code's price, so it is closed before the price goes back.
  if (checkout.stripe_session_id) {
    if (!(await expireCheckoutSession(env, checkout.stripe_session_id))) return json({ ok: false, error: "payment_open", message: `${PROMO_GONE[gone]} Your payment page may still be open. Try again in a minute.` }, 409);
    await setCheckoutStripe(env, id, null);
  }
  const price = await quote(env, booth, now);
  await clearCheckoutPromo(env, id, { price_cents: price.price_cents, price_source: price.source });
  const view = checkoutView(await checkoutById(env, id));
  return json({ ok: false, error: `promo_${gone}`, message: `${PROMO_GONE[gone]} Nothing was charged.`, checkout: view }, 409);
}

async function post(context) {
  const { env, request, data } = context;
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
  const device = await phoneOf(request, data);
  const paid = await giveUpOthers(env, booth, found.checkout.id, device, now);
  if (paid) return json({ ok: false, error: "already_paid", message: "Your last payment went through. Here is that code.", paid_checkout: paid }, 409);
  const limit = { device, free_max: await requireIntSetting(env, "free_places_per_phone", scopeOf(booth)) };
  const space = await room(env, booth, now);
  if (space.stop) return json({ ok: false, ...space.stop }, 409);
  const at = (minutes) => new Date(now.getTime() + minutes * 60000).toISOString();
  const held = await setCheckoutCustomer(env, found.checkout.id, { ...customer.value, consents: consents.value, terms_version: POLICY.version, line_max: space.max, now: now.toISOString(), hold_floor: at(HOLD_FLOOR_MINUTES), hold_until: at(HOLD_MINUTES), ...limit });
  if (!held) return refused(env, booth, found.checkout.id, space, now, limit);
  const checkout = await checkoutById(env, found.checkout.id);
  // Real money is asked again with the price it would take: no free codes, the booth's daily limit, and whose Stripe account it is.
  if (isLive(env)) {
    const held_back = await saleStop(env, booth, { price_cents: checkout.price_cents, now });
    if (held_back) return json({ ok: false, ...held_back }, 409);
  }

  if (checkout.price_cents === 0) {
    await fulfil(env, { checkout_id: checkout.id, payment_kind: checkout.price_source === "brand" ? "brand" : "freetest" });
    return json({ ok: true, next: "code" });
  }
  if (paymentsMode(env) === "not_set_up") return json({ ok: false, error: "payments_not_set_up", message: "Payments are not set up yet. Nothing was charged." }, 409);
  if (paymentsMode(env) === "simulated") return json({ ok: true, next: "simulate" });
  let session;
  try {
    session = await createCheckoutSession(env, { checkout, venueName: booth.venue_name, origin: new URL(request.url).origin, slug: booth.slug, here: body.here === true, transfer: await transferFor(env, checkout) });
  } catch {
    return json({ ok: false, error: "payment_unavailable", message: "The payment page did not open. Nothing was charged. Try again." }, 502);
  }
  await setCheckoutStripe(env, checkout.id, session.id);
  return json({ ok: true, next: "stripe", url: session.url });
}

export const onRequest = methods({ POST: post });
