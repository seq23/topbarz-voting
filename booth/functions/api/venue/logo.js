// GET /api/venue/logo: the bar's own logo. POST with a PNG or JPEG as the body replaces it (owner only). The venue comes from the
// session; what the file is, is read from its bytes, never from what the caller says.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { lookRow, saveLogo } from "../../_lib/venue/db.js";
import { LOGO_MAX_BYTES, logoResponse, pictureType } from "../../_lib/venue/look.js";
import { note, refuse, venueGet } from "../../_lib/venue/route.js";

const tooBig = () => refuse("too_large", 413, "That picture is too big. Use one under 1.5 MB.");

export const onRequest = methods({
  GET: venueGet(async ({ env }, session) => logoResponse(env, session.venue_id)),
  POST: venueGet(async ({ request, env }, session) => {
    const declared = Number(request.headers.get("content-length"));
    if (!Number.isFinite(declared) || declared <= 0 || declared > LOGO_MAX_BYTES) return tooBig();
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length > LOGO_MAX_BYTES) return tooBig();
    const type = pictureType(bytes);
    if (!type) return refuse("not_a_picture", 415, "Use a PNG or JPEG picture.");
    const key = `logos/${session.venue_id}`;
    await env.MEDIA.put(key, bytes, { httpMetadata: { contentType: type } });
    await saveLogo(env, session, key);
    await note(env, session, "logo_saved", session.venue_id, { bytes: bytes.length });
    return json({ ok: true });
  }, { ownerOnly: true }),
});
