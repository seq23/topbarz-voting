// GET /s/<song id>/audio (?download=1): the finished song, for whoever holds its link.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { serveAudio } from "../../_lib/session/audio.js";
import { songById } from "../../_lib/session/db.js";
import { SONG_ID } from "../../_lib/session/rules.js";

const fileName = (title) => `${String(title || "song").normalize("NFKD").replace(/[^A-Za-z0-9 _-]/g, "").trim().replace(/\s+/g, "-").slice(0, 50) || "song"}-top-barz.wav`;

async function get({ request, env, params }) {
  const song = SONG_ID.test(String(params.id || "")) ? await songById(env, params.id) : null;
  if (!song?.mix_key) return json({ ok: false, error: "not_found" }, 404);
  return serveAudio(env, request, song.mix_key, new URL(request.url).searchParams.get("download") ? fileName(song.title) : null);
}

export const onRequest = methods({ GET: get });
