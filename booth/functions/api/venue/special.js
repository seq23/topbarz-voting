// POST /api/venue/special { booth, name, starts, ends, price_cents }: a price for a dated stretch, in the bar's own time.
// POST /api/venue/special { stop: <id> }: switches one off (the row is kept).
import { json, newId } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { booths, insertSpecial, stopSpecial } from "../../_lib/venue/db.js";
import { overlapWarning } from "../../_lib/venue/overlap.js";
import { note, refuse, venuePost } from "../../_lib/venue/route.js";
import { ID, MAX_SPECIALS, readSpecial } from "../../_lib/venue/rules.js";

export const onRequest = methods({
  POST: venuePost(async ({ env, body, venue, now }, session) => {
    if (body.stop !== undefined) {
      const id = String(body.stop);
      if (!ID.test(id) || !(await stopSpecial(env, session, id, now.toISOString()))) return refuse("not_found", 404, "That special was not found.");
      await note(env, session, "special_stopped", id, null);
      return json({ ok: true });
    }
    const wanted = readSpecial(body, venue, now);
    if (wanted.error) return refuse(wanted.error, 400, wanted.message);
    const booth = (await booths(env, session)).find((b) => b.slug === String(body.booth || ""));
    if (!booth) return refuse("unknown_booth", 404, "That booth was not found.");
    const id = newId("spc");
    if (!(await insertSpecial(env, session, { id, slug: booth.slug, ...wanted.value, by: session.account_id, now: now.toISOString(), max: MAX_SPECIALS }))) return refuse("too_many", 409, `A booth can have ${MAX_SPECIALS} specials coming up. Stop one first.`);
    await note(env, session, "special_added", id, { booth: booth.slug, ...wanted.value });
    return json({ ok: true, id, warning: await overlapWarning(env, session, venue, booth.id, { id, ...wanted.value }, now) });
  }),
});
