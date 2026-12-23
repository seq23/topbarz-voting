// POST /api/session/finish { booth }: the customer is leaving. Before START the code goes back to "unused" (they paid and recorded
// nothing, so it still works); after START the session ends and the code is spent. Leaving is always allowed.
import { recordEvent } from "../../_lib/core/events.js";
import { json, readJson } from "../../_lib/core/http.js";
import { methods } from "../../_lib/core/router.js";
import { doorBooth, moveCode } from "../../_lib/door/db.js";
import { SLUG } from "../../_lib/pay/quote.js";
import { endSession, insideNow, songBySession } from "../../_lib/session/db.js";
import { refuse } from "../../_lib/session/load.js";

async function post({ request, env }) {
  const body = await readJson(request);
  if (body.error) return refuse(body.error, body.error === "too_large" ? 413 : 400);
  const slug = String(body.value.booth || "");
  const booth = SLUG.test(slug) ? await doorBooth(env, slug) : null;
  if (!booth) return refuse("unknown_booth", 404);
  const inside = await insideNow(env, booth.id);
  // A page left open from an earlier customer names its own session, and can never end someone else's.
  if (!inside || (body.value.session && body.value.session !== inside.session_id)) return json({ ok: true, ended: false });
  const now = new Date().toISOString();
  const event = (type) => recordEvent(env, { venue_id: booth.venue_id, booth_id: booth.id, type, detail: { order_id: inside.order_id, name: inside.customer_name }, is_sample: 0, now });
  if (!inside.session_id) {
    await moveCode(env, inside.code_id, "door_opened", "unused", now);
    await event("left_before_start");
    return json({ ok: true, ended: true, code: "unused" });
  }
  const song = await songBySession(env, inside.session_id);
  if (await endSession(env, { session_id: inside.session_id, code_id: inside.code_id, state: song ? "finished" : "abandoned", now })) await event(song ? "session_finished" : "session_left");
  return json({ ok: true, ended: true, code: "used" });
}

export const onRequest = methods({ POST: post });
