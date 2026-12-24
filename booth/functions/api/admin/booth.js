// GET /api/admin/booth?slug=&range=&view=&visit=: one booth: health, checks, commands, timeline and visits (visit: one order's whole timeline).
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { boothDetail } from "../../_lib/admin/report.js";
import { findBooth, hqGet, refuse, whenOf } from "../../_lib/admin/route.js";

const get = hqGet(async ({ env, url, acct, sample, now }) => {
  const booth = await findBooth(env, url.searchParams.get("slug"));
  if (!booth) return refuse("unknown_booth", 404, "That booth does not exist.");
  const when = whenOf(url, now);
  if (!when) return refuse("bad_range", 400, "Pick a start day and an end day.");
  return json({ ok: true, me: { name: acct.name, role: acct.role }, ...(await boothDetail(env, booth, { sample, when, role: acct.role, now, visit: url.searchParams.get("visit") })) });
});
export const onRequest = methods({ GET: get });
