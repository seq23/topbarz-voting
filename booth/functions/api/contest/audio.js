// GET /api/contest/audio?contest=<id>&entry=<id>: a contest song, for someone holding the contest's pass. Only a song its singer
// entered (and so made public) plays here, and only inside its own contest. `featured=1` plays the bar's featured song, if it still has one.
import { requirePassContest } from "../../_lib/core/auth.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { contestById, entryOfContest, featuredSong, songKeyOfEntry } from "../../_lib/contest/db.js";
import { CONTEST_ID } from "../../_lib/contest/tally.js";
import { serveAudio } from "../../_lib/session/audio.js";

async function get({ request, env, data }) {
  const q = new URL(request.url).searchParams;
  const contest_id = q.get("contest") || "", entry_id = q.get("entry") || "", pinned = q.get("featured") === "1";
  if (!CONTEST_ID.test(contest_id) || (!pinned && !/^ent_[A-Za-z0-9_-]{1,40}$/.test(entry_id))) return json({ ok: false, error: "not_found" }, 404);
  if (requirePassContest(data, contest_id)) return json({ ok: false, error: "BOOTH_PASS_SCOPE" }, 403);
  const contest = await contestById(env, contest_id);
  if (!contest || contest.status === "draft" || (!pinned && !(await entryOfContest(env, contest_id, entry_id)))) return json({ ok: false, error: "not_found" }, 404);
  const key = pinned ? (contest.kind === "bar" ? (await featuredSong(env, contest.venue_id))?.mix_key : null) : await songKeyOfEntry(env, entry_id);
  return key ? serveAudio(env, request, key) : json({ ok: false, error: "not_found" }, 404);
}

export const onRequest = methods({ GET: get });
