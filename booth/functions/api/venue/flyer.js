// POST /api/venue/flyer?contest=<id> with the JPEG as the body: the bar's flyer for its own contest. The venue comes from the session;
// the contest must be that bar's. What is saved is a JPEG, cut to 4:5 by the page; anything else, or too big, is refused.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { FLYER_MAX_BYTES, flyerKey, isJpeg } from "../../_lib/contest/flyer.js";
import { setFlyer } from "../../_lib/contest/db.js";
import { CONTEST_ID } from "../../_lib/contest/tally.js";
import { note, refuse, venueGet } from "../../_lib/venue/route.js";

export const onRequest = methods({
  POST: venueGet(async ({ request, env }, session) => {
    const id = new URL(request.url).searchParams.get("contest") || "";
    if (!CONTEST_ID.test(id)) return refuse("bad_contest", 400, "That contest was not found.");
    const declared = Number(request.headers.get("content-length"));
    if (!Number.isFinite(declared) || declared <= 0 || declared > FLYER_MAX_BYTES) return refuse("too_large", 413, "That picture is too big. Try a smaller one.");
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length > FLYER_MAX_BYTES) return refuse("too_large", 413, "That picture is too big. Try a smaller one.");
    if (!isJpeg(bytes)) return refuse("not_jpeg", 415, "Use a photo saved as a JPEG.");
    const key = flyerKey(id);
    const saved = await setFlyer(env, id, session.venue_id, key);
    if (!saved.meta?.changes) return refuse("not_yours", 404, "That contest was not found.");
    await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: "image/jpeg" } });
    await note(env, session, "contest_flyer", id, { bytes: bytes.length });
    return json({ ok: true });
  }),
});
