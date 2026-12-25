// GET /api/checkout/logo?booth=<slug>: the bar's logo on the pay screen.
import { requirePassBooth } from "../../_lib/core/auth.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { payBooth } from "../../_lib/pay/db.js";
import { SLUG } from "../../_lib/pay/quote.js";
import { logoResponse } from "../../_lib/venue/look.js";

export const onRequest = methods({
  GET: async ({ request, env, data }) => {
    const slug = new URL(request.url).searchParams.get("booth") || "";
    const wrong = requirePassBooth(data, slug);
    if (wrong) return json({ ok: false, error: wrong.stop }, wrong.status);
    const booth = SLUG.test(slug) ? await payBooth(env, slug) : null;
    return logoResponse(env, booth?.venue_id);
  },
});
