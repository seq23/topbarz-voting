// POST /api/venue/line { booth, code_id, undo? }: "Not here, next guest" for the first code in this bar's line, or take it back.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { lineView, skipNext, undoSkip } from "../../_lib/door/skip.js";
import { boothSlug } from "../../_lib/venue/db.js";
import { note, refuse, venuePost } from "../../_lib/venue/route.js";
import { SLUG } from "../../_lib/venue/rules.js";

export const onRequest = methods({
  POST: venuePost(async ({ env, body, now }, session) => {
    const asked = String(body.booth || "");
    const slug = SLUG.test(asked) ? await boothSlug(env, session, asked) : null;
    if (!slug) return refuse("unknown_booth", 404, "That booth was not found.");
    const code_id = String(body.code_id || "");
    const undo = body.undo === true;
    const done = undo ? await undoSkip(env, slug, { code_id, now }) : await skipNext(env, slug, { code_id, by: session.account_id, now });
    if (!done) return refuse("line_moved", 409, undo ? "It is too late to take that back." : "The line has moved. Look again before you press it.");
    await note(env, session, undo ? "guest_not_here_undone" : "guest_not_here", slug, { code_id });
    return json({ ok: true, line: await lineView(env, slug, { now }) });
  }),
});
