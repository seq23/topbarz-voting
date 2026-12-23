// POST /api/connect/onboard { result: "finished" | "left_early" | "disconnect" }: what the SIMULATED onboarding page ended with.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { saveConnect } from "../../_lib/venue/db.js";
import { payoutView } from "../../_lib/venue/payout.js";
import { note, refuse, venuePost } from "../../_lib/venue/route.js";

const RESULTS = { finished: "ready", left_early: "more_info_needed", disconnect: "not_connected" };

export const onRequest = methods({
  POST: venuePost(async ({ env, body, now }, session) => {
    const state = Object.hasOwn(RESULTS, body.result) ? RESULTS[body.result] : null;
    if (!state) return refuse("result", 400, "Finish or leave the setup page.");
    await saveConnect(env, session, { state, reason: null, now: now.toISOString() });
    await note(env, session, "connect_simulated", session.venue_id, { state });
    return json({ ok: true, ...(await payoutView(env, session, 0, now)) });
  }, { ownerOnly: true }),
});
