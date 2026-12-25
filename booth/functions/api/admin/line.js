// POST /api/admin/line { booth, code_id, undo? }: headquarters' "Not here, next guest". A look-only account is refused.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { findBooth, hqPost, note, refuse } from "../../_lib/admin/route.js";
import { lineView, skipNext, undoSkip } from "../../_lib/door/skip.js";

export const onRequest = methods({
  POST: hqPost(async ({ env, body, acct, now }) => {
    const booth = await findBooth(env, String(body.booth || ""));
    if (!booth) return refuse("unknown_booth", 404, "That booth does not exist.");
    const code_id = String(body.code_id || "");
    const undo = body.undo === true;
    const done = undo ? await undoSkip(env, booth.slug, { code_id, now }) : await skipNext(env, booth.slug, { code_id, by: acct.id, now });
    if (!done) return refuse("line_moved", 409, undo ? "It is too late to take that back." : "The line has moved. Look again before you press it.");
    await note(env, acct, undo ? "guest_not_here_undone" : "guest_not_here", booth.slug, { detail: { code_id } });
    return json({ ok: true, line: await lineView(env, booth.slug, { now }) });
  }),
});
