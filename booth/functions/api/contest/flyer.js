// GET /api/contest/flyer?contest=<id>: the flyer for someone holding the contest's pass (or staff). The saved JPEG, else a drawn one.
import { requirePassContest } from "../../_lib/core/auth.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { contestById } from "../../_lib/contest/db.js";
import { fallbackFlyer } from "../../_lib/contest/flyer.js";
import { CONTEST_ID } from "../../_lib/contest/tally.js";

async function get({ request, env, data }) {
  const id = new URL(request.url).searchParams.get("contest") || "";
  if (!CONTEST_ID.test(id)) return json({ ok: false, error: "not_found" }, 404);
  if (requirePassContest(data, id)) return json({ ok: false, error: "BOOTH_PASS_SCOPE" }, 403);
  const contest = await contestById(env, id);
  if (!contest || contest.status === "draft") return json({ ok: false, error: "not_found" }, 404);
  const file = contest.flyer_key ? await env.MEDIA.get(contest.flyer_key) : null;
  const h = { "cache-control": "private, max-age=60", "x-content-type-options": "nosniff" };
  if (file) return new Response(file.body, { headers: { ...h, "content-type": "image/jpeg" } });
  return new Response(fallbackFlyer({ ...contest, presented_by: contest.brand_name }), { headers: { ...h, "content-type": "image/svg+xml", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'" } });
}

export const onRequest = methods({ GET: get });
