// GET /api/door/logo?booth=<slug>: the bar's logo on the booth's own screen. Past the gate only.
import { methods } from "../../_lib/core/router.js";
import { doorBooth } from "../../_lib/door/db.js";
import { SLUG } from "../../_lib/pay/quote.js";
import { logoResponse } from "../../_lib/venue/look.js";

export const onRequest = methods({
  GET: async ({ request, env }) => {
    const slug = new URL(request.url).searchParams.get("booth") || "";
    const booth = SLUG.test(slug) ? await doorBooth(env, slug) : null;
    return logoResponse(env, booth?.venue_id);
  },
});
