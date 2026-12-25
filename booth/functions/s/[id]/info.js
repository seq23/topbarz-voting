// GET /s/<song id>/info: what the song page shows. First name only; never an email.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { songById } from "../../_lib/session/db.js";
import { SONG_ID } from "../../_lib/session/rules.js";
import { lookOf } from "../../_lib/venue/look.js";

async function get({ env, params }) {
  const song = SONG_ID.test(String(params.id || "")) ? await songById(env, params.id) : null;
  if (!song) return json({ ok: false, error: "not_found" }, 404);
  return json({ ok: true, title: song.title, name: song.display_name, venue_name: song.venue_name, ready: Boolean(song.mix_key), duration_ms: song.duration_ms, created_at: song.created_at, visibility: song.visibility, look: await lookOf(env, song.venue_id, `/s/${song.id}/logo`) });
}

export const onRequest = methods({ GET: get });
