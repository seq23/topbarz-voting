// POST /api/session/song { session, take, title }: KEEP IT. Makes the song (private, with a 32-byte id) and answers its link.
import { recordEvent } from "../../_lib/core/events.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { saveSong, songBySession, takeById } from "../../_lib/session/db.js";
import { songLink } from "../../_lib/session/deliver.js";
import { loadSession, refuse } from "../../_lib/session/load.js";
import { ID, cleanTitle, newSongId } from "../../_lib/session/rules.js";

async function post(context) {
  const { env, request } = context;
  const found = await loadSession(context);
  if (found.response) return found.response;
  const { session, body } = found;
  if (session.ended_at) return refuse("session_over", 409, "This session is over.");
  const title = cleanTitle(body.title);
  if (!title) return refuse("title", 400, "Give your song a name.");
  const take = ID.test(String(body.take || "")) ? await takeById(env, String(body.take), session.id) : null;
  if (!take) return refuse("unknown_take", 404, "Pick one of your takes.");
  const before = await songBySession(env, session.id);
  const now = new Date();
  const song = await saveSong(env, { id: newSongId(), session, take_id: take.id, title, now: now.toISOString() });
  if (!before) await recordEvent(env, { venue_id: session.venue_id, booth_id: session.booth_id, type: "song_finished", detail: { session_id: session.id, name: session.customer_name, title }, is_sample: session.is_sample, now: now.toISOString() });
  return json({ ok: true, song: song.id, title: song.title, url: (await songLink(env, song, new URL(request.url).origin, now)).url });
}

export const onRequest = methods({ POST: post });
