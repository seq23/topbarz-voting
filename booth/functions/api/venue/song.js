// GET /api/venue/song?take=<id>&view=: plays a song from this bar that its singer made public. A private song is a plain 404.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { serveAudio } from "../../_lib/session/audio.js";
import { publicSongKey } from "../../_lib/venue/db.js";
import { sampleOf, venueGet } from "../../_lib/venue/route.js";
import { ID } from "../../_lib/venue/rules.js";

export const onRequest = methods({
  GET: venueGet(async ({ request, env }, session) => {
    const take = new URL(request.url).searchParams.get("take") || "";
    const row = ID.test(take) ? await publicSongKey(env, session, sampleOf(request.url), take) : null;
    return row ? serveAudio(env, request, row.mix_key) : json({ ok: false, error: "not_found" }, 404);
  }),
});
