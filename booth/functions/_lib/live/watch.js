// The money checks. The payment check opens a real Stripe page for each real bar on sale, looks at what Stripe made and closes it:
// nobody is charged and nothing is written to the books, so it is in no total. The clock also reads Stripe's own list of paid pages
// for any with no order (booked or refunded), tells the owner when 70% of the day's mail is used,
// and once a day compares every live order with Stripe. A check that could not look answers no, never yes.
import { isLive } from "../core/guard.js";
import { acceptedEmailsSince } from "../core/db.js";
import { LIVE_DAILY_EMAIL_CAP, LIVE_WARN_AT, sendMail } from "../core/mail.js";
import { bookPaidPage, giveBack, pageMatches, saleSplit } from "../pay/fulfil.js";
import { checkoutById, payBoothById, venueStripeAccount } from "../pay/db.js";
import { quote } from "../pay/quote.js";
import { createCheckoutSession, expireCheckoutSession, stripeRequest } from "../pay/stripe.js";
import { bookedPages, liveOrders, ownerEmails, readJson, venueBoothId, venuesOnSale, writeMeta } from "./db.js";
import { stopSales } from "./gate.js";

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

async function checkVenue(env, venue, now, origin) {
  const booth = await payBoothById(env, await venueBoothId(env, venue.id));
  if (!booth) return "no booth";
  const price = await quote(env, booth, now);
  if (!(price?.price_cents > 0)) return "no price";
  const destination = await venueStripeAccount(env, venue.id);
  if (isLive(env) && !destination) return "the bar cannot receive money yet";
  const { net } = await saleSplit(env, { price_cents: price.price_cents }, booth, true);
  const checkout = { id: `check_${venue.id}_${now.getTime()}`, price_cents: price.price_cents, customer_email: "check@booth.invalid", expires_at: new Date(now.getTime() + 31 * MINUTE).toISOString() };
  const transfer = destination && net.venue_cents > 0 ? { destination, amount: net.venue_cents } : null;
  const made = await createCheckoutSession(env, { checkout, venueName: booth.venue_name, origin, slug: booth.slug, here: false, transfer });
  const seen = await stripeRequest(env, "GET", `/v1/checkout/sessions/${encodeURIComponent(made.id)}`);
  // Closed first, whatever the look says: a check never leaves a page that can take money.
  if (!(await expireCheckoutSession(env, made.id))) return "the check's payment page could not be closed";
  if (!seen.ok) return "Stripe did not show the page";
  if (seen.body.amount_total !== price.price_cents || seen.body.currency !== "usd") return "Stripe has a different amount";
  return seen.body.livemode === isLive(env) ? null : "Stripe made the page in the other mode";
}

// { ran, ok, livemode, detail }. Two live failures in a row stop sales.
export async function paymentCheck(env, { now = new Date(), origin }) {
  if (!env.STRIPE_SECRET_KEY) return { ran: false, ok: false, livemode: false, detail: "No Stripe key, so there is nothing to check." };
  const problems = [];
  try {
    const venues = await venuesOnSale(env, now.toISOString());
    if (!venues.length) problems.push("no real bar is on sale");
    for (const venue of venues) {
      const problem = await checkVenue(env, venue, now, origin).catch(() => "Stripe refused the page or did not answer");
      if (problem) problems.push(`${venue.name}: ${problem}`);
    }
  } catch {
    problems.push("the records could not be read");
  }
  const before = (await readJson(env, "live_health")) || {};
  const ok = problems.length === 0;
  const record = { at: now.toISOString(), ok, livemode: isLive(env), detail: problems.join("; "), fails: ok ? 0 : (before.fails || 0) + 1 };
  await writeMeta(env, "live_health", JSON.stringify(record));
  if (isLive(env) && record.fails >= 2) await stopSales(env, "the payment check failed twice in a row", now);
  return { ran: true, ok, livemode: record.livemode, detail: record.detail };
}

// A paid page with no order after 10 minutes stops sales, then becomes the order it paid for, or its money back when it cannot be
// one. false = it could be neither yet.
async function settle(env, s, booked, now) {
  if (s.payment_status !== "paid" || !s.metadata?.checkout_id || booked.has(s.id) || s.payment_intent?.latest_charge?.refunded === true) return true;
  const checkout = await checkoutById(env, String(s.metadata.checkout_id));
  if (!checkout || checkout.stripe_session_id !== s.id) return true;
  await stopSales(env, "a paid session has no booth order", now);
  try {
    if (!pageMatches(s, checkout)) return await giveBack(env, s);
    const r = await bookPaidPage(env, s, checkout, { payment_kind: "stripe_test", now });
    return r.refunded !== false;
  } catch {
    return false;
  }
}

