// GET /api/connect?view=live|sample: available, on the way, paid out, and the bank's state in plain words. The owner only.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { payoutView } from "../../_lib/venue/payout.js";
import { sampleOf, venueGet } from "../../_lib/venue/route.js";

export const onRequest = methods({
  GET: venueGet(async ({ request, env }, session) => json({ ok: true, ...(await payoutView(env, session, sampleOf(request.url))) }), { ownerOnly: true }),
});
