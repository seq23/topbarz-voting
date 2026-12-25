// POST /api/venue/hours { hours: [{ weekday, open, close }] }: the bar's opening hours, on its own clock. Sales stop at closing.
import { saveHours } from "../../_lib/admin/db.js";
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { note, refuse, venuePost } from "../../_lib/venue/route.js";
import { week } from "../../_lib/venue/rules.js";

export const onRequest = methods({
  POST: venuePost(async ({ env, body, venue, now }, session) => {
    const days = week(body.hours);
    if (!days) return refuse("bad_hours", 400, "Give both an opening and a closing time, or leave both empty for a closed day.");
    await saveHours(env, venue.id, days, now.toISOString());
    await note(env, session, "hours_saved", venue.id, { days: days.length });
    return json({ ok: true, open_days: days.length });
  }),
});
