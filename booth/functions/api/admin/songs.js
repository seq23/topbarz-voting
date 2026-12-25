// GET /api/admin/songs?view=&booth=&status=upload|undelivered|public&search=&beat=&contest=&from=&to=
// A song is named by its take. Its real id is the customer's private link, so it is never in an answer.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { songFilters, songs } from "../../_lib/admin/db.js";
import { hqGet, refuse } from "../../_lib/admin/route.js";
import { period } from "../../_lib/admin/periods.js";

const get = hqGet(async ({ env, url, sample, now }) => {
  const q = (k, max = 80) => (url.searchParams.get(k) || "").trim().slice(0, max) || null;
  const status = q("status");
  if (status && !["upload", "undelivered", "public"].includes(status)) return refuse("bad_status", 400, "Pick a status from the list.");
  let from = null;
  let to = null;
  if (q("from") || q("to")) {
    const when = period("custom", now, { from: q("from") || q("to"), to: q("to") || q("from") });
    if (!when) return refuse("bad_range", 400, "Pick a start day and an end day.");
    ({ from, to } = when);
  }
  const rows = await songs(env, sample, { booth: q("booth"), status, search: q("search"), beat: q("beat"), contest: q("contest"), from, to });
  return json({ ok: true, songs: rows.map((s) => ({ ...s, uploaded: s.uploaded === 1, featurable: s.featurable === 1, featured: s.featured === 1 })), filters: await songFilters(env, sample) });
});
export const onRequest = methods({ GET: get });
