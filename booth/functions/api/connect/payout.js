// POST /api/connect/payout { fail?: true }: PAY OUT NOW, simulated. Sends everything available; `fail` shows what a returned payout looks like.
import { json, newId } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { insertPayout } from "../../_lib/venue/db.js";
import { FAIL_REASON, arrivalTime, payoutView } from "../../_lib/venue/payout.js";
import { note, refuse, venuePost } from "../../_lib/venue/route.js";
import { usesStripe } from "../../_lib/venue/stripe-connect.js";

export const onRequest = methods({
  POST: venuePost(async ({ env, body, now }, session) => {
    const before = await payoutView(env, session, 0, now); // also lets an earlier payout land first
    if (!before.connected) return refuse("not_connected", 409, "Connect your bank first.");
    const fail = body.fail === true;
    const id = newId("pay");
    const sent = await insertPayout(env, session, { id, settles_at: await arrivalTime(env, session, now), settles_as: fail ? "failed" : "paid", failure_reason: fail ? FAIL_REASON : null, simulated: usesStripe(env) ? 0 : 1, now: now.toISOString() });
    if (!sent) return refuse("nothing_available", 409, "There is nothing to pay out yet.");
    await note(env, session, "payout_simulated", id, { fail });
    return json({ ok: true, ...(await payoutView(env, session, 0, now)) });
  }, { ownerOnly: true }),
});
