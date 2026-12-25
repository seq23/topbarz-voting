// Real money has two locks. The guard (core/guard.js) says whether this deployment is in live mode at all. This file says whether
// a live booth may SELL right now: the owner's switch is on and everything on the go-live checklist that can change is still true.
// No row means off. Anything that cannot be read is a refusal, never a yes.
import { readMeta } from "../core/db.js";
import { isLive } from "../core/guard.js";
import { sendMail } from "../core/mail.js";
import { requireIntSetting } from "../core/settings.js";
import { expireCheckoutSession, stripeRequest } from "../pay/stripe.js";
import { boothSales, failedRefunds, openStripePages, ownerEmails, realDisputes, swapMeta, venuesOnSale, writeMeta } from "./db.js";
import { POLICY } from "./policies.js";
import { CONTACT_KEY } from "./policy_pages.js";

const MINUTE = 60000;
const DAY = 24 * 60 * MINUTE;
const CLOCK_FRESH_MS = 30 * MINUTE;
const HEALTH_FRESH_MS = 26 * 60 * MINUTE;

export const NOT_SELLING = { error: "not_selling", message: "This booth is not taking payments right now. Nothing was charged." };
export const NO_FREE_LIVE = { error: "no_free_live", message: "Free codes cannot be used for paid sessions. Nothing was charged." };

async function metaJson(env, key) {
  const raw = await readMeta(env, key);
  return raw === null || raw === undefined ? null : { raw, value: JSON.parse(raw) };
}

// { state: "off" | "on" | "stopped" | "unknown", reason, at, raw }
export async function switchState(env) {
  try {
    const row = await metaJson(env, "live_switch");
    if (!row) return { state: "off", reason: null, at: null, raw: null };
    const { state, reason = null, at = null } = row.value;
    if (!["off", "on", "stopped"].includes(state)) throw new Error("SWITCH_UNREADABLE");
    return { state, reason, at, raw: row.raw };
  } catch {
    return { state: "unknown", reason: "the switch could not be read", at: null, raw: null };
  }
}

export async function setSwitch(env, state, reason, now) {
  await writeMeta(env, "live_switch", JSON.stringify({ state, reason, at: now.toISOString() }));
}

// Does the key in place belong to the account the owner named? No answer from Stripe is not a yes.
export async function accountMatches(env) {
  try {
    const expected = await readMeta(env, "topbarz_stripe_account_id");
    if (!expected) return { ok: false, note: "No Stripe account ID is saved yet." };
    const r = await stripeRequest(env, "GET", "/v1/account");
    if (!r.ok || !r.body?.id) return { ok: false, note: "Couldn't ask Stripe which account the key belongs to." };
    return r.body.id === expected ? { ok: true, note: "The key belongs to the saved account." } : { ok: false, mismatch: true, note: "The key belongs to a different Stripe account." };
  } catch {
    return { ok: false, note: "Couldn't check the Stripe account." };
  }
}

export function venueProblems(v) {
  return [
    v.hours > 0 ? null : "no opening hours",
    v.tax_answer ? null : "no tax answer",
    Number.isInteger(v.venue_share_bps) ? null : "no share",
    v.unpriced === 0 ? null : "a booth has no price",
    v.beats > 0 ? null : "no approved beat",
    v.bank === "ready" || v.bank === "paid" ? null : "the bar cannot receive money yet",
  ].filter(Boolean);
}

// "fresh" | "failed" (it ran and something could not be checked) | "dead" (no run in 30 minutes).
const clockState = async (env, now) => {
  const row = await metaJson(env, "clock_last");
  if (!row || !(now.getTime() - Date.parse(row.value.at) <= CLOCK_FRESH_MS)) return "dead";
  return row.value.ok === true ? "fresh" : "failed";
};

const healthPassed = async (env, now) => {
  const row = await metaJson(env, "live_health");
  if (!row) return { ok: false, note: "Not run yet." };
  if (row.value.livemode !== true) return { ok: false, note: `Live check not run. The test-key check ${row.value.ok ? "passed" : `failed: ${row.value.detail}`}.` };
  if (!row.value.ok) return { ok: false, note: `Failed: ${row.value.detail}` };
  return now.getTime() - Date.parse(row.value.at) <= HEALTH_FRESH_MS ? { ok: true, note: "Passed in the last day." } : { ok: false, note: "The last pass is more than a day old." };
};

const row = (key, label, ok, note) => ({ key, label, ok: Boolean(ok), note });

