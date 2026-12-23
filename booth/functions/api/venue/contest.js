// POST /api/venue/contest { name, prompt, prize, ends }: launches the bar's quick contest (`ends` is the bar's own wall time).
// POST /api/venue/contest { end: <id> }: ends it now. Entries, votes, the flyer and the winner are P4's.
import { json, newId } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { endContest, insertContest } from "../../_lib/venue/db.js";
import { note, refuse, venuePost } from "../../_lib/venue/route.js";
import { ID, readContest } from "../../_lib/venue/rules.js";

export const onRequest = methods({
  POST: venuePost(async ({ env, body, venue, now }, session) => {
    if (body.end !== undefined) {
      const id = String(body.end);
      if (!ID.test(id) || !(await endContest(env, session, id, now.toISOString()))) return refuse("not_live", 409, "That contest is not running.");
      await note(env, session, "contest_ended", id, null);
      return json({ ok: true });
    }
    const wanted = readContest(body, { timeZone: venue.timezone, now });
    if (wanted.error) return refuse(wanted.error, 400, wanted.message);
    const id = newId("cst");
    if (!(await insertContest(env, session, { id, ...wanted.value, now: now.toISOString() }))) return refuse("already_live", 409, "A contest is already running. End it first.");
    await note(env, session, "contest_launched", id, wanted.value);
    return json({ ok: true, id, ...wanted.value });
  }),
});
