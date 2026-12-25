// GET /api/session/beat?booth=<slug>&id=<beat>: one beat's audio from storage, for a booth whose venue has it switched on.
import { json } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { doorBooth } from "../../_lib/door/db.js";
import { SLUG } from "../../_lib/pay/quote.js";
import { beatForBooth } from "../../_lib/session/db.js";

async function get({ request, env }) {
  const q = new URL(request.url).searchParams;
  const slug = q.get("booth") || "";
  const booth = SLUG.test(slug) ? await doorBooth(env, slug) : null;
  const beat = booth ? await beatForBooth(env, booth.venue_id, q.get("id") || "") : null;
  if (!beat?.file_key) return json({ ok: false, error: "not_found" }, 404);
  const file = await env.MEDIA.get(beat.file_key);
  if (!file) return json({ ok: false, error: "beat_file_missing" }, 404);
  return new Response(file.body, { headers: { "content-type": file.httpMetadata?.contentType || "audio/mpeg", "content-length": String(file.size), "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
}

export const onRequest = methods({ GET: get });