// Every line of the go-live page, from the real state. green only when every line is.
export async function checklist(env, now = new Date()) {
  const rows = [
    row("mode", "This deployment is in live mode", isLive(env), isLive(env) ? "Yes." : "It is in test mode."),
    row("production", "This is the production site", env.APP_ENV === "production", env.APP_ENV === "production" ? "Yes." : "This is not production."),
    row("key", "A live Stripe key is in place", /^(?:sk|rk)_live_/.test(String(env.STRIPE_SECRET_KEY || "")), /^(?:sk|rk)_live_/.test(String(env.STRIPE_SECRET_KEY || "")) ? "Yes." : "No live key."),
    row("webhooks", "Stripe's messages are signed", env.STRIPE_WEBHOOK_SECRET && env.STRIPE_CONNECT_WEBHOOK_SECRET, env.STRIPE_WEBHOOK_SECRET && env.STRIPE_CONNECT_WEBHOOK_SECRET ? "Both secrets are set." : "A webhook secret is missing."),
    row("policies", "Terms, refunds and privacy are confirmed", !POLICY.draft, POLICY.draft ? `Version ${POLICY.version} is still a draft.` : `Version ${POLICY.version}.`),
    row("email", "Email can be sent", env.RESEND_API_KEY && env.BOOTH_EMAIL_FROM, env.RESEND_API_KEY && env.BOOTH_EMAIL_FROM ? "Set up." : "No mail service or sender address."),
  ];
  try {
    const db = await readMeta(env, "mode");
    rows.push(row("database", "The database is marked live", db === "live", db === "live" ? "Yes." : "It holds test data."));
    const contact = await readMeta(env, CONTACT_KEY);
    rows.push(row("contact", "A public contact address is saved", contact, contact || "None saved yet. Guests see it on the terms, refunds and privacy pages."));
    const account = await accountMatches(env);
    rows.push(row("account", "The key belongs to Top Barz's Stripe account", account.ok, account.note));
    const venues = await venuesOnSale(env, now.toISOString());
    if (!venues.length) rows.push(row("venues", "A real bar is on sale", false, "No real bar is on sale yet."));
    for (const v of venues) {
      const problems = venueProblems(v);
      rows.push(row(`venue:${v.id}`, `${v.name} is ready to sell`, problems.length === 0, problems.length ? `Missing: ${problems.join(", ")}.` : "Hours, tax, share, price, beats and bank are set."));
    }
    const health = await healthPassed(env, now);
    rows.push(row("health", "The payment check passed", health.ok, health.note));
    const fresh = (await clockState(env, now)) === "fresh";
    rows.push(row("clock", "The clock ran in the last 30 minutes", fresh, fresh ? "Yes." : "It has not."));
    const ceiling = await requireIntSetting(env, "live_daily_ceiling_cents", {});
    rows.push(row("ceiling", "A daily sales limit per booth is set", ceiling > 0, ceiling > 0 ? `$${(ceiling / 100).toFixed(2)} in 24 hours.` : "No limit set."));
  } catch {
    rows.push(row("read", "The records could be read", false, "Couldn't check the database. Try again."));
  }
  return { rows, green: rows.every((r) => r.ok) };
}

// Stops selling and closes every Stripe page still open. Only the caller that actually moved the switch sends the email.
export async function stopSales(env, reason, now = new Date()) {
  const current = await switchState(env);
  if (current.state !== "on") return false;
  if (!(await swapMeta(env, "live_switch", current.raw, JSON.stringify({ state: "stopped", reason, at: now.toISOString() })))) return false;
  try {
    for (const id of await openStripePages(env)) await expireCheckoutSession(env, id).catch(() => false);
  } catch { /* the switch is already off: no new page can be made */ }
  try {
    for (const to of await ownerEmails(env)) {
      await sendMail(env, { kind: "staff", to, subject: "Booth sales stopped", text: `Real-money sales are stopped. Reason: ${reason}. Turn them back on from the Go live page once it is fixed.`, is_sample: 0, now });
    }
  } catch { /* the go-live page shows the reason whether or not the email went */ }
  return true;
}

// Two disputes in 30 days (the newest after the switch went on), or a refund that failed since then, stops every booth.
async function trouble(env, since, now) {
  const disputes = await realDisputes(env, new Date(now.getTime() - 30 * DAY).toISOString());
  if (disputes.n >= 2 && disputes.newest > since) return "two card disputes in 30 days";
  if ((await failedRefunds(env, since)) > 0) return "a refund failed";
  return null;
}

// Asked at every live sale (salesStop, and again with the price when a guest pays). null = yes.
export async function saleStop(env, booth, { price_cents, now = new Date() } = {}) {
  try {
    const sw = await switchState(env);
    if (sw.state !== "on" || booth.is_sample !== 0) return NOT_SELLING;
    const why = await trouble(env, sw.at, now);
    if (why) {
      await stopSales(env, why, now);
      return NOT_SELLING;
    }
    const venue = (await venuesOnSale(env, now.toISOString())).find((v) => v.id === booth.venue_id);
    if (!venue || venueProblems(venue).length) return NOT_SELLING;
    const clock = await clockState(env, now);
    // A dead clock cannot report itself, so the sale that finds it switches sales off.
    if (clock === "dead") await stopSales(env, "the clock has not run for 30 minutes", now);
    if (clock !== "fresh") return NOT_SELLING;
    if (price_cents === undefined) return null;
    if (price_cents <= 0) return NO_FREE_LIVE;
    const ceiling = await requireIntSetting(env, "live_daily_ceiling_cents", {});
    if ((await boothSales(env, booth.id, new Date(now.getTime() - DAY).toISOString())) + price_cents > ceiling) {
      await stopSales(env, "a booth reached its daily sales limit", now);
      return NOT_SELLING;
    }
    const account = await accountMatches(env);
    if (account.mismatch) await stopSales(env, "the Stripe key belongs to another account", now);
    return account.ok ? null : NOT_SELLING;
  } catch {
    return NOT_SELLING;
  }
}
