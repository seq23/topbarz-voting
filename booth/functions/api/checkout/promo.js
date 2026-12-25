// POST /api/checkout/promo { checkout, code }: a promo code is a row in promo_codes, never a branch in code. FREETEST is one.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { checkoutById, promoByCode, promoRefusal, setCheckoutPromo } from "../../_lib/pay/db.js";
import { loadOpenCheckout } from "../../_lib/pay/load.js";
import { checkoutView, quote } from "../../_lib/pay/quote.js";

const no = () => json({ ok: false, error: "promo_unknown", message: "That promo code does not work here." }, 404);

async function post(context) {
  const { env } = context;
  const found = await loadOpenCheckout(context);
  if (found.response) return found.response;
  if (found.checkout.price_source === "brand") return json({ ok: false, error: "brand_pays", message: "This session is already paid for. No code needed." }, 409);
  const code = String(found.body.code || "").trim().toUpperCase();
  const promo = /^[A-Z0-9_-]{2,30}$/.test(code) ? await promoByCode(env, code, found.booth.venue_id) : null;
  if (!promo) return no();
  const now = new Date();
  if (promo.active && promo.ends_at && promo.ends_at <= now.toISOString()) return json({ ok: false, error: "promo_ended", message: "That code has ended." }, 409);
  let price;
  try { price = await quote(env, found.booth, now, promo); } catch (e) { if (/^PROMO_/.test(e.message)) return no(); throw e; }
  if (!(await setCheckoutPromo(env, found.checkout.id, { price_cents: price.price_cents, promo_code: promo.code, now: now.toISOString() }))) {
    const gone = await promoRefusal(env, { id: found.checkout.id, price_source: "promo", promo_code: promo.code }, now.toISOString());
    if (gone === "used_up") return json({ ok: false, error: "promo_used_up", message: "That code has been used up." }, 409);
    return json({ ok: false, error: "payment_started", message: "The payment already started. Start again to use a promo code." }, 409);
  }
  return json({ ok: true, checkout: checkoutView(await checkoutById(env, found.checkout.id)) });
}

export const onRequest = methods({ POST: post });
