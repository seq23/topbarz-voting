// GET /api/venue/live?view=live|sample: the whole dashboard in one answer, asked every 2 seconds.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { liveReport } from "../../_lib/venue/report.js";
import { refuse, sampleOf, venueGet } from "../../_lib/venue/route.js";

export const onRequest = methods({
  GET: venueGet(async ({ request, env }, session) => {
    const report = await liveReport(env, session, sampleOf(request.url));
    return report ? json({ ok: true, role: session.role, ...report }) : refuse("no_booth", 404, "This bar has no booth yet.");
  }),
});
