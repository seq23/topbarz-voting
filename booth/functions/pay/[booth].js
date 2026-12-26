// GET /pay/<booth>: the checkout page (customer's phone, or "Pay on this device"). It holds nothing private: /api/checkout does.
import { methods } from "../_lib/core/router.js";
import { openPage } from "../_lib/core/shell.js";
import { payBooth } from "../_lib/pay/db.js";
import { SLUG } from "../_lib/pay/quote.js";

async function get(context) {
  const slug = String(context.params.booth || "");
  return openPage(context, "pay", "pay", async () => SLUG.test(slug) && payBooth(context.env, slug));
}

export const onRequest = methods({ GET: get });
