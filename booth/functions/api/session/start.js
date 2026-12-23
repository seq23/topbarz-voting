// POST /api/session/start { booth }: the customer tapped START inside. door_opened → active, and the session begins. A second tap
// (or a refresh) answers the same session.
import { recordEvent } from "../../_lib/core/events.js";
import { json, newId, readJson } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { requireIntSetting } from "../../_lib/core/settings.js";
import { doorBooth } from "../../_lib/door/db.js";
import { scopeOf, settleBooth } from "../../_lib/door/line.js";
import { SLUG } from "../../_lib/pay/quote.js";
import { insideNow, startSession } from "../../_lib/session/db.js";
import { refuse } from "../../_lib/session/load.js";

async function post({ request, env }) {
  const body = await readJson(request);
  if (body.error) return refuse(body.error, body.error === "too_large" ? 413 : 400);
  const slug = String(body.value.booth || "");
  const booth = SLUG.test(slug) ? await doorBooth(env, slug) : null;
  if (!booth) return refuse("unknown_booth", 404);
  const now = new Date();
  await settleBooth(env, booth, now);
  let inside = await insideNow(env, booth.id);
  if (!inside) return refuse("nobody_inside", 409, "Enter your code at the door first.");
  if (inside.code_state === "door_opened") {
    const total_attempts = await requireIntSetting(env, "total_attempts", scopeOf(booth));
    if (await startSession(env, { session_id: newId("ses"), code_id: inside.code_id, total_attempts, now: now.toISOString() })) {
      await recordEvent(env, { venue_id: booth.venue_id, booth_id: booth.id, type: "session_started", detail: { order_id: inside.order_id, name: inside.customer_name }, is_sample: 0, now: now.toISOString() });
    }
    inside = await insideNow(env, booth.id);
  }
  if (!inside?.session_id) return refuse("nobody_inside", 409, "Enter your code at the door first.");
  return json({ ok: true, session: inside.session_id, total_attempts: inside.total_attempts });
}

export const onRequest = methods({ POST: post });
