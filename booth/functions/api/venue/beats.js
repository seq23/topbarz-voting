// GET /api/venue/beats: this bar's beats, each with where it stands. POST { beat_id, active } switches one on or off at this bar;
// POST { beat_id, featured } puts one first on the booth. Nothing here can approve a beat.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { setBeatOn, setFeaturedBeat, venueBeatList } from "../../_lib/venue/db.js";
import { BEAT_MAX_BYTES, RIGHTS_STATEMENT } from "../../_lib/venue/beats.js";
import { note, refuse, venueGet, venuePost } from "../../_lib/venue/route.js";

const view = (b) => ({
  id: b.id, name: b.name, genre: b.genre, bpm: b.bpm, has_file: Boolean(b.has_file), own: Boolean(b.own),
  // No rights record reads as waiting: the booth never plays it either.
  status: b.status || "waiting", reason: b.status === "refused" || b.status === "taken_down" ? b.reason : null,
  on: Boolean(b.on_booth), featured: Boolean(b.featured && b.on_booth && b.status === "approved"),
});

export const onRequest = methods({
  GET: venueGet(async ({ env }, session) => json({ ok: true, beats: (await venueBeatList(env, session)).map(view), statement: RIGHTS_STATEMENT, max_bytes: BEAT_MAX_BYTES, can_upload: session.role === "venue_owner" })),
  POST: venuePost(async ({ env, body }, session) => {
    const id = String(body.beat_id || "");
    if (typeof body.active === "boolean") {
      if (!(await setBeatOn(env, session, id, body.active))) return refuse("unknown_beat", 404, "That beat is not on your list.");
      await note(env, session, "beat_switched", id, { on: body.active });
    } else if (typeof body.featured === "boolean") {
      if (!(await setFeaturedBeat(env, session, body.featured ? id : null))) return refuse("not_on", 409, "Only an approved beat that is switched on can go first.");
      await note(env, session, "beat_featured", id, { featured: body.featured });
    } else return refuse("nothing_to_do", 400, "Choose what to change.");
    return json({ ok: true });
  }),
});
