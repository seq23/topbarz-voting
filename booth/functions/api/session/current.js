// GET /api/session/current?booth=<slug>: who is inside and where they are, so a refresh picks up exactly where it was (and never
// gives an attempt back). phase: none | door_opened | active.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { requireIntSetting } from "../../_lib/core/settings.js";
import { doorBooth, liveContest } from "../../_lib/door/db.js";
import { scopeOf, settleBooth } from "../../_lib/door/line.js";
import { SLUG } from "../../_lib/pay/quote.js";
import { insideNow, sessionTakes, songBySession, venueBeats } from "../../_lib/session/db.js";
import { maskEmail } from "../../_lib/session/rules.js";

async function get({ request, env }) {
  const slug = new URL(request.url).searchParams.get("booth") || "";
  const booth = SLUG.test(slug) ? await doorBooth(env, slug) : null;
  if (!booth) return json({ ok: false, error: "unknown_booth" }, 404);
  const now = new Date();
  await settleBooth(env, booth, now);
  const inside = await insideNow(env, booth.id);
  if (!inside) return json({ ok: true, phase: "none" });
  const scope = scopeOf(booth);
  const int = (key) => requireIntSetting(env, key, scope);
  const takes = inside.session_id ? await sessionTakes(env, inside.session_id) : [];
  const song = inside.session_id ? await songBySession(env, inside.session_id) : null;
  return json({
    ok: true, phase: inside.code_state, session: inside.session_id, name: inside.customer_name, email: maskEmail(inside.customer_email), venue_name: booth.venue_name,
    beat_id: inside.beat_id || null, beats: (await venueBeats(env, booth.venue_id)).map((b) => ({ id: b.id, name: b.name, genre: b.genre, bpm: b.bpm, has_file: Boolean(b.file_key), featured: Boolean(b.featured) })),
    takes: takes.map((t) => ({ id: t.id, attempt_no: t.attempt_no, state: t.state, has_mix: Boolean(t.mix_key) })), song: song ? { title: song.title, take_id: song.take_id } : null,
    contest: await liveContest(env, booth.venue_id, now.toISOString(), booth.id) || null,
    limits: {
      total_attempts: inside.total_attempts || (await int("total_attempts")), recording_seconds: await int("recording_seconds"), countdown_seconds: await int("countdown_seconds"),
      reset_seconds: await int("reset_seconds"), calibration_ms: await int("calibration_ms"),
    },
  });
}

export const onRequest = methods({ GET: get });
