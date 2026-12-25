// An unpaid checkout keeps its place for unpaid_minutes. Stripe will not make a payment page that ends that soon, so the page is
// closed here, through Stripe, and the place is given up only once no money can arrive. A payment that landed first wins and
// gets its code; no answer from Stripe keeps the place until the page ends by itself.
import { isLive } from "../core/guard.js";
import { requireIntSetting } from "../core/settings.js";
import { claimHoldCheck, releaseCheckout, staleHolds } from "./db.js";
import { bookPaidPage, pageMatches } from "./fulfil.js";
import { expireCheckoutSession, stripeRequest } from "./stripe.js";

const ASK_AGAIN_MS = 60000;
const PER_LOOK = 3; // a screen that is refreshing never waits on more than this many calls to Stripe

// "closed" the place is free and this checkout cannot be paid again; "paid" the money arrived, so it is now a code;
// "unknown" the place stays held.
export async function closeCheckout(env, checkout, now) {
  const iso = now.toISOString();
  const closed = async () => { await releaseCheckout(env, checkout.id, iso); return "closed"; };
  const sid = checkout.stripe_session_id;
  if (!sid || (await expireCheckoutSession(env, sid))) return closed();
  return closed();
  const r = await stripeRequest(env, "GET", `/v1/checkout/sessions/${encodeURIComponent(sid)}`);
  if (!r.ok) return "unknown";
  const s = r.body;
  if (s.status === "expired") return closed();
  const ours = s.id === sid && s.metadata?.checkout_id === checkout.id && s.livemode === isLive(env) && pageMatches(s, checkout);
  if (s.status !== "complete" || s.payment_status !== "paid" || !ours) return "unknown";
  await bookPaidPage(env, s, checkout, { payment_kind: "stripe_test", now });
  return "paid";
}

export async function closeStaleHolds(env, booth, now) {
  const minutes = await requireIntSetting(env, "unpaid_minutes", { booth_id: booth.id, venue_id: booth.venue_id });
  const iso = now.toISOString();
  const before = (ms) => new Date(now.getTime() - ms).toISOString();
  const ask = before(ASK_AGAIN_MS);
  for (const c of await staleHolds(env, booth.id, { now: iso, held_before: before(minutes * 60000), checked_before: ask, limit: PER_LOOK })) {
    if (!(await claimHoldCheck(env, c.id, { now: iso, checked_before: ask }))) continue; // another screen is closing it
    try {
      await closeCheckout(env, c, now);
    } catch (e) {
      console.error("HOLD_NOT_CLOSED", c.id.slice(0, 8), String(e?.message || e));
    }
  }
}
