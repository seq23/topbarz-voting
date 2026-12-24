// The Get paid panel. SIMULATED only: nothing here calls Stripe, moves money, or asks for or keeps a bank number.
import { requireIntSetting } from "../core/settings.js";
import { balance, connectRow, recentPayouts, settlePayouts, venueRow } from "./db.js";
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

export async function payoutView(env, s, sample, now = new Date()) {
  await settleMissing(env);
  await settlePayouts(env, s, now.toISOString());
  const [row, money, payouts, venue] = await Promise.all([connectRow(env, s), balance(env, s, sample), recentPayouts(env, s, sample), venueRow(env, s)]);
  const account = row?.state || "not_connected";
  const last = payouts[0]?.state;
  const state = account === "ready" && !sample && (last === "paid" || last === "failed") ? last : account;
  const connected = account === "ready";
  return {
    view: sample ? "sample" : "live", simulated: true, state, connected, message: row?.state_reason || WORDS[state],
    bank: connected ? TEST_BANK : null, next_payout: connected ? nextMonday(now, venue.timezone) : null,
    // A refund after a payout can leave less than was paid out: that shows as nothing available, never as a minus.
    available_cents: Math.max(0, money.earned_cents - money.on_the_way_cents - money.paid_out_cents), on_the_way_cents: money.on_the_way_cents, paid_out_cents: money.paid_out_cents,
    payouts,
  };
}

export const arrivalTime = async (env, s, now) => new Date(now.getTime() + 1000 * (await requireIntSetting(env, "sim_payout_seconds", { venue_id: s.venue_id }))).toISOString();
