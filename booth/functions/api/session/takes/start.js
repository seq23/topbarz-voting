// POST /api/session/takes/start { session, beat_id }: recording has begun, so an attempt is used. 409 when none are left; a refresh
// never gives one back because the count is the rows in the database.
import { recordEvent } from "../../../_lib/core/events.js";
import { json, newId } from "../../../_lib/core/http.js";
import { methods } from "../../../_lib/core/router.js";
import { beatForBooth, sessionTakes, startTake } from "../../../_lib/session/db.js";
import { loadSession, refuse } from "../../../_lib/session/load.js";

async function post(context) {
  const { env } = context;
  const found = await loadSession(context);
  if (found.response) return found.response;
  const { session, body } = found;
  if (session.ended_at) return refuse("session_over", 409, "This session is over.");
  const beat = await beatForBooth(env, session.venue_id, String(body.beat_id || ""));
  if (!beat) return refuse("unknown_beat", 400, "Pick a beat first.");
  const take_id = newId("take");
  const now = new Date().toISOString();
  if (!(await startTake(env, { take_id, session_id: session.id, beat_id: beat.id, now }))) return refuse("no_attempts_left", 409, `That was all ${session.total_attempts} attempts. Pick your favorite.`);
  const mine = (await sessionTakes(env, session.id)).find((t) => t.id === take_id);
  await recordEvent(env, { venue_id: session.venue_id, booth_id: session.booth_id, type: "take_started", detail: { session_id: session.id, attempt_no: mine.attempt_no, beat: beat.name }, is_sample: session.is_sample, now });
  return json({ ok: true, take: take_id, attempt_no: mine.attempt_no, total_attempts: session.total_attempts });
}

export const onRequest = methods({ POST: post });
