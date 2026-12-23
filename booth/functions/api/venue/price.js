// POST /api/venue/price { booth, price_cents }: the new base price, from now. A pay page already open keeps the price it showed.
import { json, newId } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { insertPrice } from "../../_lib/venue/db.js";
import { note, refuse, venuePost } from "../../_lib/venue/route.js";
import { SLUG, readPrice } from "../../_lib/venue/rules.js";

export const onRequest = methods({
  POST: venuePost(async ({ env, body, venue, now }, session) => {
    const price = readPrice(body.price_cents, venue);
    if (price.error) return refuse(price.error, 400, price.message);
    const slug = String(body.booth || "");
    if (!SLUG.test(slug) || !(await insertPrice(env, session, { id: newId("prc"), slug, price_cents: price.value, by: session.account_id, now: now.toISOString() }))) return refuse("unknown_booth", 404, "That booth was not found.");
    await note(env, session, "price_changed", slug, { price_cents: price.value });
    return json({ ok: true, price_cents: price.value });
  }),
});
