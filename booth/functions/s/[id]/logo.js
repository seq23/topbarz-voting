// GET /s/<song id>/logo: the bar's logo on a song's own page.
import { methods } from "../../_lib/core/router.js";
import { songById } from "../../_lib/session/db.js";
import { SONG_ID } from "../../_lib/session/rules.js";
import { logoResponse } from "../../_lib/venue/look.js";

export const onRequest = methods({
  GET: async ({ env, params }) => {
    const song = SONG_ID.test(String(params.id || "")) ? await songById(env, params.id) : null;
    return logoResponse(env, song?.venue_id);
  },
});
