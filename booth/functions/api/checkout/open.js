// POST /api/checkout/open { booth }: the pay page opened. The price is locked in a checkouts row now; nothing is charged.
import { requirePassBooth } from "../../_lib/core/auth.js";
import { json, newId, randomToken, readJson } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { requireIntSetting } from "../../_lib/core/settings.js";
import { brandPaysFor, liveContest } from "../../_lib/door/db.js";
import { room, salesStop, scopeOf, settleBooth, waitMinutes } from "../../_lib/door/line.js";
import { PRIVACY_LINE, consentView } from "../../_lib/pay/consents.js";
import { checkoutById, insertCheckout, lineFull, payBooth, releaseCheckout } from "../../_lib/pay/db.js";
import { SLUG, checkoutView, quote } from "../../_lib/pay/quote.js";
import { expireCheckoutSession, paymentsMode } from "../../_lib/pay/stripe.js";
import { screenLook } from "../../_lib/venue/look.js";

// The guest left a payment page and came back: the place it held is theirs to give up, once no money can arrive through it.
async function giveUp(env, booth, id, now) {
  const old = await checkoutById(env, id);
  if (!old || old.booth_id !== booth.id || old.state !== "open") return;
  if (old.stripe_session_id && !(await expireCheckoutSession(env, old.stripe_session_id))) return;
  await releaseCheckout(env, old.id, now.toISOString());
}

async function post({ request, env, data }) {
  const body = await readJson(request);
  if (body.error) return json({ ok: false, error: body.error }, body.error === "too_large" ? 413 : 400);
  const slug = String(body.value.booth || "");
  const release = String(body.value.release || "");
  const wrong = requirePassBooth(data, slug);
  if (wrong) return json({ ok: false, error: wrong.stop, message: "This link is for another booth." }, wrong.status);
  const booth = SLUG.test(slug) ? await payBooth(env, slug) : null;
  if (!booth) return json({ ok: false, error: "unknown_booth", message: "This booth was not found." }, 404);
  const now = new Date();
  const stop = await salesStop(env, booth, now);
  if (stop) return json({ ok: false, ...stop, venue_name: booth.venue_name }, 409);

  const scope = scopeOf(booth);
  const line = await settleBooth(env, booth, now);
  if (release) await giveUp(env, booth, release, now);
  const space = await room(env, booth, now);
  if (space.stop) return json({ ok: false, ...space.stop, venue_name: booth.venue_name }, 409);
  if (await lineFull(env, booth.id, { line_max: space.max, now: now.toISOString() })) return json({ ok: false, ...space.full, venue_name: booth.venue_name }, 409);
  const contest = await liveContest(env, booth.venue_id, now.toISOString(), booth.id);
  // A live brand challenge whose brand pays for sessions makes this session free to the person; the sponsorship line is written when the order is.
  const sponsor = contest?.kind === "brand" ? await brandPaysFor(env, contest.id) : null;
  const price = sponsor ? { price_cents: 0, source: "brand" } : await quote(env, booth, now);
  const minutes = await requireIntSetting(env, "checkout_minutes", scope);
  const checkout = {
    id: randomToken(32), booth_id: booth.id, venue_id: booth.venue_id, order_id: newId("ord"), code_id: newId("code"),
    price_cents: price.price_cents, price_source: price.source, campaign_id: sponsor?.id ?? null, state: "open", is_sample: 0, // a person at a booth is live test data, never sample data
    created_at: now.toISOString(), expires_at: new Date(now.getTime() + minutes * 60000).toISOString(),
  };
  await insertCheckout(env, checkout);
  const ahead = line.waiting.length + (line.inside ? 1 : 0);
  return json({
    ok: true, checkout: checkoutView(checkout), booth: { slug: booth.slug, name: booth.name, venue_name: booth.venue_name }, look: await screenLook(env, booth.venue_id, `/api/checkout/logo?booth=${booth.slug}`, contest),
    recording_seconds: await requireIntSetting(env, "recording_seconds", scope), total_attempts: await requireIntSetting(env, "total_attempts", scope),
    people_ahead: ahead, wait_minutes: await waitMinutes(env, booth, ahead), payments: paymentsMode(env), consents: consentView(), privacy: PRIVACY_LINE, contest: contest || null,
  });
}

export const onRequest = methods({ POST: post });
