// POST /api/venue/pause { booth, paused }: stops or restarts sales. Someone already inside, or holding a code, is not affected.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { setPaused } from "../../_lib/venue/db.js";
import { note, refuse, venuePost } from "../../_lib/venue/route.js";
import { SLUG } from "../../_lib/venue/rules.js";

export const onRequest = methods({
  POST: venuePost(async ({ env, body }, session) => {
    const slug = String(body.booth || "");
    if (typeof body.paused !== "boolean") return refuse("paused", 400, "Say pause or restart.");
    if (!SLUG.test(slug) || !(await setPaused(env, session, slug, body.paused))) return refuse("unknown_booth", 404, "That booth was not found.");
    await note(env, session, body.paused ? "sales_paused" : "sales_resumed", slug, null);
    return json({ ok: true, paused: body.paused });
  }),
});
