// POST /api/venue/promo { code, price_cents, max_uses, ends }: a code a bar hands to its own customers.
// POST /api/venue/promo { stop: <code> }: switches it off (the row is kept, and anyone who paid with it keeps what they paid for).
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { insertPromo, promoCount, stopPromo } from "../../_lib/venue/db.js";
import { note, refuse, venuePost } from "../../_lib/venue/route.js";
import { MAX_PROMOS, readPromo } from "../../_lib/venue/rules.js";

export const onRequest = methods({
  POST: venuePost(async ({ env, body, venue, now }, session) => {
    if (body.stop !== undefined) {
      const code = String(body.stop).toUpperCase();
      if (!(await stopPromo(env, session, code, now.toISOString()))) return refuse("not_found", 404, "That code was not found.");
      await note(env, session, "promo_stopped", code, null);
      return json({ ok: true });
    }
    const wanted = readPromo(body, venue, now);
    if (wanted.error) return refuse(wanted.error, 400, wanted.message);
    if ((await promoCount(env, session, now.toISOString())) >= MAX_PROMOS) return refuse("too_many", 409, `You can have ${MAX_PROMOS} codes at once. Stop one first.`);
    if (!(await insertPromo(env, session, { ...wanted.value, by: session.account_id, now: now.toISOString() }))) return refuse("code_taken", 409, "That code is taken. Pick another.");
    await note(env, session, "promo_added", wanted.value.code, wanted.value);
    return json({ ok: true, code: wanted.value.code });
  }),
});
