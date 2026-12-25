// GET /api/contest/logo?contest=<id>: the bar's logo on its own contest page.
import { requirePassContest } from "../../_lib/core/auth.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { contestById } from "../../_lib/contest/db.js";
import { CONTEST_ID } from "../../_lib/contest/tally.js";
import { logoResponse } from "../../_lib/venue/look.js";

export const onRequest = methods({
  GET: async ({ request, env, data }) => {
    const id = new URL(request.url).searchParams.get("contest") || "";
    if (!CONTEST_ID.test(id)) return json({ ok: false, error: "not_found" }, 404);
    if (requirePassContest(data, id)) return json({ ok: false, error: "BOOTH_PASS_SCOPE" }, 403);
    const contest = await contestById(env, id);
    return logoResponse(env, contest && contest.status !== "draft" && contest.kind === "bar" ? contest.venue_id : null);
  },
});
