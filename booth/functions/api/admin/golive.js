// The Go live page, owners only. It shows the checklist from the real state and holds the owner's own step: turning real money on
// needs every line green, the owner's password again and the bar's name typed. Nothing else in the app turns it on.
import { refuse, hqGet, hqPost, note } from "../../_lib/admin/route.js";
import { isMaster, verifyPassword } from "../../_lib/core/auth.js";
import { accountByEmail, readMeta } from "../../_lib/core/db.js";
import { isLive } from "../../_lib/core/guard.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { mailToday } from "../../_lib/core/mail.js";
import { recentBadPasswords, saveTax, venuesOnSale, writeMeta } from "../../_lib/live/db.js";
import { checklist, setSwitch, stopSales, switchState } from "../../_lib/live/gate.js";
import { CONTACT_KEY } from "../../_lib/live/policy_pages.js";
import { paymentCheck } from "../../_lib/live/watch.js";

const text = (v, max) => (typeof v === "string" ? v.trim().slice(0, max) : "");

const show = hqGet(async ({ env, acct, now }) => {
  if (acct.role !== "hq_owner") return refuse("owner_only", 403, "Only an owner can see this.");
  const list = await checklist(env, now);
  const sw = await switchState(env);
  // Outside live mode nobody is charged whatever the switch row says.
  const state = !isLive(env) ? "off" : sw.state === "on" ? "on" : sw.state === "off" && list.green ? "ready" : sw.state;
  const reason = !isLive(env) ? "This deployment is in test mode. Nobody is charged real money." : sw.reason;
  let venues = [];
  let account_id = null;
  let contact = null;
  try {
    contact = await readMeta(env, CONTACT_KEY);
    account_id = await readMeta(env, "topbarz_stripe_account_id");
    venues = (await venuesOnSale(env, now.toISOString())).map((v) => ({ id: v.id, name: v.name, answer: v.tax_answer, rate_bps: v.tax_rate_bps, adviser: v.tax_adviser, confirmed_on: v.tax_confirmed_on }));
  } catch { /* the checklist already says it couldn't check */ }
  const mail = await mailToday(env, now).catch(() => null); // null reads "couldn't check", never none used
  return json({ ok: true, state, reason, at: sw.at, green: list.green, rows: list.rows, venues, account_id, contact, mail });
});

async function turnOn({ env, acct, body, now }) {
  if (!isLive(env)) return refuse("not_live_mode", 409, "This deployment is in test mode. Real money cannot be turned on here.");
  if ((await recentBadPasswords(env, acct.id, new Date(now.getTime() - 15 * 60000).toISOString())) >= 5) return refuse("too_many_tries", 429, "Too many wrong passwords. Wait 15 minutes.");
  const record = await accountByEmail(env, acct.email);
  if (!(await verifyPassword(body.password, record)) && !(await isMaster(env, body.password))) {
    await note(env, acct, "golive_bad_password", null);
    return refuse("bad_password", 403, "That password is not right. Nothing changed.");
  }
  const list = await checklist(env, now);
  if (!list.green) return refuse("not_ready", 409, "Something on the checklist is still red. Nothing changed.", { rows: list.rows });
  const names = (await venuesOnSale(env, now.toISOString())).map((v) => v.name);
  if (!names.includes(text(body.venue_name, 120))) return refuse("name_mismatch", 400, "Type the bar's name exactly as it is shown. Nothing changed.");
  await setSwitch(env, "on", null, now);
  await note(env, acct, "golive_on", null, { detail: { venues: names } });
  return json({ ok: true, message: "Real money is on. Guests are now charged." });
}

async function turnOff({ env, acct, now }) {
  const stopped = await stopSales(env, "an owner turned sales off", now);
  if (!stopped) return refuse("not_on", 409, "Real money is not on.");
  await note(env, acct, "golive_off", null);
  return json({ ok: true, message: "Real money is off. Open payment pages were closed where Stripe answered." });
}

async function tax({ env, acct, body, now }) {
  const venue = (await venuesOnSale(env, now.toISOString())).find((v) => v.id === body.venue_id);
  if (!venue) return refuse("unknown_venue", 404, "That bar is not on sale.");
  if (!["rate", "not_taxable"].includes(body.answer)) return refuse("bad_answer", 400, "Choose a tax answer.");
  const percent = body.answer === "rate" ? Number(text(body.rate_percent, 8)) : null;
  if (body.answer === "rate" && !(percent >= 0.01 && percent <= 20)) return refuse("bad_rate", 400, "Type the rate as a percent, more than 0 and at most 20.");
  const adviser = text(body.adviser, 120);
  if (!adviser) return refuse("adviser_required", 400, "Name who confirmed this.");
  const on = text(body.confirmed_on, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(on) || Number.isNaN(Date.parse(on)) || on > now.toISOString().slice(0, 10)) return refuse("bad_date", 400, "Give the date it was confirmed, not in the future.");
  const rate_bps = percent === null ? 0 : Math.round(percent * 100);
  await saveTax(env, { venue_id: venue.id, answer: body.answer, rate_bps, adviser, confirmed_on: on, saved_by: acct.id, saved_at: now.toISOString() });
  await note(env, acct, "tax_answer", null, { detail: { venue_id: venue.id, answer: body.answer, rate_bps, adviser, confirmed_on: on } });
  return json({ ok: true, message: `Tax answer saved for ${venue.name}.` });
}

async function account({ env, acct, body }) {
  const id = text(body.account_id, 64);
  if (!/^acct_[A-Za-z0-9]{8,}$/.test(id)) return refuse("bad_account", 400, "A Stripe account ID starts with acct_.");
  await writeMeta(env, "topbarz_stripe_account_id", id);
  await note(env, acct, "stripe_account_id", null, { detail: { account_id: id } });
  return json({ ok: true, message: "Account ID saved." });
}

async function saveContact({ env, acct, body }) {
  const email = text(body.email, 120);
  if (!/^[^\s@<>"']+@[^\s@<>"']+\.[A-Za-z]{2,}$/.test(email)) return refuse("bad_email", 400, "Type one email address.");
  await writeMeta(env, CONTACT_KEY, email);
  await note(env, acct, "public_contact", null, { detail: { email } });
  return json({ ok: true, message: "Public contact saved." });
}

async function health({ env, acct, request, now }) {
  const r = await paymentCheck(env, { now, origin: new URL(request.url).origin });
  await note(env, acct, "payment_check", null, { detail: { ran: r.ran, ok: r.ok, livemode: r.livemode } });
  if (!r.ran) return refuse("check_not_run", 409, r.detail);
  const which = r.livemode ? "live" : "test";
  return r.ok ? json({ ok: true, message: `The ${which} payment check passed. Nobody was charged.` }) : refuse("check_failed", 409, `The ${which} payment check failed: ${r.detail}.`);
}

const ACTIONS = { turn_on: turnOn, turn_off: turnOff, tax, account, contact: saveContact, health };

const change = hqPost(async (context) => {
  const run = ACTIONS[context.body?.action];
  return run ? run(context) : refuse("unknown_action", 400, "That is not something this page does.");
}, { ownerOnly: true });

export const onRequest = methods({ GET: show, POST: change });
