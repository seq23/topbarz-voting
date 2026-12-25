// POST /api/checkout/remedy { checkout, choose: "new_code" | "refund" }: the guest fixes a lost turn without asking anyone.
// The order comes from the checkout id the guest holds, never from the body. What may happen is decided from the database.
import { json, readJson } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { remedyFacts } from "../../_lib/door/db.js";
import { settleBooth } from "../../_lib/door/line.js";
import { claimRemedy, replacementCutoff } from "../../_lib/door/remedy.js";
import { refundByKey } from "../../_lib/money/db.js";
import { publicRefund, requestRefund } from "../../_lib/money/refunds.js";
import { loadCheckout } from "../../_lib/pay/load.js";

const NO = { new_code: "A new code is not available for this order. Ask the team for help.", refund: "A refund cannot be started from here for this order. Ask the team for help." };
const refuse = (error, message, status = 409) => json({ ok: false, error, message }, status);

async function post({ request, env, data }) {
  const body = await readJson(request, 1024);
  if (body.error) return refuse(body.error, "That did not reach us. Try again.", 400);
  const choose = body.value?.choose;
  if (choose !== "new_code" && choose !== "refund") return refuse("bad_choice", "That did not reach us. Try again.", 400);
  const found = await loadCheckout(env, data, body.value.checkout);
  if (found.response) return found.response;
  const { checkout, booth } = found;
  if (checkout.state !== "paid") return refuse("not_paid", "Nothing has been paid on this checkout.");
  const now = new Date();
  await settleBooth(env, booth, now);
  if (choose === "new_code") {
    const made = await claimRemedy(env, { order_id: checkout.order_id, incident: "replacement", kind: "replacement", bound: await replacementCutoff(env, booth, now), now: now.toISOString() });
    return made ? json({ ok: true }) : refuse("not_offered", NO.new_code);
  }
  const key = `make_good:${checkout.order_id}`;
  const facts = await remedyFacts(env, checkout.order_id);
  // A second press finds the refund the first one made: requestRefund answers it by its key.
  if (!facts?.made_good) return refuse("not_offered", NO.refund);
  if (!facts.can_refund && !(await refundByKey(env, checkout.order_id, key))) return refuse("not_offered", NO.refund);
  const asked = await requestRefund(env, { order_id: checkout.order_id, amount_cents: null, request_key: key, asked_by: "guest", now: now.toISOString() });
  return asked.error ? refuse(asked.error, NO.refund) : json({ ok: true, refund: publicRefund(asked.refund) });
}

export const onRequest = methods({ POST: post });
