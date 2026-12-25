// POST /api/connect/onboard. With a Stripe test key: { result: "start" } answers Stripe's own setup link, { result: "disconnect" }
// stops using the account here. With no key: { result: "finished" | "left_early" | "disconnect" } from the SIMULATED stand-in.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { connectRow, saveConnect, saveStripeConnect } from "../../_lib/venue/db.js";
import { payoutView } from "../../_lib/venue/payout.js";
import { note, refuse, venuePost } from "../../_lib/venue/route.js";
import { createAccount, createAccountLink, usesStripe } from "../../_lib/venue/stripe-connect.js";

const SIMULATED = { finished: "ready", left_early: "more_info_needed", disconnect: "not_connected" };
const UNSURE = "Stripe did not answer, so nothing is connected yet. Try again.";
const NOT_READY = "Top Barz has to finish its own Stripe setup before a bar can connect a bank. Nothing is connected yet.";

async function withStripe({ env, request, body, now }, session) {
  const row = await connectRow(env, session);
  if (body.result === "disconnect") {
    if (row?.stripe_account_id) await saveStripeConnect(env, session, { account_id: row.stripe_account_id, state: "not_connected", now: now.toISOString() });
    await note(env, session, "connect_disconnected", session.venue_id, {});
    return json({ ok: true, ...(await payoutView(env, session, 0, now)) });
  }
  if (body.result !== "start") return refuse("result", 400, "Finish the setup on Stripe's own page.");
  const made = row?.stripe_account_id ? null : await createAccount(env, session.venue_id, now);
  if (made?.refused) {
    await note(env, session, "connect_refused", session.venue_id, { stripe: made.refused });
    return refuse("stripe_not_ready", 502, NOT_READY);
  }
  const account_id = row?.stripe_account_id || made.id;
  if (!account_id) return refuse("stripe_unsure", 502, UNSURE);
  // Saved before the link is asked for, so a press that fails there reuses this account. A connected one is left as it is.
  if (!row?.stripe_account_id || row.simulated || row.state === "not_connected") await saveStripeConnect(env, session, { account_id, state: "more_info_needed", now: now.toISOString() });
  const url = await createAccountLink(env, account_id, new URL(request.url).origin);
  if (!url) return refuse("stripe_unsure", 502, UNSURE);
  await note(env, session, "connect_stripe_test", session.venue_id, {});
  return json({ ok: true, url });
}

export const onRequest = methods({
  POST: venuePost(async (context, session) => {
    if (usesStripe(context.env)) return withStripe(context, session);
    const { env, body, now } = context;
    const state = Object.hasOwn(SIMULATED, body.result) ? SIMULATED[body.result] : null;
    if (!state) return refuse("result", 400, "Finish or leave the setup page.");
    await saveConnect(env, session, { state, reason: null, now: now.toISOString() });
    await note(env, session, "connect_simulated", session.venue_id, { state });
    return json({ ok: true, ...(await payoutView(env, session, 0, now)) });
  }, { ownerOnly: true }),
});
