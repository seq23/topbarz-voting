// The Get paid panel. Payouts are SIMULATED in this build: no money moves and no bank number is asked for or kept. With a Stripe test
// key the bar's account is a real Stripe TEST account; with no key it is a labelled stand-in.
import { requireIntSetting } from "../core/settings.js";
import { balance, connectRow, recentPayouts, saveStripeState, settlePayouts, venueRow } from "./db.js";
import { readAccountState, usesStripe } from "./stripe-connect.js";
import { nextMonday } from "./zone.js";
import { settleMissing } from "../money/settle.js";

export const TEST_BANK = { name: "Simulated Test Bank", last4: "0000" };
export const FAIL_REASON = "The bank sent the money back (simulated). It is available again.";

const WORDS = {
  not_connected: "No bank connected yet.",
  more_info_needed: "Stripe needs more information before it can pay you.",
  ready: "Your bank is connected.",
  paid: "Your last payout arrived.",
  failed: "Your last payout did not go through.",
};

const STRIPE_WORDS = {
  not_connected: "No Stripe test account connected yet.",
  more_info_needed: "Stripe needs more information before this test account is set up.",
  ready: "Your Stripe test account is set up. Payouts here are still simulated: nothing is sent to it.",
  paid: "Your last simulated payout shows as paid. No money moved.",
  failed: "Your last simulated payout did not go through. No money moved.",
};

export async function payoutView(env, s, sample, now = new Date()) {
  await settleMissing(env);
  await settlePayouts(env, s, now.toISOString());
  const [row, money, payouts, venue] = await Promise.all([connectRow(env, s), balance(env, s, sample), recentPayouts(env, s, sample), venueRow(env, s)]);
  const stripe = usesStripe(env);
  // A stand-in bank is not a Stripe account, and the other way round: only a row of the kind in use counts.
  const mine = row && Boolean(row.simulated) !== stripe ? row : null;
  let account = mine?.state || "not_connected";
  // Back from Stripe's page before its event arrived: ask. No answer leaves it as it was.
  if (stripe && account === "more_info_needed") {
    const fresh = await readAccountState(env, mine.stripe_account_id);
    if (fresh && fresh !== account) {
      await saveStripeState(env, { venue_id: s.venue_id, account_id: mine.stripe_account_id, state: fresh, now: now.toISOString() });
      account = fresh;
    }
  }
  const last = payouts[0]?.state;
  const state = account === "ready" && !sample && (last === "paid" || last === "failed") ? last : account;
  const connected = account === "ready";
  return {
    view: sample ? "sample" : "live", simulated: true, mode: stripe ? "stripe_test" : "simulated", state, connected, message: mine?.state_reason || (stripe ? STRIPE_WORDS : WORDS)[state],
    bank: connected && !stripe ? TEST_BANK : null, next_payout: connected ? nextMonday(now, venue.timezone) : null,
    // A refund after a payout can leave less than was paid out: that shows as nothing available, never as a minus.
    available_cents: Math.max(0, money.earned_cents - money.on_the_way_cents - money.paid_out_cents), on_the_way_cents: money.on_the_way_cents, paid_out_cents: money.paid_out_cents,
    payouts,
  };
}

export const arrivalTime = async (env, s, now) => new Date(now.getTime() + 1000 * (await requireIntSetting(env, "sim_payout_seconds", { venue_id: s.venue_id }))).toISOString();
