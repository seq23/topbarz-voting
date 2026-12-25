// POST /api/venue/schedule { booth, name, days, start, end, price_cents }: a happy hour, in the bar's own time.
// POST /api/venue/schedule { stop: <id> }: switches one off (the row is kept).
import { json, newId } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { booths, insertSchedule, stopSchedule } from "../../_lib/venue/db.js";
import { overlapWarning } from "../../_lib/venue/overlap.js";
import { note, refuse, venuePost } from "../../_lib/venue/route.js";
import { ID, MAX_SCHEDULES, readSchedule } from "../../_lib/venue/rules.js";

export const onRequest = methods({
  POST: venuePost(async ({ env, body, venue, now }, session) => {
    if (body.stop !== undefined) {
      const id = String(body.stop);
      if (!ID.test(id) || !(await stopSchedule(env, session, id))) return refuse("not_found", 404, "That happy hour was not found.");
      await note(env, session, "schedule_stopped", id, null);
      return json({ ok: true });
    }
    const wanted = readSchedule(body, venue);
    if (wanted.error) return refuse(wanted.error, 400, wanted.message);
    const slug = String(body.booth || "");
    const booth = (await booths(env, session)).find((b) => b.slug === slug);
    if (!booth) return refuse("unknown_booth", 404, "That booth was not found.");
    const id = newId("sch");
    if (!(await insertSchedule(env, session, { id, slug, ...wanted.value, now: now.toISOString(), max: MAX_SCHEDULES }))) return refuse("too_many", 409, `A booth can have ${MAX_SCHEDULES} happy hours. Stop one first.`);
    await note(env, session, "schedule_added", id, { booth: slug, ...wanted.value });
    return json({ ok: true, id, warning: await overlapWarning(env, session, venue, booth.id, { id, ...wanted.value, start_local: wanted.value.start, end_local: wanted.value.end }, now) });
  }),
});
