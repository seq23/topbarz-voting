// GET /api/checkout/status?checkout=<id>: has it been paid, what is the door code, and is it this person's turn? The pay page asks
// every 2 seconds. Whoever holds the checkout id (32 random bytes) sees this one code; nothing else is answered.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { canReplace, liveContest, remedyFacts } from "../../_lib/door/db.js";
import { settleBooth, waitMinutes } from "../../_lib/door/line.js";
import { replacementCutoff } from "../../_lib/door/remedy.js";
import { refundsOf } from "../../_lib/money/db.js";
import { publicRefund, retryUnsent } from "../../_lib/money/refunds.js";
import { orderWithCode } from "../../_lib/pay/db.js";
import { loadCheckout } from "../../_lib/pay/load.js";
import { checkoutView } from "../../_lib/pay/quote.js";
import { paymentsMode } from "../../_lib/pay/stripe.js";
import { screenLook } from "../../_lib/venue/look.js";

async function get({ request, env, data }) {
  const found = await loadCheckout(env, data, new URL(request.url).searchParams.get("checkout"));
  if (found.response) return found.response;
  const { checkout, booth } = found;
  const base = { ok: true, checkout: checkoutView(checkout), payments: paymentsMode(env), booth: { slug: booth.slug, venue_name: booth.venue_name }, look: await screenLook(env, booth.venue_id, `/api/checkout/logo?booth=${booth.slug}`, await liveContest(env, booth.venue_id, new Date().toISOString(), booth.id)) };
  const now = new Date();
  if (checkout.state !== "paid") return json({ ...base, expired: checkout.expires_at <= now.toISOString() });
  const line = await settleBooth(env, booth, now);
  // A refund the card company may never have heard of is sent again from here, so it does not wait on a person at headquarters.
  await retryUnsent(env, checkout.order_id, now.toISOString());
  const order = await orderWithCode(env, checkout.order_id);
  if (!order) return json({ ok: false, error: "order_missing" }, 503);
  const ahead = line.waiting.findIndex((c) => c.id === order.code_id);
  const before = ahead < 0 ? 0 : ahead + (line.inside ? 1 : 0);
  const remedy = await remedyFacts(env, checkout.order_id);
  return json({
    ...base,
    // What a lost turn may do by itself (decision 18), worked out here and checked again when the button is pressed.
    remedy: { made_good: Boolean(remedy?.made_good), can_refund: Boolean(remedy?.made_good && remedy.can_refund), can_replace: await canReplace(env, checkout.order_id, await replacementCutoff(env, booth, now)) },
    booth_down: line.broken,
    refunds: (await refundsOf(env, checkout.order_id)).map(publicRefund),
    code: { value: order.code, state: order.code_state, expires_at: order.code_expires_at, passed_over: order.code_state === "unused" && Boolean(order.code_skipped_at), people_ahead: before, wait_minutes: await waitMinutes(env, booth, before), busy: Boolean(line.inside) },
  });
}

export const onRequest = methods({ GET: get });
