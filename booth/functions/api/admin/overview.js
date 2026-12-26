// GET /api/admin/overview?range=today|week|month|all|custom&from=&to=&view=live|sample: the whole front page, asked every 3 seconds.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { waitingBeats } from "../../_lib/admin/db.js";
import { overview } from "../../_lib/admin/report.js";
import { countOpenAsks } from "../../_lib/customers/db.js";
import { hqGet, refuse, whenOf } from "../../_lib/admin/route.js";

const get = hqGet(async ({ env, url, acct, sample, now }) => {
  const when = whenOf(url, now);
  if (!when) return refuse("bad_range", 400, "Pick a start day and an end day.");
  // Sample data has no beats or delete requests of its own, so it never shows a count of real ones.
  return json({ ok: true, me: { name: acct.name, role: acct.role }, beats_waiting: sample ? 0 : await waitingBeats(env), delete_asks: sample ? 0 : await countOpenAsks(env), ...(await overview(env, { sample, when, now })) });
});
export const onRequest = methods({ GET: get });
