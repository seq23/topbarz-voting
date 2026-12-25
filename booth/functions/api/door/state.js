// GET /api/door/state?booth=<slug>: everything the door screen shows, asked every 2 seconds. Past the gate only (the booth's iPad).
import { makePass } from "../../_lib/core/auth.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { doorBooth, liveContest } from "../../_lib/door/db.js";
import { boothHealth, doorShut, settleBooth, wrappingUp } from "../../_lib/door/line.js";
import { payBooth } from "../../_lib/pay/db.js";
import { SLUG, turnPrice } from "../../_lib/pay/quote.js";
import { paymentsMode } from "../../_lib/pay/stripe.js";
import { screenLook } from "../../_lib/venue/look.js";

const BUCKET_MS = 15 * 60000; // the QR changes every 15 minutes, not every poll; each one still opens the page for 1 h 45 min or more

async function get({ request, env }) {
  const url = new URL(request.url);
  const slug = url.searchParams.get("booth") || "";
  const booth = SLUG.test(slug) ? await doorBooth(env, slug) : null;
  if (!booth) return json({ ok: false, error: "unknown_booth" }, 404);
  const now = new Date();
  const line = await settleBooth(env, booth, now);
  const health = await boothHealth(env, booth, now);
  const pass = await makePass(env, { b: booth.slug }, new Date(Math.floor(now.getTime() / BUCKET_MS) * BUCKET_MS));
  const state = line.inside ? "occupied" : health.state === "down" ? "down" : (await wrappingUp(env, booth, now)) ? "finishing" : "idle";
  const contest = await liveContest(env, booth.venue_id, now.toISOString(), booth.id);
  return json({
    ok: true, state, inside: line.inside ? line.inside.state : null, waiting: line.waiting.length,
    booth: { slug: booth.slug, name: booth.name, venue_name: booth.venue_name, device_mode: booth.device_mode },
    price_cents: (await turnPrice(env, await payBooth(env, booth.slug), now, contest)).price_cents, sales_paused: booth.sales_paused === 1, shut: await doorShut(env, booth, now),
    health: { state: health.state, reason: health.reason }, payments: paymentsMode(env), contest: contest || null, look: await screenLook(env, booth.venue_id, `/api/door/logo?booth=${booth.slug}`, contest), pay_url: `${url.origin}/pay/${booth.slug}?pass=${pass}`,
  });
}

export const onRequest = methods({ GET: get });