// Stripe's own list of finished pages from the last two days, so a page paid after the guest gave up, or whose checkout moved to
// another page, is still found. true = every page was looked at and dealt with.
async function lookForUnbooked(env, now) {
  const since = now.getTime() - 2 * DAY;
  const booked = await bookedPages(env, new Date(since - DAY).toISOString());
  const query = `status=complete&limit=100&created[gte]=${Math.floor(since / 1000)}&created[lte]=${Math.floor((now.getTime() - 10 * MINUTE) / 1000)}&expand[]=data.payment_intent.latest_charge`;
  let after = "";
  let done = true;
  for (let page = 0; page < 20; page += 1) {
    const r = await stripeRequest(env, "GET", `/v1/checkout/sessions?${query}${after}`);
    if (!r.ok || !Array.isArray(r.body.data)) return false;
    for (const s of r.body.data) done = (await settle(env, s, booked, now)) && done;
    if (!r.body.has_more) return done;
    after = `&starting_after=${encodeURIComponent(r.body.data.at(-1).id)}`;
  }
  return false; // more pages than one run reads is not a yes
}

// Once a day, to the owner, while there is still room to act. Marked only when a message was accepted, so a failed one is retried.
async function warnAboutMail(env, now) {
  const day = now.toISOString().slice(0, 10);
  const used = await acceptedEmailsSince(env, `${day}T00:00:00.000Z`);
  if (used.total < LIVE_WARN_AT || (await readJson(env, "live_mail_warned"))?.day === day) return;
  let told = false;
  for (const to of await ownerEmails(env)) {
    const sent = await sendMail(env, {
      kind: "staff", to, is_sample: 0, now, subject: "Booth email: 70% of today's limit is used",
      text: `${used.total} of ${LIVE_DAILY_EMAIL_CAP} emails have been used today. Songs still have room held for them; turn and code emails stop first. The count starts again at midnight UTC.`,
    });
    told = told || sent.status === "accepted";
  }
  if (told) await writeMeta(env, "live_mail_warned", JSON.stringify({ day }));
}

// null = the books and Stripe agree. "unread" = Stripe did not answer. Anything else is what differs.
async function differs(env, order) {
  const r = await stripeRequest(env, "GET", `/v1/payment_intents/${encodeURIComponent(order.stripe_payment_intent)}?expand[]=latest_charge`);
  const charge = r.body?.latest_charge;
  if (!r.ok || !charge) return "unread";
  if (charge.disputed) return null; // counted by the dispute rule, not here
  if (r.body.livemode !== true) return "not a live payment";
  if (charge.amount_captured - charge.amount_refunded !== order.booked_cents) return "a different amount";
  if (order.venue_cents > 0 && charge.transfer_data?.amount !== order.venue_cents) return "a different share for the bar";
  return null;
}

async function compare(env, now) {
  const last = await readJson(env, "live_compare");
  if (last && now.getTime() - Date.parse(last.at) < DAY) return true;
  let read = true;
  for (const order of await liveOrders(env, new Date(now.getTime() - 2 * DAY).toISOString())) {
    const found = await differs(env, order);
    if (found === "unread") read = false;
    else if (found) await stopSales(env, "the books and Stripe do not match", now);
  }
  if (read) await writeMeta(env, "live_compare", JSON.stringify({ at: now.toISOString() }));
  return read;
}

// The clock's part, live only. false = something could not be looked at: the run is recorded as failed and nothing sells until a
// later run can look.
export async function watch(env, { now = new Date(), origin }) {
  if (!isLive(env)) return true;
  const unbooked = await lookForUnbooked(env, now);
  const compared = await compare(env, now);
  const health = await readJson(env, "live_health");
  const age = health ? now.getTime() - Date.parse(health.at) : Infinity;
  // Daily; a failure is tried again after an hour, which is how two in a row are found.
  if (age >= DAY || (!health.ok && age >= HOUR)) await paymentCheck(env, { now, origin });
  await warnAboutMail(env, now); // last: a mail problem never keeps the money checks from running
  return unbooked && compared;
}
