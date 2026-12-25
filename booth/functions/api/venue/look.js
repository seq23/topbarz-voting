// POST /api/venue/look { name, accent, remove_logo }: the bar's name and accent colour on its guest screens. Owner only.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { lookRow, saveLogo, saveLook } from "../../_lib/venue/db.js";
import { HEX, readAccent } from "../../_lib/venue/look.js";
import { note, refuse, venuePost } from "../../_lib/venue/route.js";
import { cleanText } from "../../_lib/venue/rules.js";

export const onRequest = methods({
  POST: venuePost(async ({ env, body }, session) => {
    const name = cleanText(body.name);
    if (!name || name.length > 40) return refuse("bad_name", 400, "Give the bar's name, in 40 letters or fewer.");
    const accent = body.accent ? String(body.accent) : null;
    if (accent && !HEX.test(accent)) return refuse("bad_colour", 400, "That colour was not understood.");
    await saveLook(env, session, { name, accent });
    if (body.remove_logo === true) {
      const old = (await lookRow(env, session.venue_id))?.logo_key;
      await saveLogo(env, session, null);
      if (old) await env.MEDIA.delete(old);
    }
    await note(env, session, "look_saved", session.venue_id, { name, accent });
    return json({ ok: true, accent_used: Boolean(readAccent(accent)) });
  }, { ownerOnly: true }),
});
