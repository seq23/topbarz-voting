// POST /api/checkout/rejoin { checkout }: "I'm back". The guest whose turn was passed over joins the end of the line with the
// same code. Only the holder of the checkout id can ask, and only for that one code.
import { json, readJson } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { settleBooth } from "../../_lib/door/line.js";
import { rejoin } from "../../_lib/door/skip.js";
import { orderWithCode } from "../../_lib/pay/db.js";
import { loadCheckout } from "../../_lib/pay/load.js";

async function post({ request, env, data }) {
  const body = await readJson(request);
  if (body.error) return json({ ok: false, error: body.error }, body.error === "too_large" ? 413 : 400);
  const found = await loadCheckout(env, data, body.value.checkout);
  if (found.response) return found.response;
  const { checkout, booth } = found;
  const order = checkout.state === "paid" ? await orderWithCode(env, checkout.order_id) : null;
  if (!order) return json({ ok: false, error: "not_paid", message: "There is no code to put back in line." }, 409);
  const now = new Date();
  // Already back (a second tap) is a success: what the guest wants is to be in line.
  await rejoin(env, booth.id, order.code_id, now.toISOString());
  await settleBooth(env, booth, now);
  return json({ ok: true });
}

export const onRequest = methods({ POST: post });
