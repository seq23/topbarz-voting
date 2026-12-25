import { isLive } from "../../_lib/core/guard.js";
// GET /api/contest/state?contest=<id>: the leaderboard a voter sees. Names are the singers' first names; no email, no voter detail.
import { requirePassContest } from "../../_lib/core/auth.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { contestById, featuredSong } from "../../_lib/contest/db.js";
import { contestView } from "../../_lib/contest/run.js";
import { CONTEST_ID } from "../../_lib/contest/tally.js";
import { lookOf } from "../../_lib/venue/look.js";

async function get({ request, env, data }) {
  const id = new URL(request.url).searchParams.get("contest") || "";
  if (!CONTEST_ID.test(id)) return json({ ok: false, error: "not_found" }, 404);
  if (requirePassContest(data, id)) return json({ ok: false, error: "BOOTH_PASS_SCOPE" }, 403);
  const contest = await contestById(env, id);
  if (!contest || contest.status === "draft") return json({ ok: false, error: "not_found" }, 404);
  const pinned = contest.kind === "bar" ? await featuredSong(env, contest.venue_id) : null;
  return json({ ok: true, mode: isLive(env) ? "live" : "test", featured: pinned ? { title: pinned.title, name: pinned.name } : null, test_mode_label: isLive(env) ? null : "TEST MODE", contest: await contestView(env, contest, new Date()),
    look: contest.kind === "bar" ? await lookOf(env, contest.venue_id, `/api/contest/logo?contest=${contest.id}`) : null });
}

export const onRequest = methods({ GET: get });
