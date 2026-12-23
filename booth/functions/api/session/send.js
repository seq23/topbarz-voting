// POST /api/session/send { session }: SEND IT TO ME. status "accepted" is the only answer that may be shown as "sent".
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { songBySession } from "../../_lib/session/db.js";
import { deliverSong } from "../../_lib/session/deliver.js";
import { loadSession, refuse } from "../../_lib/session/load.js";

async function post(context) {
  const found = await loadSession(context);
  if (found.response) return found.response;
  const song = await songBySession(context.env, found.session.id);
  if (!song) return refuse("no_song", 409, "Pick your song first.");
  const status = await deliverSong(context.env, { song, session: found.session, origin: new URL(context.request.url).origin });
  return json({ ok: true, status, sent: status === "accepted" });
}

export const onRequest = methods({ POST: post });
