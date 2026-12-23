// GET /api/session/takes/audio?session=&take=: a finished take of the session under way, for the booth's own playback after a refresh.
// Once the session is over the booth can no longer hear it: the next customer never can.
import { json } from "../../../_lib/core/http.js";
import { methods } from "../../../_lib/core/router.js";
import { serveAudio } from "../../../_lib/session/audio.js";
import { takeById } from "../../../_lib/session/db.js";
import { findSession } from "../../../_lib/session/load.js";
import { ID } from "../../../_lib/session/rules.js";

async function get({ request, env }) {
  const q = new URL(request.url).searchParams;
  const session = await findSession(env, q.get("session"));
  const take = session && !session.ended_at && ID.test(q.get("take") || "") ? await takeById(env, q.get("take"), session.id) : null;
  if (!take?.mix_key) return json({ ok: false, error: "not_found" }, 404);
  return serveAudio(env, request, take.mix_key);
}

export const onRequest = methods({ GET: get });
