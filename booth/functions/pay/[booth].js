// GET /pay/<booth>: the checkout page (customer's phone, or "Pay on this device"). It holds nothing private: /api/checkout does.
import { json } from "../_lib/core/http.js";
import { methods } from "../_lib/core/router.js";
import { serveShell } from "../_lib/core/shell.js";
import { payBooth } from "../_lib/pay/db.js";
import { SLUG } from "../_lib/pay/quote.js";

async function get(context) {
  const slug = String(context.params.booth || "");
  if (!SLUG.test(slug) || !(await payBooth(context.env, slug))) return json({ ok: false, error: "not_found" }, 404);
  return serveShell(context, "pay");
}

export const onRequest = methods({ GET: get });
