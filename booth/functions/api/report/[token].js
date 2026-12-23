// GET /api/report/<token>: a sponsor's report. The address is the only key (a long random token, kept as a hash), behind the booth password like
// every other page. A wrong or old token answers the same plain 404. Counts only: no email, phone or voter detail.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { buildReport, campaignByToken } from "../../_lib/contest/report.js";

async function get({ env, params }) {
  const c = await campaignByToken(env, params.token);
  if (!c) return json({ ok: false, error: "not_found" }, 404);
  return json(await buildReport(env, c), 200, { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" });
}

export const onRequest = methods({ GET: get });
